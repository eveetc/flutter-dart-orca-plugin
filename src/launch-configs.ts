import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { checkOptions } from './args.ts'
import { defaultOptions, type RunOptions } from './types.ts'

const LAUNCH_FILES = ['.orca/launch.json', '.claude/launch.json', '.vscode/launch.json']
const MAX_BYTES = 256 * 1024

/** Drop comments and trailing commas so a VS Code launch file can be parsed. */
export function stripJsonc(text: string): string {
  let out = ''
  let mode: 'code' | 'string' | 'line' | 'block' = 'code'
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    const next = text[i + 1]
    if (mode === 'code') {
      if (char === '"') { mode = 'string'; out += char }
      else if (char === '/' && next === '/') { mode = 'line'; i++ }
      else if (char === '/' && next === '*') { mode = 'block'; i++ }
      else out += char
    } else if (mode === 'string') {
      out += char
      if (char === '\\') { out += text[++i] ?? '' }
      else if (char === '"') mode = 'code'
    } else if (mode === 'line') {
      if (char === '\n') { mode = 'code'; out += char }
    } else if (char === '*' && next === '/') { mode = 'code'; i++ }
  }
  return out.replace(/,\s*([}\]])/g, '$1')
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function flagText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!Array.isArray(value)) return ''
  return value.filter((item): item is string => typeof item === 'string').join(' ')
}

function definesText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string').join('\n')
  if (!value || typeof value !== 'object') return ''
  return Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string').map(([key, item]) => `${key}=${item}`).join('\n')
}

function cleanRelative(value: string): string {
  const cleaned = value.replace(/\\/g, '/').replace(/^\$\{workspaceFolder\}\/?/, '').replace(/\/+$/, '')
  return cleaned === '' ? '.' : cleaned
}

/** A launch configuration that can fill the Run form for one package. */
export function parseLaunchText(text: string): Array<{ name: string; options: RunOptions; cwd: string | null }> {
  let parsed: unknown
  try { parsed = JSON.parse(stripJsonc(text)) } catch { return [] }
  const configurations = parsed && typeof parsed === 'object' && Array.isArray((parsed as { configurations?: unknown }).configurations)
    ? (parsed as { configurations: unknown[] }).configurations
    : []
  const found: Array<{ name: string; options: RunOptions; cwd: string | null }> = []
  for (const item of configurations) {
    if (!item || typeof item !== 'object') continue
    const config = item as Record<string, unknown>
    const type = textOf(config.type)?.toLowerCase()
    if (type !== 'dart' && type !== 'flutter') continue
    if ((textOf(config.request)?.toLowerCase() ?? 'launch') !== 'launch') continue
    const name = textOf(config.name)
    if (!name || name.length > 80 || /[\0\r\n]/.test(name)) continue
    const program = textOf(config.program)
    const options: RunOptions = {
      ...defaultOptions,
      deviceId: textOf(config.deviceId) ?? '',
      target: program ? cleanRelative(program) : defaultOptions.target,
      flavor: textOf(config.flavor) ?? '',
      mode: config.flutterMode === 'profile' || config.flutterMode === 'release' ? config.flutterMode : 'debug',
      dartDefines: definesText(config.dartDefines ?? config.dartDefine),
      defineFile: textOf(config.dartDefineFromFile) ?? '',
      extraArgs: [flagText(config.toolArgs), flagText(config.args)].filter(Boolean).join(' ')
    }
    try { checkOptions(options) } catch { continue }
    found.push({ name, options, cwd: textOf(config.cwd) ? cleanRelative(textOf(config.cwd)!) : null })
  }
  return found
}

function belongsTo(cwd: string, projectRelative: string): boolean {
  const project = projectRelative === '' ? '.' : projectRelative
  return cwd === project
}

/**
 * Dart and Flutter launch configurations for one package.
 * Files in the package override the same name from the workspace root.
 * A saved configuration with the same name is applied later by the caller.
 */
export function readLaunchConfigs(workspacePath: string, projectRelative: string): Record<string, RunOptions> {
  const configs: Record<string, RunOptions> = {}
  const project = projectRelative === '' ? '.' : projectRelative
  const dirs = project === '.' ? ['.'] : ['.', project]
  for (const dir of dirs) {
    for (const file of LAUNCH_FILES) {
      const absolute = path.join(workspacePath, dir, file)
      let text = ''
      try {
        const stat = statSync(absolute)
        if (!stat.isFile() || stat.size > MAX_BYTES) continue
        text = readFileSync(absolute, 'utf8')
      } catch { continue }
      for (const item of parseLaunchText(text)) {
        const cwd = item.cwd ?? dir
        if (!belongsTo(cwd, project)) continue
        const target = item.options.target.startsWith(`${project}/`) ? item.options.target.slice(project.length + 1) : item.options.target
        configs[item.name] = { ...item.options, target: target.startsWith('/') || target.includes('..') ? defaultOptions.target : target }
      }
    }
  }
  return configs
}

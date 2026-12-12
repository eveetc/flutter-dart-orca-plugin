import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { parseLaunchText, readLaunchConfigs, stripJsonc } from './launch-configs.ts'

test('reads a dart launch configuration for the package it names', () => {
  const root = mkdtempSync(join(tmpdir(), 'launch-configs-'))
  mkdirSync(join(root, '.vscode'), { recursive: true })
  mkdirSync(join(root, 'apps', 'mobile', '.vscode'), { recursive: true })
  writeFileSync(join(root, '.vscode', 'launch.json'), `{
    // root file
    "configurations": [
      { "name": "mobile", "type": "dart", "request": "launch", "cwd": "\${workspaceFolder}/apps/mobile", "program": "apps/mobile/lib/main.dart", "flutterMode": "profile", "deviceId": "emulator-5554", "toolArgs": ["--dart-define=ENV=dev"] },
      { "name": "attach", "type": "dart", "request": "attach" },
      { "name": "api", "type": "node", "request": "launch" }
    ]
  }`)
  writeFileSync(join(root, 'apps', 'mobile', '.vscode', 'launch.json'), JSON.stringify({
    configurations: [{ name: 'mobile', type: 'flutter', request: 'launch', flutterMode: 'debug', args: ['--flavor', 'dev'] }]
  }))
  const configs = readLaunchConfigs(root, 'apps/mobile')
  assert.equal(configs.mobile?.mode, 'debug')
  assert.equal(configs.mobile?.target, 'lib/main.dart')
  assert.equal(configs.mobile?.extraArgs, '--flavor dev')
  assert.equal(configs.attach, undefined)
  assert.equal(configs.api, undefined)
  assert.deepEqual(parseLaunchText(stripJsonc('{ "configurations": [ { "name": "web", "type": "dart", "request": "launch", } ], }')).map(item => item.name), ['web'])
})

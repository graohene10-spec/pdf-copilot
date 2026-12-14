import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL('../src-tauri/' + path, import.meta.url), 'utf8')
const quotedNames = list => Array.from(list.matchAll(/"(\w+)"/g), match => match[1])

test('Tauri grants workspace access only to the local main webview', () => {
  const { app } = JSON.parse(read('tauri.conf.json'))
  assert.deepEqual(app.security.capabilities, ['main'])

  const main = JSON.parse(read('capabilities/main.json'))
  assert.equal(main.identifier, 'main')
  assert.deepEqual(main.webviews, ['main'])
  assert.equal(main.windows, undefined)
  assert.equal(main.remote, undefined)
  const { local = true } = main
  assert.equal(local, true)
})

test('Tauri handlers, build commands and enabled workspace permissions agree', () => {
  const handlers = read('src/lib.rs').match(/generate_handler!\s*\[([^\]]+)\]/)[1]
  const registered = new Set(handlers.split(',').map(name => name.trim().replace(/^updater::/, '')).filter(Boolean))
  const commands = read('build.rs').match(/const COMMANDS:[^=]+=\s*&\[([^\]]+)\]/)[1]
  assert.deepEqual(new Set(quotedNames(commands)), registered)

  const { permissions } = JSON.parse(read('capabilities/main.json'))
  const groups = read('permissions/workspace.toml').split('[[permission]]').slice(1)
  const allowed = groups.flatMap(group => {
    const id = group.match(/identifier\s*=\s*"([^"]+)"/)[1]
    assert.ok(permissions.includes(id), 'Missing main webview permission: ' + id)
    return quotedNames(group.match(/commands\.allow\s*=\s*\[([^\]]*)\]/)[1])
  })
  assert.deepEqual(new Set(allowed), registered)
})

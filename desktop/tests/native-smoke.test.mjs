import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { checkedExecutable, prepareChildEnvironment, clearSmokeDirectory, identifier, smokeDirectories } from '../scripts/native-smoke/runtime.mjs'
import { checkDenied, documentIds, plan, writeSamples } from '../scripts/native-smoke/checks.mjs'

function workspace(t) {
  const root = resolve(import.meta.dirname, '../../.astra')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'native-smoke-test-'))
  t.after(() => {
    assert(dirname(dir) === root && basename(dir).startsWith('native-smoke-test-'))
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

test('单项运行只准备必要的前置步骤，空库检查先于导入', () => {
  assert.deepEqual(plan([]).selected, ['launch', 'commands', 'import', 'open', 'restart', 'denied'])
  assert.deepEqual(plan(['web-assistant']).steps, ['launch', 'web-assistant'])
  assert.deepEqual(plan(['restart', 'out=目录 A', 'restart']), {
    out: '目录 A', selected: ['restart'], steps: ['launch', 'import', 'restart'],
  })
  assert.deepEqual(plan(['open', 'commands']).steps, ['launch', 'commands', 'import', 'open'])
  assert.deepEqual(plan(['denied']).steps, ['launch', 'denied'])
  assert.throws(() => plan(['unknown']), /未知项目/)
})

test('只接受目标目录下带隔离标识的 debug 程序，支持标识跨读取块', async t => {
  const root = workspace(t)
  const config = JSON.parse(readFileSync(new URL('../scripts/native-smoke/override.json', import.meta.url)))
  assert.deepEqual(config, { identifier: 'dev.kaizhi.smoke' })
  await assert.rejects(checkedExecutable(''), /CARGO_TARGET_DIR/)
  writeFileSync(join(root, 'phydog.exe'), config.identifier)
  await assert.rejects(checkedExecutable(root), { code: 'ENOENT' })
  mkdirSync(join(root, 'debug'))
  const exe = join(root, 'debug', 'phydog.exe')
  writeFileSync(exe, 'non-smoke')
  await assert.rejects(checkedExecutable(root), /缺少标识/)
  writeFileSync(exe, Buffer.concat([Buffer.alloc(65530), Buffer.from(config.identifier)]))
  assert.equal(await checkedExecutable(root), exe)
})

test('隔离清理保留相邻目录，调试参数只传给子进程', async t => {
  const root = workspace(t)
  const env = { APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), CARGO_TARGET_DIR: root }
  assert.throws(() => smokeDirectories({}), /绝对路径/)
  for (const dir of smokeDirectories(env)) {
    const sibling = dir + '-other'
    mkdirSync(dir, { recursive: true })
    mkdirSync(sibling)
    writeFileSync(join(dir, 'old'), 'old')
    await assert.rejects(clearSmokeDirectory(sibling), /非冒烟目录/)
    await assert.rejects(clearSmokeDirectory(join(dir, '..')), /非冒烟目录/)
  }
  const child = await prepareChildEnvironment({ ...env, WEBVIEW2_USER_DATA_FOLDER: root }, 24001, true)
  for (const dir of smokeDirectories(env)) {
    assert(!existsSync(join(dir, 'old')))
    const sibling = dir + '-other'
    assert(existsSync(sibling))
  }
  assert(!('WEBVIEW2_USER_DATA_FOLDER' in child))
  assert.match(child.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, /--remote-debugging-port=24001\b/)
  assert.equal(child.HTTPS_PROXY, 'http://127.0.0.1:1')
  assert.equal(child.CARGO_TARGET_DIR, root)
  assert.equal(env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, undefined)
})

test('子进程临时文件与样本分开，重启保留，下一轮清除', async t => {
  const root = workspace(t)
  const samples = mkdtempSync(join(root, 'kaizhi-smoke-'))
  const paths = writeSamples(samples)
  const env = { APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), TEMP: samples, TMP: samples }
  const child = await prepareChildEnvironment(env, 24001, true)
  assert.equal(child.TEMP, join(env.LOCALAPPDATA, identifier, 'Temp'))
  assert.equal(child.TMP, child.TEMP)
  const file = join(child.TEMP, 'webview.tmp')
  writeFileSync(file, 'pending')
  await prepareChildEnvironment(env, 24002, false)
  assert(existsSync(file))
  await prepareChildEnvironment(env, 24003, true)
  assert(!existsSync(file))
  assert(paths.every(path => existsSync(path)))
})

test('样本与数据库记录按文件名和类型匹配，忽略排序，拒绝缺失和重复', t => {
  const [pdf, md] = writeSamples(workspace(t))
  assert.match(readFileSync(pdf, 'ascii'), /^%PDF-.*%%EOF$/s)
  assert.match(readFileSync(md, 'utf8'), /Markdown 正文/)
  const a = { id: 'first', name: basename(pdf), kind: 'pdf' }
  const b = { id: 'second', name: basename(md), kind: 'markdown' }
  assert.deepEqual(documentIds([b, a]), ['first', 'second'])
  for (const docs of [[a], [a, a], [a, { ...b, id: a.id }], [a, b, b]]) assert.throws(() => documentIds(docs))
})

test('拒绝未知命令后还要能执行正常 IPC，超时、崩溃或放行均失败', async () => {
  function page(missing, list) {
    const commands = { smoke_missing_command: missing, list_documents: list }
    return { evaluate: (_, { command }) => commands[command]() }
  }
  const denied = async () => { throw new Error('Command not found') }
  const closed = async () => { throw new Error('Target closed') }
  const success = async () => []
  await checkDenied(page(denied, success))
  await assert.rejects(checkDenied(page(denied, closed)))
  await assert.rejects(checkDenied(page(closed, success)))
  await assert.rejects(checkDenied(page(async () => { throw new Error('IPC timeout') }, success)))
  await assert.rejects(checkDenied(page(success, success)))
})

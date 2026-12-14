import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWebSession } from '../src/ai/web-session.ts'

const rect = { x: 600, y: 120, width: 340, height: 490 }
function fixture() {
  const calls = []
  let receive, id = 0
  const state = (phase, generation = id, host = 'example.org') => receive({ id: generation, phase, host })
  const api = {
    async listenState(fn) { receive = fn; return () => { receive = undefined } },
    async open(site) { calls.push(['open', site]); state('ready', ++id); return id },
    async move(id, box) { calls.push(['move', id, box]) },
    async visible(id, show) { calls.push(['visible', id, show]) },
    async paste(id) { calls.push(['paste', id]) },
    async destroy(id) { calls.push(['destroy', id]) },
    async clear() { calls.push(['clear']) },
  }
  return { api, state, calls, session: createWebSession(api) }
}

test('顶栏接住建页期间的跳转，复用时恢复主机名，换站、回站和清除时不残留', async () => {
  const { session, state } = fixture()
  await session.select('claude', '')
  assert.equal(session.hostLabel.value, 'example.org')
  await session.select(null, '')
  assert.equal(session.hostLabel.value, '')
  await session.select('claude', '')
  assert.equal(session.hostLabel.value, 'example.org')
  await session.select('custom', 'https://example.org/start')
  state('ready', 1, 'stale.org')
  await session.layout(rect)
  assert.equal(session.hostLabel.value, '')
  state('loading', 2, 'accounts.google.com')
  await session.layout(rect)
  assert.equal(session.hostLabel.value, 'accounts.google.com')
  state('ready', 2, 'example.org')
  await session.layout(rect)
  assert.equal(session.hostLabel.value, '')
  await session.select('custom', 'https://other.org/')
  assert.equal(session.hostLabel.value, 'example.org')
  await session.clear()
  assert.equal(session.hostLabel.value, '')
})

test('等待定位与显示完成才粘贴，载荷不进原生命令，过期动作不再派发', async () => {
  const { api, calls, session, state } = fixture()
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const visible = api.visible
  api.visible = async (...args) => { started.resolve(); await release.promise; await visible(...args) }
  await session.select('claude', '')
  const layout = session.layout(rect)
  await started.promise
  const paste = session.paste('claude', () => true)
  assert.deepEqual(calls.at(-1), ['move', 1, rect])
  release.resolve()
  await Promise.all([layout, paste])
  assert.deepEqual(calls.slice(-2), [['visible', 1, true], ['paste', 1]])
  const navigation = session.navigation.value
  const stale = session.paste('claude', () => navigation === session.navigation.value)
  state('loading')
  state('ready')
  await stale
  await session.paste('gemini', () => true)
  assert.equal(calls.filter(([op]) => op === 'paste').length, 1)
})

test('没有网页时零调用，先到的导航事件按代次匹配，收起或回内置后同站复用', async () => {
  const { calls, session, state } = fixture()
  await session.select(null, '')
  await session.layout(rect)
  assert.deepEqual(calls, [])
  await session.select('claude', '')
  assert.deepEqual(calls, [['open', 'claude'], ['move', 1, rect], ['visible', 1, true]])
  calls.length = 0
  await session.select(null, '')
  await session.layout(null)
  await session.select('claude', '')
  state('failed', 22)
  await session.layout(rect)
  assert.equal(session.phase.value, 'ready')
  assert.deepEqual(calls, [['visible', 1, false], ['move', 1, rect], ['visible', 1, true]])
  await session.dispose()
  assert.deepEqual(calls.at(-1), ['visible', 1, false])
})

test('换站、改址与失败重试先销毁旧页，忽略过期导航', async () => {
  const { calls, session, state } = fixture()
  await session.layout(rect)
  await session.select('chatgpt', '')
  await session.select('custom', 'https://one.org')
  await session.select('custom', 'https://two.org')
  state('failed', 2)
  assert.equal(session.phase.value, 'ready')
  state('failed')
  await session.layout(rect)
  assert.equal(session.phase.value, 'failed')
  assert.deepEqual(calls.at(-1), ['visible', 3, false])
  await session.retry()
  assert.equal(session.phase.value, 'ready')
  assert.deepEqual(calls.filter(([name]) => ['open', 'destroy'].includes(name)), [
    ['open', 'chatgpt'], ['destroy', 1], ['open', 'custom'], ['destroy', 2], ['open', 'custom'],
    ['destroy', 3], ['open', 'custom'],
  ])
})

test('定位未返回时让位，迟到的定位不得显示，解除后只用最后一个矩形', async () => {
  const { calls, session, api } = fixture()
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const move = api.move
  api.move = async (...args) => { await move(...args); started.resolve(); await release.promise }
  await session.select('gemini', '')
  const moving = session.layout(rect)
  await started.promise
  const covered = session.layout(null)
  release.resolve()
  await Promise.all([moving, covered])
  assert.deepEqual(calls, [['open', 'gemini'], ['move', 1, rect]])
  const latest = { ...rect, width: 503 }
  await Promise.all([session.layout(rect), session.layout(latest)])
  assert.deepEqual(calls.slice(2), [['move', 1, latest], ['visible', 1, true]])
})

test('显示中换站，旧页先销毁，新页加载时不显示，迟到状态无效', async () => {
  const { calls, session, api, state } = fixture()
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  api.visible = async (...args) => { calls.push(['visible', ...args]); started.resolve(); await release.promise }
  await session.layout(rect)
  const first = session.select('claude', '')
  await started.promise
  api.open = async site => { calls.push(['open', site]); return 2 }
  const second = session.select('deepseek', '')
  release.resolve()
  await Promise.all([first, second])
  state('ready', 1)
  await session.layout(rect)
  assert.equal(session.phase.value, 'loading')
  assert.deepEqual(calls.slice(3), [['destroy', 1], ['open', 'deepseek']])
  state('ready', 2)
  await session.layout(rect)
  assert.deepEqual(calls.slice(-2), [['move', 2, rect], ['visible', 2, true]])
})

test('建页中清除等待原命令结束，清除期间不重新打开，完成后旧代次作废', async () => {
  const { calls, session, api, state } = fixture()
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  api.open = async site => { calls.push(['open', site]); started.resolve(); await release.promise; return 5 }
  await session.layout(rect)
  const opening = session.select('claude', '')
  await started.promise
  const clearing = session.clear()
  assert.equal(session.clearing.value, true)
  release.resolve()
  await Promise.all([opening, clearing])
  state('ready', 5)
  await session.layout(rect)
  assert.equal(session.clearing.value, false)
  assert.deepEqual(calls, [['open', 'claude'], ['clear']])
})

test('换站关闭失败也已撤销旧代次，重试只打开目标站', async () => {
  const { calls, session, api, state } = fixture()
  await session.layout(rect)
  await session.select('gemini', '')
  api.destroy = async id => { calls.push(['destroy', id]); throw Error('close') }
  await session.select('deepseek', '')
  state('ready', 1)
  assert.equal(session.phase.value, 'failed')
  await session.retry()
  assert.deepEqual(calls.slice(3), [['destroy', 1], ['open', 'deepseek'], ['move', 2, rect], ['visible', 2, true]])
})

test('原生命令失败后不循环重建，清除失败向设置页报告，重试可恢复', async () => {
  const { calls, session, api } = fixture()
  const open = api.open
  api.open = async () => { calls.push(['failed']); throw Error('open') }
  await session.select('chatgpt', '')
  await session.layout(rect)
  assert.equal(session.phase.value, 'failed')
  assert.deepEqual(calls, [['failed']])
  api.clear = async () => { throw Error('clear') }
  await assert.rejects(session.clear(), /clear/)
  assert.equal(session.clearing.value, false)
  api.open = open
  await session.retry()
  assert.equal(session.phase.value, 'ready')
  assert.deepEqual(calls.at(-1), ['visible', 1, true])
})

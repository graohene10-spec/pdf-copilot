import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWebSession, hasWebContent } from '../src/ai/web-session.ts'

test('正文到达和整页就绪都显示网页，等待与失败时留给占位面', () => {
  assert.deepEqual(['loading', 'content', 'ready', 'failed'].map(hasWebContent), [false, true, true, false])
})

const rect = { x: 600, y: 120, width: 340, height: 490 }
function fixture(background = () => [245, 246, 248]) {
  const calls = []
  let receive, id = 0
  const state = (phase, generation = id, host = 'example.org') => receive({ id: generation, phase, host })
  const api = {
    async warm() { calls.push(['warm']) },
    async listenState(fn) { receive = fn; return () => { receive = undefined } },
    async open(site) { calls.push(['open', site]); state('ready', ++id); return id },
    async move(id, box) { calls.push(['move', id, box]) },
    async visible(id, show) { calls.push(['visible', id, show]) },
    async paste(id) { calls.push(['paste', id]) },
    async destroy(id) { calls.push(['destroy', id]) },
    async clear() { calls.push(['clear']) },
  }
  return { api, state, calls, session: createWebSession(api, background) }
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
  assert.equal(session.hostLabel.value, '')
  state('content', 2, 'accounts.google.com')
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

test('附件导航保留原页和主机名，撤销旧粘贴，错误页仍让位', async () => {
  const { calls, session, state } = fixture()
  await session.layout(rect)
  await session.select('claude', '')
  calls.length = 0
  const nav = session.navigation.value
  const stale = session.paste('claude', () => nav === session.navigation.value)
  state('loading', 1, 'files.example.org')
  await session.layout(rect)
  assert.equal(session.phase.value, 'ready')
  assert.equal(session.hostLabel.value, 'example.org')
  state('ready')
  await session.layout(rect)
  await stale
  assert.equal(session.navigation.value, nav + 1)
  assert.deepEqual(calls, [])
  await session.paste('claude', () => true)
  state('loading', 1, 'offline.example.org')
  await session.layout(rect)
  state('failed', 1, 'offline.example.org')
  await session.layout(rect)
  assert.equal(session.phase.value, 'failed')
  assert.deepEqual(calls, [['paste', 1], ['visible', 1, false]])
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

test('换站保留，改址与失败重试只销毁自定义页，忽略过期导航', async () => {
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
    ['open', 'chatgpt'], ['open', 'custom'], ['destroy', 2], ['open', 'custom'],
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

test('显示中换站，先隐藏旧页，新页加载时不显示，旧页状态不串站', async () => {
  const { calls, session, api, state } = fixture()
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  api.visible = async (id, show) => { calls.push(['visible', id, show]); started.resolve(); await release.promise }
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
  assert.deepEqual(calls.slice(3), [['visible', 1, false], ['open', 'deepseek']])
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

test('改址关闭失败也已撤销旧代次，重试只打开目标站', async () => {
  const { calls, session, api, state } = fixture()
  await session.layout(rect)
  await session.select('custom', 'https://one.org')
  api.destroy = async id => { calls.push(['destroy', id]); throw Error('close') }
  await session.select('deepseek', 'https://two.org')
  state('ready', 1)
  assert.equal(session.phase.value, 'failed')
  await session.retry()
  assert.deepEqual(calls.slice(3), [['destroy', 1], ['open', 'deepseek'], ['move', 2, rect], ['visible', 2, true]])
})

test('菜单和空闲预热合并，不访问站点，清除后可再次预热', async () => {
  const { calls, session, api } = fixture()
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  api.warm = async () => { calls.push(['warm']); started.resolve(); await release.promise }
  session.warm()
  session.warm()
  await started.promise
  const open = session.select('claude', '')
  assert.deepEqual(calls, [['warm']])
  release.resolve()
  await open
  session.warm()
  await session.clear()
  session.warm()
  await session.layout(null)
  assert.deepEqual(calls.filter(([op]) => op !== 'visible'), [['warm'], ['open', 'claude'], ['clear'], ['warm']])
})

test('内容到达即显示，粘贴只等到 ready，加载失败让位，下一次导航撤销旧动作', async t => {
  const { calls, session, api, state } = fixture()
  const frame = Promise.withResolvers()
  globalThis.requestAnimationFrame = fn => frame.resolve(fn)
  t.after(() => { delete globalThis.requestAnimationFrame })
  api.open = async () => { state('content', 1); return 1 }
  await session.select('claude', '')
  await session.layout(rect)
  assert.equal(session.phase.value, 'content')
  assert.deepEqual(calls, [['move', 1, rect], ['visible', 1, true]])
  const pending = session.paste('claude', () => true)
  const resume = await frame.promise
  assert.equal(calls.length, 2)
  state('ready', 1)
  await session.layout(rect)
  globalThis.requestAnimationFrame = setImmediate
  resume()
  await pending
  assert.deepEqual(calls.slice(2), [['paste', 1]])
  state('loading', 1)
  state('content', 1)
  const nav = session.navigation.value
  const stale = session.paste('claude', () => nav === session.navigation.value)
  state('loading', 1)
  state('ready', 1)
  await stale
  assert.equal(session.navigation.value, nav + 1)
  assert.deepEqual(calls.slice(2), [['paste', 1]])
  state('failed', 1)
  await session.layout(rect)
  assert.equal(session.phase.value, 'failed')
  assert.deepEqual(calls.slice(3), [['visible', 1, false]])
})

test('三站保留，切回恢复后台状态和新主题，第四站只淘汰最久未选的页', async () => {
  let color = [231, 232, 233]
  const { calls, session, api, state } = fixture(() => color)
  const colors = []
  let shown
  const open = api.open, visible = api.visible
  api.open = async (site, rgb) => { colors.push(rgb); return open(site) }
  api.visible = async (id, show, rgb) => {
    if (show) { assert.equal(shown, undefined); colors.push(rgb); shown = id }
    else { assert.equal(shown, id); shown = undefined }
    await visible(id, show)
  }
  await session.layout(rect)
  for (const site of ['claude', 'gemini', 'chatgpt']) await session.select(site, '')
  const navigation = session.navigation.value
  state('loading', 1, 'login.example.org')
  state('content', 1, 'login.example.org')
  assert.equal(session.navigation.value, navigation)
  assert.equal(session.hostLabel.value, 'example.org')
  assert.deepEqual(colors[0], [231, 232, 233])
  color = [20, 21, 22]
  await session.select('claude', '')
  assert.equal(shown, 1)
  assert.equal(session.hostLabel.value, 'login.example.org')
  assert.equal(session.phase.value, 'content')
  assert.deepEqual(colors.at(-1), color)
  await session.select('deepseek', '')
  state('failed', 2)
  assert.equal(session.phase.value, 'ready')
  assert.equal(shown, 4)
  assert.deepEqual(calls.filter(([op]) => ['open', 'destroy'].includes(op)), [
    ['open', 'claude'], ['open', 'gemini'], ['open', 'chatgpt'], ['destroy', 2], ['open', 'deepseek'],
  ])
  await session.clear()
  shown = undefined
  await session.select('claude', '')
  assert.equal(shown, 5)
  assert.equal(calls.filter(([op]) => op === 'open').length, 5)
})

test('后台自定义改址只撤销旧网页，当前站点不重定位', async () => {
  const { calls, session } = fixture()
  await session.layout(rect)
  await session.select('custom', 'https://one.org')
  await session.select('claude', 'https://one.org')
  calls.length = 0
  await session.select('claude', 'https://two.org')
  assert.deepEqual(calls, [['destroy', 1]])
  await session.select('custom', 'https://two.org')
  assert.deepEqual(calls.slice(1), [['visible', 2, false], ['open', 'custom'], ['move', 3, rect], ['visible', 3, true]])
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

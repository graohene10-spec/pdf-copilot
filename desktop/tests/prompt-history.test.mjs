import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HISTORY_KEY, HISTORY_LIMIT, createHistory, historyKey, parseHistory, remember } from '../src/ai/prompt-history.ts'

const edge = { first: true, last: true }
const middle = { first: false, last: false }

test('记一条：去掉首尾空白，空的不记，连着重复只留一条，最多 100 条', () => {
  let list = remember([], '  特征值是什么？ ')
  assert.deepEqual(list, ['特征值是什么？'])
  assert.equal(remember(list, '   '), list, '空白不记，原样返回')
  assert.equal(remember(list, '特征值是什么？'), list, '和最近一条一样不再记')
  list = remember(list, '再讲一遍')
  list = remember(list, '特征值是什么？')
  assert.deepEqual(list, ['特征值是什么？', '再讲一遍', '特征值是什么？'], '不连着的重复照样记')
  for (let i = 0; i < 150; i++) list = remember(list, `问题 ${i}`)
  assert.equal(list.length, HISTORY_LIMIT)
  assert.equal(list[0], '问题 50'); assert.equal(list.at(-1), '问题 149')
})

test('读回存着的历史：坏数据当没有，非字符串丢掉，连着重复并成一条', () => {
  assert.deepEqual(parseHistory(null), [])
  assert.deepEqual(parseHistory('不是 JSON'), [])
  assert.deepEqual(parseHistory('{"a":1}'), [])
  assert.deepEqual(parseHistory(JSON.stringify(['a', 'a', 3, '', 'b', null, 'b', 'a'])), ['a', 'b', 'a'])
  assert.equal(parseHistory(JSON.stringify(Array.from({ length: 130 }, (_, i) => `q${i}`))).length, HISTORY_LIMIT)
})

test('↑ 从最近一条往前翻，翻到最早一条就停；↓ 往回翻，过了最近一条回到草稿，草稿不丢', () => {
  const list = ['一', '二', '三']
  let step = historyKey('up', edge, list, null, '还没写完的草稿')
  assert.deepEqual(step, { text: '三', browse: { items: list, at: 2, draft: '还没写完的草稿' }, caret: 'start' })
  step = historyKey('up', edge, list, step.browse, step.text)
  assert.equal(step.text, '二'); assert.equal(step.caret, 'start')
  step = historyKey('up', edge, list, step.browse, step.text)
  assert.equal(step.text, '一')
  assert.equal(historyKey('up', edge, list, step.browse, step.text), null, '最早一条再按 ↑ 不拦')
  step = historyKey('down', edge, list, step.browse, step.text)
  assert.equal(step.text, '二'); assert.equal(step.caret, 'end')
  step = historyKey('down', edge, list, step.browse, step.text)
  assert.equal(step.text, '三')
  step = historyKey('down', edge, list, step.browse, step.text)
  assert.deepEqual(step, { text: '还没写完的草稿', browse: null, caret: 'end' }, '翻回最新之后再按 ↓：回到原来的草稿')
  assert.equal(historyKey('down', edge, list, null, '还没写完的草稿'), null, '没在翻时 ↓ 不拦')
})

test('光标不在第一行 / 最后一行时不翻，↑↓ 照常移动光标', () => {
  const list = ['一', '二']
  assert.equal(historyKey('up', middle, list, null, '第一行\n第二行'), null)
  assert.equal(historyKey('up', { first: false, last: true }, list, null, '第一行\n第二行'), null, '在最后一行按 ↑ 是往上走一行')
  const browsing = historyKey('up', edge, list, null, '').browse
  assert.equal(historyKey('down', { first: true, last: false }, list, browsing, '多行\n的一条'), null, '翻出来的一条有好几行，光标在第一行按 ↓ 是往下走一行')
  assert.equal(historyKey('up', edge, [], null, ''), null, '一条也没有时不拦')
})

test('多行的一条：往前翻时光标在第一行，接着按 ↑ 直接到更早的一条，不用先爬过它的每一行', () => {
  const list = ['更早的一条', '第一行\n第二行\n第三行']
  let step = historyKey('up', edge, list, null, '')
  assert.equal(step.text, '第一行\n第二行\n第三行'); assert.equal(step.caret, 'start')
  // 光标放在开头：在第一行、不在最后一行
  step = historyKey('up', { first: true, last: false }, list, step.browse, step.text)
  assert.equal(step.text, '更早的一条')
  // 往后翻时光标放在末尾：在最后一行，接着按 ↓ 直接往后
  step = historyKey('down', edge, list, step.browse, step.text)
  assert.equal(step.caret, 'end')
  step = historyKey('down', { first: false, last: true }, list, step.browse, step.text)
  assert.deepEqual(step, { text: '', browse: null, caret: 'end' })
})

test('改过翻出来的一条就当新草稿：再按 ↑ 时记下的是改过的字', () => {
  const list = ['一', '二']
  let step = historyKey('up', edge, list, null, '原来的草稿')
  // 读者动手改了：调用方把 browse 清成 null
  const edited = step.text + '，再详细一点'
  step = historyKey('up', edge, list, null, edited)
  assert.equal(step.text, '二'); assert.equal(step.browse.draft, '二，再详细一点')
  step = historyKey('down', edge, list, step.browse, step.text)
  assert.equal(step.text, '二，再详细一点')
})

test('翻的途中别处又记了一条：照着开始翻时的那份往前翻，不错位', () => {
  let list = ['一', '二', '三']
  let step = historyKey('up', edge, list, null, '')
  list = remember(list, '四')
  step = historyKey('up', edge, list, step.browse, step.text)
  assert.equal(step.text, '二')
})

test('存取：读出来之前发的接在后面；读完每记一条存一次；存的是 JSON 数组', async () => {
  const writes = []
  let release
  const storage = { getSetting: key => { assert.equal(key, HISTORY_KEY); return new Promise(done => { release = () => done(JSON.stringify(['旧的一', '旧的二'])) }) }, setSetting: async (key, value) => { writes.push([key, value]) } }
  const history = createHistory(storage)
  history.add('读出来之前发的')
  assert.deepEqual(history.items, ['读出来之前发的'])
  assert.equal(writes.length, 0, '读出来之前不存，免得把旧的冲掉')
  release(); await history.ready
  assert.deepEqual(history.items, ['旧的一', '旧的二', '读出来之前发的'])
  assert.deepEqual(writes.map(([, value]) => JSON.parse(value)), [['旧的一', '旧的二', '读出来之前发的']])
  history.add('读出来之前发的')
  assert.equal(writes.length, 1, '连着重复不记也不存')
  history.add('又一条')
  assert.deepEqual(JSON.parse(writes.at(-1)[1]), ['旧的一', '旧的二', '读出来之前发的', '又一条'])
})

test('存取：读不到、存不进都不出错', async () => {
  const history = createHistory({ getSetting: async () => { throw new Error('读不到') }, setSetting: async () => { throw new Error('存不进') } })
  await history.ready
  history.add('照样记在这次里')
  await new Promise(done => setTimeout(done, 0))
  assert.deepEqual(history.items, ['照样记在这次里'])
})

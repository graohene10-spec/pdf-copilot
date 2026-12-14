import assert from 'node:assert/strict'
import test from 'node:test'
import { expired, hasWork, shouldPurge } from '../src/library/retention.ts'
import { createReaderProgress } from '../src/reader/progress.ts'

const week = 604800000
const now = 1800000000000
const doc = { id: 'a', addedAt: now - 2 * week, lastOpenedAt: now - week, kind: 'markdown' }
const empty = { conversations: [], bookmarks: [], pages: {}, cards: [], notes: [] }

test('满七天按毫秒判断，未打开用加入时间，重开从本次算', () => {
  assert.equal(expired(doc, now - 1), false)
  assert.equal(expired(doc, now), true)
  assert.equal(expired(doc, now + 1), true)
  assert.equal(expired({ ...doc, lastOpenedAt: 0 }, now - week), true)
  assert.equal(expired({ ...doc, lastOpenedAt: 0 }, now - week - 1), false)
  assert.equal(expired({ ...doc, lastOpenedAt: now }, now + week - 1), false)
})

test('实际消息、手动书签、非空墨迹页、钉住便签、保留释义分别足以保留', () => {
  for (const data of [
    { conversations: [{ messages: [] }, { sideOf: 'main', messages: [{ role: 'user', content: '问' }] }] },
    { bookmarks: [{ kind: 'return' }, { id: 'manual', position: { page: 3 } }] },
    { pages: { 1: [], 2: [{ points: [20, 20, 30, 30] }] } },
    { cards: [{ text: '便签' }] },
    { notes: [{ text: '释义' }] },
  ]) assert.equal(hasWork({ ...empty, ...data }), true)
})

test('空对话、自动返回点、空页、空白释义、标签、收藏和阅读位置不算标记', () => {
  assert.equal(hasWork(empty), false)
  assert.equal(hasWork({ conversations: [{ messages: [], draft: '草稿' }], bookmarks: [{ kind: 'return' }],
    pages: { 3: [] }, cards: [{ text: '' }], notes: [{ text: ' ' }], tags: ['标签'], starred: true, progress: 0.6 }), false)
})

test('读取失败、记录损坏当作有内容，满七天仍过期', async () => {
  const none = async () => ({ cards: [], notes: [] })
  const failed = async () => { throw new Error('storage') }
  const library = { getSetting: async () => null }
  assert.equal(await shouldPurge(doc, now - 1, library, none), true)
  assert.equal(await shouldPurge(doc, now - 1, library, failed), false)
  assert.equal(await shouldPurge(doc, now - 1, { getSetting: failed }, none), false)
  assert.equal(await shouldPurge(doc, now - 1, { getSetting: async () => '{' }, none), false)
  for (const [key, value] of [
    ['ai.conversations.v1.a', { list: [{ messages: {} }] }],
    ['ink.v1.a', { pages: { 2: {} } }],
    ['ink.v1.a', { pages: false }],
  ]) {
    const getSetting = async name => name === key ? JSON.stringify(value) : null
    assert.equal(await shouldPurge(doc, now - 1, { getSetting }, none), false, key)
  }
  assert.equal(await shouldPurge(doc, now, { getSetting: failed }, failed), true)
})

test('临时 Markdown 记住锚点，搜索结果之外的书不被裁掉，删除只摘本书', async () => {
  const other = { line: 2, offset: 10, progress: 0.1 }
  let saved = JSON.stringify({ b: other })
  const progress = createReaderProgress({
    library: { getSetting: async () => saved, setSetting: async (_, value) => { saved = value }, update: async () => doc },
    getDocument: id => id === 'a' ? doc : undefined,
    getReader: () => ({ getViewState: () => ({ line: 4, offset: 9 }) }),
    updateLocal() {}, reportError: assert.fail,
  })
  await progress.markdownAnchorsReady
  progress.queueProgress('a', { progress: 0.4 })
  await progress.flushProgress()
  assert.deepEqual(JSON.parse(saved), { a: { line: 4, offset: 9, progress: 0.4 }, b: other })
  assert.equal(progress.markdownStart({ ...doc, progress: 0.4 }).line, 4)
  await progress.forgetDocument('a')
  assert.deepEqual(JSON.parse(saved), { b: other })
  assert.equal(progress.markdownStart({ ...doc, progress: 0.4 }), undefined)
})

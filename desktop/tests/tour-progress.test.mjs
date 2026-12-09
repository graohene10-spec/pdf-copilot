import test from 'node:test'
import assert from 'node:assert/strict'
import { CHAPTER_PLAN, FRESH, KEY, OLD_KEY, isSeen, loadProgress, migrate, readProgress, saveProgress } from '../src/tour/progress.ts'

// 旧教程的 17 课（tour.v1 的 done 里记的就是这些编号）。
const OLD = ['setup', 'explain', 'visual', 'assistant', 'summary', 'learn', 'outline', 'capture', 'manage', 'translate', 'ink', 'bookmark', 'library', 'tabs', 'view', 'focus', 'look']
const v1 = (done, hidden = false) => JSON.stringify({ done, hidden })
/** 假的 localStorage：记下写了什么。 */
function store(initial = {}) {
  const data = { ...initial }, writes = []
  return { data, writes, getItem: key => key in data ? data[key] : null, setItem: (key, value) => { writes.push(key); data[key] = String(value) } }
}

test('课程表：旧的 17 课都还在某一课里，小节不重复；有新内容的是书内链接、阅读工具、外观', () => {
  const parts = CHAPTER_PLAN.flatMap(chapter => chapter.parts)
  for (const id of OLD) assert.ok(parts.includes(id), `${id} 不见了`)
  assert.equal(new Set(parts).size, parts.length)
  assert.equal(CHAPTER_PLAN.length, 8)
  assert.deepEqual(FRESH, ['links', 'tools', 'look'])
  for (const chapter of CHAPTER_PLAN) assert.equal(chapter.rev, 1)
})

test('迁移：全没看过', () => {
  assert.deepEqual(migrate(v1([])), { seen: {}, hidden: false })
})

test('迁移：全看过，只有有新内容的三课显示没看过', () => {
  const moved = migrate(v1(OLD))
  assert.deepEqual(moved.seen, { setup: 1, ask: 1, assistant: 1, study: 1, shelf: 1 })
  for (const id of FRESH) assert.equal(isSeen(moved, CHAPTER_PLAN.find(chapter => chapter.id === id)), false)
})

test('迁移：看了一半，一课的小节要全看过才算', () => {
  const moved = migrate(v1(['setup', 'explain', 'visual', 'translate', 'assistant', 'learn', 'outline', 'library']))
  assert.deepEqual(moved.seen, { setup: 1, study: 1 })
})

test('迁移：看过的课落在有新内容的课里，不算看过', () => {
  assert.deepEqual(migrate(v1(['bookmark', 'ink', 'view', 'tabs', 'focus', 'look'])).seen, {})
})

test('迁移：存档坏了当作没有', () => {
  for (const raw of [null, '', '{坏了', '[1,2]', '"setup"', '{"done":"setup"}', '{"done":[1,null,{}]}']) assert.deepEqual(migrate(raw), { seen: {}, hidden: false }, String(raw))
})

test('迁移：只有 hidden 也照搬', () => {
  assert.deepEqual(migrate('{"hidden":true}'), { seen: {}, hidden: true })
  assert.equal(migrate(v1(OLD, true)).hidden, true)
})

test('读进度：没有新存档时从旧存档迁一次、马上写成新存档，旧存档原样留着', () => {
  const box = store({ [OLD_KEY]: v1(['setup'], true) })
  const first = loadProgress(box)
  assert.deepEqual(first, { seen: { setup: 1 }, hidden: true })
  assert.deepEqual(box.writes, [KEY])
  assert.equal(box.data[OLD_KEY], v1(['setup'], true))
  // 之后只认新存档：旧存档再怎么变也不影响。
  box.data[OLD_KEY] = v1(OLD, false)
  assert.deepEqual(loadProgress(box), first)
  assert.deepEqual(box.writes, [KEY])
})

test('读进度：新存档坏了就重新从旧存档迁；新旧都没有是全新的', () => {
  assert.deepEqual(loadProgress(store({ [KEY]: '{坏了', [OLD_KEY]: v1(['setup']) })).seen, { setup: 1 })
  assert.deepEqual(loadProgress(store()), { seen: {}, hidden: false })
})

test('新存档只留正整数版本；看过的版本低于现在的版本就算没看过', () => {
  assert.deepEqual(readProgress('{"seen":{"setup":1,"ask":"1","look":0,"tools":1.5,"study":2},"hidden":1}'), { seen: { setup: 1, study: 2 }, hidden: false })
  const progress = { seen: { look: 1 }, hidden: false }
  assert.equal(isSeen(progress, { id: 'look', rev: 1 }), true)
  assert.equal(isSeen(progress, { id: 'look', rev: 2 }), false)
  assert.equal(isSeen(progress, { id: 'setup', rev: 1 }), false)
})

test('存进度写的是新存档', () => {
  const box = store()
  saveProgress(box, { seen: { setup: 1 }, hidden: true })
  assert.deepEqual(JSON.parse(box.data[KEY]), { seen: { setup: 1 }, hidden: true })
  assert.equal(box.data[OLD_KEY], undefined)
})

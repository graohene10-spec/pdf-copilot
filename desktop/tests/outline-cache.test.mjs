import test from 'node:test'
import assert from 'node:assert/strict'
import { createReferenceIndex } from '../src/reader/references.ts'
import { FORMAT, deserializeReferences, serializeReferences } from '../src/reader/reference-cache.ts'

// 认出来的目录和书内链接存在同一条记录里：第 6 个元素，每项 [标题, 页, y, 层]。
function item(str, x, y, width = str.length * 6, height = 12, fontName = 'Body') {
  return { str, transform: [height, 0, 0, height, x, y], width, height, fontName }
}
const BOOK = JSON.stringify([['fixture', null], 3, 2, 'hash'])
const PAGES = 3
function someLinks() {
  const index = createReferenceIndex()
  index.addPage({ page: 1, items: [item('Lemma 2.1. A bound.', 45, 680), item('See Lemma 2.1.', 45, 600)], view: [0, 0, 600, 800] })
  const { links } = index.finish()
  assert.ok(links.size, '测试用的书得有链接')
  return links
}
const OUTLINE = [
  { title: '第 1 章 群的定义', page: 1, y: 642, depth: 0 },
  { title: '1.1 运算与单位元', page: 2, y: 471.25, depth: 1 },
  { title: '1.1.1 结合律', page: 2, y: 300, depth: 2 },
  { title: 'Chapter 2 Homomorphisms', page: 3, y: 790, depth: 0 },
]

test('旧记录没有第 6 个元素：链接照常读出，目录算没认过', () => {
  const links = someLinks()
  const raw = serializeReferences(links, BOOK, '6.4')
  assert.equal(JSON.parse(raw).length, 4)
  const stored = deserializeReferences(raw, BOOK, '6.4', PAGES)
  assert.deepEqual(stored, { links, stale: false, textless: false })
  assert.ok(!('outline' in stored))
  // 0.10.172 以前存下的扫描版记录：第 5 个是 1，没有第 6 个。
  const textless = deserializeReferences(serializeReferences(new Map(), BOOK, '6.4', true), BOOK, '6.4', PAGES)
  assert.deepEqual(textless, { links: new Map(), stale: false, textless: true })
})

test('带目录的记录存了再读回来一样；按现在的规则版本存，读回来不亮「规则已更新」', () => {
  const links = someLinks()
  const raw = serializeReferences(links, BOOK, '6.4', false, OUTLINE)
  const value = JSON.parse(raw)
  assert.equal(value[0], FORMAT) // 规则版本随识别规则升（ocr-algo 升到了 4），这里不写死
  assert.equal(value[4], 0)
  assert.deepEqual(value[5], OUTLINE.map(({ title, page, y, depth }) => [title, page, y, depth]))
  assert.deepEqual(deserializeReferences(raw, BOOK, '6.4', PAGES), { links, stale: false, textless: false, outline: OUTLINE })
  // 认过但一条也没认出：读回来是空目录，不是「没认过」。
  const none = deserializeReferences(serializeReferences(links, BOOK, '6.4', false, []), BOOK, '6.4', PAGES)
  assert.deepEqual(none.outline, [])
  // 换了 PDF.js 版本：照旧标为过期，目录一起读出。
  const other = deserializeReferences(raw, BOOK, '6.5', PAGES)
  assert.equal(other.stale, true)
  assert.deepEqual(other.outline, OUTLINE)
})

test('目录里有坏项：整份目录作废（当作没认过），链接还在', () => {
  const links = someLinks()
  const raw = serializeReferences(links, BOOK, '6.4', false, OUTLINE)
  for (const damage of [
    value => { value[5] = null },
    value => { value[5] = {} },
    value => { value[5] = 'outline' },
    value => { value[5][1] = 'row' },
    value => { value[5][1].pop() },
    value => { value[5][1].push(0) },
    value => { value[5][1][0] = 12 },
    value => { value[5][1][1] = 0 },
    value => { value[5][1][1] = PAGES + 1 },
    value => { value[5][1][1] = 1.5 },
    value => { value[5][1][2] = null },
    value => { value[5][1][2] = '471' },
    value => { value[5][1][3] = 3 },
    value => { value[5][1][3] = -1 },
    value => { value[5][1][3] = .5 },
  ]) {
    const value = JSON.parse(raw)
    damage(value)
    const stored = deserializeReferences(JSON.stringify(value), BOOK, '6.4', PAGES)
    assert.ok(stored, `${damage} 不该让整条记录作废`)
    assert.deepEqual(stored.links, links)
    assert.equal(stored.textless, false)
    assert.ok(!('outline' in stored), `${damage} 应当把目录当作没认过`)
  }
})

test('textless 标记不受目录影响：扫描版写 1、读回来仍是扫描版，目录是空的', () => {
  const raw = serializeReferences(new Map(), BOOK, '6.4', true, [])
  assert.deepEqual(JSON.parse(raw).slice(4), [1, []])
  assert.deepEqual(deserializeReferences(raw, BOOK, '6.4', PAGES), { links: new Map(), stale: false, textless: true, outline: [] })
  // 不是扫描版：第 5 个写 0，读回来不是扫描版。
  const plain = serializeReferences(new Map(), BOOK, '6.4', false, OUTLINE)
  assert.equal(JSON.parse(plain)[4], 0)
  assert.equal(deserializeReferences(plain, BOOK, '6.4', PAGES).textless, false)
  // 目录坏了，扫描版的标记照样读出。
  const value = JSON.parse(raw)
  value[5] = [['坏', 0, 1, 0]]
  assert.deepEqual(deserializeReferences(JSON.stringify(value), BOOK, '6.4', PAGES), { links: new Map(), stale: false, textless: true })
})

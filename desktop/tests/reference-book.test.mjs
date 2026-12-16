import test from 'node:test'
import assert from 'node:assert/strict'
import { createReferenceIndex } from '../src/reader/references.ts'
import { buildReferenceIndex } from '../src/reader/ref-links.ts'
import { FORMAT, deserializeReferences, serializeReferences } from '../src/reader/reference-cache.ts'

const item = (str, y, x = 40, width = str.length * 6) => ({ str, transform: [12, 0, 0, 12, x, y], width, height: 12 })
const page = (page, ...items) => ({ page, view: [0, 0, 600, 800], items })
function book(...pages) {
  const index = createReferenceIndex()
  for (const p of pages) index.addPage(p)
  return index.finishBook()
}

test('全书行流按页、栏排列，保留普通正文，排除变页码书眉和独立页码', () => {
  const index = book(
    page(3, item('Notes on limits 3', 760), item('See Lemma 1.2.', 660), item('3', 35)),
    page(2, item('Notes on limits 2', 760), item('Ordinary text', 650), item('– 2 –', 35)),
    page(1, item('Theorem 1.1. Left.', 680, 36, 190), item('Lemma 1.2. Right.', 680, 316, 188),
      item('Left column of the article.', 655, 36, 225), item('Right column of the article.', 655, 316, 230),
      item('Apply Lemma', 621, 36), item('1.2 here.', 604, 36),
      item('x = u', 560, 110), item('(1.3)', 560, 245), item('See Theorem 1.1.', 515, 316)))
  const { lines, definitions, links } = index
  assert.deepEqual(lines.map(l => l.text), ['Theorem 1.1. Left.', 'Left column of the article.', 'Apply Lemma 1.2 here.',
    'x = u\t(1.3)', 'Lemma 1.2. Right.', 'Right column of the article.', 'See Theorem 1.1.', 'Ordinary text', 'See Lemma 1.2.'])
  assert.deepEqual(definitions.map(d => [d.number, d.order, d.owner]), [['1.1', 0, undefined], ['1.3', 1, 0], ['1.2', 2, undefined]])
  assert.deepEqual(lines.flatMap(l => l.definitions), definitions)
  assert.equal(lines[2].column[1], lines[4].column[0])
  assert.deepEqual([lines[4].page, lines[4].x, lines[4].y], [1, 316, 692])
  const [link] = links.get(1)
  assert.equal(lines[2].references[0], link)
  assert.equal(link.target, definitions[2])
  assert.equal(link.owner, 0)
  assert.deepEqual(link.at, { page: 1, column: lines[2].column, x: 36, y: 633, width: 66, height: 29 })
  assert.deepEqual(lines[6].references[0].at, { page: 1, column: lines[6].column, x: 340, y: 527, width: 66, height: 12 })

  const id = JSON.stringify([['book'], 3, 100, 'hash'])
  const raw = serializeReferences(index, id, '6.4')
  const stored = deserializeReferences(raw, id, '6.4', 3)
  assert.equal(stored.stale, false)
  assert.equal(stored.definitions.length, 3)
  assert.deepEqual(stored.definitions, index.definitions)
  assert.deepEqual(stored.links, index.links)
  const [cached] = stored.links.get(1)
  assert.equal(cached.target, stored.definitions[2])
  assert.equal(stored.definitions[cached.owner].number, '1.1')
  const old = JSON.stringify([5, JSON.stringify(['6.4', ...JSON.parse(id)]),
    [['lemma', '1.1', 'Lemma 1.1', 1, 40, 692, 40, 196]], [[1, [[0, 0, 2, 4, 13]]]]])
  const legacy = deserializeReferences(old, id, '6.4', 3)
  assert.ok(FORMAT > 5)
  assert.equal(legacy.stale, true)
  assert.equal(legacy.links.get(1)[0].target.label, 'Lemma 1.1')
  const damaged = JSON.parse(raw)
  damaged[3][0][1][0].at(-1)[0] = 5
  assert.equal(deserializeReferences(JSON.stringify(damaged), id, '6.4', 3), null)
})

test('独立取书签和阅读器的归属一致，重复出现在页底的证毕仍截断归属', async () => {
  const pages = [
    page(1, item('Lemma 1.1. First.', 680), item('Proof. See Lemma 1.1.', 655), item('Q.E.D.', 80)),
    page(2, item('See Lemma 1.1.', 680), item('Section 2 Results', 660), item('Theorem 2. Second.', 640),
      item('By Lemma 1.1. Q.E.D. See Lemma 1.1.', 615), item('Q.E.D.', 80)),
  ]
  const calls = []
  const pdf = {
    numPages: 2,
    getOutline: async () => [{ title: '  第 一 章 ', dest: [0], items: [
      { title: '第二节', dest: 'named', items: [] }, { title: '附录', dest: 'missing', items: [] },
    ] }],
    getDestination: async name => name === 'named' ? [{ num: 8 }] : null,
    getPageIndex: async ref => { assert.equal(ref.num, 8); return 1 },
    getPage: async n => ({ view: pages[n - 1].view, getTextContent: async () => { calls.push(n); return pages[n - 1] } }),
  }
  const progress = []
  const built = await buildReferenceIndex(pdf, undefined, () => false, n => progress.push(n))
  assert.deepEqual(calls, [1, 2])
  assert.deepEqual(progress, calls)
  assert.deepEqual(built.bookmarks, [{ title: '第一章', depth: 0, page: 1 }, { title: '第二节', depth: 1, page: 2 }, { title: '附录', depth: 1, page: null }])
  assert.equal(built.outline, undefined)
  assert.deepEqual(built.definitions.map(d => d.scope), [1, 2])
  assert.equal(built.lines[1].proofStart, true)
  assert.equal(built.lines.filter(l => l.proofEnd).length, 3)
  assert.deepEqual(built.lines.flatMap(l => l.references.map(r => r.owner)), [0, undefined, 1, undefined])
  delete pdf.getOutline
  const fromReader = await buildReferenceIndex(pdf, [...built.bookmarks.slice(0, 2), { title: '附录', depth: 1 }], () => false, () => {})
  assert.deepEqual(fromReader, built)
})

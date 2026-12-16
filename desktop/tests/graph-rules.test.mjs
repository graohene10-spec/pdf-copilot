import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRuleGraph } from '../src/graph/rules.ts'
import { createReferenceIndex } from '../src/reader/references.ts'
import { deserializeReferences, serializeReferences } from '../src/reader/reference-cache.ts'

const item = (str, y, x = 40) => ({ str, transform: [12, 0, 0, 12, x, y], width: str.length * 6, height: 12 })
function book(pages) {
  const index = createReferenceIndex()
  pages.forEach((rows, i) => {
    const items = rows.flatMap((row, j) => {
      const y = 700 - j * 24
      return typeof row === 'string' ? item(row, y) : [item('x = u', y, 110), item(row[0], y, 520)]
    })
    index.addPage({ page: i + 1, view: [0, 0, 600, 800], items })
  })
  return index.finishBook()
}

test('引用式号改挂所属命题，跳过无归属和自环，合并前三处证据，反向边单独标出', () => {
  const index = book([[
    'Lemma 1.1. First.', 'See Theorem 2.1.', ['(1.4)'], 'Q.E.D.', ['(1.5)'], 'See Lemma 1.1.',
    'Theorem 2.1. Second.', 'Proof. By (1.4) and (1.5).', 'See Lemma 1.1 and Lemma 1.1.',
    'See Lemma 1.1.', 'See Theorem 2.1.', 'Q.E.D.', 'Proposition 2.2. Third.', 'See (1.5).',
  ]])
  const graph = buildRuleGraph(index, 1)
  assert.deepEqual(graph.nodes.map(n => [n.order, n.chapter]), [[0, 0], [3, 1], [4, 1]])
  assert.deepEqual(graph.edges.map(e => [e.from, e.to, e.forward]), [
    ['theorem/2.1', 'lemma/1.1', true], ['lemma/1.1', 'theorem/2.1', undefined],
  ])
  const evidence = graph.edges[1].evidence
  assert.deepEqual(evidence.map(e => e.quote), ['(1.4)', 'Lemma 1.1', 'Lemma 1.1'])
  assert.equal(evidence[0].at, index.lines[7].references[0].at)
  const id = JSON.stringify([['sample'], 1, 100, 'hash'])
  const cached = deserializeReferences(serializeReferences(index, id, '6.4'), id, '6.4', 1)
  assert.deepEqual(buildRuleGraph(cached, 1), graph)
})

test(`800 页合成书有 2400 个节点，去掉向前引用后所有边严格按阅读顺序递增`, () => {
  const pages = 800, size = 40, perPage = 3, total = 2400
  const number = i => `${Math.floor(i / (size * perPage)) + 1}.${i % (size * perPage) + 1}`
  const rows = Array.from({ length: pages }, (_, p) => {
    const lines = []
    for (let j = 0; j < perPage; j++) {
      const i = p * perPage + j
      lines.push(`Theorem ${number(i)}. Result.`, `See Theorem ${number((i + total - 1) % total)}.`)
      lines.push([`(${number(i)})`])
    }
    return lines
  })
  const index = book(rows)
  const { nodes, edges, chapters } = buildRuleGraph(index, pages)
  assert.equal(index.definitions.filter(d => d.kind === 'equation').length, total)
  assert.equal(nodes.length, total)
  assert.equal(chapters.length, pages / size)
  assert.ok(chapters.every(c => c.page === c.index * size + 1 && c.end === (c.index + 1) * size))
  assert.ok(nodes.every(n => n.chapter === Math.floor((n.anchor.page - 1) / size)))
  assert.equal(edges.length, total)
  assert.equal(edges.filter(e => e.forward).length, 1)
  const order = new Map(nodes.map(n => [n.id, n.order]))
  for (const edge of edges) {
    if (edge.forward) assert.ok(order.get(edge.from) > order.get(edge.to))
    else assert.ok(order.get(edge.from) < order.get(edge.to))
  }
})

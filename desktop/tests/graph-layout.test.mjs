import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutGraph } from '../src/graph/layout.ts'

const options = { nodeGap: 10, levelGap: 20, slabGap: 50 }
const node = (order, slab = 0) => ({ id: `n${order}`, slab, order })
const edge = (a, b) => ({ from: `n${a}`, to: `n${b}`, dag: a < b })

function checkDirections({ nodes, edges }) {
  for (const { from, to, dag, cross, route, ghostRoute } of edges) {
    if (!dag) continue
    assert.ok(nodes[from].level < nodes[to].level)
    const front = cross ? ghostRoute : route
    assert.ok(front[0][1] < front.at(-1)[1])
    assert.ok(front.every(p => p[2] === nodes[to].p[2]))
  }
}

test('跨章前置在目标章共用底行影子，三维路线连原节点，新增章不移动已有章', () => {
  const nodes = [node(2), { ...node(1), main: true }, node(0), node(3, 1), node(4, 1), node(5, 1)]
  const edges = [edge(0, 1), edge(1, 2), edge(2, 3), edge(2, 4), edge(3, 5), edge(0, 5), edge(5, 1)]
  const before = layoutGraph({ nodes, edges, options })
  assert.deepEqual(before, layoutGraph({ nodes, edges: [...edges], options }))
  assert.deepEqual([before.nodes.n0.level, before.nodes.n1.level, before.nodes.n2.level], [0, 1, 2])
  assert.deepEqual(before.edges.map(e => e.redundant), [false, false, false, false, false, true, false])
  checkDirections(before)
  assert.equal(before.ghosts.length, 2)
  assert.deepEqual(before.slabs[1], { slab: 1, z: 50, box: [-5, -20, 5, 20] })
  assert.equal(before.nodes.n3.p[1], 0)
  const ghost = before.ghosts.find(g => g.of === 'n2')
  assert.equal(ghost.p[1], -20)
  for (const e of before.edges.slice(2, 4)) {
    assert.deepEqual(e.ghostRoute[0], ghost.p)
    assert.deepEqual(e.ghostRoute.at(-1), before.nodes[e.to].p)
    assert.deepEqual(e.route[0], before.nodes.n2.p)
    assert.deepEqual(e.route.at(-1), before.nodes[e.to].p)
    assert.ok(e.route[1][2] > 0 && e.route[1][2] < 50)
  }
  assert.equal(before.edges[6].ghostRoute, undefined)
  const after = layoutGraph({
    nodes: [...nodes, node(6, 2), node(7, 2)],
    edges: [...edges, edge(2, 6), edge(4, 7), edge(6, 7)], options,
  })
  for (const n of nodes) assert.deepEqual(after.nodes[n.id], before.nodes[n.id])
  assert.deepEqual(after.slabs.slice(0, 2), before.slabs)
  assert.deepEqual(after.ghosts.filter(g => g.slab < 2), before.ghosts)
  assert.notEqual(after.ghosts.find(g => g.slab === 2 && g.of === 'n2').id, ghost.id)
  checkDirections(after)
})

test('60 个命题、15 条边的章把孤立节点按阅读顺序折行放在分层图下面', () => {
  const nodes = Array.from({ length: 60 }, (_, i) => node(i))
  const edges = Array.from({ length: 15 }, (_, i) => edge(i, i + 15))
  const result = layoutGraph({ nodes, edges, options: { nodeGap: 100, levelGap: 60, slabGap: 24 } })
  const [left, bottom, right, top] = result.slabs[0].box
  assert.ok((right - left) / (top - bottom) <= 3)
  checkDirections(result)
  const grid = nodes.slice(30).map(n => result.nodes[n.id].p)
  assert.ok(grid[0][1] < result.nodes.n0.p[1] - 60)
  assert.equal(grid.at(-1)[1], bottom)
  for (const [i, [x, y]] of grid.entries()) {
    if (i) assert.ok(y < grid[i - 1][1] || (y === grid[i - 1][1] && x > grid[i - 1][0]))
  }
})

test('2400 个节点、27000 条边的合成图按章布局', t => {
  const nodes = Array.from({ length: 2400 }, (_, i) => node(i, Math.floor(i / 120)))
  const edges = []
  for (let i = 0; i < nodes.length; i++) {
    const gaps = [5, 7, 12, 17, 21, 34, 55, 89, 144, 233, 377]
    if (i % 4 === 0) gaps.push(610)
    for (const gap of gaps) {
      const j = (i + gap) % nodes.length
      edges.push(edge(Math.min(i, j), Math.max(i, j)))
    }
  }
  assert.equal(edges.length, 27000)
  const start = performance.now()
  const result = layoutGraph({ nodes, edges, options })
  t.diagnostic(`layoutGraph ${(performance.now() - start).toFixed(2)} ms`)
  assert.equal(result.slabs.length, 20)
  assert.equal(Object.keys(result.nodes).length, nodes.length)
  assert.equal(result.edges.length, edges.length)
  checkDirections(result)
})

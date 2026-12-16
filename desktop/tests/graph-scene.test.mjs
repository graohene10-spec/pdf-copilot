import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutGraph } from '../src/graph/layout.ts'
import { createGraphScene } from '../src/graph/scene.ts'

const nodes = [...'ABCDEF'].map((id, order) => ({
  id, order, slab: id === 'A' ? 0 : id === 'F' ? 2 : 1, kind: id === 'B' ? 'theorem' : 'definition',
}))
const layout = layoutGraph({
  nodes, options: { nodeGap: 90, levelGap: 80, slabGap: 100 },
  edges: ['AB', 'BC', 'CD', 'CE', 'BD', 'DB'].map(([from, to]) => ({ from, to, dag: from < to })),
})
const ghost = layout.ghosts[0].id

function setup(t) {
  let now = 0, next = 0, project, settled = 0
  const queue = new Map(), clicks = [], hovers = [], curves = []
  const canvas = new EventTarget()
  const ctx = {
    clearRect() { curves.length = 0 },
    setLineDash(pattern) { this.dashed = !!pattern.length },
    moveTo(x, y) { this.start = [x, y] },
    bezierCurveTo(a, b, c, d, x, y) {
      curves.push({ start: this.start, end: [x, y], dashed: this.dashed, alpha: this.globalAlpha, color: this.strokeStyle })
    },
    setTransform() {}, beginPath() {}, closePath() {}, lineTo() {}, arc() {}, rect() {}, fillRect() {}, fill() {}, stroke() {},
  }
  canvas.getContext = () => ctx
  canvas.setPointerCapture = () => {}
  t.mock.method(performance, 'now', () => now)
  globalThis.window = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) })
  globalThis.requestAnimationFrame = fn => { queue.set(++next, fn); return next }
  globalThis.cancelAnimationFrame = id => queue.delete(id)
  const scene = createGraphScene(canvas, {
    hover: id => hovers.push(id), activate: id => clicks.push(id),
    frame: fn => { project = fn }, settled: () => settled++,
  })
  t.after(() => {
    scene.dispose()
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
    delete globalThis.window
  })
  function tick(ms = 16) {
    now += ms
    assert.equal(queue.size, 1)
    const [id, fn] = queue.entries().next().value
    queue.delete(id)
    fn(now)
  }
  function send(type, { x, y }, props = {}) {
    const e = new Event(type)
    Object.defineProperty(e, 'timeStamp', { value: now })
    canvas.dispatchEvent(Object.assign(e, { pointerId: 1, button: 0, clientX: x, clientY: y, offsetX: x, offsetY: y }, props))
  }
  scene.setTheme({ ink: 'black', accent: 'red', muted: 'gray', paper: 'white', style: 'glass', dark: false })
  scene.resize(800, 600, 3)
  scene.setData(nodes, layout)
  scene.focusSlab(1)
  tick()
  return { scene, tick, send, canvas, curves, clicks, hovers, queue, at: id => project(id), settled: () => settled }
}

test('正视拾取影子回到原命题，悬停才出现向前引用，冗余边可单独常显', t => {
  const { scene, send, tick, canvas, curves, clicks, hovers, at, queue } = setup(t)
  assert.equal(canvas.width, 1600)
  assert.equal(at('A'), null)
  assert.equal(at('F'), null)
  assert.ok(at(ghost).y > at('B').y && at('B').y > at('C').y)
  assert.equal(curves.length, 4)
  assert.deepEqual(curves.find(e => e.start[1] === at(ghost).y).end, [at('B').x, at('B').y])
  send('pointermove', at(ghost))
  send('pointerdown', at(ghost))
  send('pointerup', at(ghost))
  assert.deepEqual(clicks, ['A'])
  send('pointermove', at('B'))
  tick()
  assert.deepEqual(hovers, ['A', 'B'])
  assert.equal(curves.filter(e => e.dashed).length, 2)
  assert.equal(curves.filter(e => e.color === 'red').length, 4)
  scene.setOptions({ redundant: true })
  tick()
  assert.deepEqual(curves.filter(e => e.dashed).map(e => e.start), [[at('D').x, at('D').y]])
  send('pointerleave', at('B'))
  tick()
  assert.equal(curves.length, 5)
  assert.ok(curves.every(e => !e.dashed))
  assert.equal(queue.size, 0)
  // 第一章和第三章各只有一个没有边的节点，都在纸心。稍微一转，前面那章的点落进聚焦章节点的拾取范围，拾到的仍是聚焦章的。
  scene.focusSlab(0)
  tick()
  tick(400)
  assert.equal(queue.size, 0)
  send('pointerdown', { x: 400, y: 300 })
  send('pointermove', { x: 403, y: 300 })
  tick(100)
  send('pointerup', { x: 403, y: 300 })
  tick()
  assert.ok(Math.hypot(at('F').x - at('A').x, at('F').y - at('A').y) < 7)
  send('pointermove', at('F'))
  assert.equal(hovers.at(-1), 'A')
  scene.dispose()
  send('pointerleave', at('B'))
  assert.equal(queue.size, 0)
})

test('跨章曲线与影子连续交替，松手减速停住，正视和换章用动画，缩放保持光标落点', t => {
  const { scene, tick, send, curves, clicks, queue, at, settled } = setup(t)
  const initial = at('D')
  send('wheel', initial, { deltaY: -200 })
  tick()
  assert.ok(Math.hypot(at('D').x - initial.x, at('D').y - initial.y) < 1e-6)
  const start = { x: 400, y: 300 }
  send('pointerdown', start)
  send('pointermove', { x: 425, y: 300 })
  tick()
  assert.ok(at(ghost) && at('A') && at('F'))
  assert.equal(curves.length, 5)
  assert.ok(curves.some(e => e.start[0] === at('A').x && e.alpha > 0 && e.alpha < .5))
  send('pointermove', { x: 460, y: 300 })
  tick()
  assert.equal(at(ghost), null)
  assert.ok(at('A').depth < at('B').depth)
  send('pointerup', { x: 460, y: 300 })
  const x = at('A').x
  tick(40)
  const delta = at('A').x - x
  assert.ok(Math.abs(delta) > 1)
  tick(40)
  assert.ok(Math.abs(at('A').x - x - delta) < Math.abs(delta))
  tick(1200)
  assert.equal(queue.size, 0)
  assert.deepEqual(clicks, [])
  const stopped = settled()
  scene.front()
  tick(60)
  assert.ok(at('A'))
  tick(340)
  assert.deepEqual(at('D'), initial)
  assert.equal(settled(), stopped + 1)
  scene.focusSlab(2)
  tick(70)
  assert.ok(at('F').depth > 0 && at('F').depth < 300)
  tick(330)
  assert.equal(at('F').depth, 0)
  assert.equal(at('B'), null)
  assert.equal(queue.size, 0)
})

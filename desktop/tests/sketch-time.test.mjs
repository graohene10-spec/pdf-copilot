import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { SKETCHES, sketchById } from '../src/sketch/scenes.ts'

// 直接调用画面函数。同步死循环会阻塞 JS 计时器，因此由 VM 给每帧设超时。
function frames(scene) {
  const labels = []
  const context = new Proxy({
    fillText: text => labels.push(text),
    getImageData: () => ({ data: new Uint8ClampedArray([255, 255, 255, 255]) }),
    createRadialGradient: () => ({ addColorStop() {} }),
  }, { get: (target, key) => target[key] ?? (() => {}) })
  const env = { context, t: 0, width: 1200, height: 900, fade: 1, camera: 4, size: 225,
    project: (x, y, z) => [600 + 225 * x, 450 + 225 * y, (1 + z) / 2],
    hand: 'sans-serif', paper: '#fff', ink: '#111', red: '#f00',
    full: { x: 0, y: 0, w: 1200, h: 900 }, grid: { size: 24, x: 0, y: 0 } }
  const sandbox = vm.createContext({ scene, env })
  const frame = new vm.Script('draw(env)')
  globalThis.Path2D = class { constructor() { return context } }
  globalThis.OffscreenCanvas = class { getContext() { return context } }
  vm.runInContext('const draw = scene.create()', sandbox, { timeout: 1000 })
  return t => {
    labels.length = 0
    env.t = t
    frame.runInContext(sandbox, { timeout: 1000 })
    return labels.slice()
  }
}

test('Cayley walk progresses past the first and subsequent trims and bounds wake-up work', t => {
  t.mock.method(Math, 'random', () => .8)
  const random = Math.random
  const draw = frames(sketchById('cayley'))
  for (const step of [39, 40, 41, 60, 80, 100, 120, 30857]) {
    random.mock.resetCalls()
    const at = draw(step * 2800)
    assert.ok(random.mock.callCount() > 0 && random.mock.callCount() <= 40)
    assert.ok(at.some(text => text.includes('|A₅| = 60')))
    random.mock.resetCalls()
    assert.deepEqual(draw(step * 2800 + 1), at)
    assert.equal(random.mock.callCount(), 0)
  }
})

test('every sketch can draw after long pauses, duplicate frames and a small clock reversal', t => {
  t.mock.method(Math, 'random', () => .8)
  for (const scene of SKETCHES) {
    const draw = frames(scene)
    for (const ms of [0, 2799, 2800, 111999, 112000, 112000, 111998, 168000, 480000, 86400000]) draw(ms)
  }
})

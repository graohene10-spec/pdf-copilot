import test from 'node:test'
import assert from 'node:assert/strict'
import { glideTo, stopGlide } from '../src/reader/glide.mjs'

function frames(t) {
  const queue = []
  globalThis.requestAnimationFrame = callback => queue.push(callback)
  t.after(() => { delete globalThis.requestAnimationFrame })
  return now => queue.shift()(now)
}

test('跳转途中和落地后重新排版，都按最新的目标位置停下', t => {
  const tick = frames(t)
  const view = { scrollTop: 0, clientHeight: 500, scrollHeight: 20000, dataset: {} }
  let goal = 10000
  const run = glideTo(view, () => goal)
  tick(0)
  tick(750)
  assert.equal(view.scrollTop, 5000)
  // 模拟 measure 量到前一页更高，当前页和目标页同时下移。
  view.scrollTop += 700
  goal += 700
  tick(1500)
  assert.equal(view.scrollTop, 10700)
  goal -= 50
  tick(1516)
  tick(1532)
  tick(1548)
  assert.equal(view.scrollTop, 10650)
  assert.equal(run.moving, false)
})

test('调用 stopGlide 后，已排队的下一帧不再写位置', t => {
  const tick = frames(t)
  const view = { scrollTop: 0, clientHeight: 500, scrollHeight: 20000, dataset: {} }
  const run = glideTo(view, () => 10000)
  tick(0)
  tick(750)
  stopGlide(view)
  assert.equal(run.moving, false)
  tick(766)
  assert.equal(view.scrollTop, 5000)
})

test('跳转开始时还有平滑滚动的余势，仍能到达终点', t => {
  const tick = frames(t)
  const view = { scrollTop: 0, clientHeight: 500, scrollHeight: 20000, dataset: {} }
  const run = glideTo(view, () => 10000)
  view.scrollTop += 40.5
  tick(0)
  view.scrollTop += 12.25
  tick(750)
  tick(1500)
  tick(1516)
  tick(1532)
  assert.equal(view.scrollTop, 10000)
  assert.equal(run.moving, false)
})

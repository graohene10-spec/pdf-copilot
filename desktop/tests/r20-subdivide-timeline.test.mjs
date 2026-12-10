// 构成主义背景「分割」的时间线（src/background/subdivide/timeline.js）：主人说第一版「运动不连贯，没有丝滑的感觉」，
// 第二版改成慢速、前后交叠的连续运动。这里把「丝滑」落成几条能核对的数：几乎一直有东西在动、起步收住都缓、
// 速度和另外两个画面一个档次、红方块不穿过黑杠、一轮结束和开头接得上；再核对 loop.css 确实是按它生成的。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { T, TL, EASE, STILL, at, boxes } from '../src/background/subdivide/timeline.js'
import { G, PERIOD } from '../src/background/subdivide/loop.js'
import { css } from '../scripts/constructivist/subdivide-css.mjs'

const STEP = 0.05
const times = Array.from({ length: Math.round(T / STEP) }, (_, i) => +(i * STEP).toFixed(2))
const wrap = t => ((t % T) + T) % T
const moving = t => Object.keys(TL).some(layer => at(layer, wrap(t)).some((v, i) => Math.abs(v - at(layer, wrap(t + STEP))[i]) > 1e-6))

test('分割：一轮 72 秒，关键帧从头排到尾，时间只往前走', () => {
  assert.equal(T, 72); assert.equal(PERIOD, T)
  for (const [layer, { keys }] of Object.entries(TL)) {
    assert.equal(keys[0].t, 0, layer); assert.equal(keys.at(-1).t, T, layer)
    for (let i = 1; i < keys.length; i++) assert.ok(keys[i].t > keys[i - 1].t, `${layer} 第 ${i} 帧`)
    for (const key of keys.slice(0, -1)) assert.ok(EASE[key.e], `${layer} 的缓动 ${key.e}`)
  }
})

test('分割：一轮结束和下一轮开头接得上（杠都缩没了、方块回到起点、平面都淡掉）', () => {
  for (const t of [0, T - 0.01]) {
    assert.equal(at('bar1', t)[1], 0); assert.equal(at('bar2', t)[1], 0); assert.equal(at('bar3', t)[1], 0)
    assert.deepEqual(at('square', t), [0, 0]); assert.deepEqual(at('planeB', t), [0]); assert.deepEqual(at('planeC', t), [0])
  }
})

test('分割：几乎一直有东西在动——什么都不动的时候最长 1 秒出头（第一版有 4 秒）', () => {
  let run = 0, longest = 0, total = 0
  // 多走一段，把跨过一轮结尾的那一歇也算进去
  for (let t = 0; t < T * 2; t += STEP) { if (moving(t)) run = 0; else { run += STEP; longest = Math.max(longest, run) } }
  for (const t of times) if (!moving(t)) total += STEP
  assert.ok(longest <= 1.1, `最长停了 ${longest.toFixed(2)} 秒`)
  assert.ok(total <= 2.2, `一轮里一共停了 ${total.toFixed(2)} 秒`)
})

test('分割：前一样还没走完，后一样就起步（每次接力至少交叠 3 秒）', () => {
  // 一段运动 = 一层里一个不是「停着」的区间；红方块、黑杠轮流接力
  const moves = Object.entries(TL).filter(([layer]) => !layer.startsWith('plane')).flatMap(([layer, { keys }]) => keys.slice(0, -1).map((key, i) => ({ layer, from: key.t, to: keys[i + 1].t, e: key.e })).filter(m => m.e !== 'hold'))
    .sort((a, b) => a.from - b.from)
  for (let i = 1; i < moves.length; i++) {
    const latestEnd = Math.max(...moves.slice(0, i).map(m => m.to)), overlap = latestEnd - moves[i].from
    if (Math.abs(moves[i].from - 48) < 1e-9) { assert.ok(overlap < 0, '「建成」那一刻歇一下'); continue } // 建好之后停一秒，再开始拆
    assert.ok(overlap >= 3, `${moves[i].layer} 在 ${moves[i].from} 秒起步时，前面的只剩 ${overlap.toFixed(1)} 秒`)
  }
})

test('分割：速度和另外两个画面一个档次（它们最快每秒 50 个设计单位上下），起步收住都是缓的', () => {
  const speed = (layer, t) => { // 设计单位每秒：杠看伸出去的那一头，方块看中心
    const a = boxes(wrap(t)), b = boxes(wrap(t + STEP)), k = layer, gone = box => box[2] - box[0] < 1e-6 || box[3] - box[1] < 1e-6
    if (layer !== 'square' && gone(a[k]) && gone(b[k])) return 0 // 缩成 0 之后瞬间归位，看不见，不算运动
    const edges = [0, 1, 2, 3].map(i => Math.abs(b[k][i] - a[k][i]) / STEP)
    return layer === 'square' ? Math.hypot(edges[0], edges[1]) : Math.max(...edges)
  }
  for (const layer of ['bar1', 'bar2', 'bar3', 'square']) {
    let peak = 0, jump = 0, prev = speed(layer, 0)
    for (const t of times) { const v = speed(layer, t); peak = Math.max(peak, v); jump = Math.max(jump, Math.abs(v - prev)); prev = v }
    assert.ok(peak <= 80, `${layer} 最快 ${peak.toFixed(0)}`)
    // 相邻两帧（0.05 秒）速度差很小：没有突然窜出去、突然刹住
    assert.ok(jump <= 3, `${layer} 的速度一下变了 ${jump.toFixed(1)}`)
  }
  // 第一版的缓动 cubic-bezier(.6,0,.2,1) 峰值是平均的 3.4 倍；现在这条是 1.7 倍
  let peak = 0; for (let i = 1; i <= 1000; i++) peak = Math.max(peak, (EASE.move.f(i / 1000) - EASE.move.f((i - 1) / 1000)) * 1000)
  assert.ok(peak < 1.8, `缓动峰值 ${peak.toFixed(2)}`)
})

test('分割：红方块从不穿过黑杠（方块先过、杠后到；拆的时候杠先退、方块后走），离得最近也有 10 个单位', () => {
  const gap = (a, b) => Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3])
  let closest = Infinity, when = 0
  for (const t of times) {
    const now = boxes(t)
    for (const bar of ['bar1', 'bar2', 'bar3']) {
      if (now[bar][2] - now[bar][0] < 1e-6 || now[bar][3] - now[bar][1] < 1e-6) continue // 还没长出来 / 已经缩没了
      const d = gap(now.square, now[bar]); if (d < closest) { closest = d; when = t }
    }
  }
  assert.ok(closest >= 10, `${when} 秒时只隔 ${closest.toFixed(1)}`)
})

test('分割：「建成」那一帧（减少动态效果时显示的）三道杠全长、方块在小格里、两块平面都显出', () => {
  assert.deepEqual(at('bar1', STILL), [0, 1]); assert.deepEqual(at('bar2', STILL), [0, 1]); assert.deepEqual(at('bar3', STILL), [0, 1])
  assert.deepEqual(at('square', STILL), [G.S2.x - G.S0.x, G.S2.y - G.S0.y])
  assert.deepEqual(at('planeB', STILL), [1]); assert.deepEqual(at('planeC', STILL), [1])
})

test('分割：loop.css 是按现在的时间线生成的（改了时间线要重新跑 scripts/constructivist/subdivide-css.mjs）', () => {
  const file = readFileSync(new URL('../src/background/subdivide/loop.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.equal(file, css())
  assert.match(file, /animation-duration: 72s/)
})

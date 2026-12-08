// 构成主义：印张的页边版几何、文档库背景的显示条件、机器链。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leafSvg, leafUris, leafPlacement, digitFit, LEAF_MIN, ADVANCE } from '../src/reader/print-leaves.ts'
import * as proto from '../scripts/constructivist/proto/live-src/tx-leaf.js'

test('print leaves: the same page always gives the same leaf, identical to the approved prototype', () => {
  for (const n of [1, 2, 3, 9, 10, 11, 21, 37, 99, 100, 101, 121, 999, 1000, 1234]) for (const side of ['l', 'r']) for (const inner of [true, false]) {
    assert.deepEqual(leafUris(n, side, inner), leafUris(n, side, inner))
    assert.deepEqual(leafUris(n, side, inner), proto.leafUris(n, side, inner), `page ${n} ${side} ${inner}`)
  }
  assert.deepEqual(LEAF_MIN, proto.LEAF_MIN)
})

test('print leaves: single pages put odd numbers on the left and even on the right; spreads keep the number outside', () => {
  const big = [LEAF_MIN.width + 1, LEAF_MIN.height + 1]
  assert.deepEqual(leafPlacement(7, '', ...big), { side: 'l', inner: true, key: 'l' })
  assert.deepEqual(leafPlacement(8, '', ...big), { side: 'r', inner: true, key: 'r' })
  // continuous.mjs：双页并排时左页 justify-self:end、右页 start —— 数字永远在外侧，不画内侧
  assert.deepEqual(leafPlacement(8, 'end', ...big), { side: 'l', inner: false, key: 'l-outer' })
  assert.deepEqual(leafPlacement(9, 'start', ...big), { side: 'r', inner: false, key: 'r-outer' })
  // 双页时只画外侧那一半：左页的版面全部落在左半边
  const half = 780 // (L * 2 + MID) / 2
  // 定义（裁剪框）不算；大数字的 <text x="0"> 是相对它外面 translate 的，看 translate
  const xs = svg => [...svg.replace(/<defs>.*<\/defs>/s, '').replace(/<text[^>]*>/g, '').matchAll(/(?:\bx="|translate\()(-?[\d.]+)/g)].map(m => +m[1])
  for (const n of [10, 11, 13, 16]) {
    assert.ok(xs(leafSvg(n, 'light', 'l', false)).every(x => x < half), `left page ${n} draws only on the left`)
    assert.ok(xs(leafSvg(n, 'light', 'r', false)).every(x => x > half), `right page ${n} draws only on the right`)
    assert.ok(xs(leafSvg(n, 'light', 'l', true)).some(x => x > half), `single page ${n} draws both halves`)
  }
})

test('print leaves: pages smaller than the leaf get none', () => {
  assert.equal(leafPlacement(3, '', LEAF_MIN.width - 1, 2000), null)
  assert.equal(leafPlacement(3, '', 2000, LEAF_MIN.height - 1), null)
  assert.ok(leafPlacement(3, '', LEAF_MIN.width, LEAF_MIN.height))
})

test('print leaves: one to four digits — size and squeeze into the width of one digit', () => {
  assert.deepEqual(digitFit(7), { size: 470, scale: 1 })
  const two = digitFit(48); assert.equal(two.size, 470); assert.equal(two.scale, Math.min(1, 235 / (ADVANCE[4] + ADVANCE[8])))
  const three = digitFit(128); assert.equal(three.size, 400); assert.ok(Math.abs(three.scale - 235 / ((ADVANCE[1] + ADVANCE[2] + ADVANCE[8]) * 400 / 470)) < 1e-12)
  const four = digitFit(1024); assert.equal(four.size, 352); assert.ok(four.scale < three.scale)
  for (const n of [10, 128, 1024]) assert.match(leafSvg(n, 'dark', 'l', true), new RegExp(`font-size="${digitFit(n).size}"[^>]*>${n}<`))
})

import { backdropScene } from '../src/background/visibility.ts'
test('library background: style × 背景动画 × 阅读时也显示 × reading (covered only pauses, it does not unmount)', () => {
  const look = (style, show, reader) => ({ style, manifold: { show, reader } })
  const cases = []
  for (const style of ['glass', 'crystal', 'warm', 'sketch', 'constructivist']) for (const show of [true, false]) for (const reader of [true, false]) for (const reading of [false, true]) {
    const expected = !show || (reading && !reader) ? null : style === 'constructivist' ? 'machine' : style === 'warm' || style === 'sketch' ? 'manifold' : null
    assert.equal(backdropScene(look(style, show, reader), reading), expected, `${style} show=${show} reader=${reader} reading=${reading}`)
    cases.push(expected)
  }
  assert.equal(cases.length, 40)
  // 第 2 题 a：以前关过「背景动画」的人换到构成主义也看不到机器
  assert.equal(backdropScene(look('constructivist', false, false), false), null)
  // 构成主义下旧背景（流形）不挂
  assert.notEqual(backdropScene(look('constructivist', true, true), false), 'manifold')
})

import { readFileSync } from 'node:fs'
import { CHAIN, ORDER } from '../src/background/machines/chain.ts'
test('machine chain: nine machines in the engine order, each with its decoration', () => {
  const build = readFileSync(new URL('../scripts/constructivist/machines/tools/build.mjs', import.meta.url), 'utf8')
  const engineOrder = [...build.match(/export const ORDER = \[([\s\S]*?)\n\]/)[1].matchAll(/\['(\w+)'/g)].map(m => m[1])
  assert.deepEqual(ORDER, engineOrder)
  assert.equal(CHAIN.length, 9)
  assert.deepEqual(CHAIN.map(m => m.id), ORDER)
  for (const machine of CHAIN) {
    assert.ok(machine.deco && typeof machine.deco.back === 'string' && machine.deco.back.length > 100, `${machine.id} has a decoration`)
    assert.ok(Array.isArray(machine.parts) && machine.parts.length, `${machine.id} has moving parts`)
  }
  const loop = readFileSync(new URL('../src/background/machines/loop.js', import.meta.url), 'utf8')
  assert.match(loop, /attributeFilter: \['data-theme', 'data-style', 'data-cx'\]/)
  assert.doesNotMatch(loop, /Date\.now\(\)/)
})

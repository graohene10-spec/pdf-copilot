import assert from 'node:assert/strict'
import test from 'node:test'
import { checkWebHeader } from '../scripts/ui-check/web-header.mjs'

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
const layout = {
  header: box(717, 20, 256, 48),
  name: box(750, 26, 16, 18),
  host: box(750, 46, 16, 14),
  strip: box(767, 28, 164, 32),
  segments: Array.from({ length: 6 }, (_, i) => ({ ...box(770 + 26 * i + (i ? 3 : 0), 31, 25, 26), hit: true })),
  close: { ...box(936, 28, 30, 32), hit: true },
}

test('两行标题可共用横向空间，任一行压住分段都应报错', () => {
  checkWebHeader(layout)
  for (const key of ['name', 'host']) {
    assert.throws(() => checkWebHeader({ ...layout, [key]: box(750, layout[key].top, 18, 14) }), /标题越界或与分段重叠/)
  }
})

test('拒绝关闭按钮越界 5px、相邻分段重叠或点击被遮挡', () => {
  assert.throws(() => checkWebHeader({ ...layout, close: { ...box(948, 28, 30, 32), hit: true } }), /关闭越界/)
  for (const [change, error] of [[box(819, 31, 25, 26), /分段重叠/], [{ hit: false }, /分段不可用/]]) {
    const segments = layout.segments.with(2, { ...layout.segments[2], ...change })
    assert.throws(() => checkWebHeader({ ...layout, segments }), error)
  }
})

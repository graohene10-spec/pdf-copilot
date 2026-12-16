import assert from 'node:assert/strict'
import test from 'node:test'
import { checkWebHeader } from '../scripts/ui-check/web-header.mjs'

const box = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })
const button = (...args) => ({ ...box(...args), hit: true })
const stripAt = top => ({
  strip: box(8, top, 194, 36),
  segments: Array.from({ length: 6 }, (_, i) => button(10 + i * 32, top + 2, 30, 32)),
})
const wide = {
  style: 'glass', header: box(0, 0, 420, 54), ...stripAt(9), close: button(380, 11, 32, 32),
  title: box(215, 11, 150, 32), name: box(215, 11, 150, 17), host: box(215, 29, 150, 14),
}
const narrow = {
  style: 'constructivist', header: box(0, 0, 290, 70), ...stripAt(2), close: button(250, 0, 40, 40),
  title: box(0, 40, 290, 30), name: box(12, 45, 60, 16), host: box(80, 47, 198, 14),
}
const sketch = {
  style: 'sketch', header: box(0, 0, 256, 84), ...stripAt(42), close: button(220, 6, 30, 32),
  title: box(8, 2, 200, 40), name: box(40, 12, 60, 20), host: box(108, 16, 95, 16),
}

test('宽栏标题在分段右侧，站名在主机名上方，两行均不可越界', () => {
  checkWebHeader(wide)
  for (const key of ['name', 'host']) {
    assert.throws(() => checkWebHeader({ ...wide, [key]: box(201, wide[key].top, 150, 14) }), /文字越界/)
  }
  assert.throws(() => checkWebHeader({ ...wide, title: box(200, 11, 165, 32) }), /宽栏/)
  assert.throws(() => checkWebHeader({ ...wide, host: wide.name }), /上方/)
})

test('窄栏两段文字并排，铅笔草稿的图标在下，其他风格的图标在上', () => {
  checkWebHeader(sketch)
  for (const style of ['glass', 'crystal', 'warm', 'constructivist']) checkWebHeader({ ...narrow, style })
  assert.throws(() => checkWebHeader({ ...narrow, host: narrow.name }), /并排/)
  assert.throws(() => checkWebHeader({ ...narrow, style: 'sketch' }), /贴纸/)
  assert.throws(() => checkWebHeader({ ...sketch, ...stripAt(40) }), /贴纸/)
  assert.throws(() => checkWebHeader({ ...narrow, ...stripAt(6) }), /标题应在分段/)
})

test('拒绝关闭按钮越界 5px、相邻分段重叠、按钮过小或点击被遮挡', () => {
  for (const close of [button(231, 6, 30, 32), button(220, 6, 29, 32), { ...sketch.close, hit: false }]) {
    assert.throws(() => checkWebHeader({ ...sketch, close }), /关闭越界/)
  }
  for (const [change, error] of [[box(71, 44, 30, 32), /分段重叠/], [{ hit: false }, /分段中心不可点击/], [box(74, 44, 24, 25), /分段过小/]]) {
    const segments = sketch.segments.with(2, { ...sketch.segments[2], ...change })
    assert.throws(() => checkWebHeader({ ...sketch, segments }), error)
  }
})

test('末格贴齐工具条右边时可用，区分小数像素越界和中心被遮挡', () => {
  const last = button(sketch.strip.right - 30, 44, 30, 32)
  const check = change => checkWebHeader({ ...sketch, segments: sketch.segments.with(5, { ...last, ...change }) })
  check({})
  assert.throws(() => check({ width: 30.3, right: last.right + .3 }), /分段越界 5/)
  assert.throws(() => check({ hit: false }), /分段中心不可点击 5/)
})

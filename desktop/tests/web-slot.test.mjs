import test from 'node:test'
import assert from 'node:assert/strict'
import { peekBounds } from '../src/reader/peek-session.ts'
import { tooltipPlace } from '../src/ui/tooltip.ts'
import { bottomHintPlace } from '../src/ui/web-slot.ts'

const view = { innerWidth: 1200, innerHeight: 800 }
const right = { left: 800, right: 1192, top: 120, bottom: 790, viewWidth: view.innerWidth }
const anchor = { left: 770, width: 20, top: 300, bottom: 320 }
const tip = { width: 140, height: 32 }

test('顶栏气泡在槽上方仍居中，只有气泡伸进槽才避让', () => {
  const button = { left: 980, width: 40, top: 40, bottom: 80 }
  assert.deepEqual(tooltipPlace(button, tip, view, undefined, right),
    { left: 930, top: 88, placement: 'below', maxWidth: undefined })
  assert.equal(tooltipPlace(button, tip, view, undefined, { ...right, top: 119 }).left, 652)
  const low = { ...button, top: 750, bottom: 790 }
  assert.deepEqual(tooltipPlace(low, tip, view, undefined, { ...right, bottom: 710 }),
    { left: 930, top: 710, placement: 'above', maxWidth: undefined })
})

test('右槽外的气泡先左移再限宽，助手图标仍按栏宽定位', () => {
  assert.deepEqual(tooltipPlace(anchor, tip, view, undefined, right), { left: 652, top: 328, placement: 'below', maxWidth: undefined })
  const narrow = { ...right, left: 210 }
  assert.deepEqual(tooltipPlace({ ...anchor, left: 180 }, { ...tip, width: 300 }, view, undefined, narrow),
    { left: 8, top: 328, placement: 'below', maxWidth: 194 })
  const pane = { left: 792, width: 408 }
  assert.equal(tooltipPlace({ ...anchor, left: 800, width: 24 }, tip, view, pane, right).left, 800)
})

test('预览连同标题栏相交才避让，最窄收至 280px，放不下时照旧', () => {
  assert.deepEqual(peekBounds(anchor, view, { ...right, top: 598 }), peekBounds(anchor, view, null))
  assert.equal(peekBounds(anchor, view, { ...right, top: 597 }).left, 372)
  assert.deepEqual(peekBounds(anchor, view, right), { left: 372, top: 326, width: 420, height: 240 })
  const link = { ...anchor, left: 256 }
  assert.equal(peekBounds(link, view, { ...right, left: 296 }).width, 280)
  assert.deepEqual(peekBounds(link, view, { ...right, left: 295 }), peekBounds(link, view, null))
})

test('底部提示在窗口正中碰到槽时才移到较宽一侧', () => {
  const hint = { offsetTop: 746, offsetHeight: 34, offsetWidth: 240 }
  const wide = { ...right, left: 680 }
  assert.equal(bottomHintPlace(right, hint), undefined)
  assert.equal(bottomHintPlace({ ...wide, bottom: 746 }, hint), undefined)
  assert.equal(bottomHintPlace({ ...wide, bottom: 747 }, hint).left, '340px')
  assert.equal(bottomHintPlace({ ...right, left: 8, right: 520 }, hint).left, '860px')
})

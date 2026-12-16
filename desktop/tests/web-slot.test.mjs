import test from 'node:test'
import assert from 'node:assert/strict'
import { peekBounds } from '../src/reader/peek-session.ts'
import { tooltipPlace } from '../src/ui/tooltip.ts'
import { bottomHintPlace } from '../src/ui/web-slot.ts'

const view = { innerWidth: 1200, innerHeight: 800 }
const right = { left: 800, right: 1192, viewWidth: view.innerWidth }
const anchor = { left: 770, width: 20, top: 300, bottom: 320 }

test('右槽外的气泡先左移再限宽，助手图标仍按栏宽定位', () => {
  assert.deepEqual(tooltipPlace(anchor, 140, 1200, undefined, right), { left: 652, maxWidth: undefined })
  const narrow = { ...right, left: 210 }
  assert.deepEqual(tooltipPlace({ left: 180, width: 20 }, 300, 1200, undefined, narrow), { left: 8, maxWidth: 194 })
  const pane = { left: 792, width: 408 }
  assert.equal(tooltipPlace({ left: 800, width: 24 }, 140, 1200, pane, right).left, 800)
})

test('预览在右槽外最窄收至 280px，放不下时照旧，底部提示居中', () => {
  assert.deepEqual(peekBounds(anchor, view, right), { left: 372, top: 326, width: 420, height: 240 })
  const link = { ...anchor, left: 256 }
  assert.equal(peekBounds(link, view, { ...right, left: 296 }).width, 280)
  assert.deepEqual(peekBounds(link, view, { ...right, left: 295 }), peekBounds(link, view, null))
  assert.equal(bottomHintPlace(right).left, '400px')
  assert.equal(bottomHintPlace({ left: 8, right: 400, viewWidth: 1200 }).left, '800px')
  assert.equal(bottomHintPlace(null), undefined)
})

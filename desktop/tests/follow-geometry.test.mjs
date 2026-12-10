import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pointAt, relOf, scaleOf, toLayer, toScreen } from '../src/reader/follow-geometry.ts'

const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}：${a} ≠ ${b}`)
const same = (a, b, what) => { close(a.left, b.left, `${what}（横）`); close(a.top, b.top, `${what}（纵）`) }
// 滚动层：外框在屏幕上 (240, 104)，1px 边框，已经往右滚了 30、往下滚了 500。
const layer = { left: 240, top: 104, clientLeft: 1, clientTop: 1, scrollLeft: 30, scrollTop: 500 }

test('屏幕坐标和滚动层里的坐标互转：来回一趟回到原处', () => {
  const screen = { left: 612.5, top: 388.25 }
  const inside = toLayer(screen, layer)
  assert.deepEqual(inside, { left: 612.5 - 240 - 1 + 30, top: 388.25 - 104 - 1 + 500 })
  same(toScreen(inside, layer), screen, '转回屏幕')
})

test('书页滚动时，卡片在滚动层里的坐标不用变（浏览器带着它走）', () => {
  const rel = { x: .3, y: .2 }, unit = { x: 720, y: 960 }
  const at = scrollTop => {
    const now = { ...layer, scrollTop }
    // 那一页的左上角在滚动层里固定在 (60, 1200)，屏幕上的位置随滚动变。
    const anchor = toScreen({ left: 60, top: 1200 }, now)
    return toLayer(pointAt(rel, anchor, unit), now)
  }
  same(at(500), at(733), '滚了 233px 之后')
  same(at(500), { left: 60 + .3 * 720, top: 1200 + .2 * 960 }, '就是那一页左上角加上比例乘页的宽高')
})

test('相对锚的位置：记下再摆回去是同一个点；页变大后还在同一个比例处，卡片按页宽放大', () => {
  const anchor = { left: 300, top: 150 }, unit = { x: 720, y: 960 }, point = { left: 516, top: 342 }
  const rel = relOf(point, anchor, unit)
  close(rel.x, .3, '横向比例'); close(rel.y, .2, '纵向比例')
  same(pointAt(rel, anchor, unit), point, '摆回去')
  // 缩放到 200%：那一页挪到别处、宽高翻倍。
  const bigger = pointAt(rel, { left: 120, top: 40 }, { x: 1440, y: 1920 })
  same(bigger, { left: 120 + 432, top: 40 + 384 }, '放大后的位置')
  assert.equal(scaleOf(1440, 720), 2)
  assert.equal(scaleOf(576, 720), .8)
})

test('Markdown：位置记成离那一块几个字远，字变大时距离同比例变大', () => {
  const block = { left: 400, top: 300 }, em = { x: 17, y: 17 }
  const rel = relOf({ left: 502, top: 331 }, block, em)
  close(rel.x, 6, '横向 6 个字'); close(rel.y, 31 / 17, '纵向')
  // 字号 17 → 22，那一块因为重新换行挪到了 (400, 380)。
  same(pointAt(rel, { left: 400, top: 380 }, { x: 22, y: 22 }), { left: 400 + 6 * 22, top: 380 + 31 / 17 * 22 }, '字变大后')
  close(scaleOf(22, 17), 22 / 17, '卡片的倍数')
})

test('切到屏幕上再切回书页：两下都不跳', () => {
  const anchor = toLayer({ left: 300, top: 150 }, layer), unit = { x: 720, y: 960 }, rel = { x: .41, y: .07 }
  const inside = pointAt(rel, anchor, unit)
  // 切到屏幕上：停在它眼下所在的屏幕位置。
  const screen = toScreen(inside, layer)
  // 切回书页：按这个屏幕位置重新记，得到的还是原来的比例，摆出来还是原来的地方。
  const again = relOf(toLayer(screen, layer), anchor, unit)
  close(again.x, rel.x, '横向比例'); close(again.y, rel.y, '纵向比例')
  same(pointAt(again, anchor, unit), inside, '摆回去')
})

test('滚动层自己被放大着（栏目开合的弹性动画）：量到的屏幕坐标除回去，算出的位置和平时一样', () => {
  const calm = { ...layer }, inside = { left: 276, top: 1392 }
  // 动画中：滚动层以外框左上角为原点放大到 1.36 倍，里面每个点在屏幕上离原点的距离都乘了 1.36。
  const zoom = 1.36, springing = { ...layer, zoom }
  const seen = toScreen(inside, calm), scaled = { left: layer.left + (seen.left - layer.left) * zoom, top: layer.top + (seen.top - layer.top) * zoom }
  same(toScreen(inside, springing), scaled, '动画中它在屏幕上的位置')
  same(toLayer(scaled, springing), inside, '按动画中量到的屏幕位置算回滚动层里')
})

test('没记过大小（base）的卡片不放大', () => {
  assert.equal(scaleOf(720, undefined), 1)
  assert.equal(scaleOf(720, 0), 1)
  assert.equal(scaleOf(0, 720), 1)
})

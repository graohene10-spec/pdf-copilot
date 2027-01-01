import test from 'node:test'
import assert from 'node:assert/strict'
import { createRenderer } from 'vue'
import { bindWebviewLayout, physicalBox, webSlot } from '../src/ui/webview-layout.ts'
import { hold, intersects, watchHolds } from '../src/ui/webview-occlusion.ts'
import { rectangleSelector } from '../src/reader/selection.mjs'
import { usePanelMotion } from '../src/reader/panel-motion.ts'

const rect = (left, top, right, bottom) => ({ left, top, right, bottom })

test('物理边界分别取整，缩放后共边不留缝，不显示不足一个像素的槽', () => {
  const a = physicalBox(rect(10.5, 20.5, 31.1, 41.1), 1.25, 10, 20)
  const b = physicalBox(rect(31.1, 20.5, 50, 41.1), 1.25, 10, 20)
  assert.deepEqual(a, { x: 1, y: 1, width: 25, height: 25 })
  assert.equal(a.x + a.width, b.x)
  assert.equal(b.x + b.width, 50)
  assert.equal(physicalBox(rect(0, 0, 0.2, 1), 1.5), null)
  assert.equal(physicalBox(rect(0, 8, 10, 4), 2), null)
  assert.equal(intersects(rect(0, 0, 10, 10), rect(10, 2, 12, 4)), false)
  assert.equal(intersects(rect(0, 0, 10, 10), rect(9, 2, 9, 4)), false)
})

test('挂载前的手势、重复释放和反序结束只在首尾通知，解除订阅后不回调', () => {
  const states = []
  const first = hold()
  const stop = watchHolds(value => states.push(value))
  const second = hold(), third = hold()
  second(); first(); first()
  const beforeLast = [...states]
  third()
  stop()
  hold()()
  assert.deepEqual(beforeLast, [true])
  assert.deepEqual(states, [true, false])
})

function globals(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const previous = globalThis[key]
    globalThis[key] = value
    t.after(() => { if (previous === undefined) delete globalThis[key]; else globalThis[key] = previous })
  }
}

function layout(t) {
  let frame, mutate, scaleQuery
  const observers = new Set()
  class Observer {
    constructor(callback) { this.callback = callback }
    observe() { observers.add(this) }
    unobserve() {}
    disconnect() { observers.delete(this) }
  }
  class Box extends EventTarget {
    constructor(bounds, parentElement = null) { super(); Object.assign(this, { bounds, parentElement, isConnected: true }) }
    getBoundingClientRect() { return this.bounds }
    getAnimations() { return this.animations || [] }
    checkVisibility() { return !this.hidden }
    matches(selector) { return selector.split(',').includes(this.selector) }
    closest(selector) { return selector === '.ai-panel' ? panel : null }
  }
  const body = new Box(rect(0, 0, 800, 600))
  body.querySelectorAll = () => []
  const panel = new Box(rect(50, 30, 840, 700), body)
  const grip = new Box(rect(40, 40, 60, 680))
  grip.dataset = { edge: 'left' }
  panel.querySelector = () => grip
  const host = new Box(rect(30, 60, 810, 720), panel)
  const viewport = Object.assign(new EventTarget(), { offsetLeft: 10, offsetTop: 20, width: 740, height: 550, scale: 1 })
  const win = Object.assign(new EventTarget(), { visualViewport: viewport, devicePixelRatio: 1.5, innerWidth: 800, innerHeight: 600,
    matchMedia: () => scaleQuery = new EventTarget() })
  const changes = []
  let dispose
  t.after(() => dispose?.())
  globals(t, {
    window: win, document: Object.assign(new EventTarget(), { body }), Element: Box, HTMLElement: Box, ResizeObserver: Observer,
    MutationObserver: class extends Observer { constructor(fn) { super(fn); mutate = fn } },
    requestAnimationFrame(fn) { assert.equal(frame, undefined); frame = fn; return 1 },
    cancelAnimationFrame() { frame = undefined },
    getComputedStyle: element => ({
      overflowX: 'hidden', overflowY: 'hidden', borderTopWidth: '1px', borderBottomWidth: '1px',
      borderLeftWidth: '1px', borderRightWidth: '1px', ...element.style,
    }),
  })
  const next = () => { const run = frame; frame = undefined; run() }
  assert.equal(observers.size, 0)
  dispose = bindWebviewLayout(host, box => changes.push(box))
  next()
  return { Box, host, grip, win, viewport, observers, changes, mutate, next,
    get frame() { return frame }, get scaleQuery() { return scaleQuery },
    dispose() { dispose(); dispose = undefined },
  }
}

test('裁剪边框、视口、祖先和分隔条，浮层移动、退场、取消与卸载按帧合并', t => {
  const state = layout(t)
  const { Box, grip, win, viewport, observers, changes, mutate, next } = state
  assert.deepEqual(webSlot.value, { left: 51, right: 750, top: 61, bottom: 570, viewWidth: 800 })
  assert.deepEqual(changes, [{ x: 75, y: 62, width: 1035, height: 763 }])

  const peek = new Box(rect(50, 70, 100, 120)), menu = new Box(rect(100, 80, 120, 100))
  peek.selector = '.page-peek'; menu.selector = '.context-menu'
  const toast = new Box(menu.bounds), tooltip = new Box(menu.bounds)
  toast.selector = '.toast-message'; tooltip.selector = '.glass-tooltip'
  mutate([{ addedNodes: [peek, menu, toast, tooltip] }]); next()
  assert.deepEqual(changes.at(-1).cutouts, [[0, 13, 60, 88], [60, 28, 90, 58]])
  peek.parentElement = new Box(rect(0, 0, 60, 200))
  menu.isConnected = false
  mutate([{ addedNodes: [] }]); next()
  assert.deepEqual(changes.at(-1), changes[0])
  peek.parentElement = null
  mutate([{ addedNodes: [] }]); next()
  assert.deepEqual(changes.at(-1).cutouts, [[0, 13, 60, 88]])
  peek.animations = [{ playState: 'running' }]
  mutate([{ addedNodes: [] }]); next()
  assert.equal(changes.length, 4)
  peek.bounds = rect(30, 40, 60, 100)
  peek.animations = []
  next()
  assert.deepEqual(changes.at(-1), changes[0])

  // 调宽结束同一帧又开始拖动，不允许过期帧把网页重新显示。
  const release = hold()
  assert.equal(changes.at(-1), null)
  release()
  const again = hold()
  next()
  assert.equal(changes.length, 6)
  again()
  grip.dataset.edge = 'right'; grip.bounds = rect(700, 40, 720, 680)
  win.devicePixelRatio = 2
  const oldQuery = state.scaleQuery
  oldQuery.dispatchEvent(new Event('change'))
  assert.notEqual(state.scaleQuery, oldQuery)
  viewport.dispatchEvent(new Event('resize'))
  next()
  // 把手换边，刚好贴在原边界的预览重新挡住了槽。
  assert.deepEqual(changes.at(-1).cutouts, [[0, 0, 18, 78]])
  peek.hidden = true
  mutate([{ attributeName: 'hidden', target: peek, addedNodes: [] }]); next()
  assert.deepEqual(changes.at(-1), { x: 82, y: 82, width: 1298, height: 1018 })
  win.dispatchEvent(new Event('scroll'))
  state.dispose()
  assert.equal(webSlot.value, null)
  assert.equal(changes.at(-1), null)
  assert.equal(observers.size, 0)
  win.dispatchEvent(new Event('resize'))
  hold()()
  assert.equal(state.frame, undefined)
})

test('角落卡片按原位避让，菜单不改位置，拖动时跟随，空间不足只隐藏小教程', t => {
  const { Box, host, win, changes, mutate, next, dispose } = layout(t)
  function card(selector, width, height, inset) {
    const el = new Box()
    el.selector = selector
    el.matches = query => query.split(',').some(s => s === selector || (s === '.tour.mini' && selector === '.tour'))
    el.style = { width: width + 'px', height: height + 'px', bottom: inset + 'px',
      getPropertyValue(key) { return this[key] || '' }, setProperty(key, value) { this[key] = value } }
    el.toggleAttribute = (key, value) => { if (key === 'data-web-hidden') el.hidden = value }
    el.getBoundingClientRect = () => {
      const right = win.innerWidth - parseFloat(el.style['--web-right'] || inset)
      return rect(right - width, 600 - inset - height, right, 600 - inset)
    }
    return el
  }
  const mini = card('.tour', 248, 155, 18), update = card('.update-card', 360, 220, 20)
  const positions = () => [mini.getBoundingClientRect().right, mini.hidden, update.getBoundingClientRect().right]
  function resize(left, right = 750, bottom = 570) {
    host.bounds = rect(left - 1, 60, right + 1, bottom + 1)
    win.dispatchEvent(new Event('resize')); next()
  }
  resize(380)
  mutate([{ addedNodes: [mini, update] }]); next()
  assert.deepEqual(positions(), [368, false, 368])
  assert.ok(changes.at(-1))
  const menu = new Box(rect(400, 80, 500, 160))
  menu.selector = '.context-menu'
  mutate([{ addedNodes: [menu] }]); next()
  assert.deepEqual(changes.at(-1).cutouts, [[30, 28, 180, 148]])
  assert.deepEqual(positions(), [368, false, 368])
  menu.isConnected = false
  mutate([{ addedNodes: [] }]); next()
  assert.ok(changes.at(-1))

  const release = hold()
  resize(268)
  assert.deepEqual(positions(), [256, false, 780])
  release(); next()
  assert.equal(changes.at(-1).cutouts.length, 1) // 更新卡原位显示，只有重叠区域让位。
  update.isConnected = false
  mutate([{ addedNodes: [] }]); next()
  resize(267)
  assert.equal(mini.hidden, true)
  assert.ok(changes.at(-1))
  resize(60, 350)
  assert.deepEqual(positions(), [782, false, 780])
  resize(400, 750, 427)
  assert.equal(mini.getBoundingClientRect().right, 782)
  resize(400)
  assert.equal(webSlot.value.bottom, 570)
  assert.equal(mini.getBoundingClientRect().right, 388)
  dispose()
  assert.equal(mini.getBoundingClientRect().right, 782)
})

test('跨栏书签框选只露出框线，移动和取消均不隐藏网页', t => {
  const { Box, changes, mutate, next } = layout(t)
  const band = new Box(rect(20, 70, 160, 210))
  band.selector = '.mark-band'
  mutate([{ addedNodes: [band] }]); next()
  assert.deepEqual(changes.at(-1).cutouts, [[0, 13, 150, 16], [0, 220, 150, 223], [147, 13, 150, 223]])
  band.bounds = rect(20, 70, 830, 210)
  mutate([{ addedNodes: [] }]); next()
  assert.equal(changes.at(-1).cutouts.length, 2)
  band.isConnected = false
  mutate([{ addedNodes: [] }]); next()
  assert.deepEqual(changes.at(-1), changes[0])
  assert.ok(changes.every(Boolean))
})

test('右划与工具框选只捕获指针，不隐藏网页，取消、越界、清除及销毁都不交付', t => {
  globals(t, { document: new EventTarget() })
  const surface = new EventTarget()
  surface.ownerDocument = { elementFromPoint: x => x < 180 ? surface : null }
  surface.contains = node => node === surface
  let captured = false
  const classes = new Set()
  surface.classList = { add: key => classes.add(key), remove: key => classes.delete(key), toggle() {} }
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 })
  surface.setPointerCapture = () => { captured = true }
  surface.hasPointerCapture = () => captured
  surface.releasePointerCapture = () => { captured = false }
  const gestures = []
  const overlay = { style: {} }
  const selector = rectangleSelector(surface, overlay, (_, source) => gestures.push(['end', source]), source => gestures.push(['start', source]))
  const pointer = (type, x = 0, button = 2) => {
    if (type === 'pointerdown') document.dispatchEvent(new Event(type))
    surface.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: x, button, pointerId: 1 }))
  }
  const menuAllowed = () => document.dispatchEvent(Object.assign(new Event('contextmenu', { cancelable: true }), { button: 2 }))
  const states = []
  t.after(watchHolds(value => states.push(value)))
  selector.setSecondary(true)
  pointer('pointerdown'); pointer('pointermove', 4); pointer('pointerup')
  assert.equal(menuAllowed(), true)
  assert.deepEqual(states, [false])
  assert.deepEqual(gestures, [])
  for (const end of ['pointercancel', 'lostpointercapture', 'Escape']) {
    pointer('pointerdown'); pointer('pointermove', 5)
    assert.deepEqual(states, [false])
    assert.equal(captured, true)
    assert.equal(overlay.hidden, false)
    if (end === 'Escape') assert.equal(selector.cancelDrag(), true)
    else pointer(end)
    assert.equal(classes.has('capture-drag'), false)
    assert.equal(overlay.hidden, true)
    assert.equal(captured, false)
    pointer('pointerup', 25)
    if (end === 'Escape') assert.equal(menuAllowed(), false)
  }
  selector.setActive(true)
  assert.deepEqual(gestures, Array(3).fill(['start', 'right']))
  gestures.length = 0
  pointer('pointerdown'); pointer('pointermove', 5); pointer('pointerup', 20)
  pointer('pointerdown'); pointer('pointerup')
  assert.equal(menuAllowed(), true)
  pointer('pointerdown', 0, 0); pointer('pointerup', 20, 0)
  assert.deepEqual(gestures, [['start', 'right'], ['end', 'right'], ['start', 'tool'], ['end', 'tool']])
  for (const button of [2, 0]) {
    for (const end of [2, 190, 220]) {
      gestures.length = 0
      pointer('pointerdown', 0, button); pointer('pointermove', 50, button); pointer('pointerup', end, button)
      assert.deepEqual(gestures, [['start', button ? 'right' : 'tool']])
      assert.equal(overlay.hidden, true)
      assert.equal(captured, false)
    }
  }
  for (const end of [selector.clear, selector.dispose]) {
    pointer('pointerdown', 0, 0)
    assert.equal(captured, true)
    end()
    assert.deepEqual(states, [false])
    assert.equal(captured, false)
  }
})

test('开合取消后旧弹簧回调不能提前解除新一轮让位，卸载时释放附属栏', async t => {
  globals(t, { document: { documentElement: { dataset: {} } }, window: { matchMedia: () => ({ matches: false }) }, HTMLElement: class {} })
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {} })
  let motion
  const app = renderer.createApp({ setup() {
    motion = usePanelMotion({ visibleReaders: () => [], hasPanelFit: () => false })
    return () => null
  } })
  app.mount({})
  const states = []
  t.after(watchHolds(value => states.push(value)))
  const spring = Promise.withResolvers()
  const panel = { getAnimations: () => [{ transitionProperty: 'width', playState: 'running', finished: spring.promise }] }
  motion.paneResizeStart(panel, true)
  motion.paneResizeEnd(panel)
  motion.paneResizeEnd(panel, true)
  motion.paneResizeStart(panel, false)
  panel.getAnimations = () => []
  spring.reject()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(states, [false, true, false, true])
  motion.animateSide('other', 300)
  motion.paneResizeEnd(panel)
  assert.equal(states.at(-1), true)
  app.unmount()
  assert.equal(states.at(-1), false)
})

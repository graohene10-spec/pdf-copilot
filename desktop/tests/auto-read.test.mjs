import test from 'node:test'
import assert from 'node:assert/strict'
import { play, readOptions } from '../src/reader/auto-read.ts'
import { normalizePreferences, shortcutLabel } from '../src/settings/model.ts'

test('新快捷键保留旧版已占用 Alt+S 的用户绑定', () => {
  const migrated = normalizePreferences({ version: 4, shortcuts: { search: 'Alt+KeyS', outline: 'Alt+KeyQ' } })
  assert.equal(migrated.shortcuts.search, 'Alt+KeyS')
  assert.equal(migrated.shortcuts.outline, 'Alt+KeyQ')
  assert.equal(migrated.shortcuts.autoRead, '')
  assert.equal(shortcutLabel(normalizePreferences({}).shortcuts.autoRead), 'Alt + S')
})

test('阅读和放映分别记住模式，异常设置不能产生零延迟翻页', () => {
  assert.deepEqual(readOptions(null), { reading: 'slide', presenting: 'page', speed: 30, interval: 10, stopOnScroll: true, used: false })
  const stored = readOptions({ reading: 'page', presenting: 'slide', speed: NaN, interval: -1, stopOnScroll: false, used: true })
  assert.deepEqual(readOptions(JSON.parse(JSON.stringify(stored))), {
    reading: 'page', presenting: 'slide', speed: 30, interval: 1, stopOnScroll: false, used: true,
  })
})

function player(t, mode, advance = () => {}) {
  const frames = new Map(), timers = new Map()
  let id = 0
  globalThis.document = new EventTarget()
  globalThis.window = Object.assign(new EventTarget(), {
    setTimeout(fn) { timers.set(++id, fn); return id },
    clearTimeout(key) { timers.delete(key) },
  })
  globalThis.requestAnimationFrame = fn => { frames.set(++id, fn); return id }
  globalThis.cancelAnimationFrame = key => frames.delete(key)
  t.after(() => {
    for (const key of ['window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame']) delete globalThis[key]
  })
  const view = Object.assign(new EventTarget(), {
    dataset: {}, clientHeight: 480, scrollHeight: 1000, isConnected: true, scrollTop: 0, closest() {},
  })
  const run = play({ view, advance, prepare() {} }, mode, readOptions({ speed: 5 }), () => run.stop())
  run.pause(false)
  const pump = (time) => {
    for (const [key, fn] of [...frames]) { frames.delete(key); fn(time) }
  }
  return { run, timers, frames, pump, view }
}

test('低速小数像素累计，隐藏再恢复不追帧，结束时取消所有回调和放映吸附覆盖', t => {
  const { view, frames, run, pump } = player(t, 'slide')
  for (let now = 100; now <= 1100; now += 20) pump(now)
  assert.equal(view.scrollTop, 5)
  document.hidden = true; document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(frames.size, 0)
  document.hidden = false; document.dispatchEvent(new Event('visibilitychange'))
  pump(999999)
  assert.equal(view.scrollTop, 5)
  run.pause(true); assert.equal(frames.size, 0)
  run.pause(false); assert.equal(frames.size, 1)
  view.dispatchEvent(new Event('wheel'))
  assert.equal(frames.size, 0)
  assert(!('autoSlide' in view.dataset))
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(frames.size, 0)
})

test('正在翻页时不并发排队，切走后迟到的渲染结果不会重启', async t => {
  const gate = Promise.withResolvers()
  const { timers, run } = player(t, 'page', () => gate.promise)
  const [key, invoke] = [...timers][0]
  timers.delete(key)
  const pending = invoke()
  run.pause(true); run.pause(false)
  assert.equal(timers.size, 0)
  run.stop()
  gate.resolve()
  await pending
  assert.equal(timers.size, 0)
})

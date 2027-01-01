import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { ReaderPort } from './contract'

export type ReadTarget = {
  view: HTMLElement
  prepare(): void
  advance(): void | Promise<void>
  last?(): boolean
}
export type ReadMode = 'slide' | 'page'
export type ReadOptions = {
  reading: ReadMode
  presenting: ReadMode
  speed: number
  interval: number
  stopOnScroll: boolean
  used: boolean
}
const KEY = 'kaizhi.autoRead.v1'
export const limits = { speed: [5, 200], interval: [1, 120] } as const

export function readOptions(input?: Partial<ReadOptions> | null): ReadOptions {
  function number(key: keyof typeof limits, fallback: number) {
    const value = input?.[key], [min, max] = limits[key]
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback
  }
  return {
    reading: input?.reading === 'page' ? 'page' : 'slide',
    presenting: input?.presenting === 'slide' ? 'slide' : 'page',
    speed: number('speed', 30), interval: number('interval', 10),
    stopOnScroll: input?.stopOnScroll !== false, used: input?.used === true,
  }
}

function load() {
  try { return readOptions(JSON.parse(localStorage.getItem(KEY) || 'null')) }
  catch { return readOptions() }
}

// 逐页只排一次计时，等上一次跳转完成再排下一次。滑动使用时间差，保留浏览器取整掉的小数像素。
export function play(target: ReadTarget, mode: ReadMode, options: ReadOptions, end: () => void) {
  const { view } = target
  const controller = new AbortController()
  const { signal } = controller
  const events = { passive: true, signal }
  const slide = mode === 'slide'
  let frame = 0, timer = 0, rest = 0, last = 0, milliPixels = 0
  let paused = false, dragging = false, advancing = false
  const blocked = () => signal.aborted || document.hidden || paused || dragging || !!rest
  const finished = () => !view.isConnected || !view.clientHeight || (slide || !target.last
    ? view.scrollTop + view.clientHeight >= view.scrollHeight - 1
    : target.last())

  function tick(now: number) {
    if (blocked()) return
    if (last) milliPixels += Math.min(100, now - last) * options.speed
    last = now
    if (milliPixels >= 1000) {
      if (finished()) return end()
      const top = view.scrollTop
      view.scrollTop = top + Math.floor(milliPixels / 1000)
      milliPixels -= (view.scrollTop - top) * 1000
    }
    frame = requestAnimationFrame(tick)
  }
  async function advance() {
    if (blocked()) return
    if (finished()) return end()
    advancing = true
    try { await target.advance() }
    catch { if (!signal.aborted) end() }
    finally { advancing = false }
    schedule()
  }
  function schedule() {
    cancelAnimationFrame(frame)
    window.clearTimeout(timer)
    last = milliPixels = 0
    if (blocked() || advancing) return
    if (finished()) return end()
    if (slide) frame = requestAnimationFrame(tick)
    else timer = window.setTimeout(advance, options.interval * 1000)
  }
  function manual() {
    if (options.stopOnScroll) return end()
    window.clearTimeout(rest)
    rest = window.setTimeout(() => { rest = 0; schedule() }, 900)
    schedule()
  }
  function key(event: KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return
    if (event.target instanceof Element) {
      if (event.target.closest('input,textarea,select,[contenteditable=true],[role=dialog],.ai-panel')) return
      if (event.key === ' ' && event.target.closest('button,a,[role=button]')) return
    }
    if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) manual()
  }

  target.prepare()
  if (slide) view.dataset.autoSlide = ''
  document.addEventListener('visibilitychange', schedule, events)
  document.addEventListener('keydown', key, { ...events, capture: true })
  view.addEventListener('wheel', manual, events)
  view.closest('.reader-pane')?.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('.reader-page-control button, .present-rail .rail-item')) manual()
  }, events)
  view.addEventListener('pointerdown', () => { dragging = true; schedule() }, events)
  const release = () => { if (dragging) { dragging = false; schedule() } }
  window.addEventListener('pointerup', release, { ...events, capture: true })
  window.addEventListener('pointercancel', release, { ...events, capture: true })
  window.addEventListener('blur', release, events)
  view.addEventListener('touchmove', manual, events)
  view.addEventListener('scroll', () => {
    if (dragging) manual()
    else if (!slide && finished()) end()
  }, events)
  return {
    manual,
    pause(value: boolean) { paused = value; schedule() },
    stop() {
      controller.abort()
      window.clearTimeout(rest)
      schedule()
      delete view.dataset.autoSlide
    },
  }
}

export function useAutoRead(reader: Ref<ReaderPort | undefined>, owner: () => string | undefined, presenting: Ref<boolean>, obstructed: () => boolean) {
  const options = ref(load())
  const mode = computed(() => presenting.value ? options.value.presenting : options.value.reading)
  const running = ref(false), menu = ref(false)
  let session: ReturnType<typeof play> | undefined
  function save(change: Partial<ReadOptions>) {
    options.value = readOptions({ ...options.value, ...change })
    try { localStorage.setItem(KEY, JSON.stringify(options.value)) } catch { /* 当前会话继续使用 */ }
  }
  function stop() {
    session?.stop()
    session = undefined
    running.value = false
  }
  function start() {
    const target = reader.value?.autoReadTarget?.()
    if (!target) return
    running.value = true
    session = play(target, mode.value, options.value, stop)
    session.pause(menu.value || obstructed())
    if (running.value && !options.value.used) save({ used: true })
  }
  function toggle() {
    menu.value = false
    if (running.value) stop()
    else if (!obstructed()) start()
  }
  function closeMenu() {
    if (!menu.value) return
    menu.value = false
    if (running.value) { stop(); start() }
  }
  watch([owner, reader, presenting], () => { menu.value = false; stop() }, { flush: 'sync' })
  watch(() => menu.value || obstructed(), value => session?.pause(value))
  onBeforeUnmount(stop)
  return { options, mode, running, menu, save, toggle, closeMenu, manual: () => session?.manual() }
}

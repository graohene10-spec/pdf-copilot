import { nextTick, ref } from 'vue'
import { clampPdfScale } from './layout.mjs'
import { stopGlide } from './glide.mjs'

type PresentHost = {
  readonly active: boolean
  readonly loading: boolean
  readonly pendingPage: boolean
  readonly total: number
  readonly fitMode: boolean
  readonly pinned: number | undefined
  readonly container: HTMLElement | undefined
  readonly viewportHost: HTMLElement | undefined
  readonly viewer: {
    readonly pdf: unknown
    readonly stack: HTMLElement
    readonly currentPage: number
    readonly displayScale: number
    readonly offsets: readonly number[]
    readonly heights: readonly number[]
    getFitScale(width: number): number
    goToPage(number: number): Promise<unknown>
  } | undefined
  typedPage(): Promise<void>
  preparePresent(): void
  emitPresent(on: boolean): void
  enterPresentLayout(): void
  restoreReadingLayout(fit: boolean): void
  measureWidth(): number
  renderZoom(value: number): Promise<void>
  scheduleLayout(): void
  restorePosition(page: number, top: number, pinned: number | undefined): void
}

export function usePdfPresent(host: PresentHost) {
  const presenting = ref(false)
  let beforePresent: { fit: boolean; scale: number } | undefined
  // 进放映时停在哪：一页没翻就退出，回到这个确切位置（页内的比例、横向滚动），当前章节（刚点的那一条）也照旧亮着。
  // moved：进放映排好版以后页码变过（翻过页、跳过页，翻过去又翻回来也算），退出时照旧回到所在页的页顶。
  let presentReturn: { page: number; fraction: number; left: number; pinned?: number; armed: boolean; moved: boolean } | undefined
  let presentAim = 0
  // 放映中先不让浏览器整页吸附（见 holdPresentSnap）。
  const snapHeld = ref(false)
  // 工具条：鼠标靠近屏幕顶边就滑下来，离开工具条就收回。
  const toolsShown = ref(false)
  const readerRoot = ref<HTMLElement>()
  const toolsBar = ref<HTMLElement>()

  // ---- 放映：一屏一页、整页放进屏幕，一次翻一页。还是这个阅读器，划选、框选、标记、搜索、阅读助手照常用。 ----
  // 全屏、收起顶栏和侧栏由外面（App）跟着 present 事件做。
  async function startPresenting() {
    if (presenting.value || !host.active || host.loading || !host.viewer?.pdf) return
    // 页码框里输了数、还没按回车就按 F5：先照回车那样用上它（不合法、超出页数的照回车时的办法），从那一页开始放映。
    // 跳页的前半截（滚过去、记下当前页）是同步做完的，不用等那一页画好。
    if (host.pendingPage) void host.typedPage()
    host.preparePresent()
    const number = host.viewer.currentPage, stack: HTMLElement = host.viewer.stack
    beforePresent = { fit: host.fitMode, scale: host.viewer.displayScale }
    const view = host.container, index = number - 1
    presentReturn = view && host.viewer.offsets?.[index] !== undefined
      ? { page: number, fraction: (view.scrollTop - stack.offsetTop - host.viewer.offsets[index]) / Math.max(1, host.viewer.heights[index]), left: view.scrollLeft, pinned: host.pinned, armed: false, moved: false }
      : undefined
    // 换排版的这一下先把页面藏起来，按新大小排好、画好再淡入，不让它从旧位置飞过去。
    stack.classList.add('relayout')
    presenting.value = true
    snapHeld.value = true
    presentListeners(true)
    host.emitPresent(true)
    try {
      await nextTick()
      if (!presenting.value || !host.active) return
      host.enterPresentLayout()
      const width = host.measureWidth()
      await host.renderZoom(host.viewer.getFitScale(width))
      if (presenting.value && host.active) await host.viewer.goToPage(number)
      if (presentReturn) presentReturn.armed = true
      // 窗口大小没再变时也要放开吸附：排一次版（refreshLayout），一屏高度对上了就放开。
      host.scheduleLayout()
    } finally { requestAnimationFrame(() => stack.classList.remove('relayout')) }
  }
  async function stopPresenting() {
    if (!presenting.value) return
    presentListeners(false)
    const before = beforePresent, stack: HTMLElement | undefined = host.viewer?.stack, back = presentReturn
    beforePresent = undefined; presentAim = 0; presentReturn = undefined
    presenting.value = false
    snapHeld.value = false
    host.emitPresent(false)
    if (!host.viewer?.pdf || !stack) return
    const number = host.viewer.currentPage
    stack.classList.add('relayout')
    try {
      await nextTick()
      host.restoreReadingLayout(before?.fit ?? true)
      if (!host.active) return
      const width = host.measureWidth()
      await host.renderZoom(host.fitMode || !before ? host.viewer.getFitScale(width) : clampPdfScale(before.scale))
      if (host.active && !presenting.value) await host.viewer.goToPage(number)
      // 一页没翻：回到进放映之前的确切位置；刚点过的目录条目照旧亮着（和点目录时一样，记下这个落点，读者滚开才放开）。
      const view = host.container, index = number - 1
      if (back && !back.moved && back.page === number && host.active && !presenting.value && view && host.viewer.offsets?.[index] !== undefined) {
        stopGlide(view)
        view.scrollTop = stack.offsetTop + host.viewer.offsets[index] + back.fraction * host.viewer.heights[index]
        view.scrollLeft = back.left
        host.restorePosition(number, view.scrollTop, back.pinned)
      }
    } finally { requestAnimationFrame(() => stack.classList.remove('relayout')) }
  }
  function pageChanged(value: number) { if (presentReturn?.armed && value !== presentReturn.page) presentReturn.moved = true }
  /** F5：开始或退出放映（由 App 发给当前那个阅读器）。 */
  function togglePresenting() { return presenting.value ? stopPresenting() : startPresenting() }

  // 方向键、空格、Page Up / Down 翻一页，Home / End 到头尾。输入框里打字、按钮上按空格不算。
  function presentKey(event: KeyboardEvent) {
    if (!presenting.value || !host.active || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
    if (event.key === ' ' && target?.closest('button, a, [role="button"]')) return
    const step = ({ ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Home: -Infinity, End: Infinity } as Record<string, number>)[event.key]
    if (!step) return
    event.preventDefault()
    turnPage(step)
  }
  // 滑到那一页（不是跳过去）。滑的途中再按，从已经瞄准的那页接着数。
  function turnPage(step: number) {
    const view = host.container
    if (!presenting.value || !view || !host.viewer?.offsets || !host.total) return
    stopGlide(view)
    const from = presentAim || host.viewer.currentPage
    const to = Math.max(1, Math.min(host.total, step === Infinity ? host.total : step === -Infinity ? 1 : from + step))
    presentAim = to
    view.scrollTo({ top: host.viewer.stack.offsetTop + host.viewer.offsets[to - 1], behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  function presentListeners(on: boolean) {
    const method = on ? 'addEventListener' : 'removeEventListener'
    window[method]('keydown', presentKey as EventListener)
    window[method]('pointermove', presentPointer as EventListener)
    host.viewportHost?.[method]('wheel', presentWheel as EventListener, { passive: false } as AddEventListenerOptions)
    if (!on) toolsShown.value = false
  }
  function presentPointer(event: PointerEvent) {
    const root = readerRoot.value, bar = toolsBar.value
    if (!presenting.value || !root || !bar) return
    toolsShown.value = event.clientY <= root.getBoundingClientRect().top + (toolsShown.value ? bar.offsetHeight + 12 : 14)
  }
  // 滚轮一下翻一页。同一阵滚动（快速连拨、触控板的惯性）只算一下：停一停，或者滚满 0.6 秒，才接着翻。
  let wheelSum = 0, wheelLast = 0, wheelTurned = 0, wheelLocked = false
  function presentWheel(event: WheelEvent) {
    if (!presenting.value || !host.active || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    const now = performance.now(), gap = now - wheelLast
    wheelLast = now
    if (wheelLocked && (gap > 150 || now - wheelTurned > 600)) wheelLocked = false
    if (wheelLocked) return
    if (gap > 200) wheelSum = 0
    const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1
    wheelSum += (Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX) * unit
    if (Math.abs(wheelSum) < 50) return
    turnPage(Math.sign(wheelSum))
    wheelSum = 0; wheelLocked = true; wheelTurned = now
  }
  function resetAim() { presentAim = 0 }
  function listenForScrollEnd() { host.container?.addEventListener('scrollend', resetAim) }
  function stopListeningForScrollEnd() { host.container?.removeEventListener('scrollend', resetAim) }
  function suspend() {
    // 放映中切走：全屏和收起的顶栏先还回去，阅读器自己的排版等切回来再恢复。
    if (presenting.value) { presentListeners(false); host.emitPresent(false) }
    stopListeningForScrollEnd()
  }
  function dispose() {
    presentListeners(false)
    stopListeningForScrollEnd()
  }

  return {
    presenting, snapHeld, toolsShown, readerRoot, toolsBar,
    startPresenting, stopPresenting, togglePresenting, turnPage, pageChanged,
    get previousScale() { return beforePresent && !beforePresent.fit ? beforePresent.scale : null },
    listenForScrollEnd, suspend, dispose,
  }
}

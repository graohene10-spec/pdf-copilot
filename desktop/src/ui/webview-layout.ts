import { shallowRef } from 'vue'
import type { WebSlot } from './web-slot.ts'
import { clipAncestors, inside, observeLayers, visible, watchHolds, type Edges } from './webview-occlusion.ts'

export type Box = { x: number; y: number; width: number; height: number }

// 浮层按槽本身避让。原生页暂时隐藏或为分隔条收窄时，槽仍在原处。
export const webSlot = shallowRef<WebSlot | null>(null)

// 在 CSS 坐标中完成裁剪。分别取整四条边，让相邻区域共用同一个物理像素边界。
export function physicalBox(rect: Edges, scale: number, left = 0, top = 0): Box | null {
  const x = Math.round((rect.left - left) * scale)
  const y = Math.round((rect.top - top) * scale)
  const width = Math.round((rect.right - left) * scale) - x
  const height = Math.round((rect.bottom - top) * scale) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

function slotBounds(host: HTMLElement, view: Edges) {
  const rect = inside(host, getComputedStyle(host))
  clipAncestors(host, rect)
  rect.left = Math.max(rect.left, view.left)
  rect.right = Math.min(rect.right, view.right)
  rect.top = Math.max(rect.top, view.top)
  rect.bottom = Math.min(rect.bottom, view.bottom)
  const slot = { ...rect, viewWidth: window.innerWidth }

  // 热区跨过面板边缘，换位后把手也会换边。
  const grip = host.closest('.ai-panel')?.querySelector<HTMLElement>(':scope > .panel-resizer')
  if (grip && visible(grip)) {
    const edge = grip.getBoundingClientRect()
    if (grip.dataset.edge === 'right') rect.right = Math.min(rect.right, edge.left)
    else rect.left = Math.max(rect.left, edge.right)
  }
  return { rect, slot }
}

// sync(null) 立即让位。恢复统一等到 Vue 提交后的下一帧，只交付最新的物理边界。
export function bindWebviewLayout(host: HTMLElement, sync: (rect: Box | null) => void) {
  const controller = new AbortController()
  const { signal } = controller
  const viewport = window.visualViewport
  let frame = 0, held = false
  let last: Box | null | undefined
  function publish(box: Box | null) {
    if (last === box || (last && box && last.x === box.x && last.y === box.y && last.width === box.width && last.height === box.height)) return
    last = box
    sync(box)
  }
  function schedule() {
    if (!signal.aborted) frame ||= requestAnimationFrame(measure)
  }
  function measure() {
    frame = 0
    if (!visible(host)) {
      webSlot.value = null
      layers.placeCorners(null)
      return publish(null)
    }
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0
    const view = { left, top, right: left + (viewport?.width ?? window.innerWidth), bottom: top + (viewport?.height ?? window.innerHeight) }
    const { rect, slot } = slotBounds(host, view)
    const box = physicalBox(rect, window.devicePixelRatio * (viewport?.scale ?? 1), left, top)
    const lastSlot = webSlot.value
    if (!box) webSlot.value = null
    else if (lastSlot?.left !== slot.left || lastSlot.right !== slot.right || lastSlot.top !== slot.top
      || lastSlot.bottom !== slot.bottom || lastSlot.viewWidth !== slot.viewWidth) webSlot.value = slot
    // 调宽时原生页暂时隐藏，角落卡片仍跟随槽位。摆好卡片再判断遮挡。
    layers.placeCorners(box ? rect : null)
    if (held || host.closest('.view-enter-active, .view-leave-active')) return publish(null)
    const entering = host.closest('.reader-panes')?.querySelector(':scope > .reader-pane.entering')
    if (entering?.getAnimations().some(animation => animation.playState === 'running')) return publish(null)
    publish(box && !layers.occludes(rect) ? box : null)
  }

  const layers = observeLayers(document.body, schedule)
  const resize = new ResizeObserver(schedule)
  for (let node: HTMLElement | null = host; node; node = node.parentElement) resize.observe(node)
  const unwatch = watchHolds(value => {
    held = value
    if (held) publish(null)
    schedule()
  })
  window.addEventListener('resize', schedule, { signal })
  window.addEventListener('scroll', schedule, { capture: true, signal })
  viewport?.addEventListener('resize', schedule, { signal })
  viewport?.addEventListener('scroll', schedule, { signal })
  for (const event of ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel']) {
    document.addEventListener(event, schedule, { capture: true, signal })
  }
  function watchScale() {
    window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
      watchScale()
      schedule()
    }, { once: true, signal })
  }
  watchScale()
  if ('__TAURI_INTERNALS__' in window) {
    void import('@tauri-apps/api/window').then(async api => {
      const off = await api.getCurrentWindow().onScaleChanged(schedule)
      if (signal.aborted) off()
      else signal.addEventListener('abort', off)
    })
  }
  return () => {
    controller.abort()
    cancelAnimationFrame(frame)
    unwatch()
    resize.disconnect()
    webSlot.value = null
    layers.dispose()
    publish(null)
  }
}

import { ref, watch, type Ref } from 'vue'
import { besideSlot, type WebSlot } from '../ui/web-slot.ts'
import { webSlot } from '../ui/webview-layout.ts'
import type { PeekDock } from './peek-follow'

export type PeekBounds = { left: number; top: number; width: number; height: number }
type Viewport = Pick<Window, 'innerWidth' | 'innerHeight'>

/** 左沿对齐链接，优先放在链接下面，放不下时试上面。 */
export function peekBounds(at: Pick<DOMRectReadOnly, 'left' | 'top' | 'bottom'>, viewport: Viewport, slot: WebSlot | null = webSlot.value): PeekBounds {
  // head：标题栏 30 加上下两条边线。
  const head = 32, height = 240, minWidth = 280, margin = 8
  const below = at.bottom + 6, above = at.top - 6 - height - head
  const top = below + height + head <= viewport.innerHeight - 8 || above < 8 ? Math.max(8, Math.min(below, viewport.innerHeight - height - head - 8)) : above
  function fit(area: { left: number; width: number }) {
    const width = Math.min(420, area.width - 2 * margin)
    const left = Math.max(area.left + margin, Math.min(at.left, area.left + area.width - width - margin))
    return { left, top, width, height }
  }
  const original = fit({ left: 0, width: viewport.innerWidth })
  const rect = { left: original.left, right: original.left + original.width, top, bottom: top + head + height }
  const required = minWidth + 2 * margin
  const side = besideSlot(slot, rect, at.left, required)
  return side && side.width >= required ? fit(side) : original
}

/** 停在屏幕上的小窗拖动或窗口缩小时，总留一截标题栏在窗口里。 */
export function insidePeek(left: number, top: number, width: number, viewport: Viewport) {
  return [Math.max(8 - width + 60, Math.min(viewport.innerWidth - 60, left)), Math.max(8, Math.min(viewport.innerHeight - 40, top))] as const
}

type PeekSource = { anchor?: HTMLElement; dock: PeekDock }
type PeekItem<T> = T & PeekSource & PeekBounds & { id: number; pinned: boolean }

/** 每栏一份。阅读器决定链接目标和锚，异步求落点后用 isHovering 核对链接。 */
export function createPeekSession<T extends { spot: unknown }>(go: (spot: T['spot']) => void) {
  const peeks: Ref<PeekItem<T>[]> = ref([])
  // 每个小窗里滚到的位置：重新挂上时原样回去。滚动时不让整个阅读器跟着重排模板。
  const peekScroll = new Map<number, number>()
  const stopScrollWatch = watch(peeks, list => { for (const id of peekScroll.keys()) if (!list.some(item => item.id === id)) peekScroll.delete(id) })

  let peekId = 0, hoverLink: HTMLElement | null = null, inPeek = false
  let hoverTimer: ReturnType<typeof setTimeout> | undefined, hideTimer: ReturnType<typeof setTimeout> | undefined
  function linkOver(link: HTMLElement, open: () => void) {
    clearTimeout(hideTimer)
    if (link === hoverLink) return
    hoverLink = link
    clearTimeout(hoverTimer)
    hoverTimer = setTimeout(open, 300)
  }
  function clearLink() { clearTimeout(hoverTimer); hoverLink = null }
  function clearTimers() { clearTimeout(hoverTimer); clearTimeout(hideTimer) }
  function linkOut(link: Element | null, relatedTarget: EventTarget | null) {
    if (!link || link.contains(relatedTarget as Node)) return
    clearLink()
    hidePeekSoon()
  }
  function isHovering(link: HTMLElement) { return hoverLink === link }
  function showPeek(bounds: PeekBounds, content: T & PeekSource) {
    peeks.value = [...peeks.value.filter(item => item.pinned), { id: ++peekId, ...content, ...bounds, pinned: false }]
  }
  function hidePeekSoon() { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (!inPeek) dropHoverPeek() }, 220) }
  function dropHoverPeek() { if (peeks.value.some(item => !item.pinned)) peeks.value = peeks.value.filter(item => item.pinned) }
  // 收起时保留 hoverLink，鼠标还停在原链接上时不会马上又弹出来。
  function dismissPeek() {
    if (!peeks.value.some(item => !item.pinned)) return false
    clearTimers(); inPeek = false; dropHoverPeek()
    return true
  }
  function peekGo(item: PeekItem<T>) {
    if (!item.pinned) { inPeek = false; dropHoverPeek() }
    go(item.spot)
  }
  function peekPin(item: PeekItem<T>) { item.pinned = true; inPeek = false }
  function peekClose(item: PeekItem<T>) { peeks.value = peeks.value.filter(other => other !== item) }
  function peekEnter() { inPeek = true; clearTimeout(hideTimer) }
  function peekLeave(item: PeekItem<T>) { inPeek = false; if (!item.pinned) hidePeekSoon() }

  function cancelHover() { clearLink(); dropHoverPeek() }
  function scrolledAway() { if (!inPeek) cancelHover() }
  // PDF 挂起只取消待弹出的预览；进入放映或 Markdown 切换视图时两个计时器都清掉。
  function suspendHover() { clearLink(); inPeek = false; dropHoverPeek() }
  function forgetHover() { clearTimers(); hoverLink = null; inPeek = false; dropHoverPeek() }
  function dispose() { clearTimers(); stopScrollWatch() }

  return {
    peeks, peekScroll, linkOver, linkOut, isHovering, showPeek, dismissPeek,
    peekGo, peekPin, peekClose, peekEnter, peekLeave,
    cancelHover, scrolledAway, suspendHover, forgetHover, dispose,
  }
}

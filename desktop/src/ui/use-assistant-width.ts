import { onBeforeUnmount, type Ref } from 'vue'
import type { AiPanel } from '../document/workspace'
import { hold } from './webview-occlusion.ts'

export function initialAssistantWidth(saved: number, viewport: number) {
  return saved >= 300 ? Math.round(Math.min(saved, Math.max(300, viewport * .6))) : Math.min(420, Math.max(320, Math.round(viewport * .27)))
}

export function draggedAssistantWidth(width: number, delta: number, side: number, viewport: number) {
  return Math.round(Math.min(Math.max(300, viewport * .6), Math.max(300, width + delta * side)))
}

// 阅读助手的宽度：拖过就记住，关掉再开、重启以后都按上次的宽度开（存法同翻译栏的宽度）；双击恢复默认时忘掉。
const AI_WIDTH_KEY = 'kaizhi.assistant.width'
function aiWidth() {
  let saved = 0
  try { saved = Number(localStorage.getItem(AI_WIDTH_KEY)) || 0 } catch { /* 读不到就用默认宽度 */ }
  return initialAssistantWidth(saved, window.innerWidth)
}

type WidthHooks = {
  onDragChange: (dragging: boolean) => void
  holdResize: () => void
  releaseResize: (fit: boolean) => void
}

export function useAssistantWidth(aiPanels: Ref<AiPanel[]>, { onDragChange, holdResize, releaseResize }: WidthHooks) {
  const springTimers = new Map<ReturnType<typeof setTimeout>, () => void>()

  // ---- Resizing assistant windows -------------------------------------------
  // 拖动时不经过 Vue：每帧只改这一块面板自己的宽度（多次 pointermove 合成一帧），松手才写回数据。
  // 改数据会让整个 App 的模板重算一遍，拖起来一顿一顿。
  let widthDrag: { key: string; pointer: number; x: number; width: number; side: number; element: HTMLElement | null; next: number; frame: number; release: () => void } | undefined
  function startWidthDrag(event: PointerEvent, key: string) {
    const panel = aiPanels.value.find(item => item.key === key)
    if (!panel || widthDrag) return
    const element = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-panel-key]')
    const bounds = element?.getBoundingClientRect()
    onDragChange(true)
    // The handle on the left edge grows leftwards; on the right edge it grows rightwards.
    const side = (event.currentTarget as HTMLElement).dataset.edge === 'right' ? 1 : -1
    // 侧边对话开着时，窗口宽度里有一截属于侧栏；拖动只改主栏那一部分。
    widthDrag = { key, pointer: event.pointerId, x: event.clientX, width: (bounds?.width || panel.width + (panel.side || 0)) - (panel.side || 0), side, element: element || null, next: panel.width, frame: 0, release: hold() }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    document.addEventListener('lostpointercapture', lostWidthDrag, true)
    document.documentElement.classList.add('resizing-panels')
    // 拖动期间玻璃不做背景模糊（和收放动画一样），每帧重算整片模糊是最贵的。
    document.documentElement.dataset.panelDrag = ''
    // 拖动助手宽度时，PDF 跟着手实时缩放，松手后再按最终宽度重画一次。
    holdResize()
  }
  function moveWidthDrag(event: PointerEvent) {
    if (!widthDrag) return
    const drag = widthDrag, panel = aiPanels.value.find(item => item.key === drag.key)
    if (!panel) return
    drag.next = draggedAssistantWidth(drag.width, event.clientX - drag.x, drag.side, window.innerWidth)
    if (!drag.element) { panel.width = drag.next; return }
    drag.frame ||= requestAnimationFrame(() => {
      drag.frame = 0
      const total = `${drag.next + (panel.side || 0)}px`
      drag.element!.style.width = total; drag.element!.style.setProperty('--panel-width', total)
    })
  }
  // 双击恢复默认宽度：弹簧动画过去，不是一下子跳过去。
  function resetPanelWidth(panel: AiPanel) {
    if (panel.width === 380) return
    const element = document.querySelector<HTMLElement>(`[data-panel-key="${panel.key}"]`)
    if (element && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const release = hold()
      element.classList.add('width-springing')
      holdResize()
      const timer = setTimeout(() => {
        springTimers.delete(timer)
        element.classList.remove('width-springing')
        releaseResize(true)
        release()
      }, 520)
      springTimers.set(timer, release)
    }
    panel.width = 380
    try { localStorage.removeItem(AI_WIDTH_KEY) } catch { /* 忽略 */ }
  }
  function endWidthDrag() {
    if (!widthDrag) return
    const drag = widthDrag, panel = aiPanels.value.find(item => item.key === drag.key)
    cancelAnimationFrame(drag.frame)
    if (panel) panel.width = drag.next
    try { localStorage.setItem(AI_WIDTH_KEY, String(drag.next)) } catch { /* 只在这次有效 */ }
    // 行内宽度留着：它就是最终值，Vue 随后按 panel.width 写的也是同一个数（数没变时 Vue 不会重写，删掉反而会丢宽度）。
    if (drag.element) { const total = `${drag.next + (panel?.side || 0)}px`; drag.element.style.width = total; drag.element.style.setProperty('--panel-width', total) }
    clearDrag()
    onDragChange(false)
    releaseResize(false)
  }
  function lostWidthDrag(event: PointerEvent) {
    if (widthDrag?.pointer === event.pointerId) endWidthDrag()
  }
  function clearDrag() {
    document.removeEventListener('lostpointercapture', lostWidthDrag, true)
    widthDrag?.release()
    widthDrag = undefined
    document.documentElement.classList.remove('resizing-panels')
    delete document.documentElement.dataset.panelDrag
  }

  onBeforeUnmount(() => {
    if (widthDrag) {
      cancelAnimationFrame(widthDrag.frame)
      clearDrag()
    }
    for (const [timer, release] of springTimers) { clearTimeout(timer); release() }
  })

  return { aiWidth, startWidthDrag, moveWidthDrag, endWidthDrag, resetPanelWidth }
}

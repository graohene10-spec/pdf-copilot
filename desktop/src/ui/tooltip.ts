import { besideSlot, type WebSlot } from './web-slot.ts'
import { webSlot } from './webview-layout.ts'

/**
 * One floating glass tooltip for every element with `data-tip`. It appears
 * after the pointer (or keyboard focus) rests on a control, showing its name
 * and, from `data-tip-key`, its current shortcut. While one is visible, moving
 * to a neighbouring control swaps the text at once, as macOS tooltips do.
 * The tooltip never takes pointer events; clicks, typing, scrolling and wheel
 * dismiss it. Document content (PDF pages, Markdown paper) is never targeted.
 */
const SELECTOR = '[data-tip]'
const PAPER = '.pdf-scroll .page-slot, .markdown-paper'
// Our own notes pinned inside the paper are interface, not document content.
const ISLAND = '.explain-note, .explain-card'
const DELAY = 600
// `data-tip-fast`: icon-only actions whose meaning is the label itself.
const FAST = 180
const WARM = 450
const GAP = 8
const MARGIN = 8
// 助手栏里的控件：提示收在栏里，不伸到旁边的阅读区上（离栏边和离窗口边一样留 MARGIN）。
const BOUND = '.ai-pane'

type Span = Pick<DOMRectReadOnly, 'left' | 'width'>

export function tooltipPlace(anchor: Span, width: number, viewWidth: number, pane: Span | undefined, slot: WebSlot | null) {
  const center = anchor.left + anchor.width / 2
  const bound = pane ?? (slot ? besideSlot(slot, center, width + MARGIN * 2) : { left: 0, width: viewWidth })
  const size = Math.min(width, Math.max(0, Math.floor(bound.width - MARGIN * 2)))
  const min = Math.max(0, bound.left) + MARGIN
  const max = Math.min(viewWidth, bound.left + bound.width) - size - MARGIN
  return { left: Math.round(Math.max(min, Math.min(max, center - size / 2))), maxWidth: size < width ? size : undefined }
}

export function installTooltips(root: HTMLElement): () => void {
  const doc = root.ownerDocument
  const win = doc.defaultView!
  const tip = doc.createElement('div')
  tip.className = 'glass-tooltip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  const label = doc.createElement('span')
  const key = doc.createElement('kbd')
  tip.append(label, key)
  doc.body.append(tip)

  let target: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let shown = false
  let warmUntil = 0
  // Only while visible: hide if the control is removed under a still pointer.
  const removal = new MutationObserver(() => { if (target && !target.isConnected) hide() })

  function candidate(node: EventTarget | null) {
    // Cards and menus teleported to <body> sit outside `root`; they still get tips.
    if (!(node instanceof Element) || !doc.body.contains(node) || tip.contains(node) || node.closest(PAPER) && !node.closest(ISLAND)) return null
    const element = node.closest<HTMLElement>(SELECTOR)
    return element?.dataset.tip ? element : null
  }
  function place(element: HTMLElement) {
    const anchor = element.getBoundingClientRect()
    const bound = element.closest(BOUND)?.getBoundingClientRect()
    const above = 'tipAbove' in element.dataset
    label.classList.toggle('single-line', above)
    tip.style.maxWidth = ''
    // 换提示时，上一次靠右的位置会压窄新文字的测量宽度。
    if (!bound && webSlot.value) tip.style.left = ''
    // 按布局宽度居中，不计进场缩放。窄栏里先折行，再量高度。
    const { left, maxWidth } = tooltipPlace(anchor, tip.offsetWidth, win.innerWidth, bound, webSlot.value)
    if (maxWidth !== undefined) tip.style.maxWidth = `${maxWidth}px`
    const height = tip.offsetHeight
    let top = anchor.bottom + GAP
    let placement = 'below'
    if (above || top + height > win.innerHeight - MARGIN) {
      const header = above && element.closest('.web-header')
      top = (header ? header.getBoundingClientRect().top : anchor.top) - GAP - height
      placement = 'above'
    }
    tip.style.left = `${left}px`
    tip.style.top = `${Math.round(Math.max(MARGIN, top))}px`
    tip.dataset.placement = placement
  }
  function show(element: HTMLElement) {
    timer = undefined
    if (!element.isConnected) return
    label.textContent = element.dataset.tip || ''
    const shortcut = element.dataset.tipKey || ''
    key.textContent = shortcut
    key.hidden = !shortcut
    // 和所指控件用同一种文字颜色（含底图上的自适应墨色与光晕）。
    const style = win.getComputedStyle(element)
    tip.style.setProperty('--tip-ink', style.getPropertyValue('--control-ink').trim() || style.color)
    tip.style.setProperty('--tip-shadow', style.getPropertyValue('--glass-label-shadow').trim() || 'none')
    const swap = shown
    tip.hidden = false
    if (!swap) tip.classList.remove('visible')
    place(element)
    if (!swap) { void tip.offsetWidth; tip.classList.add('visible') }
    shown = true
    removal.observe(doc.body, { childList: true, subtree: true })
  }
  function hide() {
    if (timer) { clearTimeout(timer); timer = undefined }
    if (shown) warmUntil = performance.now() + WARM
    shown = false
    target = null
    removal.disconnect()
    tip.classList.remove('visible')
    tip.hidden = true
  }
  function aim(element: HTMLElement | null) {
    if (element === target) return
    if (timer) { clearTimeout(timer); timer = undefined }
    const warm = shown || performance.now() < warmUntil
    if (!element) { hide(); return }
    target = element
    timer = setTimeout(() => show(element), warm ? 0 : 'tipFast' in element.dataset ? FAST : DELAY)
  }
  function over(event: PointerEvent) {
    if (event.pointerType === 'touch') return
    aim(candidate(event.target))
  }
  function out(event: PointerEvent) {
    if (event.relatedTarget === null) hide()
  }
  function focusIn(event: FocusEvent) {
    const element = candidate(event.target)
    if (element && element.matches(':focus-visible')) aim(element)
  }
  function focusOut(event: FocusEvent) {
    if (target && event.target === target) hide()
  }
  function dismiss() { if (target || shown) hide() }

  doc.addEventListener('pointerover', over, { passive: true })
  doc.addEventListener('pointerout', out, { passive: true })
  doc.addEventListener('pointerdown', dismiss, { passive: true, capture: true })
  doc.addEventListener('keydown', dismiss, true)
  doc.addEventListener('wheel', dismiss, { passive: true, capture: true })
  doc.addEventListener('scroll', dismiss, { passive: true, capture: true })
  doc.addEventListener('focusin', focusIn)
  doc.addEventListener('focusout', focusOut)
  win.addEventListener('blur', dismiss)
  win.addEventListener('resize', dismiss)

  return () => {
    hide()
    doc.removeEventListener('pointerover', over)
    doc.removeEventListener('pointerout', out)
    doc.removeEventListener('pointerdown', dismiss, true)
    doc.removeEventListener('keydown', dismiss, true)
    doc.removeEventListener('wheel', dismiss, true)
    doc.removeEventListener('scroll', dismiss, true)
    doc.removeEventListener('focusin', focusIn)
    doc.removeEventListener('focusout', focusOut)
    win.removeEventListener('blur', dismiss)
    win.removeEventListener('resize', dismiss)
    tip.remove()
  }
}

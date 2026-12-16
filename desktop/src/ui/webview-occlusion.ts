export type Edges = Record<'left' | 'top' | 'right' | 'bottom', number>

// 手势可能先于网页槽开始。每次登记独立释放，只有首张和末张票改变显隐。
const tickets = new Set<() => void>()
const listeners = new Set<(held: boolean) => void>()

export function hold() {
  function release() {
    if (tickets.delete(release) && !tickets.size) for (const notify of listeners) notify(false)
  }
  tickets.add(release)
  if (tickets.size === 1) for (const notify of listeners) notify(true)
  return release
}

export function watchHolds(notify: (held: boolean) => void) {
  listeners.add(notify)
  notify(tickets.size > 0)
  return () => listeners.delete(notify)
}

export function holdFilePicker(input: HTMLInputElement, signal?: AbortSignal) {
  const release = hold()
  function end() {
    input.removeEventListener('change', end)
    input.removeEventListener('cancel', end)
    signal?.removeEventListener('abort', end)
    release()
  }
  input.addEventListener('change', end)
  input.addEventListener('cancel', end)
  signal?.addEventListener('abort', end)
}

// 包括 Teleport 和脚本生成的节点。提示气泡和 toast 可以被网页盖住。
const layers = [
  '.dialog-backdrop', '.file-drop-overlay', '.reader-overlay', '.selection-context', '.rubber-band-box', '.batch-bar',
  '.settings-backdrop', '.discard-question', '.scene-peek', '.scene-bar', '.cm-page', '.cm-ghost',
  '.image-viewer', '.capture-quick-overlay', '.tour',
  '.context-menu', '.split-picker', '.tab-drag-ghost', '.tab-drop-zone', '.clock-panel', '.clock-corner',
  '.update-card', '.answer-notice', '.gesture-hint', '.cx-burst > i',
  '.selection-box', '.page-peek', '.page-view-menu', '.ref-menu', '.reader-search', '.bookmark-field',
  '.mark-band', '.ink-palette', '.ink-select-box', '.selection-translation', '.explain-note',
  '.assistant-menu', '.history-menu', '.command-menu', '.rail-preview', '.quote-pop', '.usage-backdrop', '.model-drawer',
  '.combo-list', '.outline', '.draft-pane', '.draft-ask', '.app-sidebar', '.composer-drawer',
].join(',')

export function intersects(a: Edges, b: Edges) {
  return Math.max(a.left, b.left) < Math.min(a.right, b.right)
    && Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom)
}

export function inside(element: Element, style: CSSStyleDeclaration) {
  const rect = element.getBoundingClientRect()
  return {
    left: rect.left + parseFloat(style.borderLeftWidth), top: rect.top + parseFloat(style.borderTopWidth),
    right: rect.right - parseFloat(style.borderRightWidth), bottom: rect.bottom - parseFloat(style.borderBottomWidth),
  }
}

export function clipAncestors(element: Element, rect: Edges) {
  const position = getComputedStyle(element).position
  const first = element instanceof HTMLElement && (position === 'absolute' || position === 'fixed')
    ? element.offsetParent : element.parentElement
  for (let parent = first; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
    const clip = inside(parent, style)
    if (style.overflowX !== 'visible') {
      rect.left = Math.max(rect.left, clip.left)
      rect.right = Math.min(rect.right, clip.right)
    }
    if (style.overflowY !== 'visible') {
      rect.top = Math.max(rect.top, clip.top)
      rect.bottom = Math.min(rect.bottom, clip.bottom)
    }
  }
}

export function visible(element: Element) {
  return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
}

function placeCorner(card: HTMLElement, slot: Edges | null) {
  // 两张卡原来的右、下边距相等。用布局尺寸还原原位，避开已移动的位置和进场缩放。
  const style = getComputedStyle(card)
  const inset = parseFloat(style.bottom)
  const right = window.innerWidth - inset, bottom = window.innerHeight - inset
  const width = parseFloat(style.width)
  const original = { left: right - width, top: bottom - parseFloat(style.height), right, bottom }
  const overlaps = slot && intersects(slot, original)
  const fits = overlaps && slot.left - 12 - width >= 8
  const offset = fits ? `${window.innerWidth - slot.left + 12}px` : ''
  if (card.style.getPropertyValue('--web-right') !== offset) card.style.setProperty('--web-right', offset)
  card.toggleAttribute('data-web-hidden', !!overlaps && !fits && card.matches('.tour.mini'))
}

// 只在网页槽挂载期间跟踪浮层。滚动和拖动每帧只量已登记的根节点，不遍历书页。
export function observeLayers(root: HTMLElement, schedule: () => void) {
  // 浮窗和栏内分隔条已有指针捕获，失去捕获（包括取消和节点移除）时一并结束。
  const gestures = new Map<number, () => void>()
  const events = new AbortController()
  const options = { signal: events.signal, capture: true }
  document.addEventListener('gotpointercapture', event => {
    if (event.target instanceof Element && event.target.closest('.peek-head, .explain-card, .en-resize, .outline-grip, .side-divider, .composer-resize, .scroll-rail, .cm-tree')) {
      gestures.set(event.pointerId, hold())
    }
  }, options)
  document.addEventListener('lostpointercapture', event => {
    gestures.get(event.pointerId)?.()
    gestures.delete(event.pointerId)
  }, options)
  root.addEventListener('click', event => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') holdFilePicker(event.target, events.signal)
  }, options)
  const tracked = new Set<Element>()
  const resize = new ResizeObserver(schedule)
  function add(element: Element) {
    tracked.add(element)
    resize.observe(element)
  }
  function remove(element: Element) {
    tracked.delete(element)
    resize.unobserve(element)
  }
  root.querySelectorAll(layers).forEach(add)
  const mutations = new MutationObserver(records => {
    for (const record of records) {
      if (record.attributeName === 'class') {
        const element = record.target as Element
        if (element.matches(layers)) add(element)
        else if (tracked.has(element)) remove(element)
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.matches(layers)) add(node)
        if (node.childElementCount) node.querySelectorAll(layers).forEach(add)
      }
    }
    for (const element of tracked) if (!element.isConnected) remove(element)
    schedule()
  })
  mutations.observe(root, { subtree: true, childList: true, attributeFilter: ['hidden', 'style', 'class', 'open'] })

  function placeCorners(slot: Edges | null) {
    for (const element of tracked) {
      if (element.matches('.tour.mini,.update-card')) placeCorner(element as HTMLElement, slot)
    }
  }
  function occludes(rect: Edges) {
    let covered = false
    for (const element of tracked) {
      // transform 和 opacity 的中间帧不会触发 ResizeObserver。
      if (element.getAnimations().some(a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)) schedule()
      if (covered) continue
      const bounds = element.getBoundingClientRect()
      if (!intersects(rect, bounds) || !visible(element)) continue
      const clipped = { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom }
      clipAncestors(element, clipped)
      covered = intersects(rect, clipped)
    }
    return covered
  }
  function dispose() {
    placeCorners(null)
    events.abort()
    for (const release of gestures.values()) release()
    mutations.disconnect()
    resize.disconnect()
    tracked.clear()
  }
  return { placeCorners, occludes, dispose }
}

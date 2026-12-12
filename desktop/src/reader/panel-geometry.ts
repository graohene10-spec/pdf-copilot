/** 把目录里的一项滚到面板正中（一下到位）。面板弹出时带着缩放，量出来的距离按比例还原成滚动像素。 */
export function centerInPanel(panel: HTMLElement, item: HTMLElement) {
  const box = panel.getBoundingClientRect(), at = item.getBoundingClientRect(), ratio = box.height / panel.offsetHeight || 1
  panel.scrollTop += (at.top + at.height / 2 - box.top - box.height / 2) / ratio
}

/** 预览小窗左沿对齐链接，窗口太窄就收窄。优先放在链接下面，放不下时试上面。 */
export function peekBounds(at: DOMRectReadOnly) {
  // head：标题栏 30 加上下两条边线。
  const head = 32, width = Math.min(420, window.innerWidth - 16), height = 240
  const left = Math.max(8, Math.min(at.left, window.innerWidth - width - 8))
  const below = at.bottom + 6, above = at.top - 6 - height - head
  const top = below + height + head <= window.innerHeight - 8 || above < 8 ? Math.max(8, Math.min(below, window.innerHeight - height - head - 8)) : above
  return { left, top, width, height }
}

/** 网页槽在窗口里占的横向范围，单位为 CSS 像素。 */
export type WebSlot = { left: number; right: number; viewWidth: number }

// 助手可以换到左边，也可以夹在两栏之间。优先留在目标这一侧，放不下就选宽的一侧。
export function besideSlot(slot: WebSlot, anchor?: number, required = 0) {
  const left = { left: 0, width: slot.left }
  const right = { left: slot.right, width: slot.viewWidth - slot.right }
  if (anchor !== undefined) {
    if (anchor <= slot.left && left.width >= required) return left
    if (anchor >= slot.right && right.width >= required) return right
  }
  return left.width >= right.width ? left : right
}

export function bottomHintPlace(slot: WebSlot | null) {
  if (!slot) return
  const { left, width } = besideSlot(slot)
  return { left: `${left + width / 2}px`, maxWidth: `${width}px` }
}

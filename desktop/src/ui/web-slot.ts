import { intersects, type Edges } from './webview-occlusion.ts'

export type WebSlot = Edges & { viewWidth: number }

// 助手可以换到左边，也可以夹在两栏之间。优先留在目标这一侧，放不下就选宽的一侧。
export function besideSlot(slot: WebSlot | null, original: Edges, anchor?: number, required = 0) {
  if (!slot || !intersects(slot, original)) return
  const left = { left: 0, width: slot.left }
  const right = { left: slot.right, width: slot.viewWidth - slot.right }
  if (anchor !== undefined) {
    if (anchor <= slot.left && left.width >= required) return left
    if (anchor >= slot.right && right.width >= required) return right
  }
  return left.width >= right.width ? left : right
}

export function bottomHintPlace(slot: WebSlot, hint: Pick<HTMLElement, 'offsetTop' | 'offsetHeight' | 'offsetWidth'>) {
  const { offsetTop: top, offsetHeight: height, offsetWidth: width } = hint
  const left = (slot.viewWidth - width) / 2
  const side = besideSlot(slot, { left, right: left + width, top, bottom: top + height })
  if (side) return { left: `${side.left + side.width / 2}px`, maxWidth: `${side.width}px` }
}

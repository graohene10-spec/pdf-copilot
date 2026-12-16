import { denseChapter, type Projected } from './scene.ts'
import type { PropGraph, PropNode } from './types.ts'
import type { LayoutResult } from './layout.ts'

type Project = (id: string) => Projected | null
type Label = { id: string; node: PropNode; weight: number }
type Choice = Label & { offset: number }
const limit = 250

/** 同章和影子一起排。先占住点的位置，再依重要性试右边和左边。 */
function chooseLabels(labels: Label[], project: Project, width: number, height: number,
  measure: (text: string) => number, hover: string | null, pointer?: { x: number; y: number }) {
  const cells = new Set<number>(), stride = Math.ceil(width / 4) + 6
  function box(left: number, top: number, w: number, h: number, mark: boolean) {
    for (let y = Math.floor(top / 6); y <= Math.floor((top + h) / 6); y++) {
      for (let x = Math.floor(left / 4); x <= Math.floor((left + w) / 4); x++) {
        const i = y * stride + x
        if (mark) cells.add(i)
        else if (cells.has(i)) return false
      }
    }
    return true
  }
  const visible = []
  for (const label of labels) {
    const at = project(label.id)
    if (!at?.visible) continue
    const { x, y, size } = at
    box(x - size, y - size, 2 * size, 2 * size, true)
    const priority = label.node.id === hover ? 3 : label.node.main ? 2 : label.id === label.node.id ? 1 : 0
    if (labels.length > denseChapter && !label.weight && priority < 2 &&
        (!pointer || Math.hypot(x - pointer.x, y - pointer.y) > 100)) continue
    visible.push({ label, at, priority })
  }
  visible.sort((a, b) => b.priority - a.priority || b.label.weight - a.label.weight)
  const chosen: Choice[] = []
  for (const { label, at: { x, y, size }, priority } of visible) {
    const w = measure(label.node.label), gap = Math.ceil(size) + 6
    const offsets = [gap, -w - gap].filter(d => x + d >= 0 && x + d + w <= width)
    if (!offsets.length || y < 10 || y > height - 10) continue
    const offset = offsets.find(d => box(x + d, y - 9, w, 18, false)) ?? (priority >= 2 ? offsets[0] : undefined)
    if (offset === undefined) continue
    box(x + offset, y - 9, w, 18, true)
    chosen.push({ ...label, offset })
    if (chosen.length === limit) break
  }
  return chosen
}

export function createLabels(host: HTMLElement, graph: PropGraph, layout: LayoutResult) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const weights = new Map<string, number>()
  for (const { from, to } of graph.edges) {
    weights.set(from, (weights.get(from) ?? 0) + 1)
    weights.set(to, (weights.get(to) ?? 0) + 1)
  }
  const chapters = new Map<number, Label[]>()
  for (const { slab } of layout.slabs) chapters.set(slab, [])
  function add(slab: number, id: string, node: PropNode) {
    chapters.get(slab)!.push({ id, node, weight: weights.get(node.id) ?? 0 })
  }
  for (const node of graph.nodes) add(node.chapter, node.id, node)
  for (const ghost of layout.ghosts) add(ghost.slab, ghost.id, nodes.get(ghost.of)!)

  const context = document.createElement('canvas').getContext('2d')!
  const widths = new Map<string, number>()
  function measure(text: string) {
    if (!widths.has(text)) widths.set(text, Math.ceil(context.measureText(text).width) + 6)
    return widths.get(text)!
  }

  const pool: { el: HTMLSpanElement; item?: Choice }[] = []
  let project: Project
  function frame(next: Project, snap = false) {
    project = next
    const dpr = window.devicePixelRatio
    const px = (x: number) => snap ? Math.round(x * dpr) / dpr : x
    for (const { el, item } of pool) {
      if (!item) continue
      const at = project(item.id)
      el.style.opacity = at?.visible ? '1' : '0'
      if (at?.visible) el.style.transform = `translate(${px(at.x + item.offset)}px,${px(at.y - 10)}px)`
    }
  }
  function settled(slab: number, hover: string | null, pointer?: { x: number; y: number }) {
    const choices = chooseLabels(chapters.get(slab)!, project, host.clientWidth, host.clientHeight, measure, hover, pointer)
    const pending = new Map(choices.map(item => [item.id, item]))
    for (const slot of pool) {
      if (!slot.item) continue
      slot.item = pending.get(slot.item.id)
      if (slot.item) pending.delete(slot.item.id)
      else { slot.el.style.opacity = '0'; delete slot.el.dataset.node }
    }
    const free = pool.filter(slot => !slot.item)
    for (const item of pending.values()) {
      let slot = free.pop()
      if (!slot) {
        slot = { el: document.createElement('span') }
        pool.push(slot)
        host.append(slot.el)
      }
      slot.item = item
      slot.el.textContent = item.node.label
      slot.el.dataset.node = item.node.id
    }
    for (const { el, item } of pool) if (item) {
      el.classList.toggle('hot', item.node.id === hover || !!item.node.main)
      el.classList.toggle('ghost', item.id !== item.node.id)
      el.dataset.offset = String(item.offset)
    }
    frame(project, true)
  }
  function theme() {
    context.font = getComputedStyle(host).font
    widths.clear()
  }
  return { frame, settled, theme }
}

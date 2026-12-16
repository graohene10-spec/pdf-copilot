import { denseChapter, sheetId, type Projected } from './scene.ts'
import type { PropGraph, PropNode } from './types.ts'
import type { LayoutResult } from './layout.ts'

type Project = (id: string) => Projected | null
type Label = { id: string; node: PropNode; weight: number; loose: boolean }
type Choice = Label & { offset: number }
type Box = { x: number; y: number; w: number; h: number }
const limit = 250

/** 同章和影子一起排。先占住点和章名的位置，再依重要性试右边和左边。转动后没有边的那一块挤在一起，只留悬停和光标附近的标签。 */
function chooseLabels(labels: Label[], project: Project, width: number, height: number, line: number, taken: Box[], turned: boolean,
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
  for (const { x, y, w, h } of taken) box(x, y, w, h, true)
  const visible = []
  for (const label of labels) {
    const at = project(label.id)
    if (!at?.visible) continue
    const { x, y, size } = at
    box(x - size, y - size, 2 * size, 2 * size, true)
    const priority = label.node.id === hover ? 3 : label.node.main ? 2 : label.id === label.node.id ? 1 : 0
    if ((labels.length > denseChapter && !label.weight || turned && label.loose) && priority < 2 &&
        (!pointer || Math.hypot(x - pointer.x, y - pointer.y) > 100)) continue
    visible.push({ label, at, priority })
  }
  visible.sort((a, b) => b.priority - a.priority || b.label.weight - a.label.weight)
  const chosen: Choice[] = []
  const half = line / 2
  for (const { label, at: { x, y, size }, priority } of visible) {
    const w = measure(label.node.label), gap = Math.ceil(size) + 6
    const offsets = [gap, -w - gap].filter(d => x + d >= 0 && x + d + w <= width)
    if (!offsets.length || y < half || y > height - half) continue
    const offset = offsets.find(d => box(x + d, y - half + 1, w, line - 2, false)) ?? (priority >= 2 ? offsets[0] : undefined)
    if (offset === undefined) continue
    box(x + offset, y - half + 1, w, line - 2, true)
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
  function add(slab: number, id: string, node: PropNode, loose: boolean) {
    chapters.get(slab)!.push({ id, node, weight: weights.get(node.id) ?? 0, loose })
  }
  for (const node of graph.nodes) add(node.chapter, node.id, node, !!layout.nodes[node.id].loose)
  for (const ghost of layout.ghosts) add(ghost.slab, ghost.id, nodes.get(ghost.of)!, false)

  const context = document.createElement('canvas').getContext('2d')!
  const widths = new Map<string, number>()
  let line = 20
  function measure(text: string) {
    if (!widths.has(text)) widths.set(text, Math.ceil(context.measureText(text).width) + 6)
    return widths.get(text)!
  }

  // 转动后每章一张纸，章名贴在纸的左上角、顺着上沿写。每帧跟着走；挤在一起时留离聚焦章近的。
  const titles = layout.slabs.map(({ slab }) => {
    const el = document.createElement('span')
    el.className = 'sheet'
    el.textContent = graph.chapters[slab].title
    el.style.opacity = '0'
    host.append(el)
    return { el, id: sheetId(slab), w: 0, h: 0, alpha: 0, next: 0, at: null as Projected | null }
  })
  let shown: Box[] = []
  function placeTitles(px: (x: number) => number) {
    shown = []
    for (const title of titles) {
      title.at = project(title.id)
      title.next = 0
    }
    const seen = titles.filter(title => title.at?.visible).sort((a, b) => b.at!.alpha! - a.at!.alpha!)
    for (const title of seen) {
      const { x, y } = title.at!, end = project(title.id + '+')!
      const box = { x: x + 10, y: y + 3, w: title.w, h: title.h }
      if (shown.some(o => box.x < o.x + o.w && o.x < box.x + box.w && box.y < o.y + o.h && o.y < box.y + box.h)) continue
      shown.push(box)
      title.next = title.at!.alpha!
      title.el.style.transform = `translate(${px(x)}px,${px(y)}px) rotate(${Math.atan2(end.y - y, end.x - x)}rad) translate(6px,3px)`
    }
    for (const title of titles) if (title.next !== title.alpha) title.el.style.opacity = String(title.alpha = title.next)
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
      if (at?.visible) el.style.transform = `translate(${px(at.x + item.offset)}px,${px(at.y - line / 2)}px)`
    }
    placeTitles(px)
  }
  function settled(slab: number, hover: string | null, pointer?: { x: number; y: number }) {
    const choices = chooseLabels(chapters.get(slab)!, project, host.clientWidth, host.clientHeight, line, shown, !!project(sheetId(slab)), measure, hover, pointer)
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
      el.classList.toggle('loose', item.loose)
      el.dataset.offset = String(item.offset)
    }
    frame(project, true)
  }
  function theme() {
    const style = getComputedStyle(host)
    context.font = style.font
    line = parseFloat(style.lineHeight) || 20
    widths.clear()
    for (const title of titles) {
      title.w = title.el.offsetWidth
      title.h = title.el.offsetHeight
    }
  }
  return { frame, settled, theme }
}

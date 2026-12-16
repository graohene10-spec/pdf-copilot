import type { BookIndex, Outline, RefKind } from '../reader/references.ts'
import { nodeKinds, type ChapterInfo, type NodeKind, type PropEdge, type PropGraph, type PropNode } from './types.ts'

const kinds = new Set<RefKind>(nodeKinds)
const isNode = (kind: RefKind): kind is NodeKind => kinds.has(kind)

function chapterBookmarks(bookmarks: readonly Outline[]) {
  const levels: { title: string; page: number }[][] = []
  for (const { title, page, depth } of bookmarks) {
    if (page === null || !title.trim()) continue
    const level = levels[depth] ??= []
    level.push({ title, page })
  }
  const chapters = levels.find(level => level?.length > 1) ?? levels.at(-1) ?? []
  return chapters.sort((a, b) => a.page - b.page)
}

function prefixValue(prefix: string) {
  if (/^\d+$/.test(prefix)) return Number(prefix)
  if (!/^[IVX]+$/.test(prefix)) return prefix
  let value = 0
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] === 'X') value += 10
    else if (prefix[i] === 'V') value += 5
    else value += prefix[i + 1] === 'V' || prefix[i + 1] === 'X' ? -1 : 1
  }
  return value
}

function numberChapters(nodes: PropNode[]) {
  const starts: { title: string; page: number; order: number }[] = []
  let previous: string | number = -1
  for (const { number, anchor, order } of nodes) {
    const dot = number.indexOf('.')
    if (dot < 0) continue
    const prefix = number.slice(0, dot), value = prefixValue(prefix)
    if (value === previous) continue
    // 附录可以接在数字章之后。
    if (typeof value === typeof previous ? value < previous : typeof value === 'number') return []
    starts.push({ title: `第 ${prefix} 章`, page: anchor.page, order })
    previous = value
  }
  return starts
}

function assignChapters(nodes: PropNode[], bookmarks: readonly Outline[], pages: number): ChapterInfo[] {
  const outline = chapterBookmarks(bookmarks)
  const starts: { title: string; page: number; order?: number }[] = outline.length ? outline : numberChapters(nodes)
  if (!starts.length) return [{ index: 0, title: '全书', page: 1, end: pages }]

  const chapters = starts.map(({ title, page }, index): ChapterInfo => ({
    index, title, page, end: Math.max(page, (starts[index + 1]?.page ?? pages + 1) - 1),
    ...(!outline.length && { inferred: 'number' }),
  }))
  // 同一页也可能换编号前缀，此时按定义的阅读顺序划界。
  let index = 0
  for (const node of nodes) {
    while (index + 1 < starts.length) {
      const next = starts[index + 1]
      if (next.order !== undefined ? node.order < next.order : node.anchor.page < next.page) break
      index++
    }
    node.chapter = index
    const chapter = chapters[index]
    chapter.page = Math.min(chapter.page, node.anchor.page)
    chapter.end = Math.max(chapter.end, node.anchor.page)
  }
  return chapters
}

export function buildRuleGraph(book: BookIndex & { bookmarks?: readonly Outline[] }, pages: number): PropGraph {
  const nodes = new Map<string, PropNode>()
  const byOrder = new Map<number, PropNode>()
  for (const { kind, number, label, page, x, y, column, order, inferred } of book.definitions) {
    if (!isNode(kind) || !number || inferred) continue
    let id = `${kind}/${number}`
    if (!number.includes('.')) {
      id += `@p${page}`
      // 同页换节或不同定理下的推论也能重新起号。用原书位置区分，避免依赖章号或计数器。
      const first = nodes.get(id)
      if (first && (first.anchor.x !== x || first.anchor.y !== y)) id += `@x${x}y${y}`
    }
    if (!nodes.has(id)) nodes.set(id, { id, kind, number, label, chapter: 0, order, anchor: { page, x, y, column } })
    byOrder.set(order, nodes.get(id)!)
  }

  const edges = new Map<string, PropEdge>()
  for (const links of book.links.values()) {
    for (const { target, owner, at, label } of links) {
      const source = target.kind === 'equation' ? target.owner : target.order
      if (owner === undefined || source === undefined) continue
      const from = byOrder.get(source), to = byOrder.get(owner)
      if (!from || !to || from === to) continue
      const key = `${from.id}>${to.id}`
      let edge = edges.get(key)
      if (!edge) {
        edge = { from: from.id, to: to.id, evidence: [] }
        if (from.order > to.order) edge.forward = true
        edges.set(key, edge)
      }
      if (edge.evidence.length < 3) edge.evidence.push({ at, quote: label.slice(0, 40) })
    }
  }
  const ordered = [...nodes.values()]
  const chapters = assignChapters(ordered, book.bookmarks ?? [], pages)
  return { chapters, nodes: ordered, edges: [...edges.values()] }
}

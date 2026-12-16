export const nodeKinds = ['definition', 'axiom', 'lemma', 'proposition', 'theorem', 'corollary', 'property'] as const
export type NodeKind = typeof nodeKinds[number]

/** PDF 物理页从 1 起，y 向上，取字顶。 */
export type Anchor = { page: number; x: number; y: number; column: [number, number] }
export type Evidence = { at: Anchor; quote: string }

export type PropNode = {
  id: string
  kind: NodeKind
  number: string
  label: string
  chapter: number
  order: number
  anchor: Anchor
  main?: boolean
}

/** 前置命题 → 用到它的命题。向前引用不参与分层。 */
export type PropEdge = { from: string; to: string; evidence: Evidence[]; forward?: boolean }
export type ChapterInfo = { index: number; title: string; page: number; end: number; inferred?: 'number' }
export type PropGraph = { chapters: ChapterInfo[]; nodes: PropNode[]; edges: PropEdge[] }

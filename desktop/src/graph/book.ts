import type { PDFDocumentProxy } from 'pdfjs-dist'
import { buildReferenceIndex, referenceOutline } from '../reader/ref-links.ts'
import { pageTextSignature } from '../reader/page-text.mjs'
import { deserializeReferences, packReferences, referenceCacheKey, referenceIdentity, serializeReferences, unpackReferences } from '../reader/reference-cache.ts'
import { buildRuleGraph } from './rules.ts'
import type { PropGraph } from './types.ts'
import type { LayoutInput } from './layout.ts'

type Settings = { getSetting(key: string): Promise<string | null>; setSetting(key: string, value: string): Promise<void> }

export async function readGraph(source: string, pdf: PDFDocumentProxy, data: Uint8Array, version: string,
  settings: Settings, stale: () => boolean, progress: (pages: number) => void) {
  const key = referenceCacheKey(source)
  const [identity, raw] = await Promise.all([referenceIdentity(pdf, data), settings.getSetting(key).then(unpackReferences).catch(() => null)])
  if (stale()) return
  const signature = await pageTextSignature(pdf)
  const saved = signature === undefined ? null : deserializeReferences(raw, identity, version + signature, pdf.numPages)
  const content: string = JSON.parse(identity)[3]
  if (saved && !saved.stale && saved.definitions) {
    const bookmarks = await referenceOutline(pdf)
    const graph = buildRuleGraph({ ...saved, bookmarks }, pdf.numPages)
    return { graph, content, textless: saved.textless }
  }
  const book = await buildReferenceIndex(pdf, undefined, stale, progress)
  if (!book || stale()) return
  const graph = buildRuleGraph(book, pdf.numPages)
  if (signature !== undefined && signature === await pageTextSignature(pdf)) {
    const packed = await packReferences(serializeReferences(book, identity, version + signature, book.textless, book.outline))
    if (packed && !stale()) await settings.setSetting(key, packed)
  }
  return { graph, content, textless: book.textless }
}

export function layoutInput(graph: PropGraph): LayoutInput {
  return {
    nodes: graph.nodes.map(({ id, chapter, order }) => ({ id, slab: chapter, order })),
    edges: graph.edges.map(({ from, to, forward }) => ({ from, to, dag: !forward })),
    options: { nodeGap: 100, levelGap: 60, slabGap: 24 },
  }
}

import type { BookDefinition, BookIndex, BookLink, RefDefinition, RefLink } from './references'
import type { DetectedHeading } from './outline-detect'
import { spanKey, type ModelOutput, type Overrides } from './mathlink/spans.ts'

// Keep the key stable so replacing a file or upgrading pdf.js overwrites the old index.
export const referenceCacheKey = (documentId: string) => 'pdf.references.' + documentId
// 6 保存全部定义、阅读顺序、引用矩形和归属。旧版下划线仍可用，重建前标为过期。
export const FORMAT = 6
const MODEL_VERSION = 'mathlink-4.8.0'
const VALUE_LIMIT = 1024 * 1024

/** Small indexes are JSON. Compress only when the JSON would exceed the setting limit. */
export async function packReferences(raw: string) {
  const blob = new Blob([raw])
  if (blob.size <= VALUE_LIMIT) return raw
  const stream = blob.stream().pipeThrough(new CompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  if (3 + 4 * Math.ceil(bytes.length / 3) > VALUE_LIMIT) return null
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return 'gz:' + btoa(binary)
}

export async function unpackReferences(value: string | null) {
  if (!value?.startsWith('gz:')) return value
  const bytes = Uint8Array.from(atob(value.slice(3)), c => c.charCodeAt(0))
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
}

/** The book itself. A different identity means a different file, and its index no longer applies. */
type Book = { fingerprints: (string | null)[]; numPages: number }
export async function referenceIdentity(pdf: Book | Promise<Book>, data: Uint8Array) {
  // Some PDFs keep their trailer ID across edits. Hash the bytes already read by the library.
  const size = data.byteLength
  const [book, digest] = await Promise.all([pdf, crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>)])
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return JSON.stringify([book.fingerprints, book.numPages, size, hash])
}

// Stored as [format, signature, definitions, pages, textless?, outline?, model?]. The signature keeps the old shape
// [pdf.js version, ...identity], so indexes built since 0.10.165 still read.
// outline: the table of contents recognised for a book without bookmarks, rows [title, page, y, depth]. Left out when
// nothing was recognised for this book (it has bookmarks); then textless is only written when set, as before.
export function serializeReferences(index: BookIndex | Map<number, RefLink[]>, identity: string, version: string, textless = false,
    outline?: DetectedHeading[], model?: Map<number, RefLink[]> | ModelOutput) {
  const targets = new Map<RefDefinition, number>()
  // 旧入口只传下划线，缺了未被引的定义，不能按全书下标写 owner。
  const full = !(index instanceof Map)
  const links = full ? index.links : index
  if (full) index.definitions.forEach((target, i) => targets.set(target, i))
  const pages = Array.from(links, ([page, refs]) => [page, refs.map(ref => {
    const { target, label, segments } = ref
    let id = targets.get(target)
    if (id === undefined) { id = targets.size; targets.set(target, id) }
    const row = [id, label === target.label ? 0 : label, ...segments.flatMap(s => [s.item, s.start, s.end])]
    if (!full) return row
    const { at, owner } = ref as BookLink
    return [...row, [owner ?? -1, at.x, at.y, at.width, at.height, ...at.column]]
  })])
  const definitions = Array.from(targets.keys(), t => {
    const row = [t.kind, t.number, t.label, t.page, t.x, t.y, ...t.column]
    if (!full) return row
    const { order, scope, owner, inferred } = t as BookDefinition
    return [...row, order, scope, owner ?? -1, inferred ? 1 : 0]
  })
  // 扩展只放在末尾。图谱和旧阅读器仍能读取同一份规则索引，不把推测的落点当成定义。
  const tail: unknown[] = outline ? [textless ? 1 : 0, outline.map(({ title, page, y, depth }) => [title, page, y, depth])] : textless ? [1] : []
  if (model) {
    tail[0] ??= textless ? 1 : 0
    tail[1] ??= null
    const extra = model instanceof Map ? model : model.links
    const hidden: number[][] = []
    if (!(model instanceof Map)) for (const [page, keys] of model.overrides) {
      const ids = links.get(page)?.flatMap((l, i) => keys.has(spanKey(l.segments)) ? [i] : [])
      if (ids?.length) hidden.push([page, ...ids])
    }
    tail[2] = [MODEL_VERSION, serializeReferences(extra, identity, version), hidden]
  }
  return JSON.stringify([FORMAT, JSON.stringify([version, ...JSON.parse(identity)]), definitions, pages, ...tail])
}

/** outline: the recognised table of contents, possibly empty. Absent when it was never recognised. */
type StoredReferences = { stale: boolean; textless: boolean; outline?: DetectedHeading[]; model?: Map<number, RefLink[]> | ModelOutput } &
  (BookIndex | { links: Map<number, RefLink[]>; definitions?: undefined })

/** Null when the index belongs to another file or is damaged. Older rules or another pdf.js still load, marked stale. */
export function deserializeReferences(raw: string | null, identity: string, version: string, pageCount: number, readModel = false): StoredReferences | null {
  if (!raw) return null
  const validPage = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= pageCount
  const offset = (n: number) => Number.isSafeInteger(n) && n >= 0
  try {
    const [format, signature, definitions, pages, textless, outline, supplement] = JSON.parse(raw)
    if (!Number.isSafeInteger(format) || format < 1 || format > FORMAT || typeof signature !== 'string' || !Array.isArray(definitions) || !Array.isArray(pages)) return null
    const [built, ...book] = JSON.parse(signature)
    if (JSON.stringify(book) !== identity) return null
    // 文字项的下标随识别语言和格式变化，旧落点不能画在另一种文字层上。
    if (built.split('|ocr:')[1] !== version.split('|ocr:')[1]) return null
    const targets: RefDefinition[] = []
    const full = definitions[0]?.length === 12
    const validOwner = (n: number) => n === -1 || offset(n) && n < definitions.length
    for (const row of definitions) {
      if (!Array.isArray(row) || row.length !== (full ? 12 : 8)) return null
      const [kind, number, label, page, x, y, left, right, order, scope, owner, inferred] = row
      if (typeof kind !== 'string' || typeof number !== 'string' || typeof label !== 'string' ||
          !validPage(page) || ![x, y, left, right].every(Number.isFinite)) return null
      const target: RefDefinition = { kind: kind as RefDefinition['kind'], number, label, page, x, y, column: [left, right] }
      if (full) {
        if (!offset(order) || !offset(scope) || !validOwner(owner) || (inferred !== 0 && inferred !== 1)) return null
        Object.assign(target, { order, scope })
        if (owner !== -1) Object.assign(target, { owner })
        if (inferred) Object.assign(target, { inferred: true })
      }
      targets.push(target)
    }
    const links = new Map<number, RefLink[]>()
    for (const [page, rows] of pages) {
      if (!validPage(page) || !Array.isArray(rows)) return null
      const refs: RefLink[] = []
      for (const row of rows) {
        if (!Array.isArray(row)) return null
        const endOfSegments = row.length - Number(full)
        if (endOfSegments < 5 || (endOfSegments - 2) % 3) return null
        const [id, label] = row
        if (!offset(id) || id >= targets.length || (label !== 0 && typeof label !== 'string')) return null
        const segments = []
        for (let i = 2; i < endOfSegments; i += 3) {
          const item = row[i], start = row[i + 1], end = row[i + 2]
          if (!offset(item) || !offset(start) || !offset(end) || end <= start) return null
          segments.push({ item, start, end })
        }
        const ref: RefLink = { target: targets[id], label: label === 0 ? targets[id].label : label, segments }
        if (full) {
          const box = row[endOfSegments]
          if (!Array.isArray(box) || box.length !== 7) return null
          const [owner, x, y, width, height, left, right] = box
          if (!validOwner(owner) || ![x, y, width, height, left, right].every(Number.isFinite) || width < 0 || height < 0) return null
          Object.assign(ref, { owner: owner === -1 ? undefined : owner, at: { page, x, y, width, height, column: [left, right] } })
        }
        refs.push(ref)
      }
      links.set(page, refs)
    }
    const headings = readOutline(outline, validPage)
    const index = full ? { links, definitions: targets } as BookIndex : { links }
    const stale = format !== FORMAT || built !== version
    const stored: StoredReferences = { ...index, stale, textless: textless === 1, ...(headings ? { outline: headings } : {}) }
    if (readModel && !stale && supplement != null) {
      const extra = Array.isArray(supplement) && supplement[0] === MODEL_VERSION && typeof supplement[1] === 'string'
        ? deserializeReferences(supplement[1], identity, version, pageCount) : null
      const hidden = supplement[2]
      if (extra && !extra.stale && Array.isArray(hidden)) {
        const overrides: Overrides = new Map()
        for (const row of hidden) {
          if (!Array.isArray(row) || row.length < 2 || !validPage(row[0])) { stored.stale = true; break }
          const rows = links.get(row[0])
          const ids = row.slice(1)
          if (!rows || !ids.every(i => offset(i) && i < rows.length)) { stored.stale = true; break }
          overrides.set(row[0], new Set(ids.map(i => spanKey(rows[i].segments))))
        }
        if (!stored.stale) stored.model = overrides.size ? { links: extra.links, overrides } : extra.links
      } else stored.stale = true
    }
    return stored
  } catch { return null }
}

/** One damaged row drops the whole outline (read as never recognised, so it is offered again); the links still load. */
function readOutline(rows: unknown, validPage: (n: number) => boolean): DetectedHeading[] | undefined {
  if (!Array.isArray(rows)) return undefined
  const headings: DetectedHeading[] = []
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 4) return undefined
    const [title, page, y, depth] = row
    if (typeof title !== 'string' || !validPage(page) || !Number.isFinite(y) || !Number.isSafeInteger(depth) || depth < 0 || depth > 2) return undefined
    headings.push({ title, page, y, depth })
  }
  return headings
}

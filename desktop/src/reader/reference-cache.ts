import type { RefDefinition, RefLink } from './references'
import type { DetectedHeading } from './outline-detect'

// Keep the key stable so replacing a file or upgrading pdf.js overwrites the old index.
export const referenceCacheKey = (documentId: string) => 'pdf.references.' + documentId
// Bump when recognition rules change. Older indexes share the same layout and load as stale.
export const FORMAT = 5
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

// Stored as [format, signature, definitions, pages, textless?, outline?]. The signature keeps the old shape
// [pdf.js version, ...identity], so indexes built since 0.10.165 still read.
// outline: the table of contents recognised for a book without bookmarks, rows [title, page, y, depth]. Left out when
// nothing was recognised for this book (it has bookmarks); then textless is only written when set, as before.
export function serializeReferences(links: Map<number, RefLink[]>, identity: string, version: string, textless = false, outline?: DetectedHeading[]) {
  const targets = new Map<RefDefinition, number>()
  const pages = Array.from(links, ([page, refs]) => [page, refs.map(({ target, label, segments }) => {
    let id = targets.get(target)
    if (id === undefined) { id = targets.size; targets.set(target, id) }
    return [id, label === target.label ? 0 : label, ...segments.flatMap(s => [s.item, s.start, s.end])]
  })])
  const definitions = Array.from(targets.keys(), t => [t.kind, t.number, t.label, t.page, t.x, t.y, ...t.column])
  const tail = outline ? [textless ? 1 : 0, outline.map(({ title, page, y, depth }) => [title, page, y, depth])] : textless ? [1] : []
  return JSON.stringify([FORMAT, JSON.stringify([version, ...JSON.parse(identity)]), definitions, pages, ...tail])
}

/** outline: the recognised table of contents, possibly empty. Absent when it was never recognised. */
type StoredReferences = { links: Map<number, RefLink[]>; stale: boolean; textless: boolean; outline?: DetectedHeading[] }

/** Null when the index belongs to another file or is damaged. Older rules or another pdf.js still load, marked stale. */
export function deserializeReferences(raw: string | null, identity: string, version: string, pageCount: number): StoredReferences | null {
  if (!raw) return null
  const validPage = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= pageCount
  const offset = (n: number) => Number.isSafeInteger(n) && n >= 0
  try {
    const [format, signature, definitions, pages, textless, outline] = JSON.parse(raw)
    if (!Number.isSafeInteger(format) || format < 1 || format > FORMAT || typeof signature !== 'string' || !Array.isArray(definitions) || !Array.isArray(pages)) return null
    const [built, ...book] = JSON.parse(signature)
    if (JSON.stringify(book) !== identity) return null
    // 文字项的下标随识别语言和格式变化，旧落点不能画在另一种文字层上。
    if (built.split('|ocr:')[1] !== version.split('|ocr:')[1]) return null
    const targets: RefDefinition[] = []
    for (const row of definitions) {
      if (!Array.isArray(row) || row.length !== 8) return null
      const [kind, number, label, page, x, y, left, right] = row
      if (typeof kind !== 'string' || typeof number !== 'string' || typeof label !== 'string' ||
          !validPage(page) || ![x, y, left, right].every(Number.isFinite)) return null
      targets.push({ kind: kind as RefDefinition['kind'], number, label, page, x, y, column: [left, right] })
    }
    const links = new Map<number, RefLink[]>()
    for (const [page, rows] of pages) {
      if (!validPage(page) || !Array.isArray(rows)) return null
      const refs: RefLink[] = []
      for (const row of rows) {
        if (!Array.isArray(row) || row.length < 5 || (row.length - 2) % 3) return null
        const [id, label] = row
        if (!offset(id) || id >= targets.length || (label !== 0 && typeof label !== 'string')) return null
        const segments = []
        for (let i = 2; i < row.length; i += 3) {
          const item = row[i], start = row[i + 1], end = row[i + 2]
          if (!offset(item) || !offset(start) || !offset(end) || end <= start) return null
          segments.push({ item, start, end })
        }
        refs.push({ target: targets[id], label: label === 0 ? targets[id].label : label, segments })
      }
      links.set(page, refs)
    }
    const headings = readOutline(outline, validPage)
    return { links, stale: format !== FORMAT || built !== version, textless: textless === 1, ...(headings ? { outline: headings } : {}) }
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

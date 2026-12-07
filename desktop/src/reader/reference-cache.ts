import type { RefDefinition, RefLink } from './references'

// Keep the key stable so replacing a file or upgrading pdf.js overwrites the old index.
export const referenceCacheKey = (documentId: string) => 'pdf.references.' + documentId
const FORMAT = 2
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

export async function referenceSignature(pdf: { fingerprints: (string | null)[]; numPages: number }, version: string, data: Uint8Array) {
  // Some PDFs keep their trailer ID across edits. Hash the bytes already read by the library.
  const digest = await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>)
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return JSON.stringify([version, pdf.fingerprints, pdf.numPages, data.byteLength, hash])
}

export function serializeReferences(links: Map<number, RefLink[]>, signature: string) {
  const targets = new Map<RefDefinition, number>()
  const pages = Array.from(links, ([page, refs]) => [page, refs.map(({ target, label, segments }) => {
    let id = targets.get(target)
    if (id === undefined) { id = targets.size; targets.set(target, id) }
    return [id, label === target.label ? 0 : label, ...segments.flatMap(s => [s.item, s.start, s.end])]
  })])
  const definitions = Array.from(targets.keys(), t => [t.kind, t.number, t.label, t.page, t.x, t.y, ...t.column])
  return JSON.stringify([FORMAT, signature, definitions, pages])
}

export function deserializeReferences(raw: string | null, signature: string, pageCount: number): Map<number, RefLink[]> | null {
  if (!raw) return null
  const validPage = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= pageCount
  const offset = (n: number) => Number.isSafeInteger(n) && n >= 0
  try {
    const [format, stored, definitions, pages] = JSON.parse(raw)
    if (format !== FORMAT || stored !== signature || !Array.isArray(definitions) || !Array.isArray(pages)) return null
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
    return links
  } catch { return null }
}

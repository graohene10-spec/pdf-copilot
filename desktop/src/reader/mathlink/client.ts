import type { layout, PageText, RefLink } from '../references.ts'
import { spanKey, type ModelOutput, type Overrides } from './spans.ts'

export type Batch = { page: PageText; arranged: ReturnType<typeof layout> }
type Links = Map<number, RefLink[]>

// 只在选择本地模型时创建 Worker。逐页传文字和几何信息，不传 PDF 字节或书名。
export function createJob(signal: AbortSignal) {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  let finish!: (result: ModelOutput | null) => void
  const done = new Promise<ModelOutput | null>((resolve) => {
    finish = resolve
  })
  let stopped = false
  function close(result: ModelOutput | null = null) {
    if (stopped) return
    stopped = true
    worker.terminate()
    signal.removeEventListener('abort', cancel)
    finish(result)
  }
  function cancel() {
    close()
  }
  worker.onerror = cancel
  worker.onmessageerror = cancel
  worker.onmessage = ({ data }) => close(data?.links instanceof Map && data.overrides instanceof Map ? data : null)
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  function send(message: Batch | null) {
    if (stopped) return
    try {
      worker.postMessage(message)
    } catch {
      cancel()
    }
  }
  return {
    page(page: PageText, arranged: Batch['arranged']) {
      // 文字项可能带 PDF.js 内部对象，排版结果里已保留文字和文字项索引。
      send({ page: { page: page.page, view: page.view, items: [], styles: page.styles }, arranged })
    },
    result() {
      send(null)
      return done
    },
    cancel,
  }
}

// A rule may have stopped at "3.7" inside "Exercise 3.7.F". A full, typed destination
// can complete exactly that prefix, but must never take over a neighboring reference.
function completesNumber(link: RefLink, old: RefLink) {
  const number = link.target.number
  if (!/^\d+(?:\.\d+)+\.[a-z]$/i.test(number) || link.target.kind !== old.target.kind) return false
  const compact = (s: string) => s.normalize('NFKC').replace(/\s/g, '').replaceAll('·', '.')
  const label = compact(link.label)
  return (
    label.endsWith(number) &&
    compact(old.label) === label.slice(0, -2) &&
    old.segments.every((a) => link.segments.some((b) => a.item === b.item && b.start <= a.start && b.end >= a.end))
  )
}

export function supplement(rules: Links, model: Links | ModelOutput) {
  const additions = model instanceof Map ? model : model.links
  const combined = new Map(rules)
  const delta: Links = new Map()
  const overrides: Overrides = new Map()
  if (!(model instanceof Map)) for (const [page, keys] of model.overrides) {
    const rows = rules.get(page)
    if (!rows) continue
    const hidden = new Set<string>()
    const kept = rows.filter(rule => {
      const key = spanKey(rule.segments)
      if (!keys.has(key)) return true
      const edit = additions.get(page)?.find(x => spanKey(x.segments) === key)
      // Ex. can denote an example. Preserve a nearby named example if the
      // only proposed replacement is an unlabeled exercise number.
      if (edit && /^Ex\.\s*\d/i.test(edit.label) && /^Example\b/i.test(rule.target.label) &&
          Math.abs(rule.target.page - page) <= 1 && /^\d+[.)]/.test(edit.target.label)) return true
      if (edit && rule.target.page === edit.target.page && Math.abs(rule.target.y - edit.target.y) < 1 &&
          Math.abs(rule.target.x - edit.target.x) < 1) return true
      hidden.add(key)
      return false
    })
    if (!hidden.size) continue
    overrides.set(page, hidden)
    if (kept.length) combined.set(page, kept)
    else combined.delete(page)
  }
  let count = 0
  for (const [page, links] of additions) {
    const original = combined.get(page) ?? []
    const active = [...original]
    const accepted: RefLink[] = []
    for (const link of links) {
      const overlaps = (other: RefLink) =>
        other.segments.some((a) => link.segments.some((b) => a.item === b.item && a.start < b.end && b.start < a.end))
      const i = active.findIndex(overlaps)
      if (i < 0) active.push(link)
      else if (
        active[i] === original[i] &&
        completesNumber(link, active[i]) &&
        !active.some((other, j) => i !== j && overlaps(other))
      )
        active[i] = link
      else continue
      accepted.push(link)
      ++count
    }
    if (accepted.length) {
      combined.set(page, active)
      delta.set(page, accepted)
    }
  }
  return { links: combined, count, delta, overrides }
}

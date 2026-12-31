import type { layout, PageText, RefLink } from '../references.ts'

export type Batch = { page: PageText; arranged: ReturnType<typeof layout> }
type Links = Map<number, RefLink[]>

// 只在选择本地模型时创建 Worker。逐页传文字和几何信息，不传 PDF 字节或书名。
export function createJob(signal: AbortSignal) {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  let finish!: (result: Links | null) => void
  const done = new Promise<Links | null>((resolve) => {
    finish = resolve
  })
  let stopped = false
  function close(result: Links | null = null) {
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
  worker.onmessage = ({ data }) => close(data instanceof Map ? data : null)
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

export function supplement(rules: Links, additions: Links) {
  const combined = new Map(rules)
  const delta: Links = new Map()
  let count = 0
  for (const [page, links] of additions) {
    const active = [...(rules.get(page) ?? [])]
    for (const link of links) {
      if (
        active.some((other) =>
          other.segments.some((a) => link.segments.some((b) => a.item === b.item && a.start < b.end && b.start < a.end))
        )
      )
        continue
      active.push(link)
      ++count
    }
    const first = rules.get(page)?.length ?? 0
    if (active.length > first) {
      combined.set(page, active)
      delta.set(page, active.slice(first))
    }
  }
  return { links: combined, count, delta }
}

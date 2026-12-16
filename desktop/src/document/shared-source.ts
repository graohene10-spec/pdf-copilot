// 预判和图视图在阅读器之外共用文档。并发打开只读一次，使用中的预览不受换书影响。
type Resource = { context: { pdf?: import('pdfjs-dist').PDFDocumentProxy; text?: string }; close(): void | Promise<void> }
type Source = { ready: Promise<Resource>; users: number; timer?: ReturnType<typeof setTimeout> }

function createSourcePool(open: (id: string, kind: string) => Promise<Resource>) {
  const sources = new Map<string, Source>()
  return async (id: string, kind: string) => {
    let source = sources.get(id)
    if (!source) {
      const ready = open(id, kind)
      source = { ready, users: 0 }
      sources.set(id, source)
      void ready.catch(() => sources.delete(id))
    }
    clearTimeout(source.timer)
    source.users++
    const resource = await source.ready
    function release() {
      if (--source!.users) return
      source!.timer = setTimeout(() => {
        sources.delete(id)
        void resource.close()
      }, 90_000)
    }
    return { ...resource.context, release }
  }
}

export const borrowSource = createSourcePool(async (id, kind) => {
  const { openAiContext } = await import('./ai-context.mjs')
  return openAiContext({ id, kind }, {}, new AbortController().signal)
})

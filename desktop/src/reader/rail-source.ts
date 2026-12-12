import type { PDFDocumentProxy } from 'pdfjs-dist'

type PageSize = { readonly width: number; readonly height: number }
type RailViewer = {
  readonly pdf: Pick<PDFDocumentProxy, 'numPages' | 'getPage'>
  readonly sizes?: ReadonlyMap<number, PageSize>
  readonly defaultSize?: PageSize
  readonly paintRunning?: boolean
  readonly paintJobs?: readonly unknown[]
  readonly views?: ReadonlyMap<number, unknown>
}

// 栏挂载时取原 PDF 做缓存键。排队和绘制结束时再查正文的绘制状态和页窗口。
export function createRailSource(getViewer: () => RailViewer) {
  return {
    get pdf() { return getViewer().pdf },
    sizeAt(number: number) {
      const viewer = getViewer()
      return viewer.sizes?.get(number) || viewer.defaultSize
    },
    isBusy() {
      const viewer = getViewer()
      return !!(viewer.paintRunning || viewer.paintJobs?.length)
    },
    hasView(number: number) { return !!getViewer().views?.has(number) },
  }
}

export type RailSource = ReturnType<typeof createRailSource>

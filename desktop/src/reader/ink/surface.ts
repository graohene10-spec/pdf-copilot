/** Markdown uses a block's source line in place of a PDF page number. */
export interface InkView { readonly number: number; readonly slot: HTMLElement }
interface InkSize { readonly width: number; readonly height: number }

interface InkSurface {
  readonly views: ReadonlyMap<number, InkView>
  /** Markdown measures the block on demand, after its SVG layer is attached. */
  readonly sizes?: { readonly get: (page: number) => InkSize | undefined }
  readonly defaultSize?: InkSize
}

export type GetInkViewer = () => InkSurface | undefined

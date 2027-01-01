import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { CaptureFrame, CaptureSource, DocumentSelection } from '../document/workspace'
import type { BookmarkPosition as Mark } from '../library/bookmarks'
import type { InkTool } from './ink/model'

// 快照沿用原字段。Markdown 冷启动还可以只带上次保存的字符锚和进度。
type CommonView = { outlineOpen: boolean; search?: { query: string; current: number } }
export type PdfView = CommonView & { page: number; fraction: number; scale: number | null }
export type MdView = CommonView & Pick<Mark, 'line' | 'part' | 'offset' | 'dy'> & {
  progress: number; raw: boolean; fontSize: number; zoom?: number
}
export type MarkdownAnchor = { line: number; part?: number; offset: number; dy?: number; progress: number }
export type View = PdfView | MdView
export type Start = View | MarkdownAnchor

type CommonProps = {
  data: Uint8Array
  initialPage?: number
  zoomStep?: number
  findShortcut?: string
  shortcuts?: Record<string, string>
  rightCapture?: boolean
}
export type PdfProps = CommonProps & {
  documentId?: string
  ocr?: boolean
  referenceMode?: 'rules' | 'mathlink'
  externalPending?: boolean
  sidebarFitEnabled?: boolean
  initialZoom?: 'fit' | number
  fitRequest?: number
  initialView?: PdfView
  pageLayout?: 'single' | 'spread'
  assistantOpen?: boolean
  coverAlone?: boolean
}
export type MdProps = CommonProps & {
  documentId: string
  initialProgress?: number
  fontSize?: number
  contentWidth?: number
  initialView?: MdView | MarkdownAnchor
}

type Box = { x: number; y: number; width: number; height: number }
export type Jump = { page?: number; line?: number; rect?: Box & { space?: 'pdf-points' | 'markdown' } }
type Selection<Space extends string> = Omit<DocumentSelection, 'rect'> & { rect?: Box & { space: Space } }
type CommonEvents = {
  captureStart: [source: CaptureSource]
  progress: [value: { page: number; pageCount: number; progress: number }]
  text: [value: string]
  error: [value: string]
  zoomStep: [value: number]
}
type Leave<Position> = [value: Position, kept: (done: boolean) => void]
export type KeepReturn = (at: Mark) => boolean

// 外壳同步回执。未显示或书签已满时返回 false，下次搜索跳转仍可留签。
export function emitLeave<Position extends Mark>(emit: (event: 'leave', ...args: Leave<NoInfer<Position>>) => void, at: Position): boolean {
  let kept = false
  emit('leave', at, done => { kept = done })
  return kept
}

export type PdfEvents = CommonEvents & {
  ready: [value: { pdf: PDFDocumentProxy; page: number }]
  selection: [value: Selection<'pdf-points'>]
  pageLayout: [value: { pageLayout: 'single' | 'spread'; coverAlone: boolean }]
  present: [value: boolean]
  assistant: []
  leave: Leave<Pick<PdfView, 'page' | 'fraction'>>
}
export type MdEvents = CommonEvents & {
  ready: [value: { text: string; headings: { title: string; id: string; level: number }[] }]
  selection: [value: Selection<'markdown'>]
  fontSizeChange: [value: number]
  leave: Leave<Pick<Mark, 'progress' | 'line' | 'part' | 'offset' | 'dy'>>
}

export type Place = {
  host: HTMLElement; scroller: HTMLElement; shift: number
  top: number; left: number; edge: number; width: number; height: number
}
type Action = () => void | Promise<void>
type Point = { x: number; y: number }

export interface ReaderPort {
  suspend(): void
  resume(): Promise<void>
  isSuspended(): boolean
  getViewState(): View | undefined

  jump(to: Jump): void | Promise<void>
  getOutline(): { title: string; level: number; page?: number }[]
  focusSearch: Action
  toggleOutline: Action
  autoReadTarget?(): import('./auto-read').ReadTarget | undefined
  nextPage: Action
  previousPage: Action
  zoomIn(at?: Point): void | Promise<void>
  zoomOut(at?: Point): void | Promise<void>

  getBookmarkPosition(): Mark | undefined
  bookmarkRatio(at: Mark): number
  goToBookmark(at: Mark): { readonly moving: boolean } | undefined
  bookmarkPlace(at: Mark): Place | null
  bookmarkAt(top: number, left?: number, dock?: 'left' | 'right' | 'free'): Mark | undefined

  toggleCapture(): void
  cancelCapture(): boolean
  clearSelection(): void
  dismissPeek(): boolean
  pickInk(tool: InkTool): void
  getCaptureFrame(selection: DocumentSelection): CaptureFrame | undefined
  watchCapture(selection: DocumentSelection, changed: () => void): () => void

  goToSpot?(spot: import('./pdf-navigation').Spot): Promise<void>
  fitWidth?(): Promise<void>
  togglePresenting?(): Promise<void>
  stopPresenting?(): Promise<void>
  holdPanelResize?(held: boolean, fit?: boolean): void
  freezePaper?(held: boolean): void
  dragWidth?(held: boolean): void
  bookmarkAnchor?(at: Mark): Mark | undefined
  settleAt?(at: Mark): void
}

// 检查脚本通过 App 暴露的原实例读取 PDF 和缓存统计。
export type CacheStats = { suspended: boolean; pages: number; pixels: number; maxPixels?: number }
export interface ReaderDiagnostics {
  getCacheStats(): CacheStats | undefined
  getPdf?(): PDFDocumentProxy | null | undefined
}

export type ReaderInstance = ReaderPort & ReaderDiagnostics

// 两端仍平铺公开这些旧方法，外壳不再依赖它们。
export interface LegacyMethods {
  goToPage(pageOrLine: number, rect?: Jump['rect'], leave?: boolean): void | Promise<void>
  getCaptureElements(selection: DocumentSelection): HTMLElement[]
  getPage(): number
  toggleInk(): void
  exitInk(): boolean
  clearSearch(): void
  getDisplayScale?(): number
  startPresenting?(): Promise<void>
  goToHeading?(id: string): void
  resetZoom?(): void
  getZoom?(): number
  getFontSize?(): number
}

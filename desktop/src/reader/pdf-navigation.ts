import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { PeekDock } from './peek-follow'
import type { RefDefinition } from './ref-links'

/** kind、column：认出来的引用目标是哪一类、在哪一栏（式子编号落点时亮这一栏里的整行式子）。 */
export type Spot = { page: number; x?: number; y?: number; label?: string; kind?: RefDefinition['kind']; column?: [number, number] }

/** PDF 坐标转为页内比例，跳转和切图共用。 */
export async function spotFraction(pdf: PDFDocumentProxy, spot: Spot) {
  if (spot.y === undefined) return 0
  const viewport = (await pdf.getPage(spot.page)).getViewport({ scale: 1 })
  const [, top] = viewport.convertToViewportPoint(spot.x ?? 0, spot.y)
  return Math.max(0, Math.min(1, top / viewport.height))
}

/** at：这一条在页里的高度比例（0 是页顶），和 land 的落点同一个算法；不知道页内位置的条目没有。 */
export type OutlineEntry = { title: string; depth: number; page?: number; dest?: any; spot?: Spot; at?: number }

/** fraction：目标那一处在页面里的高度比例；原书链接只给了页码时没有，卡片从这页第一行字开始。
 *  anchor：链接所在的那一页（不是目标页）；dock：钉住后跟着这一页走还是停在屏幕上、在这一页的什么位置（见 peek-follow）。 */
export type Peek = { id: number; page: number; fraction?: number; label?: string; spot: Spot; left: number; top: number; width: number; height: number; pinned: boolean; anchor?: HTMLElement; dock: PeekDock }

export type SearchMatch = { page: number; segments: { item: number; start: number; end: number }[] }

// 落点离视口上沿留一段：目标那一行上面还看得到一点上文。
export const LAND = 56
export const LINKS = '.ref-link, button.pdf-link'

// Many PDFs space out CJK titles ("经 典 力 学"); join them back for a clean table of contents.
export const tidy = (title: string) => String(title || '').replace(/\s+/g, ' ').trim().replace(/(?<=[\u3400-\u9fff\u3000-\u303f\uff00-\uffef])\s+(?=[\u3400-\u9fff\u3000-\u303f\uff00-\uffef])/g, '')

// 书内超链接：定理、引理、式子这类带编号的引用。读者点「识别」时把整本书的文字读一遍建索引（references.ts），
// 页面画好后在引用处铺一层透明按钮，带一条淡淡的下划线。原书自带的链接在同一处时让给原书。
import { pacer } from './pace.mjs'
import { readPageText } from './page-text.mjs'
import { createReferenceIndex, layout, type PageText, type RefLink, type RefDefinition, type Outline } from './references.ts'
import { createOutlineDetector } from './outline-detect.ts'
import { tidy } from './pdf-navigation.ts'
import { destinationPage } from './geometry.mjs'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

export type { RefLink, RefDefinition }

type ReaderOutline = readonly { title: string; page?: number | null; depth: number }[]

/** 阅读器已解析过的书签直接复用。独立读书时沿用相同的层数、条数和页码解析上限。 */
export async function referenceOutline(pdf: PDFDocumentProxy, resolved?: ReaderOutline): Promise<Outline[]> {
  if (resolved) return resolved.map(({ title, page, depth }) => ({ title, page: page ?? null, depth }))
  const flat: (Outline & { dest: unknown })[] = []
  function flatten(items: Awaited<ReturnType<PDFDocumentProxy['getOutline']>>, depth: number) {
    for (const item of items) {
      if (flat.length >= 1000 || depth > 20) break
      flat.push({ title: tidy(item.title), dest: item.dest, depth, page: null })
      flatten(item.items, depth + 1)
    }
  }
  flatten(await pdf.getOutline() ?? [], 0)
  const pause = pacer()
  for (const item of flat.slice(0, 800)) {
    item.page = await destinationPage(pdf, item.dest).catch(() => null)
    await pause()
  }
  return flat.map(({ title, page, depth }) => ({ title, page, depth }))
}

async function pageText(page: PDFPageProxy, number: number, pdf: PDFDocumentProxy): Promise<PageText> {
  const { items, styles } = await readPageText(page, 'page', pdf)
  return { page: number, items: items as PageText['items'], styles, view: page.view }
}

/** 一页一页取文字，取完整本书再配对（引用常常写在被引的那条前面）。每读完一页报一次读到第几页；stale() 为真就中途放弃。
 *  textless：整本书一个字也没取到（扫描版没有文字层）。
 *  bookmarks 是书自带的目录；它是空的时候同一遍顺带认出一份目录（outline-detect.ts），每页只排版一次，两边共用。
 *  返回的 outline 是认出来的目录（可能一条也没有）；书自带目录时是 undefined。 */
export async function buildReferenceIndex(pdf: PDFDocumentProxy, resolved: ReaderOutline | undefined, stale: () => boolean,
    progress: (pages: number) => void, observe?: (page: PageText, arranged: ReturnType<typeof layout>) => void) {
  const bookmarks = await referenceOutline(pdf, resolved)
  const index = createReferenceIndex({ outline: bookmarks }), detector = bookmarks.length ? null : createOutlineDetector(), pause = pacer(12)
  let textless = true
  async function addPage(text: PageText) {
    globalThis.ocrTrial?.text(text.page, text.items)
    if (textless) textless = !text.items.some(item => item.str?.trim())
    const arranged = layout(text)
    observe?.(text, arranged)
    index.addPage(text, arranged)
    detector?.addPage(text, arranged)
    progress(text.page)
    await pause()
  }

  // PDF.js 读取本页文字时，主线程排上一页，同时预取下一页对象。
  let page = await pdf.getPage(1), previous: PageText | undefined
  for (let number = 1; number <= pdf.numPages; number++) {
    const [content, next] = await Promise.all([
      pageText(page, number, pdf),
      number < pdf.numPages ? pdf.getPage(number + 1) : undefined,
      previous && addPage(previous),
    ])
    if (stale()) return null
    previous = content
    if (next) page = next
  }
  if (previous) await addPage(previous)
  const book = index.finishBook()
  globalThis.ocrTrial?.references(book.links, book.definitions.length)
  return { ...book, textless, bookmarks, outline: detector?.finish() }
}

/** 在一页的链接层里铺引用按钮。位置按页面大小的百分比记：页面先拉伸着等重画时也对得上。 */
export function drawReferenceLinks(view: any, links: RefLink[] | undefined) {
  const old = view.links.querySelectorAll('.ref-link')
  // 先全部量完，最后一次换上：边量边往页面里加按钮，每量一次浏览器都得重排一遍。
  const buttons = links?.length ? referenceButtons(view, links) : []
  for (const node of old) node.remove()
  view.links.append(...buttons)
}

function referenceButtons(view: any, links: RefLink[]) {
  const buttons: HTMLElement[] = [], divs: HTMLElement[] | undefined = view.layer?.textDivs
  if (!divs) return buttons
  const box = view.links.getBoundingClientRect()
  if (!box.width || !box.height) return buttons
  const native = [...view.links.querySelectorAll('.pdf-link')].map((link: Element) => link.getBoundingClientRect())
  const range = document.createRange()
  for (const link of links) {
    const rects: DOMRect[] = []
    for (const { item, start, end } of link.segments) {
      const text = divs[item]?.firstChild
      if (!text || text.nodeType !== Node.TEXT_NODE) continue
      const length = text.textContent!.length
      range.setStart(text, Math.min(start, length)); range.setEnd(text, Math.min(end, length))
      for (const rect of range.getClientRects()) if (rect.width > .5 && rect.height > .5) rects.push(rect)
    }
    if (!rects.length || rects.some(rect => native.some(other => overlap(rect, other)))) continue
    for (const line of lines(rects)) {
      const button = document.createElement('button') as HTMLButtonElement & { refTarget?: RefDefinition }
      button.type = 'button'; button.className = 'ref-link'
      button.setAttribute('aria-label', `跳到${link.target.label}`)
      button.refTarget = link.target
      Object.assign(button.style, { left: percent(line.left - box.left, box.width), top: percent(line.top - box.top, box.height), width: percent(line.right - line.left, box.width), height: percent(line.bottom - line.top, box.height) })
      buttons.push(button)
    }
  }
  return buttons
}

const percent = (value: number, whole: number) => `${(value / whole * 100).toFixed(3)}%`
const overlap = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
/** 同一行上的几段并成一个按钮：编号常被拆成好几个文字块。 */
function lines(rects: DOMRect[]) {
  const out: { left: number; top: number; right: number; bottom: number }[] = []
  for (const rect of rects) {
    const middle = (rect.top + rect.bottom) / 2
    const row = out.find(line => Math.abs((line.top + line.bottom) / 2 - middle) < Math.min(line.bottom - line.top, rect.height) / 2)
    if (!row) { out.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }); continue }
    row.left = Math.min(row.left, rect.left); row.right = Math.max(row.right, rect.right)
    row.top = Math.min(row.top, rect.top); row.bottom = Math.max(row.bottom, rect.bottom)
  }
  return out
}

// Markdown 的书内链接：识别规则和 PDF 是同一套（references.ts），这里只把排好的文档「假装」成几页 PDF 文字交给它。
// 每个标题另起一页（同时是目录里的一项：一个小节一个编号范围，和带目录的 PDF 一样）；一块是一行，块与块隔开 3 个字高，
// 互不相连（不跨块接引用，上一块也不算上文）；一段文字是一个文字项，横坐标按字数往右排，粗体和标题用另一种字体。
// 独立公式的式号单放在这一行最右边、右端对齐，左边留一个字代表公式本身。这里不碰页面，在 node 里就能测。
import { createReferenceIndex, type PdfTextItem } from './references.ts'

/** 一段文字（页面里的一个文字节点；行内公式、行内代码是一个占位字 MARK）。 */
export type MdRun = { text: string; bold: boolean }
/** 按文档顺序的叶子块：段落、列表项自己的字、标题、表格单元格……heading 是标题的层级；tag 是独立公式右边的式号，如 (2.4)。 */
export type MdBlock = { heading?: number; runs: MdRun[]; tag?: string }
/** 一条引用落在第 block 块第 run 段的 [start, end)；一条引用跨几段时有几条，link 相同。target 是被引的那一块。 */
export type MdRefLink = { link: number; block: number; run: number; start: number; end: number; label: string; target: { block: number; label: string } }

/** 行内公式、行内代码在识别时当成这一个字：里面的字不认，前后的字也不会连到一起。 */
export const MARK = '￼'

// 字高 H，每个字宽 W；行与行隔 STEP：识别器把相隔不到 2H 的上一行当上文，不到 1.85H 的两行会接起来认，块与块之间都不该这样。
const H = 10, W = 10, STEP = 3 * H, TOP = 1e6
// 空白段最多一个字宽：比 1.6H 宽的空白会被当成空隙丢掉，再在原处插一个制表符（识别器的「大空隙」记号）。
const SPACE = W
// 式号离这一页最宽的那一行隔 TAG_GAP，页宽至少 MIN_WIDTH：右边距式号的规则要它在栏宽六成以外、行尾贴着栏右沿。
const TAG_GAP = 4 * H, MIN_WIDTH = 60 * W

// 换行、制表符换成等长的空格：识别器只认空格（软换行处的「定理\n3.2」也要认），制表符另有用处。
const flat = (text: string) => text.replace(/[\t\n\r\f\v]/g, ' ')
const widthOf = (text: string) => text.trim() ? text.length * W : Math.min(text.length * W, SPACE)
const item = (str: string, x: number, y: number, fontName: string): PdfTextItem => ({ str, transform: [H, 0, 0, H, x, y], width: widthOf(str), height: H, fontName })

export function markdownReferences(blocks: MdBlock[]): { links: MdRefLink[]; count: number } {
  type Line = { block: number; runs: { run: number; text: string; font: string }[]; tag?: string }
  const pages: Line[][] = [[]], outline: { title: string; page: number; depth: number }[] = []
  for (const [block, { heading, runs, tag }] of blocks.entries()) {
    if (heading) {
      if (pages.at(-1)!.length) pages.push([])
      outline.push({ title: runs.map(run => run.text).join('').trim(), page: pages.length, depth: heading })
    }
    const font = (bold: boolean) => heading || bold ? 'Bold' : 'Body'
    pages.at(-1)!.push({ block, runs: runs.map((run, index) => ({ run: index, text: flat(run.text), font: font(run.bold) })), tag: tag?.trim() || undefined })
  }
  const index = createReferenceIndex({ outline })
  // 每页的文字项是哪一块的哪一段（式号和代表公式的那个字不是任何一段）；每一行（页 / y）是哪一块。
  type Owner = { block: number; run: number } | null
  const owners = new Map<number, Owner[]>(), rows = new Map<string, number>()
  for (const [at, lines] of pages.entries()) {
    const page = at + 1, items: PdfTextItem[] = [], owner: Owner[] = []
    const widest = Math.max(MIN_WIDTH, ...lines.map(line => line.runs.reduce((sum, run) => sum + widthOf(run.text), 0)))
    const right = widest + TAG_GAP + Math.max(0, ...lines.map(line => line.tag ? widthOf(line.tag) : 0))
    for (const [row, line] of lines.entries()) {
      const y = TOP - row * STEP
      rows.set(page + '/' + y, line.block)
      let x = 0
      for (const run of line.runs) {
        if (!run.text) continue
        items.push(item(run.text, x, y, run.font)); owner.push({ block: line.block, run: run.run })
        x += widthOf(run.text)
      }
      if (!line.tag) continue
      // 这一节几乎全是公式时，栏的左沿也还在 0：不然左沿跑到式号那里，式号就不算靠右了。
      if (!line.runs.some(run => run.text.trim())) { items.push(item(MARK, x, y, 'Body')); owner.push(null) }
      items.push(item(line.tag, right - widthOf(line.tag), y, 'Body')); owner.push(null)
    }
    owners.set(page, owner)
    index.addPage({ page, items })
  }
  const links: MdRefLink[] = []
  let count = 0
  for (const [page, list] of [...index.finish().links].sort(([a], [b]) => a - b)) {
    const owner = owners.get(page)!
    for (const { segments, label, target } of list) {
      const block = rows.get(target.page + '/' + (target.y - H))
      // 落在式号上的（同号的式子输给了另一处，降成引用）不铺：它不是正文里的一段字。
      if (block === undefined || segments.some(segment => !owner[segment.item])) continue
      for (const { item, start, end } of segments) links.push({ link: count, block: owner[item]!.block, run: owner[item]!.run, start, end, label, target: { block, label: target.label } })
      count++
    }
  }
  return { links, count }
}

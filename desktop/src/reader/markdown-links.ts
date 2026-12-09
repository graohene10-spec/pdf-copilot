// Markdown 的书内链接在页面上的那一半：从画好的正文里按顺序取叶子块和文字交给 markdown-refs.ts 识别，
// 再把认出来的引用就地包进一个带下划线的行内元素。识别本身在 markdown-refs.ts，这里只管页面。
import { MARK, markdownReferences, type MdBlock } from './markdown-refs.ts'

/** 包着引用的元素上挂的目标：被引的是第几块（按 collectBlocks 的顺序）和它的标签。 */
export type MdRefTarget = { block: number; label: string }
export type MdRefElement = HTMLElement & { refTarget?: MdRefTarget }
export const REF_CLASS = 'md-ref-link'

// 叶子块：段落、列表项自己的字、标题、表格单元格、独立公式……套在里面的块各算各的。
const LEAF = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, blockquote, figcaption, .markdown-math'
// 整个不看：代码块、文档里画出来的图解、助手的释义、手写标记、脚注的返回箭头。
const SKIP = 'pre, script, style, .iui, .explain-host, .ink-layer, .citation-highlight, .formula-notice, .footnote-backref, button, input, select, textarea'
// 行内公式、行内代码：整个算一个占位字。
const MARKED = 'code, .katex, .katex-display'

/** 正文里的叶子块（按文档顺序）、每块对应的元素、每块每一段对应的文字节点（占位字是 null）。 */
export type Collected = { blocks: MdBlock[]; elements: HTMLElement[]; nodes: (Text | null)[][] }

export function collectBlocks(article: HTMLElement): Collected {
  const blocks: MdBlock[] = [], elements: HTMLElement[] = [], nodes: (Text | null)[][] = []
  const index = new Map<Element, number>()
  const owner = (element: Element) => {
    const leaf = element.closest<HTMLElement>(LEAF)
    if (!leaf || !article.contains(leaf) || leaf === article) return -1
    let at = index.get(leaf)
    if (at === undefined) {
      at = blocks.length
      index.set(leaf, at)
      const level = /^H([1-6])$/.exec(leaf.tagName)
      blocks.push(level ? { heading: Number(level[1]), runs: [] } : { runs: [] }); elements.push(leaf); nodes.push([])
    }
    return at
  }
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node instanceof Text) return NodeFilter.FILTER_ACCEPT
      const element = node as Element
      if (element.matches(SKIP)) return NodeFilter.FILTER_REJECT
      // 独立公式：这一块只有右边的式号（\tag{…}）。
      if (element.matches('.markdown-math')) {
        const at = owner(element), tag = element.querySelector('.katex-html .katex-tag, .katex-html .tag')?.textContent?.trim()
        if (at >= 0 && tag) blocks[at]!.tag = tag
        return NodeFilter.FILTER_REJECT
      }
      if (element.matches(MARKED)) {
        const at = owner(element)
        if (at >= 0) { blocks[at]!.runs.push({ text: MARK, bold: false }); nodes[at]!.push(null) }
        return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_SKIP
    },
  })
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text, parent = text.parentElement
    if (!parent || !text.data) continue
    const at = owner(parent)
    if (at < 0) continue
    const strong = parent.closest('strong, b')
    blocks[at]!.runs.push({ text: text.data, bold: !!strong && elements[at]!.contains(strong) })
    nodes[at]!.push(text)
  }
  return { blocks, elements, nodes }
}

/** 拆掉已经铺上的引用（重新识别、同一份正文又画了一遍时），文字节点并回原样。 */
export function clearReferenceLinks(article: HTMLElement) {
  const parents = new Set<Node>()
  for (const link of article.querySelectorAll(`.${REF_CLASS}`)) {
    if (link.parentNode) parents.add(link.parentNode)
    link.replaceWith(...link.childNodes)
  }
  for (const parent of parents) parent.normalize()
}

/** 识别一遍、把认出来的引用包起来，返回包了几处。作者自己写的链接里的不包（让给它，和 PDF 让给原书的链接一样），
 *  落在公式、代码上的也不包。一处引用跨几段字时每段包一个，只有第一段能用键盘聚焦。 */
export function layReferenceLinks(article: HTMLElement, collected: Collected) {
  const { links } = markdownReferences(collected.blocks)
  const groups = new Map<number, typeof links>()
  for (const link of links) { if (!groups.has(link.link)) groups.set(link.link, []); groups.get(link.link)!.push(link) }
  type Piece = { node: Text; start: number; end: number; first: boolean; label: string; target: MdRefTarget }
  const pieces: Piece[] = []
  let count = 0
  for (const parts of groups.values()) {
    const nodes = parts.map(part => collected.nodes[part.block]?.[part.run])
    if (nodes.some(node => !node || !node.isConnected || node.parentElement?.closest(`a, .${REF_CLASS}`))) continue
    count++
    for (const [index, part] of parts.entries()) pieces.push({ node: nodes[index]!, start: part.start, end: part.end, first: !index, label: part.label, target: { ...part.target } })
  }
  const byNode = new Map<Text, Piece[]>()
  for (const piece of pieces) { if (!byNode.has(piece.node)) byNode.set(piece.node, []); byNode.get(piece.node)!.push(piece) }
  for (const [node, list] of byNode) {
    // 同一个文字节点里的几处从后往前包：前面的位置不受影响。
    for (const piece of list.sort((a, b) => b.start - a.start)) {
      if (piece.end > node.length || piece.start >= piece.end) continue
      if (piece.end < node.length) node.splitText(piece.end)
      const inner = piece.start > 0 ? node.splitText(piece.start) : node
      const wrap = document.createElement('span') as MdRefElement
      wrap.className = REF_CLASS
      wrap.refTarget = piece.target
      if (piece.first) { wrap.tabIndex = 0; wrap.setAttribute('role', 'link'); wrap.setAttribute('aria-label', `跳到${piece.target.label}`) }
      inner.replaceWith(wrap)
      wrap.append(inner)
    }
  }
  return count
}

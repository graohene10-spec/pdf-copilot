// ---- 书签：钉在原文的某一块上（行号 + 块里的几分之几），正文换宽度重新断行时跟着那段文字走 ----
// 书签标的是「当时窗口顶端」那一行，和阅读位置一样取视口上沿往下 20px 处。
// 旧书签只记了整篇的滚动比例：宽度一变，同一个比例就落到别的段落上；它们在 App 里第一次排好版时补上行号。
// 长段落换宽度后高度不按比例变，part 会差一两行：书签另记那一行第一个字是块里第几个字（offset）和标记线在那一行里往下几像素（dy）。
// 排版没变就回到原来的像素；变了就停在那个字那一行的上沿。
import { groupAtY } from './markdown-blocks.ts'
export type MarkdownMark = { progress?: number; line?: number; part?: number; offset?: number; dy?: number }
export const MARK_LINE = 20

type AnchorReader = {
  sourceBlocks(): readonly HTMLElement[]
  readonly scroll: HTMLElement | undefined
  readonly stage: HTMLElement | undefined
  readonly body: HTMLElement | undefined
  readonly active: boolean
  readonly rendered: boolean
  readonly raw: boolean
  readonly zoom: number
  readonly heavy: boolean
  readonly totalLines: number
}

// 块里的正文按顺序一个个文字节点走。公式（KaTeX）跳过：它的字上下错落，不按行排，整段公式本来也不会重新断行。
function textWalker(block: HTMLElement) {
  return document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node instanceof Text ? NodeFilter.FILTER_ACCEPT : (node as Element).classList.contains('katex') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
  })
}
/** 视口高度 top 那一行的第一个字（第一个底边在 top 以下的字）：块里第几个字、它的上沿。块里没有字（图片、整段公式）就是 undefined。 */
function charAt(block: HTMLElement, top: number) {
  const walker = textWalker(block), range = document.createRange()
  let count = 0
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (box.height && box.bottom > top) {
      // 一个文字节点里的行从上往下排：二分找那个字，只量十来个字。被合并掉的空格量不出高度，算作在上面。
      let low = 0, high = node.length - 1
      while (low < high) {
        const middle = (low + high) >> 1
        range.setStart(node, middle); range.setEnd(node, middle + 1)
        const char = range.getBoundingClientRect()
        if (char.height && char.bottom > top) high = middle; else low = middle + 1
      }
      range.setStart(node, low); range.setEnd(node, low + 1)
      return { offset: count + low, top: range.getBoundingClientRect().top }
    }
    count += node.length
  }
}
/** 反过来：块里第 offset 个字那一行的上沿（视口坐标）。找不到（原文改过）就是 undefined。 */
function offsetTop(block: HTMLElement, offset: number) {
  const walker = textWalker(block), range = document.createRange()
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (offset < node.length) {
      range.setStart(node, offset); range.setEnd(node, offset + 1)
      const box = range.getBoundingClientRect()
      return box.height ? box.top : undefined
    }
    offset -= node.length
  }
}

export function createMarkdownAnchor(reader: AnchorReader) {
  function blockForLine(line: number) {
    const blocks = reader.sourceBlocks()
    let low = 0, high = blocks.length - 1
    while (low <= high) {
      const mid = (low + high) >> 1
      if (Number(blocks[mid]!.dataset.sourceLine) <= line) low = mid + 1; else high = mid - 1
    }
    return blocks[high]
  }
  function blockAtTop(top: number) {
    const groups = reader.heavy && reader.body?.children
    if (groups && groups.length) {
      for (let i = groupAtY(groups, top); i >= 0; i--) {
        const local = groups[i]!.querySelectorAll<HTMLElement>('[data-source-line]')
        for (let j = local.length - 1; j >= 0; j--) {
          const block = local[j]!
          if (Number(block.dataset.sourceLine) > 0 && block.getBoundingClientRect().top <= top) return block
        }
      }
      return reader.sourceBlocks()[0]
    }
    const blocks = reader.sourceBlocks()
    let low = 0, high = blocks.length - 1
    while (low <= high) {
      const middle = (low + high) >> 1
      if (blocks[middle]!.getBoundingClientRect().top <= top) low = middle + 1; else high = middle - 1
    }
    return blocks[high] || blocks[0]
  }

  /** 滚动内容里的一个高度落在哪一块、块里的几分之几。precise：再记下那一行的第一个字（只在建书签、补旧书签时算）。 */
  function anchorAt(y: number, precise = false) {
    const view = reader.scroll
    if (!view) return {}
    const top = view.getBoundingClientRect().top + y - view.scrollTop
    // 初次打开停在文首留白里，只查第一块，先不遍历整篇建行号索引或二分量屏外公式。
    if (!view.scrollTop) {
      const first = reader.body?.querySelector('[data-source-line]')
      if (first && first.getBoundingClientRect().top > top) return {}
    }
    const found = blockAtTop(top), first = found?.getBoundingClientRect()
    // 在第一块正文上面（文首的留白）：没有行可锚，按比例记，回来就是最顶上。
    if (!found || !first || first.top > top) return {}
    // 回来时按行号找块用的是 blockForLine（同一行上套着几层时取最里面那层）：比例和字都在那一块里算，两边才对得上。
    const line = Number(found.dataset.sourceLine), block = blockForLine(line)!, box = block === found ? first : block.getBoundingClientRect()
    const part = box.height ? Math.round(Math.max(0, Math.min(1, (top - box.top) / box.height)) * 10000) / 10000 : 0
    const char = precise ? charAt(block, top) : undefined
    // dy 按没缩放的像素记。
    return char ? { line, part, offset: char.offset, dy: Math.round((top - char.top) / reader.zoom * 10) / 10 } : { line, part }
  }

  /** 反过来：书签那一行现在在滚动内容里的高度。没有行号（旧书签）就是 undefined。 */
  function anchorY(position: MarkdownMark) {
    const view = reader.scroll
    if (!view || !position.line) return undefined
    const target = blockForLine(position.line)
    if (!target) return undefined
    const port = view.getBoundingClientRect(), box = target.getBoundingClientRect()
    // 那个字只给视口附近的书签找（看得见的页签、快到了的落点）；远处的按比例就够，省得每次都量一遍所有书签。
    const near = position.offset !== undefined && box.bottom > port.top - port.height && box.top < port.bottom + port.height
    const head = near ? offsetTop(target, position.offset!) : undefined
    let top = box.top + box.height * (position.part || 0)
    // 排版没变时，按比例算的高度正好落在「那一行 + dy」上：回到原来的像素。对不上（宽度、字号变过）就停在那一行的上沿。
    if (head !== undefined) top = position.dy !== undefined && Math.abs(head + position.dy * reader.zoom - top) <= 1 ? head + position.dy * reader.zoom : head
    return top - port.top + view.scrollTop
  }

  /** 一个阅读位置怎么回去：记了那一行的字，或者长文记了第几行（只记了比例的按比例折成行号），就按行落位；
   *  否则（文首之上、短文没记到字）按比例。新开的一栏和原来那一栏都按这一条，两边才落在同一处。 */
  function lineTarget(position: MarkdownMark): MarkdownMark | undefined {
    const line = position.line || 0, part = position.part || 0, progress = position.progress || 0
    if (line > 0 && position.offset !== undefined) return { line, part, offset: position.offset, dy: position.dy }
    if (!reader.heavy || line <= 0 || !(line > 1 || part > 0 || progress > 0)) return undefined
    return line <= 1 && progress > 0 ? { line: Math.round(progress * (reader.totalLines - 1)) + 1, part } : { line, part }
  }

  /** 书签对应的滚动位置（scrollTop）。 */
  function markTop(position: MarkdownMark) {
    const view = reader.scroll!, y = reader.rendered && !reader.raw ? anchorY(position) : undefined
    return y === undefined ? Math.max(0, view.scrollHeight - view.clientHeight) * (position.progress ?? 0) : y - MARK_LINE
  }

  function bookmarkRatio(position: MarkdownMark) {
    const view = reader.scroll
    if (!reader.active || !view || !position.line) return Math.max(0, Math.min(1, position.progress ?? 0))
    return Math.max(0, Math.min(1, markTop(position) / Math.max(1, view.scrollHeight - view.clientHeight)))
  }

  /** 书签在纸这一层里的位置：挂在纸所在的那一层（host），坐标相对它的左上角；left 是纸的右边。shift 是这一层在滚动内容里的起点。 */
  function bookmarkPlace(position: MarkdownMark) {
    const view = reader.scroll, host = reader.stage, sheet = reader.body
    if (!reader.active || !view || !host || !sheet || reader.raw) return null
    const viewBox = view.getBoundingClientRect(), hostBox = host.getBoundingClientRect()
    const shift = hostBox.top - viewBox.top + view.scrollTop
    return {
      host, scroller: view, shift,
      top: markTop(position) - shift,
      left: sheet.getBoundingClientRect().right - hostBox.left,
      edge: sheet.getBoundingClientRect().left - hostBox.left,
      width: host.offsetWidth + 28, height: host.offsetHeight,
    }
  }
  /** 反过来：纸这一层里的一个高度对应的书签位置（拖动书签时用）。最后一屏里的位置比例超过 1。 */
  function bookmarkAt(top: number) {
    const view = reader.scroll, host = reader.stage
    if (!reader.active || !view || !host || reader.raw) return undefined
    const y = top + host.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
    return { progress: Math.max(0, Math.min(3, y / Math.max(1, view.scrollHeight - view.clientHeight))), ...anchorAt(y + MARK_LINE, true) }
  }

  return { blockForLine, blockAtTop, anchorAt, anchorY, lineTarget, markTop, bookmarkRatio, bookmarkPlace, bookmarkAt }
}

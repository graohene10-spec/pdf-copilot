/**
 * 选中的文字，公式换回 TeX 源码。
 * KaTeX 排出来的公式在页面上是一堆拆开的小块，外加一份隐藏的 MathML：直接取字会变成一行一个符号。
 * 选区的头尾落在公式中间时，把整个公式算进来。
 */
export function rangeText(source: Range): string {
  const range = source.cloneRange()
  const formulaOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('.katex')
  const head = formulaOf(range.startContainer), tail = formulaOf(range.endContainer)
  if (head) range.setStartBefore(head.closest('.katex-display') || head)
  if (tail) range.setEndAfter(tail.closest('.katex-display') || tail)
  const fragment = range.cloneContents()
  if (!fragment.querySelector('.katex')) return range.toString().trim()
  for (const formula of fragment.querySelectorAll('.katex')) {
    const tex = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
    const display = formula.closest('.katex-display')
    const text = tex ? (display ? `\n$$${tex}$$\n` : `$${tex}$`) : ''
    ;(display || formula).replaceWith(document.createTextNode(text))
  }
  // 块级元素之间补上换行（cloneContents 的 textContent 不带）。
  for (const block of fragment.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, dt, dd, figcaption')) block.append(document.createTextNode('\n'))
  return (fragment.textContent || '').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
export function selectionText(selection: Selection | null): string {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return ''
  return Array.from({ length: selection.rangeCount }, (_, index) => rangeText(selection.getRangeAt(index))).join('\n')
}
/** 复制时也一样：选区里有公式，剪贴板里放 TeX 源码，而不是一列拆开的符号。 */
export function installFormulaCopy() {
  const copy = (event: ClipboardEvent) => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || !selection.rangeCount || !event.clipboardData) return
    const root = selection.getRangeAt(0).commonAncestorContainer
    const element = root instanceof Element ? root : root.parentElement
    if (!element || element.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return
    if (!element.closest('.katex') && !element.querySelector('.katex')) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', selectionText(selection))
  }
  document.addEventListener('copy', copy)
  return () => document.removeEventListener('copy', copy)
}

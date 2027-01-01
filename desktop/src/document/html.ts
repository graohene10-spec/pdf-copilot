// 在没有浏览上下文的文档里解析，输入节点永远不挂到主窗口。
// 阅读、检索、书签和助手共用同一套正文行号，和源文件是否压成一行无关。
export function decodeHtml(bytes: Uint8Array) {
  const head = new TextDecoder().decode(bytes.subarray(0, 4096))
  const charset = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w.-]+)/i.exec(head)?.[1]
  if (charset && !(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) {
    try { return new TextDecoder(charset).decode(bytes) } catch { /* 未知声明按 UTF-8 读取 */ }
  }
  return new TextDecoder().decode(bytes)
}
export function parseInert(source: string) {
  const doc = document.implementation.createHTMLDocument('')
  doc.documentElement.innerHTML = source
  return doc
}

const allowed = new Set(('article aside header main footer nav section div address p h1 h2 h3 h4 h5 h6 blockquote ' +
  'ol ul li dl dt dd pre code kbd samp var figure figcaption table colgroup col caption thead tbody tfoot tr th td ' +
  'a img br hr wbr span b i em strong del ins s mark u sub sup small abbr cite q time ruby rt rp bdi bdo details summary').split(' '))
const skip = new Set(('head title meta base link style script noscript template iframe frame frameset embed object applet ' +
  'form input button textarea select option datalist audio video canvas source track portal noembed noframes').split(' '))
const wrappers = new Set('article aside header footer main nav section div'.split(' '))
const block = new Set('p h1 h2 h3 h4 h5 h6 address pre li dt dd blockquote tr figcaption caption summary hr'.split(' '))
const inline = new Set('a img br wbr span b i em strong del ins s mark u sub sup small abbr cite q time ruby rt rp bdi bdo kbd samp var code'.split(' '))
const htmlNS = 'http://www.w3.org/1999/xhtml'
const raster = /^data:image\/(?:png|jpe?g|gif|bmp|avif|webp);base64,[\w+/=\s]+$/i
export function localAsset(value: string, folder = '') {
  let path: string
  try { path = decodeURIComponent(value.split(/[?#]/, 1)[0]).replaceAll('\\', '/') } catch { return }
  if (!path || path.startsWith('/') || /[:\x00-\x1f]/.test(path)) return
  const parts = folder ? folder.split('/') : []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') { if (!parts.length) return; parts.pop() }
    else parts.push(part)
  }
  return parts.join('/')
}
export const imagePath = (value: string, folder = '') => {
  const path = localAsset(value, folder)
  return path && /\.(?:png|jpe?g|gif|bmp|avif|webp|svg)$/i.test(path) ? path : undefined
}

function image(source: Element, out: HTMLElement, images: string[]) {
  const src = (source.getAttribute('src') || source.getAttribute('data-src') || '').trim()
  const alt = source.getAttribute('alt') || ''
  out.setAttribute('alt', alt)
  out.setAttribute('loading', 'lazy')
  out.setAttribute('decoding', 'async')
  if (raster.test(src)) out.setAttribute('src', src)
  else {
    const path = imagePath(src)
    if (path) out.dataset.bookImage = String(images.push(path) - 1)
    else if (!alt) out.setAttribute('alt', '图片未加载')
  }
}
function link(value: string, out: HTMLElement, original: boolean) {
  if (value.startsWith('#')) out.setAttribute('href', original ? 'about:srcdoc' + value : value)
  else if (!original && /^(https?:\/\/|mailto:)/i.test(value)) {
    out.setAttribute('href', value)
    out.setAttribute('target', '_blank')
    out.setAttribute('rel', 'noopener noreferrer')
  }
}
function presentation(source: Element, out: HTMLElement) {
  for (const name of ['class', 'id', 'style', 'lang', 'dir', 'align', 'valign', 'bgcolor', 'color', 'open']) {
    if (source.hasAttribute(name)) out.setAttribute(name, source.getAttribute(name)!)
  }
}

/** 仅原网页沙箱保留作者的 CSS 和标识符。两个视图都从空白节点重建，绝不拷贝事件、srcset 或任意 URL。 */
export function htmlTree(source: string, original: boolean) {
  const input = parseInert(source)
  const doc = document.implementation.createHTMLDocument('')
  const images: string[] = []
  const anchors = new Map<string, string>()
  if (original) {
    presentation(input.documentElement, doc.documentElement)
    if (input.body) presentation(input.body, doc.body)
  }
  let serial = 0
  function copy(node: Node, parent: HTMLElement) {
    if (node.nodeType === Node.TEXT_NODE) { parent.append(node.textContent || ''); return }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as Element, tag = element.localName
    if (element.namespaceURI !== htmlNS || skip.has(tag) || element.hasAttribute('hidden')) return
    if (!original && (element.getAttribute('aria-hidden') === 'true' || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(element.getAttribute('style') || ''))) return
    const target = allowed.has(tag) ? doc.createElement(tag) : parent
    if (target !== parent) {
      if (original) presentation(element, target)
      else {
        const id = element.id || (tag === 'a' && element.getAttribute('name'))
        if (id && !anchors.has(id)) { target.id = 'html-target-' + ++serial; anchors.set(id, target.id) }
        if (tag === 'details') target.setAttribute('open', '')
      }
      for (const key of ['width', 'height', 'colspan', 'rowspan', 'start']) {
        const v = element.getAttribute(key)
        if (v && /^\d{1,5}$/.test(v)) target.setAttribute(key, v)
      }
      if (tag === 'img') image(element, target, images)
      if (tag === 'a') link((element.getAttribute('href') || '').trim(), target, original)
      if (tag === 'code' && !original) {
        const language = /\blanguage-([\w+-]+)/i.exec(element.className)?.[1]
        if (language) target.className = 'language-' + language
      }
      parent.append(target)
    }
    for (let child = node.firstChild; child; child = child.nextSibling) copy(child, target)
  }
  if (input.body) for (const node of input.body.childNodes) copy(node, doc.body)
  return { input, doc, images, anchors }
}

export function htmlArticle(source: string, render = true) {
  const { input, doc, images, anchors } = htmlTree(source, false)
  const headings: { title: string; id: string; level: number; line: number }[] = []
  const lines: string[] = []
  const blocks: HTMLElement[] = []
  // 展平外层布局容器，长文章依旧能按八块一组跳过屏外排版。保留容器本身的跳转目标。
  let paragraph: HTMLElement | undefined
  function collect(node: Node) {
    const el = node as HTMLElement
    if (node.nodeType === Node.TEXT_NODE || inline.has(el.localName)) {
      if (!paragraph && node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) return
      if (!paragraph) { paragraph = doc.createElement('p'); blocks.push(paragraph) }
      paragraph.append(node)
    } else if (wrappers.has(el.localName)) {
      paragraph = undefined
      const start = blocks.length
      for (const child of [...el.childNodes]) collect(child)
      if (el.id) {
        const mark = doc.createElement('span')
        mark.id = el.id
        if (blocks[start]) blocks[start].prepend(mark)
        else blocks.push(mark)
      }
      paragraph = undefined
    } else {
      paragraph = undefined
      blocks.push(el)
    }
  }
  for (const child of [...doc.body.childNodes]) collect(child)
  if (!blocks.length) {
    const empty = doc.createElement('p')
    empty.textContent = '没有可显示的静态正文。此页面可能需要运行脚本。'
    blocks.push(empty)
  }
  if (input.title.trim() && !blocks.some(el => /^h[1-6]$/.test(el.localName))) {
    const title = doc.createElement('h1')
    title.textContent = input.title.trim()
    blocks.unshift(title)
  }
  let h2 = 0
  function number(node: Node, row: number, preserve = false) {
    if (node.nodeType === Node.TEXT_NODE) {
      const content = node.textContent || ''
      lines[row] += preserve ? content : content.replace(/\s+/g, ' ')
      return
    }
    const el = node as HTMLElement, tag = el.localName
    if (block.has(tag) && lines[row]?.trim()) row = lines.push('') - 1
    if (block.has(tag)) el.dataset.sourceLine = String(row + 1)
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1)), title = el.textContent?.replace(/\s+/g, ' ').trim() || ''
      if (!el.id) el.id = 'heading-' + (headings.length + 1)
      if (level === 2) { el.dataset.sec = String(++h2); el.dataset.secArt = String((h2 - 1) % 5) }
      headings.push({ title, id: el.id, level, line: row + 1 })
      lines[row] += '#'.repeat(level) + ' '
    }
    if (tag === 'a') {
      const href = el.getAttribute('href') || ''
      if (href.startsWith('#')) {
        let key = href.slice(1)
        try { key = decodeURIComponent(key) } catch { /* 保留原值 */ }
        if (anchors.has(key)) el.setAttribute('href', '#' + anchors.get(key))
      }
    }
    if (tag === 'img') lines[row] += el.getAttribute('alt') || ''
    if (tag === 'br' || tag === 'td' || tag === 'th') lines[row] += ' '
    for (const child of node.childNodes) number(child, lines.length - 1, preserve || tag === 'pre')
  }
  const content = blocks.map(el => {
    const row = lines.push('') - 1
    el.dataset.sourceLine = String(row + 1)
    number(el, row)
    return render ? el.outerHTML : ''
  })
  return { text: lines.map(line => line.trim().replace(/\r?\n/g, ' ')).join('\n'), headings, content, images }
}

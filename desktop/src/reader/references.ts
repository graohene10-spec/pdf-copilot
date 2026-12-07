export type PdfTextItem = { str: string; dir?: string; transform: number[]; width: number; height: number; fontName?: string; hasEOL?: boolean }
export type PageText = { page: number; items: PdfTextItem[]; styles?: Record<string, { fontFamily?: string }>; view?: number[] }
export type Segment = { item: number; start: number; end: number }
export type RefKind = 'theorem' | 'lemma' | 'proposition' | 'corollary' | 'definition' | 'example' | 'exercise' | 'remark' | 'axiom' | 'property' | 'equation' | 'figure' | 'table' | 'algorithm'
/** column：目标所在那一栏的横向范围（页面坐标），双栏页以栏缝为界。 */
export type RefDefinition = { kind: RefKind; number: string; label: string; page: number; x: number; y: number; column: [number, number] }
export type RefLink = { segments: Segment[]; label: string; target: RefDefinition }
type Outline = { title: string; page: number | null; depth: number }

const aliases: Record<RefKind, string> = {
  theorem: '定理 theorem thm', lemma: '引理 lemma lem', proposition: '命题 proposition prop',
  corollary: '推论 corollary corollaries cor', definition: '定义 definition def', example: '例题 例 example ex',
  exercise: '习题 exercise', remark: '注记 注 remark rem', axiom: '公理 axiom', property: '性质 property properties',
  equation: '公式 方程 式 equation eq', figure: '图 figure fig', table: '表 table', algorithm: '算法 algorithm',
}
const kinds = new Map<string, RefKind>()
for (const [kind, names] of Object.entries(aliases)) {
  for (const name of names.split(' ')) {
    kinds.set(name, kind as RefKind)
    if (/^[a-z]/.test(name) && !/[ys]$/.test(name)) kinds.set(name + 's', kind as RefKind)
  }
}
const words = [...kinds.keys()].sort((a, b) => b.length - a.length)
const keyword = '(?:' + words.filter(w => !/^[a-z]/.test(w)).join('|') +
  '|(?<![a-z])(?:' + words.filter(w => /^[a-z]/.test(w)).join('|') + ')\\.?(?![a-z]))'
const digits = "\\d+(?: *[.·-] *\\d+)*[a-z]?(?: *['″‴]+)?(?![a-z0-9_'″‴]| *[./·-][ .·-]*\\d)"
const tag = '\\( *' + digits + ' *\\)'
const token = new RegExp('(' + keyword + ') *(' + tag + '|' + digits + ')|(' + tag + ')', 'ig')
const nextNumber = new RegExp(' *(?:and\\b|to\\b|和|与|及|或|至|到|、|[,，]|[–—~～]) *(' + tag + '|' + digits + ')', 'iy')
const endsWithLabel = new RegExp(keyword + ' *$', 'i')
const sharedCounter = new Set<RefKind>(['theorem', 'lemma', 'proposition', 'corollary'])
const simple = (number: string) => !number.includes('.')

// 只做等长替换，正则的 UTF-16 下标可直接切回原文。
function fold(text: string) {
  return text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[′’‘ʹ]/g, "'").replace(/[‐‑−]/g, '-').replace(/[\u00a0\u3000]/g, ' ')
}
function numberOf(s: string) { return s.replace(/[() ]/g, '').replace(/[·-]/g, '.').replace(/″/g, "''").replace(/‴/g, "'''") }

type Box = { item: number; str: string; x: number; y: number; right: number; h: number; font?: string }
type Row = { y: number; boxes: Box[] }
type Line = { boxes: Box[]; offsets: number[]; text: string; x: number; right: number; y: number }
/** left / right：栏里正文的左右沿（估计）；span：这一栏在页面上占的横向范围。 */
type Column = { lines: Line[]; left: number; right: number; span: [number, number] }
function quantile(values: number[], q: number) {
  return values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)]
}

// 双栏需要持续的通栏空隙，且两侧都有正文；孤立的右端公式号不能分栏。
function gutter(rows: Row[], left: number, right: number, h: number) {
  const width = right - left
  let best = 0, split = Infinity
  for (let n = 8; n <= 12; n++) {
    const x = left + width * n / 20
    let before = 0, after = 0, crossed = 0
    for (const { boxes } of rows) {
      const ink = boxes.filter(b => b.str.trim())
      if (!ink.length) continue
      if (ink.some(b => b.x < x + h * .45 && b.right > x - h * .45)) { crossed++; continue }
      const rhs = ink.filter(b => b.x > x)
      if (rhs.length && rhs[0].x < x + width * .15 && rhs.at(-1)!.right - rhs[0].x > width * .16) after++
      if (ink[0].x < left + width * .16 && ink.some(b => b.right > left + width * .2 && b.right < x)) before++
    }
    const score = Math.min(before, after) - crossed * 2
    if (after >= 2 && before >= 2 && score > best) { best = score; split = x }
  }
  return split
}

function makeLine(boxes: Box[], h: number): Line {
  let text = ''
  const offsets: number[] = []
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i], gap = i ? b.x - boxes[i - 1].right : 0
    if (gap > h * 1.6) text += '\t'
    else if (gap > h * .15 && !/\s$/.test(text) && !/^\s/.test(b.str)) {
      const splitGlyphs = /[\d０-９]$/.test(text) && /^[\d０-９]/.test(b.str) ||
        /\p{Script=Han}$/u.test(text) && /^\p{Script=Han}/u.test(b.str)
      if (!splitGlyphs || gap >= h * .32) text += ' '
    }
    offsets.push(text.length)
    text += b.str
  }
  return { boxes, offsets, text, x: boxes[0].x, right: boxes.at(-1)!.right, y: boxes[0].y }
}

function layout(page: PageText) {
  const boxes: Box[] = []
  for (const [item, it] of page.items.entries()) {
    if (!it.str || it.dir === 'ttb' || it.dir === 'rtl' || Math.abs(it.transform[1]) > Math.abs(it.transform[0]) * .2) continue
    const h = it.height || Math.abs(it.transform[3])
    if (!it.str.trim() && it.width > h * 1.6) continue
    boxes.push({ item, str: it.str, x: it.transform[4], y: it.transform[5], right: it.transform[4] + it.width, h, font: it.fontName })
  }
  const ink = boxes.filter(b => b.str.trim())
  const h = quantile(ink.map(b => b.h), .5) || 1
  const rows: Row[] = []
  for (const b of boxes.sort((a, b) => b.y - a.y)) {
    let row = rows.at(-1)
    if (!row || row.y - b.y > h * .38) { row = { y: b.y, boxes: [] }; rows.push(row) }
    row.boxes.push(b)
  }
  for (const row of rows) row.boxes.sort((a, b) => a.x - b.x)
  const from = ink.reduce((x, b) => Math.min(x, b.x), Infinity), to = ink.reduce((x, b) => Math.max(x, b.right), -Infinity)
  const split = gutter(rows, from, to, h)
  const columns: Column[] = []
  for (const rightSide of Number.isFinite(split) ? [false, true] : [false]) {
    const lines: Line[] = []
    for (const row of rows) {
      const part = row.boxes.filter(b => (b.x >= split) === rightSide)
      while (part.length && !part[0].str.trim()) part.shift()
      while (part.length && !part.at(-1)!.str.trim()) part.pop()
      if (part.length) lines.push(makeLine(part, h))
    }
    // 单栏页是整页的字；双栏页两栏在栏缝处分开，和上面按栏缝分字的规则一致。
    const span: [number, number] = rightSide ? [split, to] : [from, Math.min(split, to)]
    if (lines.length) columns.push({ lines, left: quantile(lines.map(l => l.x), .1), right: quantile(lines.map(l => l.right), .96), span })
  }
  return { columns, h }
}

function segmentsOf(line: Line, start: number, end: number): Segment[] {
  const segments: Segment[] = []
  for (const [i, b] of line.boxes.entries()) {
    const from = Math.max(0, start - line.offsets[i]), to = Math.min(b.str.length, end - line.offsets[i])
    if (from < to) segments.push({ item: b.item, start: from, end: to })
  }
  return segments
}
function boxAt(line: Line, offset: number) {
  const i = line.offsets.findLastIndex(start => start <= offset)
  const b = line.boxes[i]
  return { b, x: b.x + (offset - line.offsets[i]) * (b.right - b.x) / b.str.length }
}

type Candidate = { kind: RefKind; number: string; label: string; segments: Segment[]; qualified: boolean }
type Entry = Candidate | RefDefinition
type Mark = { margin: string; heading: boolean; entries: Entry[] }

// 页边小字可直接排除，其余可疑行保留指纹，待跨页核对。
function marginKey(line: Line, view: number[] | undefined, h: number, outer: boolean) {
  if (!outer || !view) return ''
  const pos = (line.y - view[1]) / (view[3] - view[1])
  if (pos > .12 && pos < .87) return ''
  if ((pos < .045 || pos > .95) && line.boxes[0].h < h * .85) return 'folio'
  const fingerprint = fold(line.text).replace(/^\s*[·•|–-]?\d+\s*([·•|–-])|([·•|–-])\s*\d+[·•.]?\s*$/g, '#').replace(/\s/g, '')
  return Math.round(pos * 50) + '/' + fingerprint
}

function isHeading(text: string) {
  text = text.trim().replace(/^(第 *[一二三四五六七八九十百零〇\d]+ *[章节])(?=\p{Script=Han})/u, '$1 ')
  return /^(?:§ *\d+(?: *[.·] *\d+)*|第 *[一二三四五六七八九十百零〇\d]+ *[章节]|\d+(?:\.\d+)+ *节|(?:chapter|section) +\d+(?:\.\d+)*)(?:$| +[^。，；;!?？!]{1,50}$)/i.test(text.trim()) && !/[⋯…]{2}|\.{3}/.test(text)
}

const cites = /^(?:implies|states|shows|gives|says|applies|yields|asserts|ensures|follows|provides|can be|is\b|was\b|and\b|of\b|in\b|的|知|可知|给出|表明|说明|指出|保证|告诉|可得|可用|示出|表示|所示|和|与|中|所|证明用图)/i
const eqCue = /(?:由|从|按|据|见|用|将|把|代入|结合|比较|根据|利用|式|同|得|与|及|和|\b(?:cf\.|see|from|using|into|by|in|compare))\s*$/i

// 右端单列的标签可与公式分属不同文本项，正文中的普通括号没有这个间距。
function isEquationTag(before: string, x: number, line: Line, col: Column, h: number, view?: number[]) {
  if (x < col.left + (col.right - col.left) * .63 || line.right < col.right - h * 1.4) return false
  if (x - col.left <= 3 * h && !(view && x > view[0] + (view[2] - view[0]) * .65)) return false
  if (!before.trim()) return true
  const formula = before.trimEnd().split('\t').at(-1)!
  if (eqCue.test(before) || /[\u3400-\u9fff]|\b[a-z]{3,}\b +[a-z]{2,}/i.test(formula)) return false
  return /[=≈≡≤≥∑∫∈→+\-]/.test(formula) || /\t *$/.test(before)
}

function scanLine(line: Line, col: Column, h: number, page: PageText, preceding: string): Entry[] {
  const entries: Entry[] = [], text = fold(line.text)
  token.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = token.exec(text))) {
    const word = match[1]
    const kind = word ? kinds.get(word.toLowerCase().replace(/\.$/, ''))! : 'equation'
    let printed = match[2] || match[3], end = token.lastIndex
    let start = kind === 'equation' && printed.startsWith('(') ? end - printed.length : match.index
    const before = text.slice(0, match.index), after = text.slice(end)
    // 文献中的同号定理也可能恰好在本书出现。
    if (/(?:文献\s*\[?\d+\]?|\b[A-Z][a-z]+\s*\((?:19|20)\d\d\))\s*(?:中|的|中的)?\s*$/.test(before) ||
        /^\s+of\s+(?:Ref\.?\s*)?\[\d+\]/i.test(after)) continue
    const { b, x } = boxAt(line, start)
    if (kind === 'table' && word === '表' && /[代列报手秒钟图]/.test(before.slice(-1))) continue
    const font = b.font || ''
    const styled = /bold|black|heavy/i.test(font + ' ' + (page.styles?.[font]?.fontFamily || '')) ||
      (font && line.boxes.some(other => other.x > x && other.str.trim() && other.font && other.font !== font))
    const caption = kind === 'figure' || kind === 'table'
    const atStart = !before.trim() || /\t *$/.test(before)
    const leftStart = x <= col.left + 2.25 * h
    const tail = after.trimStart()
    nextNumber.lastIndex = end
    const list = nextNumber.test(text)
    let definition = false
    if (kind === 'equation') {
      definition = !word && !tail && isEquationTag(before, x, line, col, h, page.view)
      if (!definition && !word && !eqCue.test(before) && !/^式/.test(tail) && !list) continue
    } else if (atStart && !list) {
      const subpart = (caption || kind === 'exercise') && /^\([a-z\d]\)/i.test(tail)
      const continuation = !before.trim() && /(?:[见由按用]|根据|参照|see|from|using|apply)\s*$/i.test(preceding)
      if (!subpart && !continuation && !cites.test(tail)) {
        // 图注可位于插图下方，通常比正文窄；句中的分图 (a) 不算标题。
        const captionStart = caption && (b.h < h * .93 || (!leftStart && b.right - x < (col.right - col.left) * .65))
        definition = (leftStart || captionStart) && (!tail || /^[(:【\[.、]/.test(tail) ||
          /^(?:设|若|令)/.test(tail) || /^\s/.test(after) || !!styled || captionStart)
        if (!definition) continue
      }
    }
    const qualified = /(?:§\s*[\d.]+|第\s*[\d一二三四五六七八九十]+\s*[章节]|[\d.]+\s*(?:小节|节)|(?:section|chapter)\s+[\d.]+)\s*(?:的|中)?\s*$/i.test(before)
    for (;;) {
      const number = numberOf(printed), label = line.text.slice(start, end).replace(/\t/g, ' ')
      if (definition) {
        entries.push({ kind, number, label, page: page.page, x, y: b.y + b.h, column: col.span })
        break
      }
      entries.push({ kind, number, label, segments: segmentsOf(line, start, end), qualified: qualified && simple(number) })
      nextNumber.lastIndex = end
      const next = nextNumber.exec(text)
      if (!next || (printed.startsWith('(') !== next[1].startsWith('(')) ||
          (simple(number) !== simple(numberOf(next[1])))) break
      printed = next[1]; end = nextNumber.lastIndex; start = end - printed.length
    }
    token.lastIndex = end
  }
  return entries
}

function scanPage(page: PageText) {
  const marks: Mark[] = [], { columns, h } = layout(page)
  for (const col of columns) {
    for (let i = 0; i < col.lines.length; i++) {
      let line = col.lines[i]
      const previous = col.lines[i - 1]
      const preceding = previous && previous.y - line.y < 2 * h ? previous.text : ''
      const margin = marginKey(line, page.view, h, i === 0 || i === col.lines.length - 1)
      if (margin === 'folio') continue
      // 只跨接行末关键词与次行开头编号，两行必须在同栏且紧邻。
      const next = col.lines[i + 1]
      if (next && line.y - next.y < 1.85 * h && endsWithLabel.test(fold(line.text)) && /^ *[(\d]/.test(fold(next.text))) {
        const offset = line.text.length + 1
        line = { ...line, text: line.text + ' ' + next.text, boxes: [...line.boxes, ...next.boxes],
          offsets: [...line.offsets, ...next.offsets.map(n => n + offset)], right: next.right }
        i++
      }
      const heading = isHeading(fold(line.text))
      const entries = scanLine(line, col, h, page, preceding)
      if (heading || entries.length) marks.push({ margin, heading, entries })
    }
  }
  return marks
}

type Site = { target: RefDefinition; scope: number; order: number }
type Source = { entry: Candidate; page: number; scope: number; order: number }

function resolve(source: Source, exact: Site[], shared: Site[]) {
  const { entry, scope, order } = source
  if (entry.qualified) return
  if (!simple(entry.number)) {
    const sites = exact.length ? exact : shared
    return sites.length === 1 ? sites[0].target : undefined
  }
  if (!scope) return exact.length === 1 ? exact[0].target : undefined
  const local = exact.filter(site => site.scope === scope)
  const prev = local.findLast(site => site.order < order)
  return (prev || (local.length === 1 ? local[0] : undefined))?.target
}

export function createReferenceIndex(options?: { outline?: Outline[] }) {
  const pages = new Map<number, Mark[]>()
  const starts = new Map<number, { depth: number; count: number }>()
  for (const { page, depth } of options?.outline || []) {
    if (page === null) continue
    const start = starts.get(page)
    if (!start || start.depth < depth) starts.set(page, { depth, count: 1 })
    else if (start.depth === depth) start.count++
  }
  const boundaries = [...starts.keys()].sort((a, b) => a - b)
  return {
    addPage(page: PageText) { pages.set(page.page, scanPage(page)) },
    finish(): { links: Map<number, RefLink[]>; definitions: RefDefinition[] } {
      const repeated = new Set<string>(), seen = new Set<string>()
      for (const marks of pages.values()) {
        const keys = new Set(marks.map(m => m.margin).filter(Boolean))
        for (const key of keys) { if (seen.has(key)) repeated.add(key); seen.add(key) }
      }
      const definitions: RefDefinition[] = [], sources: Source[] = [], links = new Map<number, RefLink[]>()
      const counters = new Map<string, Site[]>()
      let boundary = 0, scope = 0, nextScope = 0, order = 0
      for (const [page, marks] of [...pages].sort(([a], [b]) => a - b)) {
        // 目录只定位到页。正文有标题时按行分界，同页多节无法定位时放弃局部匹配。
        let uncertain = false
        while (boundary < boundaries.length && boundaries[boundary] <= page) {
          const start = boundaries[boundary++], count = starts.get(start)!.count
          const headings = start === page ? marks.filter(m => m.heading && !repeated.has(m.margin)).length : 0
          if (count > 1 && headings < count) {
            scope = 0
            uncertain = start === page
          } else {
            uncertain = false
            if (!headings) scope = ++nextScope
          }
        }
        for (const { margin, heading, entries } of marks) {
          if (repeated.has(margin)) continue
          if (heading && !uncertain) scope = ++nextScope
          for (const entry of entries) {
            order++
            if ('segments' in entry) { sources.push({ entry, page, scope, order }); continue }
            definitions.push(entry)
            const keys = [entry.kind + '/' + entry.number]
            if (sharedCounter.has(entry.kind)) keys.push('shared/' + entry.number)
            for (const key of keys) {
              if (!counters.has(key)) counters.set(key, [])
              counters.get(key)!.push({ target: entry, scope, order })
            }
          }
        }
      }
      for (const source of sources) {
        const { entry, page } = source
        const exact = counters.get(entry.kind + '/' + entry.number) || []
        const shared = sharedCounter.has(entry.kind) ? counters.get('shared/' + entry.number) || [] : []
        const target = resolve(source, exact, shared)
        if (!target) continue
        if (!links.has(page)) links.set(page, [])
        links.get(page)!.push({ label: entry.label, segments: entry.segments, target })
      }
      return { definitions, links }
    },
  }
}

export type PdfTextItem = { str: string; dir?: string; transform: number[]; width: number; height: number; fontName?: string; hasEOL?: boolean }
export type PageText = { page: number; items: PdfTextItem[]; styles?: Record<string, { fontFamily?: string }>; view?: number[] }
export type Segment = { item: number; start: number; end: number }
export type RefKind = 'theorem' | 'lemma' | 'proposition' | 'corollary' | 'definition' | 'example' | 'exercise' | 'remark' | 'axiom' | 'property' | 'equation' | 'figure' | 'table' | 'algorithm'
/** column：目标所在那一栏的横向范围（页面坐标），双栏页以栏缝为界。 */
export type RefDefinition = { kind: RefKind; number: string; label: string; page: number; x: number; y: number; column: [number, number] }
export type RefLink = { segments: Segment[]; label: string; target: RefDefinition }
type Outline = { title: string; page: number | null; depth: number }

const aliases: Record<RefKind, string> = {
  theorem: '定理 theorem thm', lemma: '引理 lemma lem', proposition: '命题 结论 proposition prop',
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
// I、V、X 留给罗马章号，O 留给数字修复；首个分隔符两侧紧贴才不会把句点后的算式当编号。
const appendix = /[A-HJ-NP-UWY-Z]/, sep = ' *[.·-] *'
const appendixPrefix = appendix.source + '[.·-](?=\\d)'
const digits = '(?:[IVXivx]+ *\\. *|' + appendixPrefix + ')?\\d+(?:' + sep + '\\d+)*' +
  "[A-Za-z]?(?: *['″‴]+)?(?![A-Za-z0-9_'″‴]| *[./·-][ .·-]*\\d)"
const tag = '\\( *' + digits + ' *\\)'
const spacedWords = words.filter(w => /^\p{Script=Han}{2}$/u.test(w) && kinds.get(w) !== 'equation').map(w => w[0] + ' ' + w[1]).join('|')
const problemSection = /\d+ *\. *\d+ *\. */.source
const problemNumber = problemSection + /P *(?:[lIO]*\d[\dlIO]*|l+)(?=$|[\s(),.;:!?、。\]]|\p{Script=Han})(?! *[./·-] *[\w.])/u.source
const problemEnd = /(?=$|[ (\t]|\p{Script=Han})(?! *[./·-] *[\w.])/u.source
const problemHead = new RegExp('^( *)(' + problemSection + ')(?:P *([\\dlIOBS]{1,3})|pg)' + problemEnd, 'u')
const problemSplit = new RegExp('^ +([\\dlIOBS])' + problemEnd, 'u')
const problemCue = '问题|[见由按]|参照|参看|参考|根据|利用|比较|对照|\\b[Ss]ee|\\b[Cc]ompare'
const problemCueEnd = new RegExp('(?:' + problemCue + ')$')
const problemRef = new RegExp('\\( *(' + problemSection + 'P *[\\dlIO](?: ?[\\dlIO]){0,2})(?: *[a-k])? *\\)|(' + problemCue + ') *(' + problemNumber + ')', 'uy')
const token = new RegExp('(?:(' + keyword + ')|^ *(' + spacedWords + ')) *(?=[(\\dA-Z])|\\((?= *[\\dA-Z])|' +
  '(?:' + problemCue + ')(?= *\\d)', 'ig')
const cleanNumber = new RegExp(tag + '|' + digits, 'y')
const join = / *(?:and\b|to\b|和|与|及|或|至|到|、|[,，]|[–—~～]) */iy
const glyphs = '[\\dlIOo]+', primes = "(?: *['″‴]+)?"
// 括号内至少已有两处分隔才拼末段，避免拼接坐标；括号外只拼后面还有分隔符的中间段。
const splitLast = '(?:\\d +\\d[a-z]?|[lI] +[lI](?: *[a-z])?)'
const damagedNumber = new RegExp('\\( *(?:(?:\\d[\\dlIOo]*|[lIOo])' + sep + '|' + appendixPrefix + ')(?:' + glyphs + sep + ')*(?:' +
  glyphs + '[a-z]?|' + glyphs + sep + splitLast + ')' + primes + ' *\\)|' +
  '(?:\\d+' + sep + '|' + appendixPrefix + ')(?:(?:' + glyphs + '|\\d +\\d)' + sep + ')*[lIOo]*\\d[\\dlIOo]*[a-z]?' +
  primes + "(?![A-Za-z0-9_'″‴]| *[./·-][ .·-]*\\d)", 'y')
// 完整西文词后的句点已收句，只有缩写的点号能随标签跨行。
const fullLabel = Object.keys(aliases).map(w => w.endsWith('y') ? w.slice(0, -1) + '(?:y|ies)' : w + 's?').join('|')
const endsWithLabel = new RegExp('(?!结论|(?:' + fullLabel + ')\\.)' + keyword + ' *$', 'i')
const sharedCounter = new Set<RefKind>(['theorem', 'lemma', 'proposition', 'corollary'])
const simple = (number: string) => !number.includes('.')
/** 汉字、假名、中文标点和全角符号：这类字和数字、西文常是两套字体。 */
function wide(text: string) {
  let i = 0
  while (text.charCodeAt(i) === 32) i++
  const c = text.charCodeAt(i)
  return c >= 0x2e80 && (c < 0xd800 || c >= 0xf900)
}

// 只做等长替换，正则的 UTF-16 下标可直接切回原文。
function fold(text: string) {
  return text.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[′’‘ʹ]/g, "'").replace(/[‐‑−]/g, '-').replace(/[\u00a0\u3000]/g, ' ')
}
function numberOf(s: string) { return s.replace(/[() ]/g, '').replace(/[·-]/g, '.').replace(/″/g, "''").replace(/‴/g, "'''") }
function problemNumberOf(s: string) { return s.replace(/ /g, '').replace(/[lI]/g, '1').replace(/O/g, '0') }

function readNumber(text: string, start: number) {
  cleanNumber.lastIndex = damagedNumber.lastIndex = start
  const clean = cleanNumber.exec(text)?.[0]
  const damaged = clean?.startsWith('(') ? undefined : damagedNumber.exec(text)?.[0]
  // 同长度优先保留印刷写法（罗马章号、字母后缀）；修复须有一整段真数字作依据。
  if (damaged && (!clean || damaged.length > clean.length)) {
    const n = numberOf(damaged)
    if (/(?:^|\.)\d+(?:\.|$)/.test(n)) {
      const head = appendix.test(n[0]) ? n.slice(0, 2) : ''
      const number = head + n.slice(head.length).replace(/[IO]|(?<!\d)[lo]|[lo](?!'*$)/g, c => /[Il]/.test(c) ? '1' : '0')
      return { printed: damaged, number, end: damagedNumber.lastIndex, repaired: true }
    }
  }
  if (clean) return { printed: clean, number: numberOf(clean), end: cleanNumber.lastIndex, repaired: false }
}

function nextNumber(text: string, end: number) {
  join.lastIndex = end
  if (join.test(text)) return readNumber(text, join.lastIndex)
}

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

export function layout(page: PageText) {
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
  return { b, i, x: b.x + (offset - line.offsets[i]) * (b.right - b.x) / b.str.length }
}

type Candidate = { kind: RefKind; number: string; label: string; segments: Segment[]; qualified: boolean; chapterOrPage?: boolean; weak?: '.' | '-' }
/**
 * 认作定义的一处。styled：标签字体有别于其后正文（无从比较时为 undefined）；heading：编号后紧跟（、设、：这类标题式写法。落选时按 cite 当引用。
 * bare：习题小节里只印编号的题头（"2.17. Prove that…"），要到 finish 按小节和连号核实；落选时不当引用。
 */
type Claim = { target: RefDefinition; cite: Candidate; styled?: boolean; heading: boolean; bare?: true | 'title' }
type ProblemHead = { section: string; wrapped: boolean; readings: { k: number; clean: boolean; claim: Claim }[] }
type Entry = Candidate | Claim | ProblemHead
/** exercises：这一行是习题小节的标题（"Exercises"、"习题"）。 */
type Mark = { margin: string; heading: boolean; roman?: number; backMatter: boolean; exercises: boolean; entries: Entry[]; weakOnly: boolean }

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

const romanNumeral = /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/
const romanValue: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
function romanHeading(text: string) {
  const m = /^(CHAPTER|Chapter) +([A-Zl1]+)[.*]?(?: +([A-Z][^。，；;!?？!\t]{0,49}))?$/.exec(text.trim())
  if (!m || /^1+$/.test(m[2]) || /[⋯…]{2}|\.{3}/.test(text)) return
  if (!romanNumeral.test(m[2])) return m[1] === 'CHAPTER' && m[2].length <= 5 ? 0 : undefined
  let number = 0, previous = 0
  for (const c of m[2]) {
    const value = romanValue[c]
    number += value - (value > previous ? 2 * previous : 0)
    previous = value
  }
  return number
}

// 末尾的章、页限定管到同一串并列引用的开头，遇到正文或句界就断开。
function chapterList(text: string, next: Line | undefined, left: number, h: number) {
  // 次行只给逗号后的限定词作证，链接仍切自本行。
  if (next && /,\s*$/.test(text) && boxAt(next, next.text.search(/\S/)).x <= left + .5 * h) text += ' ' + fold(next.text)
  if (!/\b(?:[cog0]hap(?:ter|\.)?|pp?\.|pages?)\s/i.test(text)) return
  const suffix = /(?:\s*,\s*|\s+of\s+)[cog0]hap(?:ter|\.)?\s+[\p{L}\p{N}]+|\s*,\s*pp?\.\s+\d+\b/iuy
  const group: Candidate[] = []
  let previous = 0, pagePrefix = false
  return (cite: Candidate, start: number, end: number) => {
    const gap = text.slice(previous, start)
    if (!/^\s*(?:,|and|to|[–—-])\s*$/i.test(gap)) {
      group.length = 0
      pagePrefix = /\bpages?\s+\d+(?:\s*,\s*\d+)*\s*,\s*$/i.test(gap)
    }
    group.push(cite)
    previous = suffix.lastIndex = end
    if (pagePrefix || suffix.test(text)) {
      for (const member of group) {
        // 西文复数标签后的连字符也可能是范围，原编号解析会把它读成点号。
        if (simple(member.number) || /^\w+s\.? *\d+ *- *\d+$/i.test(fold(member.label))) member.chapterOrPage = true
      }
      group.length = 0
    }
  }
}

const cites = /^(?:implies|states|shows|gives|says|applies|yields|asserts|ensures|follows|provides|can be|is\b|was\b|and\b|of\b|in\b|的|知|可知|给出|表明|说明|指出|保证|告诉|可得|可用|示出|表示|所示|和|与|中|所|证明用图)/i
// 上一行以 see、by、in 这类词收尾，句子接到了下一行。
const carriesOn = /(?:[见由按用]|根据|参照|see|from|using|apply|\b(?:by|in|of|and|or|with|as))\s*$/i
const continuesLine = (preceding: string) => carriesOn.test(preceding) || /\b(?:cf\.?|to|via)\s*$/i.test(preceding)
const eqCue = /(?:由|从|按|据|见|用|将|把|代入|结合|比较|根据|利用|式|同|得|与|及|和|\b(?:cf\.|see|from|using|into|by|in|compare))\s*$/i

// 短号易与小数混淆，所需式号更多，且须在邻页印证章号；跨种类还须双方样本充足、撞号稀少。
const weakLimits = { two: 20, multi: 5, shared: 30, overlap: .02, pages: 15 }
function weakSeparator(printed: string) {
  const dot = printed.includes('.'), dash = printed.includes('-')
  if (dot !== dash && !printed.includes('·')) return dot ? '.' : '-'
}
function weakForm(printed: string, number: string, repaired: boolean, before: string, after: string) {
  if (!/^\d+(?:\.\d+)+[a-z]?'*$/i.test(number) || !before.trim()) return
  if (/(?!\p{Script=Han})[\p{L}\p{N}]$/u.test(before) || /^(?!\p{Script=Han})[\p{L}\p{N}]/u.test(after)) return
  if (number.indexOf('.') === number.lastIndexOf('.') &&
      (repaired || /\s/.test(printed) || /^[=(]/.test(after) ||
       !/(?:\p{Script=Han}|(?<![\p{L}\p{N}_])\p{L}+|[,.;:，。])\s+$/u.test(before))) return
  return weakSeparator(printed)
}

// 右端单列的标签可与公式分属不同文本项，正文中的普通括号没有这个间距。
// OCR 给式号的框常比字形窄，行尾离栏右沿差一两个字宽也算靠右。
function isEquationTag(before: string, number: string, x: number, line: Line, col: Column, h: number, view?: number[]) {
  if (x < col.left + (col.right - col.left) * .63 || line.right < col.right - h * 2) return false
  if (x - col.left <= 3 * h && !(view && x > view[0] + (view[2] - view[0]) * .65)) return false
  if (!before.trim()) return true
  // 隔着大空白靠右的式号照收：OCR 常把公式认成汉字。
  if (eqCue.test(before)) return false
  if (/\t *$/.test(before)) return true
  const formula = before.trimEnd().split('\t').at(-1)!
  if (!/[\u3400-\u9fff]|\b[a-z]{3,}\b +[a-z]{2,}/i.test(formula)) return /[=≈≡≤≥∑∫∈→+\-]/.test(formula)
  // 并入说明文字的公式仍应以算式起笔，并在式号之前收束或给出量词。
  if (!simple(number) && /^(?:[.…]+ *)?[^\s\u3400-\u9fff,;，。；]{1,24}(?: +\d+)? *[=≈≡≤≥∈→~]/.test(formula.trimStart()) &&
      (/[)\]}][,.，]?$/.test(formula) || /[,，] *对所有/.test(formula))) return 'merged'
  return false
}

// 标签字体和它后面同类字（宽字或窄字）里字数最多的字体不同才算醒目：汉字旁的数字本来就是另一套字体。
// 行里标签后没有同类字可比时返回 undefined。
function isStyled(line: Line, b: Box, end: number, page: PageText) {
  const font = b.font || ''
  if (/bold|black|heavy/i.test(font + ' ' + (page.styles?.[font]?.fontFamily || ''))) return true
  const count = new Map<string, number>(), kind = wide(b.str)
  let body: string | undefined, most = 0
  for (const [i, other] of line.boxes.entries()) {
    if (line.offsets[i] < end || !other.str.trim() || wide(other.str) !== kind) continue
    const n = (count.get(other.font || '') || 0) + other.str.length
    count.set(other.font || '', n)
    if (n > most) { most = n; body = other.font || '' }
  }
  return body === undefined ? undefined : !!font && body !== font
}

function scanLine(line: Line, col: Column, h: number, page: PageText, preceding: string, qualify: ReturnType<typeof chapterList>, from = 0): Entry[] {
  const entries: Entry[] = [], text = fold(line.text)
  token.lastIndex = from
  let nextFigure = ''
  let match: RegExpExecArray | null
  while ((match = token.exec(text))) {
    const spaced = match[2], word = match[1] || spaced?.replace(' ', '')
    if (!word) {
      problemRef.lastIndex = match.index
      const p = problemRef.exec(text)
      if (p) {
        const printed = p[1] || p[3], end = problemRef.lastIndex
        const start = p[1] || p[2] === '问题' ? p.index : end - printed.length
        entries.push({ kind: 'exercise', number: problemNumberOf(printed), label: line.text.slice(start, end),
          segments: segmentsOf(line, start, end), qualified: false })
        token.lastIndex = end
        continue
      }
    }
    let kind: RefKind = word ? kinds.get(word.toLowerCase().replace(/\.$/, ''))! : 'equation'
    const found = readNumber(text, word ? token.lastIndex : match.index)
    if (!found) continue
    let { printed, number, end } = found
    // 「结论」常用于普通叙述，只有同一行明确标出的三段以上数字编号才足以辨认。
    const conclusion = word === '结论'
    if (conclusion && (/[(·]/.test(printed) || !/^\d+\.\d+\.\d/.test(number))) continue
    token.lastIndex = end
    // 小写的 i、v、x 后跟点号不是章号。
    if (/^[( ]*[ivx]/.test(printed)) continue
    const index = spaced ? text.indexOf(spaced) : match.index
    let start = kind === 'equation' && printed.startsWith('(') ? end - printed.length : index
    const before = text.slice(0, index), after = text.slice(end)
    // 文献中的同号定理也可能恰好在本书出现。
    if (/(?:文献\s*\[?\d+\]?|\b[A-Z][a-z]+\s*\((?:19|20)\d\d\))\s*(?:中|的|中的)?\s*$/.test(before) ||
        /^\s+of\s+(?:Ref\.?\s*)?\[\d+\]/i.test(after)) continue
    const { b, x, i } = boxAt(line, start)
    if (kind === 'table' && word === '表' && /[代列报手秒钟图]/.test(before.slice(-1))) continue
    const caption = kind === 'figure' || kind === 'table'
    const figure = word === '图' && !simple(number) && /^ +\S/.test(after)
    // 图注与左侧文字之间约有一个字宽；同一文本项内则要求从行首图注起连续编号。
    const beside = figure && !carriesOn.test(before) && !/[如与及和] *$/.test(before) &&
      ((i > 0 && line.offsets[i] === start && b.x - line.boxes[i - 1].right >= .8 * h &&
        b.right >= col.right - 2 * h && /\S/.test(b.str.slice(end - start))) ||
        (line.boxes.length === 1 && number === nextFigure && / $/.test(before)))
    const atStart = !before.trim() || !conclusion && /\t *$/.test(before) || beside
    const styled = atStart ? isStyled(line, b, end, page) : undefined
    // 中文标签可能缩进两字起排（例1.1 …）。
    const leftStart = x <= col.left + (/^[\u3400-\u9fff]/.test(word || '') ? 3 : 2.25) * h
    if (spaced && (x > col.left + 2.25 * h || simple(number))) continue
    if (word && wide(word) && !before.trim() && leftStart && /^\d+$/.test(printed) && /^(?: +\d+){2}(?= |$)/.test(after)) continue
    const tail = after.trimStart()
    let heading = !tail || /^[(:【\[.、]/.test(tail) || /^(?:设|若|令)/.test(tail)
    let next = nextNumber(text, end)
    let definition = false
    if (kind === 'equation') {
      // 专名末尾的「方程」不能单独为后面的附录式号作证。
      if (word === '方程' && printed.startsWith('(') && appendix.test(number[0]) && /[\p{L}\d]$/u.test(before) && !eqCue.test(before)) continue
      const tag = !word && (!tail || (!simple(number) && /^ *[国匡口◄.。] *$/.test(after))) &&
        isEquationTag(before, number, x, line, col, h, page.view)
      definition = !!tag
      // 有清晰的同号式号时，由仲裁保留它；公式行里落选的括号也没有引用提示词。
      heading = tag === true && !tail && !found.repaired
      if (!definition && !word && !eqCue.test(before) && !/^式/.test(tail)) {
        if (!next) {
          const weak = weakForm(printed, number, found.repaired, line.text.slice(0, index), after)
          if (weak) entries.push({ kind, number, label: line.text.slice(start, end), segments: segmentsOf(line, start, end), qualified: false, weak })
          continue
        }
        if (found.repaired || next.repaired) continue
        // 作者缩写后的逗号也可能接数字，只有能并列的括号式号才算提示。
        if ((appendix.test(number[0]) || appendix.test(next.number[0])) &&
            (!next.printed.startsWith('(') || simple(number) !== simple(next.number))) continue
      }
    } else if (atStart && !next) {
      const subpart = (caption || kind === 'exercise') && /^\([a-z\d]\)/i.test(tail)
      const continuation = !before.trim() && continuesLine(preceding)
      // 编号后紧跟中文句号、逗号：句子在这里收住，是折到行首的引用。看原文，西文的 . , 不算。
      const clause = /^[。，]/.test(line.text.slice(end).trimStart())
      // 西文标签后紧跟 , ; ) 或小写词：句子还在往下走（Theorem 10.21, there are…）。
      const wrapped = /^[a-z]/i.test(word) && /^[,;)]|^[a-z]/.test(tail)
      // 标签从行首起，编号和分款各自配平，多出的右括号只能接上文。
      const extraClose = !before.trim() && leftStart && /^ *(?:\. *(?:\((?:[a-z]|[ivx]+)\) *)?|\((?:[a-z]|[ivx]+)\) *(?:\. *)?)?[)\]]/i.test(after)
      const predicate = !styled && /^(?:可以(?:从|由|用来)|常常(?:以|被|用于)|确保存在|展现了)/.test(tail)
      if (!subpart && !continuation && !clause && !wrapped && !extraClose && !predicate && !cites.test(tail)) {
        // 图注可位于插图下方，通常比正文窄；句中的分图 (a) 不算标题。
        const centered = figure && !before.trim() && !leftStart && Math.abs(x - col.left - (col.right - line.right)) <= h
        const captionStart = caption && (beside || centered || b.h < h * .93 || (!leftStart && b.right - x < (col.right - col.left) * .65))
        definition = (leftStart || captionStart) && (heading || /^\s/.test(after) || !!styled || captionStart)
        if (!definition) continue
      }
    }
    if (spaced && !definition) continue
    if (word === '图') {
      const seq = definition && (!before.trim() || number === nextFigure) && /^(.*\.)(\d+)$/.exec(number)
      nextFigure = seq ? seq[1] + (+seq[2] + 1) : ''
    }
    const qualified = /(?:§\s*[\d.]+|第\s*[\d一二三四五六七八九十]+\s*[章节]|[\d.]+\s*(?:小节|节)|(?:section|chapter)\s+[\d.]+)\s*(?:的|中)?\s*$/i.test(before)
    for (;;) {
      const label = line.text.slice(start, end).replace(/\t/g, ' ')
      const cite = { kind, number, label, segments: segmentsOf(line, start, end), qualified: qualified && simple(number) }
      qualify?.(cite, start, end)
      if (definition) {
        entries.push({ target: { kind, number, label, page: page.page, x, y: b.y + b.h, column: col.span }, cite, styled, heading })
        break
      }
      entries.push(cite)
      if (!next || conclusion || simple(number) !== simple(next.number)) break
      if (printed.startsWith('(') !== next.printed.startsWith('(')) {
        // 逗号也能起新分句，西文跨类型并列须有 and 作证。
        if (!next.printed.startsWith('(') || !appendix.test(next.number[0]) || !/^ *and\b/i.test(text.slice(end, next.end))) break
        kind = 'equation'
      }
      printed = next.printed; number = next.number; end = next.end; start = end - printed.length
      next = nextNumber(text, end)
    }
    token.lastIndex = end
  }
  return entries
}

function scanPage(page: PageText, roman: boolean, { columns, h } = layout(page)) {
  const marks: Mark[] = []
  for (const col of columns) {
    for (let i = 0; i < col.lines.length; i++) {
      const visual = col.lines[i], previous = col.lines[i - 1]
      let line = visual
      const preceding = previous && previous.y - line.y < 2 * h ? previous.text : ''
      const margin = marginKey(line, page.view, h, i === 0 || i === col.lines.length - 1)
      if (margin === 'folio') continue
      // 页码被 OCR 认坏时，同一个书眉的跨页指纹也会不同。
      const bareFolio = margin && /\t *(?:\] *)?\d{1,4} *$/.test(fold(line.text))
      // 只跨接行末关键词与次行开头编号，两行必须在同栏且紧邻；习题小节标题和下面第一题不接。
      // 行末的「式」常是「形式」这类词的尾字，只接带括号的式号，不接下一题的题号。
      const next = col.lines[i + 1]
      if (next && line.y - next.y < 1.85 * h && endsWithLabel.test(fold(line.text)) && /^ *[(\d]/.test(fold(next.text)) &&
          !exercisesTitle.test(fold(line.text)) && !(/式 *$/.test(fold(line.text)) && /^ *\d/.test(fold(next.text))) &&
          !leadingProblem(next, fold(next.text), col, h)) {
        const offset = line.text.length + 1
        line = { ...line, text: line.text + ' ' + next.text, boxes: [...line.boxes, ...next.boxes],
          offsets: [...line.offsets, ...next.offsets.map(n => n + offset)], right: next.right }
        i++
      }
      const folded = fold(line.text)
      const heading = isHeading(folded), exercises = exercisesTitle.test(folded)
      const chapter = roman && line === visual ? romanHeading(folded) : undefined
      const backMatter = roman && /^(?:INDEX|ERRATA|CORRIGENDA|(?:[A-Z]+\s+)*CORRECTIONS)$/.test(folded.trim())
      let ocr = scannedHeading(line, folded, col, h, page)
      if (ocr && continuesLine(preceding)) ocr = undefined
      const qualify = roman ? chapterList(folded, col.lines[i + 1], col.left, h) : undefined
      const entries = scanLine(line, col, h, page, preceding, qualify, ocr?.end)
      const first = ocr?.claim || readProblemHead(line, folded, col, h, page, preceding) || bareNumber(line, folded, col, h, page)
      if (first && !('bare' in first && bareFolio)) {
        if ('bare' in first && bareTitle(visual, col, first.target.label)) first.bare = 'title'
        entries.unshift(first)
      }
      if (heading || exercises || first || entries.length || chapter !== undefined || backMatter) {
        const weakOnly = !!margin && !heading && !exercises && !first && entries.every(e => 'weak' in e)
        marks.push({ margin, heading, exercises, entries, weakOnly, roman: chapter, backMatter })
      }
    }
  }
  return marks
}

const exercisesTitle = /^\s*(?:exercises|习\s*题|练\s*习)\s*[:：]?\s*$/i
const exerciseStart = new RegExp('^(?:(?:Show|Prove|Let|Find|Compute|Verify|Give|Determine|Suppose|If|Use|Using|Construct|Deduce|Describe|' +
  'Exhibit|Check|Calculate|Derive|Define|Consider|Assume|State|Is|Are|Does|Do|Can|What|Which|How|Why|When|For|In|Under|With|Generalize|' +
  'Extend|Classify|Complete|Write|Express|Establish|Conclude|Explain|Formulate|Obtain|Evaluate|Solve|Draw|Sketch|List|True)\\b|' +
  '证明|求|设|试|若|如果|计算|验证|说明|给出|讨论|判断|举例|利用|对|在|当|已知|假设|问|是否|推导|写出|画出|指出|确定|构造|找出|导出|检验|解|用|令)', 'i')
function bareTitle(line: Line, col: Column, label: string) {
  if (col.right - line.right < (col.right - col.left) * .15) return false
  const body = fold(line.text).trimStart().slice(label.length).replace(/^\./, '').trim()
  return /^[A-Z\p{Script=Han}]/u.test(body) && !/[.。?!:;,]$/.test(body) && !exerciseStart.test(body)
}
function leadingProblem(line: Line, folded: string, col: Column, h: number) {
  const match = problemHead.exec(folded)
  if (match && boxAt(line, match[1].length).x <= col.left + 2 * h) return match
}
function readProblemHead(line: Line, folded: string, col: Column, h: number, page: PageText, preceding: string): ProblemHead | undefined {
  const match = leadingProblem(line, folded, col, h)
  if (!match) return
  const [, pad, prefix, digits] = match, section = prefix.replace(/ /g, ''), start = pad.length, end = match[0].length
  const { b, x } = boxAt(line, start), readings: ProblemHead['readings'] = []
  const add = (s: string, end: number, clean: boolean) => {
    if (s.includes('S')) {
      add(s.replace('S', '5'), end, false)
      add(s.replace('S', '8'), end, false)
      return
    }
    const n = problemNumberOf(s).replace(/B/g, '8'), number = section + 'P' + n, label = line.text.slice(start, end)
    const cite: Candidate = { kind: 'exercise', number, label, segments: segmentsOf(line, start, end), qualified: false }
    readings.push({ k: +n, clean, claim: { cite, heading: true,
      target: { kind: 'exercise', number, label, page: page.page, x, y: b.y + b.h, column: col.span } } })
  }
  add(digits ?? '9', end, !!digits && /^\d+$/.test(digits))
  const split = digits?.length === 1 && problemSplit.exec(folded.slice(end))
  if (split) add(digits + split[1], end + split[0].length, false)
  const prev = fold(preceding).trim()
  return { section, readings, wrapped: prev !== '问题' && problemCueEnd.test(prev) }
}
// 行首、栏左沿的 "N.M."：只在习题小节里才算题头，由 finish 核实。
function bareNumber(line: Line, folded: string, col: Column, h: number, page: PageText): Claim | undefined {
  const match = /^( *)(\d+ *\. *\d+)\.?(?=\s|[\u3400-\u9fff])/.exec(folded)
  if (!match) return
  const start = match[1].length, end = start + match[2].length
  const { b, x } = boxAt(line, start)
  if (x > col.left + 2.25 * h) return
  const label = line.text.slice(start, end), number = match[2].replace(/ /g, '')
  return {
    target: { kind: 'exercise', number, label, page: page.page, x, y: b.y + b.h, column: col.span },
    cite: { kind: 'exercise', number, label, segments: segmentsOf(line, start, end), qualified: false },
    styled: isStyled(line, b, end, page), heading: true, bare: true,
  }
}

// 倒序记最近的后继页，孤立的小节标题不能为习题起号。
function followedBare(pages: [number, Mark[]][], repeated: Set<string>) {
  const followed = new Set<Claim>(), next = new Map<string, number>()
  for (let p = pages.length - 1; p >= 0; p--) {
    const [page, marks] = pages[p]
    for (let i = marks.length - 1; i >= 0; i--) {
      const { margin, heading, exercises, entries } = marks[i]
      if (repeated.has(margin)) continue
      const first = entries[0]
      // 标题样的行只可续号，首题和为它作证的后继都须排除。
      if (first && 'bare' in first && first.bare === true) {
        const [head, n] = first.target.number.split('.')
        if ([1, 2, 3].some(d => (next.get(head + '.' + (+n + d)) ?? Infinity) <= page + 1)) followed.add(first)
        next.set(head + '.' + +n, page)
      }
      if (heading || exercises) next.clear()
    }
  }
  return followed
}

const headingWords: [string, RefKind][] = [['theorem', 'theorem'], ['lemma', 'lemma'], ['corollary', 'corollary'], ['proposition', 'proposition'],
  ['definition', 'definition'], ['example', 'example'], ['exercise', 'exercise'], ['remark', 'remark']]
function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + +(a[i - 1] !== b[j - 1]))
    row = next
  }
  return row[b.length]
}
// 扫描本的 OCR 文字层常把题头认坏：关键词错一两个字母（Lemoia 1.5.）、编号里的点成了逗号（Lemma 7,64.）、
// 编号后的点成了逗号（Theorem 2.21, If）、编号里的 1、0 成了 l、I、O（Theorem VI.ll.）。
// 只认行首、栏左沿、编号后接句首大写词的标题式写法；关键词和编号都完好的交给 scanLine。
function scannedHeading(line: Line, folded: string, col: Column, h: number, page: PageText) {
  if (!/^ *[A-Za-z]{5}/.test(folded)) return
  const match = /^( *)([A-Za-z]{5,12}) +'?((?:\d+|[IVXl]+)[.,][\dIlOo]{1,3})(?:\. +(?=[A-Z(])|(,) +(?=(?:If|Let|Suppose|Assume)\b)| +(?=\())/.exec(folded) ||
    /^( *)([A-Z]{5,12}) +(\d+)\.? +(?=[A-Z](?:[a-z]+)?\b)/.exec(folded)
  if (!match) return
  const [, pad, word, printed, comma] = match, lower = word.toLowerCase()
  const start = pad.length, end = folded.indexOf(printed, start + word.length) + printed.length
  const { b, x } = boxAt(line, start)
  if (x > col.left + 2.25 * h) return
  let kind = headingWords.find(([name]) => name === lower)?.[1]
  if (!kind) {
    if (kinds.has(lower)) return
    const near = headingWords.filter(([name]) => name[0] === lower[0] && distance(name, lower) <= 2)
    if (near.length !== 1) return
    kind = near[0][1]
  }
  const [head, minor] = printed.split(/[.,]/)
  const number = minor ? head.replace(/l/g, 'I') + '.' + minor.replace(/[lI]/g, '1').replace(/[Oo]/g, '0') : printed
  if (minor && !/^(?:\d+|[IVX]+)\.\d+$/.test(number)) return
  if (kind === kinds.get(lower) && number === printed && !comma) return
  const label = line.text.slice(start, end)
  const claim: Claim = {
    target: { kind, number, label, page: page.page, x, y: b.y + b.h, column: col.span },
    cite: { kind, number, label, segments: segmentsOf(line, start, end), qualified: false },
    styled: isStyled(line, b, end, page), heading: true,
  }
  return { claim, end }
}

type Site = { target: RefDefinition; scope: number; order: number }
type ChapterTargets = Map<string, RefDefinition | null>
type Placed<T> = { entry: T; page: number; scope: number; order: number; chapter?: ChapterTargets }
type Source = Placed<Candidate>

// 同一计数器里一个编号有几处被认作定义（多是折到行首的引用）时择一，其余降为引用。
// 字体跨种类比；标题式后文和编号次序（前有 n−1、后有 n+1）只比同种类的带点编号：
// 分类编号的书里不同种类本可同号，简单编号也本可在没认出的新一节里重来。
function arbitrate(claims: Placed<Claim>[]) {
  const counter = (kind: RefKind, number: string, scope: number) =>
    (sharedCounter.has(kind) ? 'shared' : kind) + '/' + number + (simple(number) ? '/' + scope : '')
  const groups = new Map<string, Placed<Claim>[]>()
  for (const claim of claims) {
    const key = counter(claim.entry.target.kind, claim.entry.target.number, claim.scope)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(claim)
  }
  const losers = new Set<Placed<Claim>>()
  const keepBest = (rivals: Placed<Claim>[], score: (claim: Placed<Claim>) => number) => {
    const best = Math.max(...rivals.map(score))
    for (const claim of rivals) if (score(claim) < best) losers.add(claim)
  }
  const inSequence = (claim: Placed<Claim>) => {
    const { kind, number } = claim.entry.target, [, head, n] = /^(.*\.)(\d+)$/.exec(number) || []
    if (!head) return 0
    const at = (step: number) => groups.get(counter(kind, head + (+n + step), 0)) || []
    return +at(-1).some(other => other.order < claim.order) + +at(1).some(other => other.order > claim.order)
  }
  for (const rivals of groups.values()) {
    if (rivals.length < 2) continue
    // 确知与正文同字体的才因字体落选；标签独占一行、无从比较的不算。
    if (rivals.some(claim => claim.entry.styled)) for (const claim of rivals) if (claim.entry.styled === false) losers.add(claim)
    if (simple(rivals[0].entry.target.number)) continue
    const kinds = new Map<RefKind, Placed<Claim>[]>()
    for (const claim of rivals) {
      if (losers.has(claim)) continue
      if (!kinds.has(claim.entry.target.kind)) kinds.set(claim.entry.target.kind, [])
      kinds.get(claim.entry.target.kind)!.push(claim)
    }
    for (const same of kinds.values()) if (same.length > 1) keepBest(same, claim => +claim.entry.heading * 3 + inSequence(claim))
  }
  return losers
}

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

function weakResolver(definitions: RefDefinition[], counters: Map<string, Site[]>) {
  const groups = new Map<number, { equations: number; others: number; overlap: number; '.': number; '-': number }>()
  const others = new Map<string, RefDefinition | null>(), chapters = new Map<string, Set<number>>()
  for (const target of definitions) {
    const { number, kind } = target, parts = number.split('.'), depth = parts.length
    // P 题号不能给普通数字的弱引用凑样本。
    if (depth < 2 || number.includes('.P')) continue
    if (!groups.has(depth)) groups.set(depth, { equations: 0, others: 0, overlap: 0, '.': 0, '-': 0 })
    const group = groups.get(depth)!
    if (kind === 'equation') {
      group.equations++
      const sep = weakSeparator(fold(target.label))
      if (sep) group[sep]++
      if (!chapters.has(parts[0])) chapters.set(parts[0], new Set())
      chapters.get(parts[0])!.add(target.page)
    } else {
      group.others++
      const duplicate = others.has(number)
      if (!duplicate && counters.has('equation/' + number)) group.overlap++
      others.set(number, duplicate ? null : target)
    }
  }
  return ({ entry, page }: Source, exact: Site[]) => {
    const parts = entry.number.split('.'), depth = parts.length, group = groups.get(depth)
    if (!group || group.equations < (depth === 2 ? weakLimits.two : weakLimits.multi) ||
        group[entry.weak!] * 2 <= group.equations) return
    if (exact.length !== 1) {
      if (exact.length || depth === 2 || Math.min(group.equations, group.others) < weakLimits.shared ||
          group.overlap > Math.min(group.equations, group.others) * weakLimits.overlap) return
      return others.get(entry.number)
    }
    if (depth > 2) return exact[0].target
    const nearby = chapters.get(parts[0])!
    for (let p = page - weakLimits.pages; p <= page + weakLimits.pages; p++) if (nearby.has(p)) return exact[0].target
  }
}

function romanChapters(pages: [number, Mark[]][], repeated: Set<string>) {
  const headings: Mark[] = [], margins = new Map<string, number>(), running = new Set<string>()
  for (const [page, marks] of pages) for (const mark of marks) {
    if (mark.roman === undefined || repeated.has(mark.margin)) continue
    // 目录和正文可能在相同的页边位置印章名，只有同一串里的跨页重复才算书眉。
    if (mark.roman === 1 && headings.at(-1)?.roman !== 1) { headings.length = 0; margins.clear(); running.clear() }
    headings.push(mark)
    if (mark.margin) {
      if (margins.has(mark.margin) && margins.get(mark.margin) !== page) running.add(mark.margin)
      margins.set(mark.margin, page)
    }
  }
  const body = headings.filter(m => !running.has(m.margin)), first = body.findLastIndex(m => m.roman === 1)
  if (first < 0) return
  const sequence = body.slice(first)
  if (sequence.length < 2 || sequence.some((m, i) => m.roman === 0 ? sequence[i - 1].roman === 0 : m.roman !== i + 1)) return
  // 重复书眉里的章号也须有正文章界印证，否则可能把整个末章并入前章。
  if (headings.some(m => running.has(m.margin) && (!m.roman || m.roman > sequence.length))) return

  const starts = new Set(sequence), firstChapter = new Map<string, Mark>(), reused = new Map<string, Set<string>>()
  let chapter: Mark | undefined
  for (const [, marks] of pages) for (const mark of marks) {
    if (starts.has(mark)) chapter = mark
    if (!chapter || mark.roman !== undefined || repeated.has(mark.margin)) continue
    for (const entry of mark.entries) {
      if (!('target' in entry) || !simple(entry.target.number)) continue
      const { kind, number } = entry.target, counter = sharedCounter.has(kind) ? 'shared' : kind, key = counter + '/' + number
      if (!firstChapter.has(key)) firstChapter.set(key, chapter)
      else if (firstChapter.get(key) !== chapter) {
        if (!reused.has(counter)) reused.set(counter, new Set())
        if (reused.get(counter)!.add(number).size === 3) return starts
      }
    }
  }
}

export function createReferenceIndex(options?: { outline?: Outline[] }) {
  const pages = new Map<number, Mark[]>()
  const noOutline = !options?.outline?.length
  const starts = new Map<number, { depth: number; count: number }>()
  for (const { page, depth } of options?.outline || []) {
    if (page === null) continue
    const start = starts.get(page)
    if (!start || start.depth < depth) starts.set(page, { depth, count: 1 })
    else if (start.depth === depth) start.count++
  }
  const boundaries = [...starts.keys()].sort((a, b) => a - b)
  return {
    addPage(page: PageText, arranged?: ReturnType<typeof layout>) { pages.set(page.page, scanPage(page, noOutline, arranged)) },
    finish(): { links: Map<number, RefLink[]>; definitions: RefDefinition[] } {
      const repeated = new Set<string>(), seen = new Set<string>()
      for (const marks of pages.values()) {
        const keys = new Set<string>()
        // 新记下的弱引用也要排除书眉，但不能让原本只出现一次的定义被当成书眉。
        for (const { margin, weakOnly, entries } of marks) if (margin && (!weakOnly || entries.length)) {
          if (!weakOnly) keys.add(margin)
          keys.add('weak/' + margin)
        }
        for (const key of keys) { if (seen.has(key)) repeated.add(key); seen.add(key) }
      }
      const definitions: RefDefinition[] = [], sources: Source[] = [], claims: Placed<Claim>[] = [], links = new Map<number, RefLink[]>()
      const counters = new Map<string, Site[]>()
      const problemLast = new Map<string, { k: number; page: number }>()
      let boundary = 0, scope = 0, nextScope = 0, order = 0
      const ordered = [...pages].sort(([a], [b]) => a - b), followed = followedBare(ordered, repeated)
      const chapters = noOutline ? romanChapters(ordered, repeated) : undefined
      let chapter: ChapterTargets | undefined = chapters && new Map(), chaptersLeft = chapters?.size ?? 0
      // 首题须靠近小节标题且有后继佐证；其后容 OCR 漏掉一两题。
      let exercises: { head: string; n: number } | number | undefined
      const accept = (entry: Claim) => {
        if (exercises === undefined) return false
        const [head, n] = entry.target.number.split('.')
        if (typeof exercises === 'number') {
          if (entry.target.page > exercises + 1 || !followed.has(entry)) return false
        } else if (head !== exercises.head || +n <= exercises.n || +n > exercises.n + 3) return false
        exercises = { head, n: +n }
        return true
      }
      for (const [page, marks] of ordered) {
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
        for (const mark of marks) {
          const { margin, heading, exercises: title, entries } = mark
          if (repeated.has(margin)) continue
          if (chapters && mark.roman !== undefined) {
            if (chapters.has(mark)) { scope = ++nextScope; chapter = new Map(); chaptersLeft-- }
            continue
          }
          if (mark.backMatter && chapter && !chaptersLeft) { scope = ++nextScope; chapter = undefined }
          if (heading && !uncertain) scope = ++nextScope
          if (heading) exercises = undefined
          if (title) exercises = page
          for (let entry of entries) {
            if ('weak' in entry && repeated.has('weak/' + margin)) continue
            if ('bare' in entry && !accept(entry)) continue
            if ('readings' in entry) {
              const { section, readings, wrapped } = entry, previous = problemLast.get(section)
              const last = previous?.k ?? 0
              const valid = wrapped || (previous && page - previous.page > 3) ? [] :
                readings.filter(({ k, clean }) => k > last && (last > 0 && clean || k <= last + 3))
              if (valid.length === 1) {
                const [picked] = valid
                // 节首没有前号作证，不能把拆开的 OCR 两位数截成一位来起号。
                if (!last && !picked.clean && readings.length > 1 && picked === readings[0]) continue
                entry = picked.claim
                problemLast.set(section, { k: picked.k, page })
              } else {
                if (readings.length !== 1 || (previous && page - previous.page <= 3)) continue
                entry = readings[0].claim.cite
              }
            }
            order++
            if ('segments' in entry) sources.push({ entry, page, scope, order, chapter })
            else claims.push({ entry, page, scope, order, chapter })
          }
        }
      }
      const losers = arbitrate(claims)
      for (const claim of claims) {
        const { target, cite } = claim.entry
        if (losers.has(claim)) {
          if (!claim.entry.bare && !(target.kind === 'equation' && !claim.entry.heading)) sources.push({ ...claim, entry: cite })
          continue
        }
        definitions.push(target)
        const keys = [target.kind + '/' + target.number]
        // 同章可以跨节重号，只有仲裁后唯一的同种定义才可作目标。
        if (claim.chapter && simple(target.number)) claim.chapter.set(keys[0], claim.chapter.has(keys[0]) ? null : target)
        if (sharedCounter.has(target.kind)) keys.push('shared/' + target.number)
        for (const key of keys) {
          if (!counters.has(key)) counters.set(key, [])
          counters.get(key)!.push({ target, scope: claim.scope, order: claim.order })
        }
      }
      const resolveWeak = weakResolver(definitions, counters)
      for (const source of sources) {
        const { entry, page } = source
        if (chapters && (entry.chapterOrPage || entry.qualified)) continue
        const key = entry.kind + '/' + entry.number, exact = counters.get(key) || []
        const shared = sharedCounter.has(entry.kind) ? counters.get('shared/' + entry.number) || [] : []
        const target = chapters && simple(entry.number) ? source.chapter?.get(key) :
          entry.weak ? resolveWeak(source, exact) : resolve(source, exact, shared)
        if (!target) continue
        if (!links.has(page)) links.set(page, [])
        links.get(page)!.push({ label: entry.label, segments: entry.segments, target })
      }
      return { definitions, links }
    },
  }
}

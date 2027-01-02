import { nodeKinds, type Anchor } from '../graph/types.ts'

export type PdfTextItem = { str: string; dir?: string; transform: number[]; width: number; height: number; fontName?: string; hasEOL?: boolean }
export type PageText = { page: number; items: PdfTextItem[]; styles?: Record<string, { fontFamily?: string; ascent?: number; descent?: number }>; view?: number[] }
export type Segment = { item: number; start: number; end: number }
export type RefKind = 'theorem' | 'lemma' | 'proposition' | 'corollary' | 'definition' | 'example' | 'exercise' | 'remark' | 'axiom' | 'property' | 'equation' | 'figure' | 'table' | 'algorithm'
/** column：目标所在那一栏的横向范围（页面坐标），双栏页以栏缝为界。 */
export type RefDefinition = Anchor & { kind: RefKind; number: string; label: string }
export type RefLink = { segments: Segment[]; label: string; target: RefDefinition }
export type Outline = { title: string; page: number | null; depth: number }

/** owner 是 definitions 下标。按小节号补认的无号陈述只供书内链接使用。 */
export type BookDefinition = RefDefinition & { order: number; scope: number; owner?: number; inferred?: true }
export type BookLink = RefLink & { target: BookDefinition; at: Anchor & { width: number; height: number }; owner?: number }
export type BookIndex = { definitions: BookDefinition[]; links: Map<number, BookLink[]> }
export type BookLine = Anchor & {
  text: string
  heading: boolean
  proofStart: boolean
  proofEnd: boolean
  definitions: BookDefinition[]
  references: BookLink[]
}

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
const labelStarts = new Set(words.filter(w => /^\p{Script=Han}{2}$/u.test(w) && w !== '结论').map(w => w[0]))

// 只在实际换行处补齐双字标签。把缝里的空格移到词后，保持编号和原文的 UTF-16 下标一致。
function splitLabel(left: string, right: string) {
  const a = left.trimEnd(), b = /^ *(\p{Script=Han}) */u.exec(right)
  if (!b) return
  const word = a.slice(-1) + b[1]
  if (!kinds.has(word) || !readNumber(right, b[0].length)) return
  return (a + b[1]).padEnd(left.length + b[0].length) + right.slice(b[0].length)
}

export function captionBeforeNumber(text: string, next: string) {
  return /用[图表]\s*$/.test(text) && /^\s*[图表]\s*\d/.test(text) && /^\s*\d/.test(next)
}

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

// OCR 会把行内上标当成分行基准，导致稍低的编号掉到另一行。只放回左右括号
// 都在同一基线、空隙恰好容得下编号的位置。保留 PDF.js 的原始文字项下标。
function restoreBracketNumbers(lines: Line[], h: number) {
  for (let i = 0; i < lines.length; i++) {
    const part = lines[i]
    if (part.text.length > 24 || !/^[\d０-９]/.test(part.text)) continue
    const number = fold(part.text).trimEnd()
    if (readNumber(number, 0)?.end !== number.length) continue
    for (const j of [i - 1, i + 1]) {
      const line = lines[j]
      if (!line || !/[(（]\s*[)）]/.test(line.text)) continue
      const ink = line.boxes.filter(b => b.str.trim())
      const k = ink.findIndex(b => b.x >= part.right - h * .15)
      if (k <= 0) continue
      const left = ink[k - 1], right = ink[k]
      if (!/[(（]\s*$/.test(left.str) || !/^\s*[)）]/.test(right.str)) continue
      const before = part.x - left.right, after = right.x - part.right
      if (Math.min(before, after) < -.15 * h || Math.max(before, after) > .8 * h) continue
      if (part.boxes.some(b => Math.max(Math.abs(b.y - left.y), Math.abs(b.y - right.y)) > .3 * h)) continue
      lines[j] = makeLine([...line.boxes, ...part.boxes].sort((a, b) => a.x - b.x), h)
      lines.splice(i--, 1)
      break
    }
  }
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
    restoreBracketNumbers(lines, h)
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

type Candidate = {
  kind: RefKind; number: string; label: string; segments: Segment[]; qualified?: boolean
  parent?: Candidate; corollaries?: string[] // 推论引用跟随母定理的章限定
  corollaryHead?: RefDefinition // 疑似把题头句点扫成逗号，需连号印证
  chapterRef?: number | null // null 表示有章页限定，但不能按章号定位
  pageLead?: boolean // 页首正文一开始就提到的带章号定理，可能承接上页的推论
  exerciseRef?: boolean; sectionRef?: boolean; weak?: '.' | '-'
}
/**
 * 认作定义的一处。styled：标签字体有别于其后正文（无从比较时为 undefined）；heading：编号后紧跟（、设、：这类标题式写法。落选时按 cite 当引用。
 * bare：习题小节里只印编号的题头（"2.17. Prove that…"），要到 finish 按小节和连号核实；落选时不当引用。
 */
type Claim = { target: RefDefinition; cite: Candidate; styled?: boolean; heading: boolean; bare?: true | 'title' }
type ProblemHead = { section: string; wrapped: boolean; readings: { k: number; clean: boolean; claim: Claim }[] }
type Entry = Candidate | Claim | ProblemHead
type ExerciseDivision = { kind: 'start' | 'section' | 'title' | 'end'; chapter?: number }
/** exercises：这一行是习题小节的标题（"Exercises"、"习题"）。 */
type Mark = {
  scope?: number; inferred?: RefDefinition
  margin: string; heading: boolean; roman?: number; backMatter: boolean; exercises: boolean; entries: Entry[]; weakOnly: boolean
  chapterTitle?: number | null; division?: ExerciseDivision; line: number; ordinal: ReturnType<typeof ordinalHead>
  section: string | undefined; statement: ReturnType<typeof unnumberedStatement>; endsTheorem: boolean
}

// 普通正文也进入行流。只对有引用候选的行保留文字框，配对后即可释放。
type ScannedLine = Anchor & {
  text: string; margin: string; mark?: Mark; geometry?: Line
  heading: boolean; proofStart: boolean; end: number
}

// 有候选的行沿用链接的强、弱书眉判据，避免弱引用遮掉同文的右端式号。
// 页码在前的书眉也像序号题，和普通正文一起按去掉页码的文字判重。
function lineMargin(margin: string, mark: Mark | undefined, title: string) {
  if (!margin) return ''
  if (mark?.entries.length) return (mark.weakOnly ? 'weak/' : '') + margin
  if (mark && !mark.ordinal) return margin
  const body = title.replace(/^\d+(?:\s*[·•|–—-]\s*|\s+)|(?:\s*[·•|–—-]\s*|\s+)\d+$/g, '')
  return 'line/' + margin.split('/')[0] + '/' + body.replace(/\s/g, '')
}

// 页边小字可直接排除，其余可疑行保留指纹，待跨页核对。
function marginKey(line: Line, view: number[] | undefined, h: number, outer: boolean) {
  if (!outer || !view) return ''
  const pos = (line.y - view[1]) / (view[3] - view[1])
  if (pos > .12 && pos < .87) return ''
  if ((pos < .045 || pos > .95) && line.boxes[0].h < h * .85) return 'folio'
  const fingerprint = fold(line.text).replace(/^\s*[·•|–-]?\d+\s*([·•|–-])|([·•|–-])\s*\d+[·•.]?\s*$/g, '#').replace(/\s/g, '')
  return Math.round(pos * 50) + '/' + fingerprint
}

function headingPrefix(text: string) {
  text = text.replace(/^(第 *[一二三四五六七八九十百零〇\d]+ *[章节])(?=\p{Script=Han})/u, '$1 ')
  const match = /^(§ *\d+(?: *[.·] *\d+)*|第 *[一二三四五六七八九十百零〇\d]+ *[章节]|\d+(?:\.\d+)+ *节|(?:chapter|section) +\d+(?:\.\d+)*)(?:$| +[^。;!?]{1,50}$)/i.exec(text)
  if (match && !/[⋯…]{2}|\.{3}/.test(text)) return match[1]
}

const romanNumeral = /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/
const romanValue: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }
function romanHeading(text: string) {
  const m = /^(CHAPTER|Chapter) +([A-Zl1]+)[.*]?(?: +[A-Z][^。;!?\t]{0,49})?$/.exec(text)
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

// 本地补连前检查整串题号（含 “1, 2, and 3” 和折行），明写章号的交给章内匹配。
const exerciseLabel = /(?:习题|(?<![a-z])ex(?:ercise)?s?\.?) */.source
const exerciseItem = exerciseLabel + /(?:\( *\d+ *\)|\d+)/.source
const exerciseWord = new RegExp(exerciseItem, 'i')
const exercisePart = /\( *(?:[a-z]|[ivx]{2,}|\d+) *\)/.source
const exerciseJoin = /(?:(?:, *)?(?:and|or)\b|(?:to|through)\b|[和与及或至到、,&–—~-]) */.source
const exerciseListTail = new RegExp(String.raw`^ *(?:$|[,.;:!?。的)\]]|${exerciseJoin}(?:${exerciseLabel})?[(\d])`, 'i')
const exerciseQuantity = /^\s*(?:[×✕*+÷=<>≤≥±阶元维次行列个组种条张块倍]|(?:x|by)\s*\d|-by-\d|-?(?:[cmk]?m|dimensional|dimensions?|rows?|columns?|variables?|matrices|times)\b)/i
// “2(a) and (b)” 的分题只用来找限定词，不改变链接切片。
const exerciseList = new RegExp(exerciseItem +
  String.raw`(?: *(?:${exercisePart}|${exerciseJoin}(?:${exerciseItem}|\d+|${exercisePart})))*`, 'ig')
const exercisePlace = /(?:ch(?:ap(?:ter)?)?|sec(?:tion)?|app(?:endix)?|vol(?:ume)?|pp?|pages?)/.source
const relativePlace = /\b(?:the\s+)?(?:previous|preceding|next|following)\s+(?:chapter|section|page)\b/.source
const exercisePlaceZh = /(?:附录\s*[a-z一二三四五六七八九十\d]+|[上中下]\s*[册卷]|第\s*[一二三四五六七八九十百零〇\d.]+\s*[章节页册卷])/.source
const exerciseCue = /(?:(?:see(?:\s+also)?\b|cf\b\.?|参?见)\s*)?/.source
// “Chapter 1, see …” 与 “§A.1, …” 都限定随后的一串题号；句号不跨过去。
const exercisePlaceId = String.raw`(?:\b${exercisePlace}\.?|§)\s*(?:[\dIVXLCDM]+|[a-z])(?:[.·][\dIVXLCDM]+)*`
const exerciseHeading = new RegExp(`^(?:${exercisePlaceId}|${exercisePlaceZh})$`, 'i')
const exercisePrefix = new RegExp(
  String.raw`(?:${exercisePlaceId}|${relativePlace}|${exercisePlaceZh}|(?<!本)[章节页]|\[\s*\d+\s*[\],:])` +
  String.raw`\s*(?:中|上|末尾?)?\s*的?[\s,:()]*${exerciseCue}$`, 'i')
const exerciseLocation = String.raw`(?:(?:of|in|on|from|at\s+the\s+end\s+of)\s+)?` +
  String.raw`(?:${exercisePlace}\b|${relativePlace}|§|(?:ref\.?\s*)?\[\s*\d+\s*[\],:])`
const exerciseSuffix = new RegExp(
  String.raw`^[\s,)]*(?:[(\[]\s*${exerciseCue})?` +
  String.raw`(?:${exerciseLocation}|(?:of|in|on|from)\s+the\b|(?:见\s*)?(?:${exercisePlaceZh}|[上下前后]\s*一?\s*(?:小节|[章节页])))`, 'i')

// 独占上一行的 “Chapter 2” 是标题；“In Chapter 2,” 才能限定下一行的 “see Exercise 1”。
function citationContext(preceding: string) {
  const previous = fold(preceding).trim()
  return exerciseHeading.test(previous) ? '' : previous + ' '
}

function qualifiedExercises(text: string, preceding: string, following: string) {
  const before = citationContext(preceding)
  const context = before + text + following
  const ranges: [number, number][] = []
  for (const list of context.matchAll(exerciseList)) {
    const end = list.index + list[0].length
    if (exercisePrefix.test(context.slice(0, list.index)) || exerciseSuffix.test(context.slice(end))) {
      ranges.push([list.index - before.length, end - before.length])
    }
  }
  return ranges
}

const chapterWord = /\b(?:[cog0]hap(?:ters?)? +|(?:[cog0]hap|ch)\. *)/.source
const chapterZh = /第 *[一二三四五六七八九十百零〇\d]+ *章/.source
const explicitChapter = new RegExp('^(?:chapter\\b|' + chapterZh + ')', 'i')
const chapterPrefix = new RegExp('(' + chapterWord + '[IVXLCDM\\d]+\\b(?: +(?:and|or) +[IVXLCDM\\d]+\\b)?|' +
  chapterZh + ') *中? *的? *(?:[,:] *' + exerciseCue + ')?$', 'i')
const chapterSuffix = new RegExp('^(?: *' + exercisePart + ')?(?: *, *| +(?:of|in) +| *\\( *)(' +
  chapterWord + '[a-z\\d]+\\b|' + chapterZh + ')', 'i')
const pagePrefix = /\bpages?\s+\d+(?:\s*,\s*\d+)*\s*,\s*$/i
const pageSuffix = /^\s*,\s*pp?\.\s+\d+\b/i
const outsideBook = /(?:\((?:19|20)\d\d\)|文献 *\[? *\d+ *\]?|【 *\d+ *】|\[ *[a-z\d.-]+ *(?:, *\d{4}[a-z]? *)?[\],:]) *[,:]? *中? *的? *$/i
const namedAuthor = /^\s*(?:of|in|from) +[A-Z]\w+ *(?:\[\d|\((?:19|20)\d\d\))/
const corollaryWord = /cor(?:s|ollary|ollaries)?(?![a-z])[.,]?/.source
const corollaryCue = new RegExp('\\b' + corollaryWord + '|推论', 'i')
const corollaryAfter = new RegExp('^ *, *' + corollaryWord + ' *\\d*', 'i')
const explicitParent = new RegExp('^ *, *' + corollaryWord + ' *\\d+ +(?:of|to) +(?:the +)?(?:theorem|thm)\\b', 'i')
const wrappedCorollary = new RegExp('^ *' + corollaryWord + ' *\\d', 'i')
const theoremThenCorollary = new RegExp('^( *, *| *的 *)(?:' + corollaryWord + '|推论) *', 'i')
const corollaryThenTheorem = /^( +(?:of|to) +(?:the +)?| *, *)(?:theorem|thm\.?) */i
const sectionId = /(?:\bsec(?:tion)?\.?|§) *\d+(?:\.\d+)*/.source
const sectionBefore = new RegExp(sectionId + '(?: *, *' + exerciseCue + '| +(?:of|in) +)$', 'i')
const sectionAfter = new RegExp('^(?: *, *| +(?:of|in) +)' + sectionId, 'i')
const parentBefore = /\b(?:theorem|thm\.?|prop(?:osition|\.)?|lemma) *\d+'? *, *$/i
const listJoin = new RegExp('^ *' + exerciseJoin + '$', 'i')
const sectionRange = new RegExp('^' + exerciseJoin + '\\(? *\\d', 'i')

// 未读完的范围不能只取第一项。“and 2 rows” 里的数量不属于推论串。
function moreCorollaries(right: string) {
  if (!sectionRange.test(right.trimStart())) return false
  const next = nextNumber(right, 0)
  return !next || !exerciseQuantity.test(right.slice(next.end))
}

// 章、页限定管到同一串并列引用的两端。保留原文的编号切片，不把限定词并入链接。
function chapterList(text: string, preceding: string, pageStart: boolean) {
  const cue = /\b(?:[cog0]hap|ch\.|pp?\.|pages?\b)|章/i
  if (!cue.test(text) && !cue.test(preceding) && !corollaryCue.test(text)) return
  const group: Candidate[] = []
  const context = citationContext(preceding)
  // 只让有引导词的折行前缀跨行，避免把独立标题或上一条的后置章号带过来。
  const lead = chapterPrefix.exec(context)
  const wrapped = lead && /(?:\b(?:in|from|see) +|[见由用按] *)$/i.test(context.slice(0, lead.index))
  let previous = 0, consumed = 0, before = ''
  return (cite: Candidate, start: number, end: number) => {
    const gap = text.slice(previous, start)
    const depends = group.at(-1)?.kind === 'corollary' && /^ +(?:of|to) +(?:the +)?$/i.test(gap) ||
      cite.kind === 'corollary' && /^ *的 *$/.test(gap)
    if (!depends && !listJoin.test(gap)) group.length = 0
    // 上一条用过的后置章号不能又充当下一串的前缀。
    if (!group.length) before = (!consumed && wrapped ? context : '') + text.slice(consumed, start)
    group.push(cite)
    previous = end
    const after = text.slice(end)
    const prefix = chapterPrefix.exec(before), suffix = chapterSuffix.exec(after)
    const head = before.slice(0, prefix?.index)
    const left = (consumed || wrapped ? '' : context) + head
    const endPage = pageSuffix.test(after)
    const limited = endPage || pagePrefix.test(before) || sectionBefore.test(left)
    const place = prefix || suffix
    if (!place && !limited && !cite.corollaries) {
      const sub = corollaryAfter.exec(after) ?? sectionAfter.exec(after)
      if (sub && chapterSuffix.test(after.slice(sub[0].length)) ||
          cite.kind === 'corollary' && consumed && /^ *, *$/.test(before)) {
        for (const member of group) member.chapterRef = null
      }
      return
    }
    const right = after.slice(suffix?.[0].length)
    const ambiguous = cite.corollaries && (moreCorollaries(right) || suffix && /^ +(?:and|or) +[IVXLCDM]+\b/i.test(right))
    // 不把别册、文献里的编号、带页码的勘误或定理下的推论连到本书同号条目。
    const blocked = limited || ambiguous || prefix && suffix || group.some(m => m.kind !== cite.kind) || outsideBook.test(left) || namedAuthor.test(right) ||
      exercisePrefix.test(left) || exerciseSuffix.test(right) || attachedCorollary.test(left) || corollaryAfter.test(right) && !explicitParent.test(right) ||
      cite.kind === 'corollary' && parentBefore.test(left) || /^(?:[.·-]\d|的?推论)/.test(right)
    if (!place && !blocked) return
    // 只展开单章的正规缩写。复数和 OCR 损坏的章名只拦本章匹配。
    const chapter = place && !blocked
      ? exerciseChapter(place[1].replace(/^(?:chap(?:ter)? +|(?:chap|ch)\. *)/i, 'Chapter ')) : undefined
    const pageLead = pageStart && !consumed && sharedCounter.has(cite.kind) && /^ *(?:the +)?$/i.test(head)
    for (const member of group) {
      member.sectionRef = false
      if (pageLead) member.pageLead = true
      // 西文复数标签后的连字符也可能是范围，原编号解析会把它读成点号。
      if (simple(member.number)) member.chapterRef = chapter ?? null
      else if (/^\w+s\.? *\d+ *- *\d+$/i.test(fold(member.label))) member.chapterRef = null
    }
    if (group.length > 1 && /\d/.test(text[start]) && exerciseQuantity.test(after)) cite.chapterRef = null
    if (suffix) consumed = end + suffix[0].length
    if (suffix || endPage) group.length = 0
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

// 运算符后还缺一项，连续中点则可能是式号前的引线。紧贴的 f′(0)、x(3-2) 优先当算式。
// 与前一项隔一格时还要有减法的空格，如 x (3 - 2)。更宽的间隔保留给式号。
function equationOperand(before: string, printed: string, number: string) {
  if (!/^\d+(?:\.\d+)?$/.test(number)) return false
  if (/(?:[=≈≡≤≥∈→+±∓×÷*∗/⋅^-]|(?<!· ?)·) ?$/.test(before)) return true
  return /[\p{L}\p{N})\]}'″‴] ?$/u.test(before) && (!before.endsWith(' ') || / -|- /.test(printed))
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

// “Corollary of Theorem …” 要找的是推论；外章或文献号限定的引用也不能只凭本书的节号补连。
const attachedCorollary = /\bcor(?:ollary|ollaries|\.)?(?:\s+(?:\d+|[a-z])(?:\s*,\s*(?:\d+|[a-z]))*)?\s+(?:of|to)\s+(?:the\s+)?$/i
function sectionCitation(preceding: string, before: string, after: string) {
  const prefix = fold(preceding) + ' ' + before
  const suffix = after.replace(/^ *(?:\([a-z]\) *)?/i, '')
  return !attachedCorollary.test(prefix) && !exercisePrefix.test(prefix) && !sectionRange.test(suffix) &&
    !/^(?:[A-Z]\b|的?推论)/.test(suffix) && !corollaryAfter.test(suffix) && !namedAuthor.test(suffix) && !exerciseSuffix.test(suffix)
}

function citation(line: Line, kind: RefKind, number: string, start: number, end: number): Candidate {
  return { kind, number, label: line.text.slice(start, end).replace(/\t/g, ' '), segments: segmentsOf(line, start, end) }
}

// 两个标签各切各的，章号、页码和文献限定按整串判断。只有复数标签可以带后续推论号。
function theoremPair(line: Line, text: string, first: Candidate, end: number) {
  const forward = first.kind === 'theorem'
  const after = text.slice(end)
  const match = (forward ? theoremThenCorollary : corollaryThenTheorem).exec(after)
  // “Theorem 1, Cor. 2 of Theorem 3” 中的推论已有明写的母定理。
  if (!match || forward && explicitParent.test(after)) return
  const number = readNumber(text, end + match[0].length)
  if (!number || !/^\d+$/.test(number.printed)) return
  const second = citation(line, forward ? 'corollary' : 'theorem', number.number, end + match[1].length, number.end)
  const parent = forward ? first : second
  const children = [forward ? second : first]
  end = number.end
  if (forward && /s\.? *$/i.test(match[0])) {
    let next
    while ((next = nextNumber(text, end)) && /^\d+$/.test(next.printed)) {
      const rest = text.slice(next.end)
      if (!exerciseListTail.test(rest) && !chapterSuffix.test(rest)) break
      end = next.end
      children.push(citation(line, 'corollary', next.number, end - next.printed.length, end))
    }
  }
  parent.corollaries = children.map(m => m.number)
  for (const child of children) child.parent = parent
  return { parent, members: forward ? [parent, ...children] : [first, parent], end }
}

function scanLine(line: Line, text: string, col: Column, h: number, page: PageText, preceding: string, nextLine: Line | undefined, pageStart: boolean, from = 0): Entry[] {
  const entries: Entry[] = []
  // 同栏次行可给序号题的限定词和数量作证，章号看逗号或 of/in 后的续行。链接仍切自本行。
  const exercises = exerciseWord.test(text)
  const wrap = /,\s*$/.test(text) || /\d\)? *$/.test(text) && nextLine && /^\s*(?:of|in) +ch(?:ap|\.)/i.test(nextLine.text)
  const following = nextLine && (exercises || wrap) && boxAt(nextLine, nextLine.text.search(/\S/)).x <= col.left + .5 * h
    ? ' ' + fold(nextLine.text) : ''
  const outside = exercises ? qualifiedExercises(text, preceding, following) : []
  const qualify = chapterList(wrap ? text + following : text, preceding, pageStart)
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
          segments: segmentsOf(line, start, end) })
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
    const isSimple = simple(number)
    const caption = kind === 'figure' || kind === 'table'
    const figure = word === '图' && !isSimple && /^ +\S/.test(after)
    // 图注与左侧文字之间约有一个字宽；同一文本项内则要求从行首图注起连续编号。
    const beside = figure && !carriesOn.test(before) && !/[如与及和] *$/.test(before) &&
      ((i > 0 && line.offsets[i] === start && b.x - line.boxes[i - 1].right >= .8 * h &&
        b.right >= col.right - 2 * h && /\S/.test(b.str.slice(end - start))) ||
        (line.boxes.length === 1 && number === nextFigure && / $/.test(before)))
    const atStart = !before.trim() || !conclusion && /\t *$/.test(before) || beside
    const styled = atStart ? isStyled(line, b, end, page) : undefined
    // 中文标签可能缩进两字起排（例1.1 …）。
    const leftStart = x <= col.left + (/^[\u3400-\u9fff]/.test(word || '') ? 3 : 2.25) * h
    if (spaced && (x > col.left + 2.25 * h || isSimple)) continue
    if (word && wide(word) && !before.trim() && leftStart && /^\d+$/.test(printed) && /^(?: +\d+){2}(?= |$)/.test(after)) continue
    const tail = after.trimStart()
    let heading = !tail || /^[(:【\[.、]/.test(tail) || /^(?:设|若|令)/.test(tail)
    let next = nextNumber(text, end)
    let definition = false
    if (kind === 'equation') {
      // 专名末尾的「方程」不能单独为后面的附录式号作证。
      if (word === '方程' && printed.startsWith('(') && appendix.test(number[0]) && /[\p{L}\d]$/u.test(before) && !eqCue.test(before)) continue
      const tag = !word && (!tail || (!isSimple && /^ *[国匡口◄.。] *$/.test(after))) &&
        isEquationTag(before, number, x, line, col, h, page.view)
      if (tag === true && equationOperand(before, printed, number)) continue
      definition = !!tag
      // 有清晰的同号式号时，由仲裁保留它；公式行里落选的括号也没有引用提示词。
      heading = tag === true && !tail && !found.repaired
      if (!definition && !word && !eqCue.test(before) && !/^式/.test(tail)) {
        if (!next) {
          const weak = weakForm(printed, number, found.repaired, line.text.slice(0, index), after)
          if (weak) entries.push({ kind, number, label: line.text.slice(start, end), segments: segmentsOf(line, start, end), weak })
          continue
        }
        if (found.repaired || next.repaired) continue
        // 作者缩写后的逗号也可能接数字，只有能并列的括号式号才算提示。
        if ((appendix.test(number[0]) || appendix.test(next.number[0])) &&
            (!next.printed.startsWith('(') || isSimple !== simple(next.number))) continue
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
    const qualified = isSimple && /(?:§\s*[\d.]+|第\s*[\d一二三四五六七八九十]+\s*[章节]|[\d.]+\s*(?:小节|节)|(?:section|chapter)\s+[\d.]+)\s*(?:的|中)?\s*$/i.test(before)
    let exerciseRef = isSimple && !qualified && (kind === 'exercise' || /^exs?\.?$/i.test(word)) &&
      !outside.some(([from, to]) => start >= from && start < to)
    // 只认单项引用的原印两段号，不把连字符、形近字或并列的数字补作节号。
    const sectionRef = !definition && !next && (sharedCounter.has(kind) || kind === 'exercise') &&
      /^\(? *\d+ *\. *\d+ *\)?$/.test(printed) && sectionCitation(preceding, before, after + following)
    for (;;) {
      const cite = citation(line, kind, number, start, end)
      cite.qualified = qualified
      cite.exerciseRef = exerciseRef
      cite.sectionRef = sectionRef
      if (start === index && (kind === 'theorem' || kind === 'corollary') && /^\d+$/.test(printed)) {
        const pair = theoremPair(line, text, cite, end)
        if (pair) {
          qualify?.(pair.parent, start, pair.end)
          entries.push(...pair.members)
          end = pair.end
          break
        }
      }
      qualify?.(cite, start, end)
      const commaHead = word === 'COROLLARY' && leftStart && /^ *[•*]? *$/.test(before) && /^\d+$/.test(printed) &&
        /^, +[A-Z][a-z]+ /.test(after) && !continuesLine(preceding)
      if ((definition || commaHead) && cite.chapterRef === undefined) {
        const target = { kind, number, label: cite.label, page: page.page, x, y: b.y + b.h, column: col.span }
        entries.push(commaHead ? { ...cite, corollaryHead: target } : { target, cite, styled, heading })
        break
      }
      entries.push(cite)
      // 只在明确的章限定下补读 “1 or 2” 和 “1, 2, and 3” 的末项。
      if (!next && qualify && isSimple) {
        const joiner = /^ *(?:, *(?:and|or)|or) +/i.exec(text.slice(end))
        const last = joiner && readNumber(text, end + joiner[0].length)
        if (last && (cite.chapterRef && /s\.?$/i.test(word) || chapterSuffix.test(text.slice(last.end)))) next = last
      }
      if (!next || conclusion || isSimple !== simple(next.number)) break
      if (printed.startsWith('(') !== next.printed.startsWith('(')) {
        // 逗号也能起新分句，西文跨类型并列须有 and 作证。
        if (!next.printed.startsWith('(') || !appendix.test(next.number[0]) || !/^ *and\b/i.test(text.slice(end, next.end))) break
        kind = 'equation'
      }
      // 连词也可接数量（和 2 阶、and 2 × 2）。逗号和 to 更易起新分句，只认复数或中文标签后的列表。
      if (exerciseRef) {
        const rest = text.slice(next.end)
        const loose = /^ *(?:,|to\b)/i.test(text.slice(end, next.end))
        exerciseRef = !exerciseQuantity.test(rest + following) &&
          (!loose || (word === '习题' || /s\.?$/i.test(word)) && exerciseListTail.test(rest))
      }
      printed = next.printed; number = next.number; end = next.end; start = end - printed.length
      next = nextNumber(text, end)
    }
    token.lastIndex = end
  }
  return entries
}

// 只接正文末尾的推论引导词。页脚数字和有标记、另起小字的脚注不算正文。
function endsInCorollary(lines: Line[], view: number[] | undefined, h: number) {
  let end = lines.length - 1, tallest = 0
  if (/^\s*\d+\s*$/.test(lines[end].text) && marginKey(lines[end], view, h, true)) end--
  for (let i = end; i > 0; i--) {
    const note = lines[i], above = lines[i - 1]
    tallest = Math.max(tallest, note.boxes[0].h)
    if (tallest < .95 * above.boxes[0].h && above.y - note.y >= 1.5 * h && /^\s*(?:[*†‡]|\d+[.)]?\s)/.test(note.text)) {
      end = i - 1
      break
    }
  }
  return end >= 0 && attachedCorollary.test(fold(lines[end].text) + ' ')
}

function scanPage(page: PageText, noOutline: boolean, { columns, h } = layout(page)) {
  const marks: Mark[] = []
  const lines: ScannedLine[] = []
  let pageStart = true
  for (const col of columns) {
    for (let i = 0; i < col.lines.length; i++) {
      const visual = col.lines[i], previous = col.lines[i - 1]
      let line = visual
      const preceding = previous && previous.y - line.y < 2 * h ? previous.text : ''
      const margin = marginKey(line, page.view, h, i === 0 || i === col.lines.length - 1)
      if (margin === 'folio') continue
      // 页码被 OCR 认坏时，同一个书眉的跨页指纹也会不同。
      let folded = fold(line.text)
      const bareFolio = margin && /\t *(?:\] *)?\d{1,4} *$/.test(folded)
      const exercises = exercisesTitle.test(folded)
      // 跨接行末关键词与次行编号，或定理号后的逗号与次行推论。两行必须在同栏且紧邻。
      // 行末的「式」常是「形式」这类词的尾字，只接带括号的式号。带页码的书眉不接下一行小节标题。
      const next = col.lines[i + 1]
      const label = endsWithLabel.test(folded), parent = /\b(?:theorem|thm\.?) *\d+ *, *$/i.test(folded)
      const partial = !margin && labelStarts.has(folded.trimEnd().slice(-1))
      const continuation = next && !exercises && (label || parent || partial) && line.y - next.y < 1.85 * h && fold(next.text)
      const split = partial && continuation && splitLabel(folded, continuation)
      if (split || continuation && (parent ? next.x <= col.left + .5 * h && wrappedCorollary.test(continuation) :
          label && !captionBeforeNumber(folded, continuation) &&
          /^ *[(\d]/.test(continuation) && !(/式 *$/.test(folded) && /^ *\d/.test(continuation)) &&
          !(margin && /^\s*\d+\s/.test(folded) && subsectionNumber(continuation.trim()) !== undefined) &&
          !leadingProblem(next, continuation, col, h))) {
        const gap = split ? '' : ' '
        const offset = line.text.length + gap.length
        line = { ...line, text: line.text + gap + next.text, boxes: [...line.boxes, ...next.boxes],
          offsets: [...line.offsets, ...next.offsets.map(n => n + offset)], right: next.right }
        folded = split || folded + gap + continuation
        i++
      }
      const title = folded.trim()
      const prefix = headingPrefix(title), heading = !!prefix
      const chapter = line === visual ? romanHeading(title) : undefined
      const backMatter = noOutline && /^(?:INDEX|ERRATA|CORRIGENDA|(?:[A-Z]+\s+)*CORRECTIONS)$/.test(title)
      let ocr = scannedHeading(line, folded, col, h, page)
      if (ocr && continuesLine(preceding)) ocr = undefined
      const entries = scanLine(line, folded, col, h, page, preceding, col.lines[i + 1], pageStart, ocr?.end)
      // 带页码的书眉可以隔在推论与母定理之间，普通正文即使没有编号也会断开。
      pageStart = pageStart && i === 0 && !!margin && !heading && !entries.length &&
        (bareFolio || /^(?:\d{1,4}(?:\s+[A-Z][^.!?]*)?|[A-Z][^.!?]*\s+\d{1,4})$/.test(title))
      const first = ocr?.claim || readProblemHead(line, folded, col, h, page, preceding) || bareNumber(line, folded, col, h, page)
      // 带页码的题头也要留下书眉指纹，才能排除另一页文字框合并后看不出页码的同一行。
      if (first && !('bare' in first && bareFolio)) {
        if ('bare' in first && bareTitle(visual, col, first.target.label)) first.bare = 'title'
        entries.unshift(first)
      }
      const ordinal = bareFolio ? undefined : ordinalHead(line, folded, col, h, page)
      const division: ExerciseDivision | undefined = chapter !== undefined
        ? { kind: 'start', chapter } : exerciseDivision(title, prefix, line, col, h, noOutline)
      // “第 2 章定理 3” 本身不能给后文划章，节号的首段也不能代替明确的章标题。
      const chapterTitle = division?.kind === 'end' || /^(?:appendix\b|附录)/i.test(title) ? null :
        !entries.length && explicitChapter.test(title) && !/,|^\w+ +\d+ +[a-z]/.test(title)
          ? division?.chapter : undefined
      const section = sectionNumber(title, division)
      const statement = unnumberedStatement(line, folded, col, h, page)
      // 大写定理题头即使丢号也截断上一组。证明中缩进的 “1. If …” 不能当作节界。
      const endsTheorem = /^THEOREM\b/.test(title) || heading || exercises || backMatter || !!statement ||
        chapterTitle !== undefined || (division || section !== undefined) && !/^\d+[.,»] +[A-Z]/.test(title)
      let mark: Mark | undefined
      if (endsTheorem || first || entries.length || ordinal || division || section !== undefined) {
        const weakOnly = !!margin && !heading && !exercises && !first && entries.every(e => 'weak' in e)
        mark = { margin, heading, exercises, entries, weakOnly, roman: chapter, chapterTitle, backMatter, division, line: i, ordinal, section, statement, endsTheorem }
        marks.push(mark)
      }
      if (margin && /^[·•|–—-]*\s*(?:\d+|[ivxlcdm]+)\s*[·•|–—-]*$/i.test(title)) continue
      const proofStart = /^(?:证\s*明|证\s*:|proof\b)/i.test(title)
      const end = folded.search(/[□∎■]|证\s*毕|\bQ\s*\.?\s*E\s*\.?\s*D\b\.?/i)
      lines.push({
        page: page.page, column: col.span, x: line.x, y: line.y + line.boxes[0].h, text: line.text,
        margin: proofStart || end >= 0 ? '' : lineMargin(margin, mark, title), mark, geometry: entries.length ? line : undefined,
        heading: heading || exercises || !!division || backMatter || section !== undefined,
        proofStart, end,
      })
    }
  }
  const last = columns.at(-1)
  return { marks, lines, corollary: last && endsInCorollary(last.lines, page.view, h) }
}

const exercisesTitle = /^\s*(?:(?:miscellaneous +)?exercises(?: +\*)?|习\s*题|练\s*习)(?:\s*:)?\s*$/i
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
    const cite: Candidate = { kind: 'exercise', number, label, segments: segmentsOf(line, start, end) }
    readings.push({ k: +n, clean, claim: { cite, heading: true,
      target: { kind: 'exercise', number, label, page: page.page, x, y: b.y + b.h, column: col.span } } })
  }
  add(digits ?? '9', end, !!digits && /^\d+$/.test(digits))
  const split = digits?.length === 1 && problemSplit.exec(folded.slice(end))
  if (split) add(digits + split[1], end + split[0].length, false)
  const prev = fold(preceding).trim()
  return { section, readings, wrapped: prev !== '问题' && problemCueEnd.test(prev) }
}

// 仅用于序号题分组。紧贴汉字的节标题须独占一行，排除带句读的正文回顾。
function extraExerciseHeading(text: string) {
  return /^(chapter +(?:\d+|[IVXLCDM]+)|section +\d+(?:\.\d+)*) *(?:\.(?= |$)|:) *[^。.!?;:]{0,70}$/i.exec(text)?.[1]
    ?? /^(§ *\d+(?: *[.·] *\d+)+)(?: *(?:: *|\. +)[A-Z\p{Script=Han}]|\p{Script=Han})[^。.,;:!?…⋯]{0,49}$/u.exec(text)?.[1]
}

// “第十一章”与后续的 §11.1 用同一个章号比较。独立节号不提供章号。
function exerciseChapter(prefix: string) {
  const section = /(\d+) *[.·]/.exec(prefix)
  if (section) return +section[1]
  const match = /^(?:chapter +(\d+)|第 *(\S+) *章)$/i.exec(prefix)
  if (!match) return romanHeading(prefix)
  const n = match[1] || match[2]
  if (/^\d+$/.test(n)) return +n
  const digits = '零一二三四五六七八九'
  if (n.length === 1 && digits.includes(n)) return digits.indexOf(n)
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(n)) {
    const [tens, units] = n.split('十')
    return (tens ? digits.indexOf(tens) : 1) * 10 + (units ? digits.indexOf(units) : 0)
  }
}

// 独立的编号标题可以分组，带页码的书眉和正文中的章号不可以。
function exerciseDivision(text: string, prefix: string | undefined, line: Line, col: Column, h: number, noOutline: boolean): ExerciseDivision | undefined {
  if (/^(?:notes|references|index|answers|solutions|参考文献|索引|习题解答)$/i.test(text)) return { kind: 'end' }
  if (text.includes('\t')) return
  const indent = (line.x - col.left) / h, paragraphIndent = indent > 1 && indent <= 2.25
  // 章号也会出现在缩进约两字、排到栏尾的段首，或以西文句点收尾的折行引文里。
  if (prefix?.startsWith('第') && (text.endsWith('.') || paragraphIndent && line.right >= col.right - h)) return
  prefix ??= extraExerciseHeading(text)
  if (prefix) {
    const chapter = exerciseChapter(prefix)
    if (noOutline || !/[.·]/.test(prefix)) return { kind: 'start', chapter }
    // 正文段首也会用 § 回顾前文。缩进约两字时，须有居中或放大字号的标题证据。
    if (paragraphIndent && Math.abs(indent - (col.right - line.right) / h) > 1 && line.boxes[0].h <= h * 1.1) return
    return { kind: 'section', chapter }
  }
  if (/^(?:appendix +|附录 *)[A-Z\d](?: +[^。.!?;:]{1,70})?$/i.test(text)) return { kind: 'start' }
  if (indent > 2.25 && /^\d+[.,»] +[A-Z][^。.!?;:]{0,70}$/.test(text)) return { kind: 'start' }
  // 没有 § 的独立多段编号也可能是题号，只结束上一组的回指，不据此划章。
  if (/^\d+(?: *[.·] *\d+)+[.:]?(?:(?: +[A-Z]| *\p{Script=Han})[^。.,;:!?…⋯]{0,49})?$/u.test(text)) return { kind: 'title' }
}

function ordinalHead(line: Line, text: string, col: Column, h: number, page: PageText) {
  // 扫描件常丢句点，或把星标认成波浪号；不能截取小数和多段编号的第一段。
  const match = /^( *(?:[*~★☆] *){0,2})([1-9]\d{0,2}|I(?=\.))(?: *([.,、]) *| +)(?=[A-Z(\[\p{Script=Han}])/u.exec(text)
  if (!match || line.x > col.left + 2.25 * h) return
  const start = match[1].length, { b, x } = boxAt(line, start)
  const label = line.text.slice(start, start + match[2].length), number = match[2] === 'I' ? '1' : match[2]
  const target: RefDefinition = { kind: 'exercise', number, label, page: page.page, x, y: b.y + b.h, column: col.span }
  const body = text.slice(match[0].length)
  return { target, punctuated: !!match[3], prompt: exerciseStart.test(body) || /^Given\b|\?/.test(body) }
}

type OutlineStart = { depth: number; count: number; exercises: boolean; chapter?: number }

// 题号在同一章也可重起，不放进全书的同号表。题组内只回指已出现的题，前文须有明确分界且仅有一组。
function numberedExercises(pages: [number, Mark[]][], repeated: Set<string>, starts: Map<number, OutlineStart>) {
  const definitions: RefDefinition[] = [], targets = new Map<Candidate, RefDefinition>()
  const groups = new Map<Mark, Map<string, RefDefinition>>()
  type Group = {
    page: number; title: Mark; last: number; heads: Map<string, RefDefinition>
    refs: Candidate[]; prompt: boolean; punctuated: boolean
  }
  let group: Group | undefined
  let currentChapter: number | undefined
  // 首个标题前收正文引用。第二个标题出现或首组证据不足，就放弃这一段的正文补连。
  let body: { refs: Candidate[]; heads?: Map<string, RefDefinition> } | undefined
  const pair = (refs: Candidate[], byNumber: Map<string, RefDefinition>) => {
    for (const cite of refs) {
      const target = byNumber.get(cite.number)
      if (target) targets.set(cite, target)
    }
  }
  const finishGroup = (restarted = false) => {
    if (!group) return
    const { title, heads, refs, prompt, punctuated } = group
    group = undefined
    if (heads.size < 2 || !prompt) { body = undefined; return }
    definitions.push(...heads.values())
    pair(refs, heads)
    // 整组都没有题号标点或出现了第二组时，只认题组内的回指。
    const usable = punctuated && !restarted
    if (usable) groups.set(title, heads)
    if (!usable || body?.heads) body = undefined
    else if (body) body.heads = heads
  }
  const divide = (start?: { chapter?: number }) => {
    finishGroup()
    if (body?.heads) pair(body.refs, body.heads)
    body = start && { refs: [] }
    currentChapter = start?.chapter
  }
  for (const [page, marks] of pages) {
    const start = starts.get(page)
    if (start) {
      // 书签只定位到页。页内有标题时，从标题行才开始归组，避免页首的旧章文字借到新章题号。
      const useBookmark = start.count === 1 && !start.exercises &&
        !marks.some(m => (m.division?.kind === 'start' || m.division?.kind === 'section') && !repeated.has(m.margin))
      divide(useBookmark ? start : undefined)
    }
    for (const mark of marks) {
      if (repeated.has(mark.margin)) continue
      if (mark.division) {
        // 同章换节可以共用章末题，但新节的正文不能当作上一组题干的续行。
        const { kind, chapter } = mark.division
        if (kind === 'title' || kind === 'section' && currentChapter === chapter) finishGroup()
        else divide(kind === 'end' ? undefined : mark.division)
      }
      if (mark.exercises) {
        finishGroup()
        group = { page, title: mark, last: 0, heads: new Map(), refs: [], prompt: false, punctuated: false }
        continue
      }
      if (group) {
        const { last } = group, head = mark.ordinal
        // 首题靠近标题，1、2 须相连；其后允许 OCR 漏掉一两题。
        const distance = mark.line - (page === group.page ? group.title.line : 0)
        const far = page > group.page + 1 || !last && distance > 8
        const n = head && +head.target.number
        const outOfSequence = n && (n <= last || n > last + (last < 2 ? 1 : 3))
        if (far || outOfSequence || mark.heading && !mark.margin) {
          // 重起第 1 题时，即使漏了第二个标题，也不能从前文选第一组。
          finishGroup(n === 1)
        } else if (n) {
          group.heads.set(head.target.number, head.target)
          group.last = n
          group.page = page
          group.prompt ||= head.prompt
          group.punctuated ||= head.punctuated
        }
      }
      for (const entry of mark.entries) {
        if (!('segments' in entry) || !entry.exerciseRef || entry.chapterRef !== undefined) continue
        if (!group) {
          if (body && !body.heads) body.refs.push(entry)
          continue
        }
        if (group.page !== page) continue
        // 题干不跳回本题。单列的图注、表题可指向配套的题目。
        const n = +entry.number
        if (n < group.last || n === group.last &&
            mark.entries.some(e => 'target' in e && (e.target.kind === 'figure' || e.target.kind === 'table'))) group.refs.push(entry)
      }
    }
  }
  divide()
  return { definitions, targets, groups }
}

// 有些书只印 “Theorem.”，正文用所在小节的号引用它。先找独立的节标题，再核对其下的小节号。
// 两个点都可能扫成逗号。排除目录引导点、带页码的书眉和折到行首的数字。
function subsectionNumber(title: string) {
  const sub = /^(§ *|[Ss]ection +)?(\d+) *[.,·] *(\d+)([.,:]?)((?: +[A-Za-z]| *\p{Script=Han})[^。;!?]{0,75})?$/u.exec(title)
  if (!sub) return
  const [, prefix, major, minor, stop, name] = sub
  if (name ? /\t|[.…⋯]{2}|\d$/.test(name) : !prefix) return
  // 小写开头或句末有标点也可能是折行的正文。只在编号后有句点时截断，不据此给后文编号。
  if (name && /^ +[a-z]|[.,]$/.test(name)) return stop === '.' ? '' : undefined
  return major + '.' + minor
}

// 空串是没有可用节号的分界。独立的节标题复用序号题的版式判断。
function sectionNumber(title: string, division: ExerciseDivision | undefined) {
  const sub = subsectionNumber(title)
  if (sub !== undefined) return sub
  if (/^(?:appendix|bibliography|附录|书目)$/i.test(title)) return ''
  if (division?.kind !== 'start') return
  const major = /^(?:§ *|[Ss]ection +|第 *)?(\d+)(?: *节|[.,»:]? +[A-Z]|$)/.exec(title)
  if (major && !/\t|[.…⋯]{2}|\s\d+$/.test(title.slice(major[0].length))) return major[1]
}

function unnumberedStatement(line: Line, text: string, col: Column, h: number, page: PageText) {
  const match = /^( *)(Theorem|Lemma|Proposition|Corollary|定理|引理|命题|推论)( *[A-Z]'*|'+)?(?: *\([^\d()]{2,40}\))?[.,:。»](?=\s|$|\p{Script=Han})/iu.exec(text)
  if (!match || line.x > col.left + 3 * h) return
  const [, pad, word, suffix] = match, rest = text.slice(match[0].length).trimStart()
  if (/^[a-z]/.test(word)) return
  const { b, x } = boxAt(line, pad.length)
  const label = line.text.slice(pad.length, match[0].length - 1)
  // 同类中另有 Lemma A、Theorem' 等也算重号，不能把没有后缀的引用连到其中一条。
  const eligible = !suffix && !/^[a-z\d]/.test(rest)
  return { eligible, kind: kinds.get(word.toLowerCase())!, label, page: page.page, x, y: b.y + b.h, column: col.span }
}

function sectionReferences(pages: [number, Mark[]][], repeated: Set<string>, starts: Map<number, OutlineStart>,
    groups: Map<Mark, Map<string, RefDefinition>>, sources: Source[], definitions: RefDefinition[]) {
  const targets = new Map<Candidate, RefDefinition>()
  // 只在书里缺少相应的明印编号时启用。序号题尚未并入 definitions。
  const statements = !definitions.some(d => sharedCounter.has(d.kind))
  const exercises = !definitions.some(d => d.kind === 'exercise')
  if (!statements && !exercises) return targets
  const sites = new Map<string, RefDefinition | null>(), counts = new Map<string, number>()
  const record = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1)
  const self = new Set<Candidate>()
  let section = '', subsection = ''
  for (const [page, marks] of pages) {
    // 换书签时不能把新页的无号陈述归给上一小节。同节的小节书签可沿用节号。
    const start = starts.get(page)
    if (start) {
      subsection = ''
      if (start.chapter !== Number(section)) section = ''
    }
    for (const mark of marks) {
      if (repeated.has(mark.margin)) continue
      const { section: number, statement, division, ordinal } = mark
      if (number && !simple(number)) {
        if (!number.startsWith(section + '.')) { section = subsection = ''; continue }
        subsection = number
        record(number)
      } else if (number !== undefined || division || mark.backMatter) {
        section = number ?? ''
        if (section) record(section)
        subsection = ''
      } else if (mark.exercises && section) {
        record('exercise/' + section)
        const heads = groups.get(mark)
        if (exercises && subsection && heads) {
          for (const [n, head] of heads) sites.set('exercise/' + section + '.' + n, head)
        }
        subsection = ''
      } else if (statements && subsection && statement) {
        const { eligible, ...target } = statement, key = target.kind + '/' + subsection
        mark.inferred = eligible && !sites.has(key) ? { ...target, number: subsection } : undefined
        sites.set(key, mark.inferred ?? null)
      }
      // 题头或陈述行内的引用不跳回本行。
      if (statement || ordinal) for (const entry of mark.entries) {
        if (!('segments' in entry) || !entry.sectionRef) continue
        if (statement?.kind === entry.kind && entry.number === subsection ||
            ordinal && sites.get(entry.kind + '/' + entry.number) === ordinal.target) self.add(entry)
      }
    }
  }
  // 分别核实两种编号习惯。至少三节都有同类引用与唯一目标相互印证，才把节号当编号用。
  const math = new Set<string>(), problems = new Set<string>()
  for (const { entry } of sources) {
    if (!entry.sectionRef || self.has(entry)) continue
    const { kind, number } = entry, major = number.split('.')[0], problem = kind === 'exercise'
    const target = sites.get(kind + '/' + number)
    if (!target || counts.get(major) !== 1 || counts.get(problem ? 'exercise/' + major : number) !== 1) continue
    targets.set(entry, target)
    if (problem) problems.add(major)
    else math.add(major)
  }
  const inferred = new Set<RefDefinition>()
  for (const [entry, target] of targets) {
    const problem = entry.kind === 'exercise'
    if ((problem ? problems : math).size < 3) targets.delete(entry)
    else if (!problem) inferred.add(target)
  }
  definitions.push(...inferred)
  return targets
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
    cite: { kind: 'exercise', number, label, segments: segmentsOf(line, start, end) },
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
    cite: { kind, number, label, segments: segmentsOf(line, start, end) },
    styled: isStyled(line, b, end, page), heading: true,
  }
  return { claim, end }
}

type Site = { target: RefDefinition; scope: number; order: number }
type ChapterTargets = { printed: Map<string, RefDefinition | null>; exercises?: Map<string, RefDefinition> | null }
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

// 先按正文顺序把推论归给仲裁后留下的定理。不同定理下都从 1、2 起号，才按母定理查找。
function corollaryGroups(pages: [number, Mark[]][], repeated: Set<string>, starts: Map<number, OutlineStart>,
    chapters: Map<number, ChapterTargets | null>, definitions: RefDefinition[]) {
  const groups = new Map<RefDefinition, RefDefinition[]>()
  const owners = new Map<RefDefinition, ChapterTargets>()
  for (const chapter of chapters.values()) if (chapter) {
    for (const target of chapter.printed.values()) {
      if (target?.kind === 'theorem' && /^\d+$/.test(target.number)) owners.set(target, chapter)
    }
  }
  if (owners.size < 2) return groups
  const kept = new Set(definitions)
  let parent: RefDefinition | undefined
  for (const [page, marks] of pages) {
    if (starts.has(page)) parent = undefined
    for (const mark of marks) {
      if (repeated.has(mark.margin)) continue
      if (mark.endsTheorem) parent = undefined
      for (const entry of mark.entries) {
        const target = 'target' in entry ? entry.target : 'segments' in entry ? entry.corollaryHead : undefined
        if (!target) continue
        if (target.kind === 'theorem') {
          parent = owners.has(target) ? target : undefined
        } else if (parent && target.kind === 'corollary') {
          const group = groups.get(parent) ?? []
          const previous = group.at(-1) ?? parent
          if ('target' in entry && !kept.has(target) || target.number !== String(group.length + 1) || page > previous.page + 1) {
            groups.delete(parent)
            parent = undefined
            continue
          }
          group.push(target)
          groups.set(parent, group)
        } else if (sharedCounter.has(target.kind)) parent = undefined
      }
    }
  }
  for (const [theorem, group] of groups) if (group.length < 2) groups.delete(theorem)
  // 两章各出现一次可能只是全章顺排，至少一章要有两组能独立定位的推论。
  const seen = new Set([...groups.keys()].map(theorem => owners.get(theorem)))
  if (groups.size === seen.size) groups.clear()
  for (const [theorem, group] of groups) for (const target of group) if (!kept.has(target)) {
    definitions.push(target)
    // 补认的题头只用于两级引用，单写推论号时也不能再把另一个同号题头当作唯一目标。
    owners.get(theorem)!.printed.set('corollary/' + target.number, null)
  }
  return groups
}

function resolve(source: Source, exact: Site[], shared: Site[]) {
  const { entry, scope, order } = source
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
        if (reused.get(counter)!.add(number).size === 3) return { starts, local: true }
      }
    }
  }
  // 明写了章号的引用只需要连续的章界。无章号的本地匹配仍须有三组跨章重号。
  return { starts, local: false }
}

const propositionKinds = new Set<RefKind>(nodeKinds)

/** 跨文字块、跨行的引用取各段的外接矩形。块内偏移和定义位置一样按字宽估计。 */
function citationBox(line: Line, segments: Segment[]) {
  let x = Infinity, right = -Infinity, y = -Infinity, bottom = Infinity, offset = 0
  for (const { item, start, end } of segments) {
    const i = line.boxes.findIndex(box => box.item === item)
    const b = line.boxes[i], w = (b.right - b.x) / b.str.length
    if (x === Infinity) offset = line.offsets[i] + start
    x = Math.min(x, b.x + start * w)
    right = Math.max(right, b.x + end * w)
    y = Math.max(y, b.y + b.h)
    bottom = Math.min(bottom, b.y)
  }
  return { offset, x, y, width: right - x, height: y - bottom }
}

function bookIndex(pages: Map<number, ReturnType<typeof scanPage>>, starts: Map<number, OutlineStart>,
    result: { definitions: RefDefinition[]; links: Map<number, RefLink[]>; repeated: Set<string> }): BookIndex & { lines: BookLine[] } {
  const lines: BookLine[] = [], definitions: BookDefinition[] = [], links = new Map<number, BookLink[]>()
  const kept = new Set(result.definitions)
  const targets = new Map<RefDefinition, BookDefinition>()
  const citations = new Map<Segment[], { line: BookLine; at: BookLink['at']; owner?: number }>()
  let owner: number | undefined
  for (const [page, scan] of [...pages].sort(([a], [b]) => a - b)) {
    // 目录只有页号，正文有标题时仍以标题所在行分界。
    if (starts.has(page) && !scan.lines.some(l => l.heading && !result.repeated.has(l.margin))) owner = undefined
    for (const { margin, mark, geometry, end, ...row } of scan.lines) {
      if (result.repeated.has(margin) && !(mark?.ordinal && kept.has(mark.ordinal.target))) continue
      const line: BookLine = { ...row, proofEnd: end >= 0, definitions: [], references: [] }
      lines.push(line)
      if (line.heading || mark?.statement) owner = undefined
      if (mark) {
        const define = (target: RefDefinition | undefined) => {
          if (!target || !kept.has(target)) return
          const order = definitions.length
          const def: BookDefinition = { ...target, order, scope: mark.scope! }
          if (target === mark.inferred) def.inferred = true
          else if (propositionKinds.has(target.kind)) owner = order
          else if (target.kind === 'equation' && owner !== undefined) def.owner = owner
          targets.set(target, def)
          definitions.push(def)
          line.definitions.push(def)
        }
        define(mark.inferred)
        define(mark.ordinal?.target)
        const place = (entry: Candidate | Claim) => {
          const cite = 'target' in entry ? entry.cite : entry
          const target = 'target' in entry ? entry.target : entry.corollaryHead
          if (target && kept.has(target)) return define(target)
          const { offset, ...rect } = citationBox(geometry!, cite.segments)
          if (end >= 0 && offset >= end) owner = undefined
          citations.set(cite.segments, { line, at: { page, column: row.column, ...rect }, owner })
        }
        for (const entry of mark.entries) {
          if ('readings' in entry) for (const reading of entry.readings) place(reading.claim)
          else place(entry)
        }
      }
      if (line.proofEnd) owner = undefined
    }
  }
  // 保持下划线的原顺序；补认、降为引用的条目在配对结果中可能排在最后。
  for (const [page, refs] of result.links) {
    links.set(page, refs.map(ref => {
      const { line, at, owner } = citations.get(ref.segments)!
      const link = { ...ref, target: targets.get(ref.target)!, at, owner }
      line.references.push(link)
      return link
    }))
  }
  return { lines, definitions, links }
}

export function createReferenceIndex(options?: { outline?: Outline[] }) {
  const pages = new Map<number, ReturnType<typeof scanPage>>()
  const outline = options?.outline ?? []
  const noOutline = !outline.length
  const starts = new Map<number, OutlineStart>()
  const chapterStarts = new Map<number, { number: number | null; depth: number }>()
  for (const { page, depth, title } of outline) {
    if (page === null) continue
    const text = fold(title).trim(), prefix = headingPrefix(text) ?? extraExerciseHeading(text)
    const chapter = prefix ? exerciseChapter(prefix) : romanHeading(text)
    if (chapter && explicitChapter.test(text)) {
      chapterStarts.set(page, { number: chapterStarts.has(page) ? null : chapter, depth })
    }
    const start = starts.get(page)
    if (!start || start.depth < depth) {
      starts.set(page, { depth, count: 1, exercises: exercisesTitle.test(text), chapter })
    } else if (start.depth === depth) start.count++
  }
  const boundaries = [...starts.keys()].sort((a, b) => a - b)
  function resolveBook() {
    const repeated = new Set<string>(), seen = new Set<string>()
    const ordered: [number, Mark[]][] = []
    for (const [page, { marks, lines }] of pages) {
      ordered.push([page, marks])
      const keys = new Set<string>()
      // 新记下的弱引用也要排除书眉，但不能让原本只出现一次的定义被当成书眉。
      for (const { margin, weakOnly, entries } of marks) if (margin && (!weakOnly || entries.length)) {
        if (!weakOnly) keys.add(margin)
        keys.add('weak/' + margin)
      }
      for (const line of lines) if (line.margin.startsWith('line/')) keys.add(line.margin)
      for (const key of keys) { if (seen.has(key)) repeated.add(key); seen.add(key) }
    }
    const definitions: RefDefinition[] = [], sources: Source[] = [], claims: Placed<Claim>[] = [], links = new Map<number, RefLink[]>()
    const counters = new Map<string, Site[]>()
    const problemLast = new Map<string, { k: number; page: number }>()
    let boundary = 0, scope = 0, nextScope = 0, order = 0
    ordered.sort(([a], [b]) => a - b)
    const followed = followedBare(ordered, repeated)
    const roman = noOutline ? romanChapters(ordered, repeated) : undefined
    const localChapters = roman?.local
    const numbered = numberedExercises(ordered, repeated, starts)
    const named = new Map<number, ChapterTargets | null>()
    let chapter: ChapterTargets | undefined = localChapters ? { printed: new Map() } : undefined
    let chapterNumber = 0, chapterDepth = -1
    const beginChapter = (n: number) => {
      chapterNumber = n
      chapter = { printed: new Map() }
      named.set(n, named.has(n) ? null : chapter)
    }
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
        const start = boundaries[boundary++], { count, depth } = starts.get(start)!
        // 书签只能定位到页。页内有明确章标题时，从标题行才换章。
        const bookmark = chapterStarts.get(start)
        if (bookmark) {
          chapterDepth = bookmark.depth
          if (start !== page || !marks.some(m => m.chapterTitle && !repeated.has(m.margin))) {
            if (bookmark.number) beginChapter(bookmark.number)
            else chapter = undefined
          }
        } else if (depth <= chapterDepth) {
          chapter = undefined
        }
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
        if (roman) {
          if (roman.starts.has(mark)) {
            beginChapter(chapterNumber + 1)
            if (localChapters) scope = ++nextScope
          }
          if (localChapters && mark.roman !== undefined) continue
          if ((mark.backMatter || mark.chapterTitle === null) && chapter && chapterNumber === roman.starts.size) {
            if (localChapters) scope = ++nextScope
            chapter = undefined
          }
        } else if (mark.chapterTitle && (mark.roman === undefined || chapterStarts.has(page))) {
          beginChapter(mark.chapterTitle)
        } else if (mark.chapterTitle === null) chapter = undefined
        if (title && chapter) {
          // 标题重现时即使只认出一组题头，也不能拿它代表全章。
          chapter.exercises = chapter.exercises === undefined ? numbered.groups.get(mark) ?? null : null
        }
        if (heading && !uncertain) scope = ++nextScope
        mark.scope = scope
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
          if ('segments' in entry) {
            // 题干写出本章号也不能跳回题头，指向别章同号题则保留。
            if (mark.ordinal && entry.chapterRef === chapterNumber && entry.kind === 'exercise' &&
                chapter?.exercises?.get(entry.number) === mark.ordinal.target) continue
            sources.push({ entry, page, scope, order, chapter })
          } else claims.push({ entry, page, scope, order, chapter })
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
      if (claim.chapter && simple(target.number)) {
        const { printed } = claim.chapter
        printed.set(keys[0], printed.has(keys[0]) ? null : target)
      }
      if (sharedCounter.has(target.kind)) keys.push('shared/' + target.number)
      for (const key of keys) {
        if (!counters.has(key)) counters.set(key, [])
        counters.get(key)!.push({ target, scope: claim.scope, order: claim.order })
      }
    }
    const resolveWeak = weakResolver(definitions, counters)
    const corollaries = corollaryGroups(ordered, repeated, starts, named, definitions)
    const sections = sectionReferences(ordered, repeated, starts, numbered.groups, sources, definitions)
    definitions.push(...numbered.definitions)
    for (const source of sources) {
      const { entry, page } = source
      const key = entry.kind + '/' + entry.number
      let target: RefDefinition | null | undefined
      const ref = entry.parent ?? entry
      if (entry.corollaryHead && corollaries.size) continue
      // 未明写章号的两级引用也须按章定位，不能拆开各取本节最近的一条。
      if (ref.chapterRef === undefined ? ref.corollaries : named.size || chapterStarts.size) {
        if (ref.pageLead && pages.get(page - 1)?.corollary) continue
        const destination = ref.chapterRef === undefined ? source.chapter : ref.chapterRef && named.get(ref.chapterRef)
        if (!destination || roman && !source.chapter) continue
        if (ref.corollaries) {
          const parent = destination.printed.get('theorem/' + ref.number)
          const group = parent && corollaries.get(parent)
          if (!group || !ref.corollaries.every(n => group[+n - 1]?.number === n)) continue
          target = entry.kind === 'theorem' ? parent : group[+entry.number - 1]
        } else {
          const printed = destination.printed.get(key)
          target = printed === undefined && entry.kind === 'exercise' ? destination.exercises?.get(entry.number) : printed
        }
      } else {
        if (entry.qualified) continue
        // 已确认各定理重起编号时，单写一个重号的推论不能取最近一条。
        if (entry.kind === 'corollary' && corollaries.size && source.chapter?.printed.get(key) === null) continue
        // 已有同号例题或习题时，即使目标有歧义，也不改投只印序号的题头。
        const local = numbered.targets.get(entry)
        const exact = counters.get(key) || []
        const printed = localChapters ? source.chapter?.printed : undefined
        if (local && !(printed ? printed.has(key) : exact.length)) target = local
        else if (localChapters && simple(entry.number)) target = printed?.get(key)
        else if (entry.weak) target = resolveWeak(source, exact)
        else {
          const shared = sharedCounter.has(entry.kind) ? counters.get('shared/' + entry.number) || [] : []
          target = resolve(source, exact, shared) ?? sections.get(entry)
        }
      }
      if (!target) continue
      if (!links.has(page)) links.set(page, [])
      links.get(page)!.push({ label: entry.label, segments: entry.segments, target })
    }
    return { definitions, links, repeated }
  }
  return {
    addPage(page: PageText, arranged?: ReturnType<typeof layout>) { pages.set(page.page, scanPage(page, noOutline, arranged)) },
    finish() {
      const { definitions, links } = resolveBook()
      return { definitions, links }
    },
    /** 全书行流在所有定义裁决、补认完成后再标注。 */
    finishBook() { return bookIndex(pages, starts, resolveBook()) },
  }
}

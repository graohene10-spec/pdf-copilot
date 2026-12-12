// AI 识别书内引用：一页一问，把 layout() 排出的行编上号交给模型，模型按行号列出带编号的条目（定理、式子……）。
// 回答按行原文核对、落到文字项上，再像规则引用一样配上目标。这里只放纯逻辑；发请求、存取在 ai-refscan-run.ts。
import { layout, type PageText, type RefDefinition, type RefKind, type RefLink, type Segment } from './references.ts'

/**
 * 估算用的数（低思考强度实测）：每页输入 ≈ 系统提示 + 发出的字数（连行号）× 每字 token，输出按页计；
 * 中日韩文字占一成以上的页按 cjk 算。选的不是最低强度时输出按 thinking 算。
 */
const SCAN_COST = { system: 700, perChar: { latin: .33, cjk: .65 }, output: { latin: 250, cjk: 400 }, thinking: { latin: 2000, cjk: 3100 } }

// 实测过的标注协议：英文数学书、中文物理书两份合成一份。
export const SCAN_PROMPT = `You annotate one page of a book, usually a mathematics or science textbook, written in English or Chinese. The text was extracted from a PDF, often by OCR, and may contain recognition errors. Each line is prefixed with its line number.

Chinese labels count exactly like their English equivalents: 定理 = theorem, 引理 = lemma, 命题 = proposition, 推论 = corollary, 定义 = definition, 例 / 例题 = example, 习题 = exercise, 注 / 注记 = remark, 公理 = axiom, 性质 = property, 算法 = algorithm, 图 = figure, 表 = table, 式 / 公式 / 方程 = equation, 第…章 = chapter, 第…节 or § = section. "式(3.12)", "(3.12)式" and a bare "(3.2.1)" in running text are equation citations; an equation number printed beside a displayed formula is that equation's statement. OCR may put spaces inside numbers ("1 .2"): give the number without them ("1.2").

List every mention of a NUMBERED item: theorem, lemma, proposition, corollary, definition, example, exercise, remark, axiom, property, equation, figure, table, algorithm, section, chapter.

For each mention give:
- "line": the line number where the mention starts;
- "kind": one of theorem, lemma, proposition, corollary, definition, example, exercise, remark, axiom, property, equation, figure, table, algorithm, section, chapter;
- "number": the item's number as printed, without parentheses or trailing period (e.g. "2.7", "1.21", "3");
- "text": the exact characters of the mention copied from the line (e.g. "Theorem 2.7", "Exercise 1.21", "(2.3)", "2.1.");
- "role":
  - "statement": the item itself is stated or introduced here, i.e. this is its heading: e.g. "Theorem 2.7. Let X be..." beginning a statement, "Example 2.3. Let G be...", a bare number like "2.1." beginning an exercise in an exercise list, or an equation number tag printed beside a displayed formula;
  - "citation": a reference to the item made elsewhere in the running text, e.g. "by Theorem 2.7", "(Hint. Exercise 1.21.)", "Corollary 2.4(ii)", "see (2.3)";
  - "other": running heads and footers, page numbers, table of contents, index, bibliography, chapter or section titles.

Rules:
- Only mentions that carry an explicit number. Ignore unnumbered ones such as "the theorem" or "Lagrange's theorem".
- Lists and ranges such as "Exercises 2.17 and 2.18" or "Theorems 2.3-2.5": one mention per number that is written; "text" is that number's own part (e.g. "Exercises 2.17", "2.18").
- A suffix such as "(ii)" belongs to the mention but not to the number: "Corollary 2.4(ii)" has number "2.4".
- Do not invent mentions that are not in the text. Do not correct the numbers.

Reply with JSON only: {"mentions": [ ... ]}. Use an empty list when there are none.`

export type Mention = { line: number; kind: string; number: string; text: string; role: string }
/** 定义处的位置，和 RefDefinition 里的一样记。 */
type Spot = { x: number; y: number; column: [number, number] }
/** 落到了文字项上的一条：mention 是它在 mentions 里的下标，row 是它落在第几行（从 0 数），定义（statement）带 spot。 */
type Anchor = { mention: number; row: number; segments: Segment[]; spot?: Spot }
/** 一页的结果：发给模型时的行数、条目落在的那几行的原文（按当时的行号）、模型原话、落点。行数和行原文留着给 pdf.js 升级后重新落点。 */
export type ScanRecord = { count: number; lines: Map<number, string>; mentions: Mention[]; anchors: Anchor[] }

const linkable = new Set(['theorem', 'lemma', 'proposition', 'corollary', 'definition', 'example', 'exercise', 'remark', 'axiom', 'property', 'equation', 'figure', 'table', 'algorithm'])
const sharedCounter = new Set(['theorem', 'lemma', 'proposition', 'corollary'])

type Row = { line: ReturnType<typeof layout>['columns'][number]['lines'][number]; span: [number, number] }
/** 一页的行：先左栏后右栏、自上而下，和 layout() 的次序一样。 */
const rowsOf = (page: PageText): Row[] => layout(page).columns.flatMap(col => col.lines.map(line => ({ line, span: col.span })))

/** 发给模型的这一页：每行前面是行号，从 1 数起，制表换成两个空格。没有一行字的页是空串。 */
export function pagePrompt(page: PageText) {
  const rows = rowsOf(page)
  return rows.length ? `Page ${page.page}:\n` + rows.map(({ line }, i) => `${i + 1}: ${line.text.replace(/\t/g, '  ')}`).join('\n') : ''
}
/** 发出去的字数和其中的中日韩文字（含全角符号）数，估算用。 */
export const textSize = (prompt: string): [number, number] => [prompt.length, prompt.match(/[⺀-퟿豈-￿]/g)?.length || 0]

/** 取回答里最外层的 {...}；不是 {mentions: [...]} 就算没答上。字段不全的条目丢掉。 */
export function parseMentions(content: string): Mention[] | null {
  let value: any
  try { value = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) } catch { return null }
  if (!Array.isArray(value?.mentions)) return null
  return value.mentions.filter((m: any) => Number.isInteger(m?.line) && typeof m.kind === 'string' && /^(string|number)$/.test(typeof m.number) && typeof m.text === 'string' && typeof m.role === 'string')
    .map((m: any) => ({ line: m.line, kind: m.kind, number: String(m.number), text: m.text, role: m.role }))
}

/** 比对用的样子：NFKC、去掉空白和行末断词的连字符；map 是每个字在原文里的下标。 */
function norm(text: string) {
  let out = ''
  const map: number[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i].normalize('NFKC')
    if (!c.trim() || c === '¬' || c === '­') continue
    for (const ch of c) { out += ch; map.push(i) }
  }
  return { out, map }
}

/**
 * 把条目落到文字项上。条目原文（规整后比）不在所说那一行、上一行、下一行，也不在跨这一行和上下行折开的两行里，就丢掉。
 * rowOf：扫描时的行号 → 现在第几行（找不到给 -1）。同一处已被前面的条目占了，就找下一处。
 */
function anchorRows(rows: Row[], mentions: Mention[], rowOf: (n: number) => number) {
  const anchors: Anchor[] = [], used = new Set<string>(), carried = new Map<number, string>()
  for (const [mention, m] of mentions.entries()) {
    const want = norm(m.text).out
    if (!want || !linkable.has(m.kind) || (m.role !== 'statement' && m.role !== 'citation')) continue
    for (const lines of [[m.line], [m.line - 1], [m.line + 1], [m.line, m.line + 1], [m.line - 1, m.line]]) {
      const at = lines.map(rowOf)
      if (at.some(i => !rows[i])) continue
      const { out, map } = norm(at.map(i => rows[i].line.text).join('\n'))
      let found = out.indexOf(want)
      while (found >= 0 && used.has(at[0] + ':' + map[found])) found = out.indexOf(want, found + 1)
      if (found < 0) continue
      const start = map[found], end = map[found + want.length - 1] + 1
      used.add(at[0] + ':' + start)
      const segments: Segment[] = []
      let base = 0
      for (const [k, i] of at.entries()) {
        const { line } = rows[i]
        for (const [j, b] of line.boxes.entries()) {
          const from = Math.max(0, start - base - line.offsets[j]), to = Math.min(b.str.length, end - base - line.offsets[j])
          if (from < to) segments.push({ item: b.item, start: from, end: to })
        }
        carried.set(lines[k], line.text)
        base += line.text.length + 1
      }
      const anchor: Anchor = { mention, row: at[0], segments }
      if (m.role === 'statement') {
        const { line, span } = rows[at[0]], j = line.offsets.findLastIndex(offset => offset <= start), b = line.boxes[j]
        anchor.spot = { x: b.x + (start - line.offsets[j]) * (b.right - b.x) / b.str.length, y: b.y + b.h, column: span }
      }
      anchors.push(anchor)
      break
    }
  }
  return { anchors, carried }
}

/** 模型刚回答的一页：落点，连同条目所在那几行的原文一起记下。 */
export function anchorPage(page: PageText, mentions: Mention[]): ScanRecord {
  const rows = rowsOf(page), { anchors, carried } = anchorRows(rows, mentions, n => n - 1)
  return { count: rows.length, lines: carried, mentions, anchors }
}

/** pdf.js 换了版本、文字项可能变了：按存下的行原文找回各行（同样的行取离原位置最近的），重新落点，不再问模型。 */
export function reanchorPage(page: PageText, record: ScanRecord): ScanRecord {
  const rows = rowsOf(page), texts = rows.map(({ line }) => norm(line.text).out), scale = rows.length / Math.max(1, record.count)
  const rowOf = (n: number) => {
    const text = record.lines.get(n)
    if (text === undefined) return -1
    const want = norm(text).out, guess = (n - 1) * scale
    let best = -1
    texts.forEach((other, i) => { if (other === want && (best < 0 || Math.abs(i - guess) < Math.abs(best - guess))) best = i })
    return best
  }
  return { ...record, anchors: anchorRows(rows, record.mentions, rowOf).anchors }
}

/**
 * 编号规整成配对用的键：NFKC，去掉空白和括号，· - 当作点，去掉末尾的点；
 * OCR 把数字认成的字母改回来（7,64 → 7.64，II.l → II.1，4.1 l → 4.11），和规则引用的编号一样。
 * 模型常把撇号留在原文、漏在编号里（Examples 3.4′）：从原文补上。
 */
export function numberKey(number: string, text: string) {
  let key = number.normalize('NFKC').replace(/[()\s]/g, '').replace(/[·-]/g, '.').replace(/\.+$/, '').replace(/[′’‘ʹ]/g, "'").replace(/^'+/, '')
  const parts = /^([\dIVXl]+)[.,]([\dIlOoi]+)('*)$/.exec(key)
  if (parts) key = (/^\d+$/.test(parts[1]) ? parts[1] : parts[1].replace(/l/g, 'I')) + '.' + parts[2].replace(/[lIi]/g, '1').replace(/[Oo]/g, '0') + parts[3]
  const primes = /(['′’]+)\)?\.?$/.exec(text.normalize('NFKC').trim())
  return primes && !key.endsWith("'") ? key + "'".repeat(primes[1].length) : key
}

type Site = { target: RefDefinition; page: number; order: number; row?: number }
/**
 * AI 扫过的页上的引用配目标，返回每个扫过的页的链接（没有引用的页是空的）。
 * 目标是 AI 在扫过的页上标的定义，加上没扫的页上规则链接指到的目标；定理、引理、命题、推论共用一套编号，同规则。
 * 带点的编号：同号的定义有几处就取书里最早的。不带点的（各章重来的 (2)、3）：只认前后两页内的，取前面最近的一处，前面没有而只有一处就是它。
 * 指回引用自己那一行的不算。
 */
export function scannedLinks(scanned: Map<number, ScanRecord>, rule: Map<number, RefLink[]> | null) {
  const sites = new Map<string, Site[]>()
  const define = (site: Site) => {
    const { kind, number } = site.target
    for (const key of [kind + '/' + number, ...(sharedCounter.has(kind) ? ['shared/' + number] : [])]) {
      if (!sites.has(key)) sites.set(key, [])
      sites.get(key)!.push(site)
    }
  }
  const outside = new Set<RefDefinition>()
  for (const links of rule?.values() || []) for (const { target } of links) if (!scanned.has(target.page)) outside.add(target)
  for (const target of outside) define({ target, page: target.page, order: target.page * 1e4 })
  const citations: { page: number; row: number; order: number; kind: string; number: string; link: Omit<RefLink, 'target'> }[] = []
  for (const [page, record] of scanned) {
    for (const { mention, row, segments, spot } of record.anchors) {
      const m = record.mentions[mention], kind = m.kind as RefKind, number = numberKey(m.number, m.text), label = m.text.trim(), order = page * 1e4 + row
      if (spot) define({ target: { kind, number, label, page, ...spot }, page, order, row })
      else citations.push({ page, row, order, kind, number, link: { label, segments } })
    }
  }
  for (const list of sites.values()) list.sort((a, b) => a.order - b.order)
  const links = new Map<number, RefLink[]>([...scanned.keys()].map(page => [page, []]))
  for (const { page, row, order, kind, number, link } of citations) {
    const exact = sites.get(kind + '/' + number) || []
    let site: Site | undefined
    if (number.includes('.')) site = (exact.length || !sharedCounter.has(kind) ? exact : sites.get('shared/' + number) || [])[0]
    else {
      const near = exact.filter(other => Math.abs(other.page - page) <= 2)
      site = near.findLast(other => other.order < order) || (near.length === 1 ? near[0] : undefined)
    }
    if (site && !(site.page === page && site.row === row)) links.get(page)!.push({ ...link, target: site.target })
  }
  return links
}

const overlaps = (a: RefLink, b: RefLink) => a.segments.some(x => b.segments.some(y => x.item === y.item && x.start < y.end && y.start < x.end))
/** 合并策略（只改这里）：规则的链接全留；同一处 AI 也认出了，用 AI 配的目标；AI 认出、规则没认出的补上。 */
export function mergeLinks(rule: Map<number, RefLink[]> | null, ai: Map<number, RefLink[]>) {
  const merged = new Map(rule || [])
  for (const [page, links] of ai) {
    const own = rule?.get(page) || []
    merged.set(page, [...own.map(link => ({ ...link, target: links.find(other => overlaps(link, other))?.target || link.target })), ...links.filter(link => !own.some(other => overlaps(link, other)))])
  }
  return merged
}

/** 这些页预计要用的 token（输入加输出）。pages：[页码, 发出的字数, 其中中日韩文字数]；lowest：选的是最低思考强度。 */
export function estimateTokens(pages: [number, number, number][], lowest: boolean) {
  let total = 0
  for (const [, chars, cjk] of pages) {
    const script = cjk * 10 > chars ? 'cjk' : 'latin'
    total += SCAN_COST.system + chars * SCAN_COST.perChar[script] + (lowest ? SCAN_COST.output : SCAN_COST.thinking)[script]
  }
  return Math.round(total)
}
/** 「120 万」「3.5 万」「8000」这样的读法。 */
export function tokenText(n: number) {
  if (n < 1e4) return String(Math.max(100, Math.round(n / 100) * 100))
  const wan = n / 1e4
  return (wan < 10 ? Math.round(wan * 10) / 10 : Math.round(wan)) + ' 万'
}

/** 连不上服务时提示条上的话。 */
export const UNREACHABLE = '连不上服务，请检查网络或接口地址'
/** 是不是连不上：浏览器的 fetch 断网时报 TypeError（「Failed to fetch」），桌面端的原生传输层报这两句（见 src-tauri/src/http_stream.rs）。HTTP 错误不算。 */
export const unreachable = (error: any) => error instanceof TypeError || /^(网络请求未能完成|读取接口响应失败)/.test(String(error?.message))

// ---- 存储：清单一条，结果每 16 页一块（设置里每条不超过 1 MiB）----
const FORMAT = 1
export const CHUNK_PAGES = 16
export const scanKey = (documentId: string, chunk?: number) => 'pdf.aiscan.' + documentId + (chunk === undefined ? '' : '.' + chunk)
export const chunkOf = (page: number) => Math.floor((page - 1) / CHUNK_PAGES)

// book：书的身份（reference-cache.ts 的 referenceIdentity）。AI 的结果不随规则、pdf.js 升级作废，落点另记版本，变了按原文重落。
/** pdfjs：落点是在哪个 pdf.js 版本下算的；textPages：有字的页 [页码, 发出的字数, 其中中日韩文字数]，没统计过是 null；chunks：存了哪几块。 */
export type ScanManifest = { pdfjs: string; textPages: [number, number, number][] | null; chunks: number[] }
export const serializeManifest = (book: string, m: ScanManifest) => JSON.stringify([FORMAT, book, m.pdfjs, m.textPages, m.chunks])
export function deserializeManifest(raw: string | null, book: string): ScanManifest | null {
  try {
    const [format, stored, pdfjs, textPages, chunks] = JSON.parse(raw!)
    return format === FORMAT && stored === book ? { pdfjs, textPages, chunks } : null
  } catch { return null }
}
// 每页一行数组。定义处存坐标和栏边界，其余存 0。文字段按「文字项、起、止」依次平铺。
type StoredMention = [line: number, kind: string, number: string, text: string, role: string]
type StoredAnchor = [mention: number, row: number, spot: 0 | [x: number, y: number, left: number, right: number], ...segments: number[]]
type StoredPage = [page: number, count: number, lines: [number, string][], mentions: StoredMention[], anchors: StoredAnchor[]]
type StoredChunk = [format: number, book: string, pages: StoredPage[]]

export function serializeChunk(book: string, records: [number, ScanRecord][]) {
  return JSON.stringify([FORMAT, book, records.map(([page, r]) => [page, r.count, [...r.lines], r.mentions.map(m => [m.line, m.kind, m.number, m.text, m.role]),
    r.anchors.map(a => [a.mention, a.row, a.spot ? [a.spot.x, a.spot.y, ...a.spot.column] : 0, ...a.segments.flatMap(s => [s.item, s.start, s.end])])])] satisfies StoredChunk)
}
export function deserializeChunk(raw: string | null, book: string): Map<number, ScanRecord> | null {
  try {
    const [format, stored, pages]: StoredChunk = JSON.parse(raw!)
    if (format !== FORMAT || stored !== book) return null
    return new Map(pages.map(([page, count, lines, mentions, anchors]) => [page, {
      count, lines: new Map(lines),
      mentions: mentions.map(([line, kind, number, text, role]) => ({ line, kind, number, text, role })),
      anchors: anchors.map(([mention, row, spot, ...flat]) => ({ mention, row, segments: Array.from({ length: flat.length / 3 }, (_, i) => ({ item: flat[3 * i], start: flat[3 * i + 1], end: flat[3 * i + 2] })),
        ...(spot ? { spot: { x: spot[0], y: spot[1], column: [spot[2], spot[3]] } } : {}) })),
    }]))
  } catch { return null }
}

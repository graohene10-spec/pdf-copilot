import { captionBeforeNumber, layout, type PageText, type RefKind, type Segment } from '../references.ts'
import { markLine, type Marker } from './structure.ts'
import { markDivision } from './locator.ts'

const aliases = {
  theorem: 'theorems?|thms?\\.?|定理',
  lemma: 'lemmas?|lem\\.?|引理',
  corollary: 'corollar(?:y|ies)|cor\\.?|推论|推論',
  proposition: 'propositions?|prop\\.?|命题|命題',
  definition: 'definitions?|defn?\\.?|定义|定義',
  example: 'examples?|例题|例',
  exercise: 'exercises?|problems?|ex\\.?|习题|練習|练习|问题|题',
  equation: 'equations?|eqs?\\.?|inequalit(?:y|ies)|identit(?:y|ies)|formulas?|estimates?|不等式|等式|公式|方程|恒等式|式',
  remark: 'remarks?|observations?|claims?|facts?|results?|statements?|assertions?|结论|结論|断言|注记|注|结果',
  property: 'propert(?:y|ies)|axioms?|性质|公理',
  figure: 'figures?|fig\\.?|图|圖',
  table: 'tables?|表',
  algorithm: 'algorithms?|算法',
}
export const types = [...Object.keys(aliases), 'unknown']
const matchers = Object.entries(aliases).map(([k, v]) => [k as RefKind, new RegExp('^(?:' + v + ')$', 'i')] as const)
export const kindOf = (s: string) => matchers.find(([, r]) => r.test(s))?.[0] ?? 'remark'
export const keyword = '(?<![a-z])(?:' + Object.values(aliases).join('|') + ')(?![a-z])'
const num = "(?:[A-ZIVX]+[.·-])?\\d{1,4}(?:[.·-]\\d{1,4}){0,4}[a-z]?[′’']*"
const tag = '\\(\\s*' + num + '\\s*\\)'
const numbered = new RegExp('(' + keyword + ')\\s*(?:No\\.\\s*)?(' + tag + '|' + num + ')(?![\\w.]\\d|[a-z0-9])', 'gi')
const tail = new RegExp(
  '\\s*(?:[,，、]\\s*(?:(?:and|or)\\b|以及|和|或)?|以及|[和与及或至到–—~]|\\b(?:and|or|to)\\b)\\s*(' +
    tag + '|' + num + ')(?![a-z0-9]|[.·]\\d)', 'iy'
)
const bare = new RegExp(
  '(?<![a-zA-Z0-9.])(' + tag + '|(?:[A-ZIVX]+[.-])?\\d{1,3}\\.\\d{1,3}(?:\\.\\d{1,3}){0,2}[a-z′’]?)(?![0-9A-Za-z]|\\.\\d)',
  'g'
)
const direction =
  '(?:(?:the\\s+)?(?:previous|preceding|following|next|above|last|earlier|subsequent)(?:\\s+(?:main|important|basic|simple|useful|technical|auxiliary|general|fundamental)){0,3}\\s+|(?:上[述面文一]?|下[述面文一]?|前[面述文一]?|后[面述一]?|刚才的)(?:面|边|个|一|条|的|所示|所证){0,5})'
const context = new RegExp('(?<![a-z])' + direction + '(' + keyword + ')', 'gi')
const post = new RegExp('(' + keyword + ')\\s+(?:above|below|proved earlier|stated above)\\b', 'gi')
const plain = new RegExp('^\\s*(' + keyword + ')(?=\\s*[(.:。]|$)', 'i')
const names = [
  /([一-龥A-Za-zÀ-ž–—-]{1,18}?)(定理|引理|不等式|公式|恒等式|准则|法则|原理|公理|性质|命题)/g,
  /((?:[a-zÀ-ž][\wÀ-ž’'–—-]*\s+){1,6})(theorem|lemma|inequality|identity|formula|principle|criterion|rule|test|axiom|property|argument)\b/gi,
]
const splitName =
  /\b(?:if|then|of|by|a|an|and|thus|so|via|using|apply|the|from|we|recall|to|for|on|is|in|called|use|as|proof|with|follows|have|at|that|also|or|can|which|was|this|our|see|let|now|satisfies|like|get|shows)\s+|根据|利用|考虑|据|可由|由|依|用|的|得|了|是|称为|和|与|可知|证明|即|将|从|若|则|以|对|如|有|再|在|按|到/i
const generic =
  /^(?:each|any|some|other|following|above|another|such|new|one|every|same|particular|give|state|which|next|this|previous|under|a|similar|prove|present|then|the|first|last|second|result|important|say|上|本|下|个|该|此)$/i
type Form = 'explicit' | 'list' | 'named' | 'context' | 'bare' | 'ordinal' | 'tag' | 'plain'
type Match = {
  start: number
  end: number
  kind: RefKind | 'unknown'
  num: string
  form: Form
  extended?: boolean
  supplemental?: boolean
  looseOrdinal?: boolean
  notation?: 'letter' | 'circle'
}

// 单列补充候选，旧打分器继续使用原先的分词、顺序和特征。保留 OCR 原文的点击范围。
// “两边”一类后文不是编号，尤其是 OCR 会吞掉“定理一  两数之和”中间的空格。
const cnDigits = '[零〇一二三四五六七八九十百]{1,6}'
const noisy = '(?:[A-Z][.·-])?[0-9IlOo]{1,4}(?:[.·•−–-][0-9IlOo]{1,4}){0,4}[a-h]?'
const extraKind =
  keyword +
  '|例題|習題|性質|準則|法则|准则|原理|定律|例子|(?<![a-zÀ-ž])(?:examp\\.|defin\\.|propos\\.|lems\\.|props\\.|figs\\.|th\\.|théorème|théor\\.|lemme|satz|korollar|folgerung|corollaire|définition|exemple|beispiel|aufgabe|exercice|gleichung|équation|abb\\.|abbildung)(?![a-zÀ-ž])'
const ordinalNumber = cnDigits + '|' + noisy + '|[IVXL]{1,8}'
const inverted = new RegExp('第\\s*(' + ordinalNumber + ')\\s*(?:个|条|道)?\\s*(' + extraKind + ')', 'gi')
const extended = new RegExp(
  '(' + extraKind + ')\\s*(?:第|编号|№|[Nn]o[.°]?)?\\s*(?:\\(\\s*)?(' + ordinalNumber + ')(?![a-z0-9])(?:\\s*\\))?',
  'gi'
)
const noisyTag = new RegExp('[(〔【]\\s*(' + noisy + ')\\s*[)〕】]', 'g')
const leadingNumber = new RegExp('^\\s*(' + noisy + ')(?=\\s*(?:' + keyword + ')|[.、:)\\s])', 'i')
const followingKind = new RegExp('^\\s*' + keyword, 'i')
const otherKinds: [RegExp, RefKind][] = [
  [/^(?:examp\.|例題|例子)$/i, 'example'],
  [/^習題$/, 'exercise'],
  [/^defin\.$/i, 'definition'],
  [/^(?:propos|props)\.$/i, 'proposition'],
  [/^lems\.$/i, 'lemma'],
  [/^figs\.$/i, 'figure'],
  [/^(?:性質|準則|法则|准则|原理|定律)$/, 'property'],
  [/^(?:th\.|théorème|théor\.|satz)$/i, 'theorem'],
  [/^lemme$/i, 'lemma'],
  [/^(?:korollar|folgerung|corollaire)$/i, 'corollary'],
  [/^définition$/i, 'definition'],
  [/^(?:exemple|beispiel)$/i, 'example'],
  [/^(?:aufgabe|exercice)$/i, 'exercise'],
  [/^(?:gleichung|équation)$/i, 'equation'],
  [/^(?:abb\.|abbildung)$/i, 'figure'],
]
export function canonical(n: string) {
  if (/^[零〇一二三四五六七八九十百]+$/.test(n)) {
    let sum = 0,
      digit = 0
    for (const c of n.replaceAll('〇', '零')) {
      if (c === '百' || c === '十') {
        sum += (digit || 1) * (c === '百' ? 100 : 10)
        digit = 0
      } else digit = digit * 10 + '零一二三四五六七八九'.indexOf(c)
    }
    return String(sum + digit)
  }
  if (/^(?:XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/.test(n)) {
    let sum = 0,
      prev = 0
    for (const c of [...n].reverse()) {
      const v = [1, 5, 10, 50]['IVXL'.indexOf(c)]
      sum += v < prev ? -v : v
      prev = v
    }
    return String(sum)
  }
  if (!/\d/.test(n) && !/^[lI]$/.test(n)) return ''
  if (/^[A-Z][.·-]\d/.test(n)) return n.toLowerCase().replace(/[·-]/g, '.')
  return n
    .replace(/[lI]/g, '1')
    .replace(/[oO]/g, '0')
    .replace(/[·•−–-]/g, '.')
    .toLowerCase()
}
function variants(text: string, base: Match[]) {
  const found: Match[] = []
  function put(start: number, end: number, n: string, label: string, form: Form) {
    const num = canonical(n)
    if (
      !num ||
      base.some(
        (a) =>
          a.start < end &&
          a.end > start &&
          !!a.num &&
          a.num === num &&
          ((a.kind !== 'unknown' && !(label && a.form === 'tag')) || (!label && !(form === 'tag' && a.form === 'bare')))
      ) ||
      found.some((a) => a.start < end && a.end > start)
    )
      return
    const kind = label
      ? (otherKinds.find(([re]) => re.test(label))?.[1] ?? kindOf(label))
      : form === 'tag'
        ? 'equation'
        : 'unknown'
    found.push({ start, end, num, kind, form, extended: true })
  }
  for (const m of text.matchAll(inverted)) put(m.index, m.index + m[0].length, m[1], m[2], 'explicit')
  for (const m of text.matchAll(extended)) {
    let end = m.index + m[0].length
    if (!m[0].includes('(') && m[0].endsWith(')')) end = m.index + m[0].trimEnd().slice(0, -1).trimEnd().length
    if (!/^\s*[.·–-]\d/.test(text.slice(end))) put(m.index, end, m[2], m[1], 'explicit')
  }
  for (const m of text.matchAll(noisyTag)) put(m.index, m.index + m[0].length, m[1], '', 'tag')
  const lead = leadingNumber.exec(text)
  if (lead && (/[.·–-]/.test(lead[1]) || followingKind.test(text.slice(lead[0].length))))
    put(lead[0].length - lead[1].length, lead[0].length, lead[1], '', 'bare')
  return found
}
// A terminal letter is a separate level in 3.7.F. Never consume the start of "3.7. A proof".
// Keep these spans outside the learned features, including competing OCR readings of I and O.
const letter = '\\d{1,4}(?:[.·]\\d{1,4}){1,4}[.·][a-z](?![a-z0-9_]|[.·]\\d)'
const lettered = new RegExp('(?:(' + keyword + ')\\s*|(?<![a-z0-9.]))(' + letter + ')', 'gi')
function special(text: string): Match[] {
  const found: Match[] = []
  if (!/\d[.·][a-z]|[①-⑳❶-❿]/i.test(text)) return found
  for (const m of text.matchAll(lettered)) {
    // Lowercase l/o are established OCR readings for terminal 1/0. Keep them
    // on the numeric recovery path. Uppercase I/O remain distinct exercise IDs.
    if (/[lo]$/.test(m[2])) continue
    const kind = m[1] ? kindOf(m[1]) : 'unknown'
    found.push({
      start: m.index, end: m.index + m[0].length, num: m[2].replaceAll('·', '.'), kind,
      form: m[1] ? 'explicit' : 'bare', supplemental: true, notation: 'letter',
    })
  }
  for (const m of text.matchAll(/[①-⑳❶-❿][′’']?/g)) {
    const point = m[0].charCodeAt(0)
    const num = String(point - (point >= 0x2776 ? 0x2776 : 0x2460) + 1) + (m[0].length > 1 ? "'" : '')
    found.push({
      start: m.index, end: m.index + m[0].length, num, kind: 'equation',
      form: 'tag', supplemental: true, notation: 'circle',
    })
  }
  return found
}

function proposals(text: string) {
  const used: Match[] = []
  const add = (start: number, end: number, kind: Match['kind'], n: string, form: Form) => {
    if (used.some((x) => x.end > start && x.start < end)) return false
    const num = n
      .replace(/[\s()、]/g, '')
      .replace(/\.$/, '')
      .replace(/[·-]/g, '.')
      .replace(/[′’]/g, "'")
      .toLowerCase()
    used.push({ start, end, kind, num, form })
    return true
  }
  for (const m of text.matchAll(numbered)) {
    const k = kindOf(m[1])
    tail.lastIndex = m.index + m[0].length
    if (!add(m.index, tail.lastIndex, k, m[2], 'explicit')) continue
    for (let t; (t = tail.exec(text)); ) if (!add(tail.lastIndex - t[1].length, tail.lastIndex, k, t[1], 'list')) break
  }
  for (const r of [context, post])
    for (const m of text.matchAll(r)) add(m.index, m.index + m[0].length, kindOf(m[1]), '', 'context')
  for (const r of names)
    for (const m of text.matchAll(r)) {
      const name = m[1].split(splitName).at(-1)!.trim()
      if (name && !generic.test(name)) add(m.index + m[1].lastIndexOf(name), m.index + m[0].length, kindOf(m[2]), '', 'named')
    }
  const head = plain.exec(text)
  if (head) add(head[0].length - head[1].length, head[0].length, kindOf(head[1]), '', 'plain')
  for (const m of text.matchAll(bare)) {
    const tag = m[0].startsWith('(')
    add(m.index, m.index + m[0].length, tag ? 'equation' : 'unknown', m[0], tag ? 'tag' : 'bare')
  }
  const ordinal = /^\s*(\d{1,3}[.)、](?!\d))/.exec(text)
  if (ordinal) add(ordinal[0].length - ordinal[1].length, ordinal[0].length, 'exercise', ordinal[1], 'ordinal')
  return used.sort((a, b) => a.start - b.start)
}

type Column = ReturnType<typeof layout>['columns'][number]
type Line = Column['lines'][number]
export type Location = { page: number; x: number; y: number; column: [number, number] }
export type Candidate = Match & {
  markers?: Marker[]
  chapter?: string
  text: string
  page: number
  row: number
  wrapped: boolean
  bol: boolean
  eol: boolean
  pre: string
  post: string
  prefix: string
  suffix: string
  x: number
  r: number
  y: number
  size: number
  bold: number
  scan: boolean
  at: Location
  segments: Segment[]
}

// 每个归一化字符仍指向 PDF.js 原始文字项内的 UTF-16 区间，兼容连字、全角和 OCR 空格。
function normalize(line: Line) {
  if (line.text.length > 12000) return { text: '', from: [], to: [] }
  let text = ''
  const from: number[] = [],
    to: number[] = []
  let i = 0
  for (const char of line.text) {
    const value = /[①-⑳]/.test(char) ? char : char.normalize('NFKC').replace(/\s/g, ' ')
    for (let j = 0; j < value.length; j++) {
      from.push(i)
      to.push(i + char.length)
    }
    text += value
    i += char.length
  }
  const remove = /(?<=[一-龥]) +(?=[一-龥，。；：、])|(?<=\() +(?=\d)|(?<=\d) +(?=\))|(?<=\d) +(?=\.\s*\d)|(?<=\d\.) +(?=\d)/g
  let skip = 0
  const normalized = text.replace(remove, (s: string, at: number) => {
    from.splice(at - skip, s.length)
    to.splice(at - skip, s.length)
    skip += s.length
    return ''
  })
  return { text: normalized, from, to }
}

// A divider page ("Answers", "§ 4") may contain no link candidates at all.
// Keep such markers until the next nonempty page, within this document only.
export function createExtractor() {
  const carry: Marker[] = []
  return (page: PageText, arranged = layout(page)) => extract(page, arranged, carry)
}

export function extract(page: PageText, arranged = layout(page), carry?: Marker[]) {
  const found: Candidate[] = []
  const markers: Marker[] = carry?.splice(0) ?? []
  const [left, bottom, right, top] = page.view ?? [0, 0, 612, 792]
  // PDF.js 把一些内嵌的透明 OCR 字体报告为 monospace。普通等宽正文不满足这组字高特征。
  const fonts = Object.values(page.styles ?? {})
  const scan =
    (fonts.length === 1 &&
      fonts[0].fontFamily === 'monospace' &&
      fonts[0].ascent === 1 &&
      Math.abs(fonts[0].descent ?? 1) < 0.002) ||
    arranged.columns.some((col) =>
      col.lines.some((line) =>
        line.boxes.some((b) => b.font === 'ocr' || /glyphless|ocr/i.test(page.styles?.[b.font ?? '']?.fontFamily ?? ''))
      )
    )
  let row = 0
  let chapter = ''
  for (const { lines, span } of arranged.columns) {
    const rows = lines.map(normalize)
    let covered = 0
    for (let i = 0; i < lines.length; i++, row++) {
      const current = rows[i].text,
        next = rows[i + 1]?.text ?? ''
      const mark = /^\s*(?:第\s*([零一二三四五六七八九十百\d]+)\s*章|(?:chapter|kapitel|chapitre)\s+([IVXL]+|\d+)\b)/i.exec(
        current
      )
      if (mark && row < 5 && current.length < 75) chapter = canonical(mark[1] ?? mark[2])
      markLine(markers, row, current, mark && row < 5 ? chapter : '')
      markDivision(markers, row, current)
      const gap = /[一-龥]$/.test(current) && /^[一-龥]/.test(next) ? '' : ' '
      // A group heading followed by "1. ..." must not consume the first
      // problem as the second half of a wrapped "Exercise 1" heading.
      const startsGroup = /^(?:习题|总?复习[题題]|练习题?|问题|(?:review )?(?:exercises|problems))$/i.test(current.trim()) &&
        /^\s*\d{1,3}[.、)](?!\d)/.test(next)
      // 图注末尾的「用图」不接下一道题的编号。保留正文的跨行章号等上下文。
      const text = startsGroup || captionBeforeNumber(current, next) ? current : current + gap + next.slice(0, 55)
      const startAt = covered
      covered = 0
      if (!current) continue
      const original = proposals(text)
      const extra = special(text)
      const hits = [...original, ...variants(text, original)].filter(
        (h) => !extra.some((e) => h.start < e.end && h.end > e.start)
      )
      hits.push(...extra)
      // A dropped full stop in "32. Show ..." is recoverable only inside a
      // confirmed exercise sequence. This token never enters a trained model.
      const loose = /^\s*(\d{1,3})(?=\s+[^\s\d=<>+*/-]|[•·]\s*[一-龥])/.exec(current)
      if (loose && !hits.some(h => h.start < loose[0].length)) {
        hits.push({ start: loose[0].length - loose[1].length, end: loose[0].length, num: loose[1],
          form: 'ordinal', kind: 'exercise', extended: true, supplemental: true, looseOrdinal: true })
      }
      // Only the answer resolver reads these lettered subparts. Keep the old token sequence intact.
      if (/^\s*(?:\d+[.)]\s*)?\([a-h]\)|\bAns(?:wer)?s?\b|^答[.:]/i.test(current)) {
        for (const m of current.matchAll(/\(([a-h])\)/gi)) {
          hits.push({
            start: m.index,
            end: m.index + m[0].length,
            num: m[1].toLowerCase(),
            form: 'tag',
            kind: 'exercise',
            supplemental: true,
          })
        }
      }
      for (const m of text.matchAll(/\(\s*(\d{1,3}(?:\.\d{1,3})+)\s*[,.]\s*(\d{1,3})\s*\)/g)) {
        if (!m[0].includes(',') && !/\s/.test(m[0])) continue
        hits.push({
          start: m.index,
          end: m.index + m[0].length,
          num: m[1] + '.' + m[2],
          form: 'tag',
          kind: 'equation',
          supplemental: true,
        })
      }
      for (const hit of hits) {
        const { start, end, form } = hit
        const wrapped = end > current.length
        if (start < startAt || start >= current.length) continue
        if (
          wrapped &&
          (form === 'named' ||
            form === 'ordinal' ||
            current.length - start > 32 ||
            (form === 'explicit' && (current.length - start > 18 || current.trimEnd().endsWith('.'))))
        )
          continue
        const segments: Segment[] = []
        let x = Infinity,
          y = -Infinity,
          endX = -Infinity,
          bold = 0,
          count = 0,
          size = 0
        for (let n = i; n <= i + Number(wrapped); n++) {
          const a = rows[n].from[n === i ? start : 0],
            b = rows[n].to[(n === i ? Math.min(current.length, end) : end - current.length - gap.length) - 1]
          for (const [j, box] of lines[n].boxes.entries()) {
            const lo = Math.max(0, a - lines[n].offsets[j]),
              hi = Math.min(box.str.length, b - lines[n].offsets[j])
            if (!(lo < hi)) continue
            segments.push({ item: box.item, start: lo, end: hi })
            if (n !== i) continue
            const step = (box.right - box.x) / box.str.length
            x = Math.min(x, box.x + lo * step)
            y = Math.max(y, box.y + box.h)
            endX = Math.max(endX, box.x + hi * step)
            size ||= box.h
            count += hi - lo
            if (/bold|heavy|cmbx/i.test(page.styles?.[box.font ?? '']?.fontFamily ?? '')) bold += hi - lo
          }
        }
        if (!count || !(right > left && top > bottom)) continue
        if (wrapped && !hit.extended && (!hit.supplemental || hit.notation)) covered = end - current.length - gap.length
        const prefix = current.slice(0, start),
          suffix = current.slice(end)
        found.push({
          ...hit,
          chapter,
          text: text.slice(start, end),
          row,
          page: page.page,
          wrapped,
          segments,
          scan,
          bol: !prefix.trim(),
          eol: !suffix.trim(),
          prefix: prefix.slice(-55),
          suffix: suffix.slice(0, 75),
          pre: (
            rows
              .slice(Math.max(i - 2, 0), i)
              .map((r) => r.text)
              .join(' ') +
            ' ' +
            prefix
          ).slice(-108),
          post: (
            text.slice(end) +
            ' ' +
            rows
              .slice(i + 2, i + 4)
              .map((r) => r.text)
              .join(' ')
          ).slice(0, 120),
          at: { page: page.page, x, y, column: span },
          x: (x - left) / (right - left),
          y: (top - y) / (top - bottom),
          r: (endX - left) / (right - left),
          size: size / arranged.h,
          bold: bold / count,
        })
      }
    }
  }
  found.sort((a, b) => a.row - b.row || a.start - b.start)
  if (found.length && markers.length) (found.find(x => !x.looseOrdinal) ?? found[0]).markers = markers
  if (!found.length && carry) {
    const contents = markers.some(m => m.kind === 'contents' && m.row >= 0)
    for (const marker of markers) if (!contents || marker.row < 0) carry.push({ ...marker, row: -1 })
  }
  return found
}

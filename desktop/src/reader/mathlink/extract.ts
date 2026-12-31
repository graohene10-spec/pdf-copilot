import { layout, type PageText, type RefKind, type Segment } from '../references.ts'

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
const tail = new RegExp('\\s*(?:[,，、和与及至到–—~]|\\b(?:and|or|to)\\b)\\s*(' + tag + '|' + num + ')(?![a-z0-9])', 'iy')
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
type Match = { start: number; end: number; kind: RefKind | 'unknown'; num: string; form: Form }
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
  for (const r of [context, post]) for (const m of text.matchAll(r)) add(m.index, m.index + m[0].length, kindOf(m[1]), '', 'context')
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
    const value = char.normalize('NFKC').replace(/\s/g, ' ')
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

export function extract(page: PageText, arranged = layout(page)) {
  const found: Candidate[] = []
  const [left, bottom, right, top] = page.view ?? [0, 0, 612, 792]
  // PDF.js 把一些内嵌的透明 OCR 字体报告为 monospace。普通等宽正文不满足这组字高特征。
  const fonts = Object.values(page.styles ?? {})
  const scan =
    (fonts.length === 1 && fonts[0].fontFamily === 'monospace' && fonts[0].ascent === 1 && Math.abs(fonts[0].descent ?? 1) < 0.002) ||
    arranged.columns.some((col) =>
      col.lines.some((line) =>
        line.boxes.some((b) => b.font === 'ocr' || /glyphless|ocr/i.test(page.styles?.[b.font ?? '']?.fontFamily ?? ''))
      )
    )
  let row = 0
  for (const { lines, span } of arranged.columns) {
    const rows = lines.map(normalize)
    let covered = 0
    for (let i = 0; i < lines.length; i++, row++) {
      const current = rows[i].text,
        next = rows[i + 1]?.text ?? ''
      const gap = /[一-龥]$/.test(current) && /^[一-龥]/.test(next) ? '' : ' '
      const text = current + gap + next.slice(0, 55)
      const startAt = covered
      covered = 0
      if (!current) continue
      for (const hit of proposals(text)) {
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
        if (wrapped) covered = end - current.length - gap.length
        const prefix = current.slice(0, start),
          suffix = current.slice(end)
        found.push({
          ...hit,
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
  return found
}

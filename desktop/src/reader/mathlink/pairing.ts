import { groupBy, near, type Row } from './features.ts'
import { excluded } from './rank.ts'
import { scopes } from './structure.ts'
import { predict, type Features } from './trees.ts'
import type { RefLink } from '../references.ts'

// A broken scan can move the start of a heading several glyphs past the left
// margin, or drop the closing parenthesis from an aligned display number.
const debris = /^[\s"'‘’“”＊*•·~_.。，,、—–-]{0,9}$/
const statement = /^(?:[.:、(]|设|若|令|求|证明|试证|已知|假设|任意|对于|一个|if\b|let\b|suppose\b|show\b|prove\b|find\b|the\b)/i
const mention = /(?:\b(?:as|by|to|in|using|from|of|at|see|also|since|apply|combine|and|or|formula|equations?|eqs?\.?|proving|subtract|substitute|implies|with|case)|代入|利用|推广了|注意到|估计|条件|定义|性质|结论|等式|对于|根据|结合|[式按由得据用从及和与或如像若将见在中对引证])\s*$/i
const follows = /^(?:[，,、。;；.)的中知可得有式与和及成立]|推出|给出|左边|右边|holds\b|we\b|yields\b|follows\b|gives\b|is\b|and\b|or\b|into\b)/i
const transition = /(?:证[明]?|得到|由|反之|推出|若|proof\b|conversely\b|thus\b|therefore\b|hence\b)/i
const blocked = /(?:\[[^\]]{1,24}[\],;，]|文献|教材|参考书|第.{1,6}章(?:的|中)?|chapter\s+\w+[,.:]?)\s*$/i
const join = '(?:[=\\-]+>|[→⇒⇐⇔⟹↔一]|推出|蕴涵|implies)'
const leftArrow = new RegExp('\\(\\s*\\d{1,2}\\s*\\)\\s*' + join + '\\s*$', 'i')
const rightArrow = new RegExp('^\\s*' + join + '\\s*\\(\\s*\\d{1,2}\\s*\\)', 'i')
const tag = (x: Row) => x.form === 'tag' || (x.kind === 'equation' && x.text.includes('('))
const corner = (x: Row) => /[=(（]\s*$/.test(x.prefix) && x.form === 'bare'
const listCue = /(?:等价|下列|条件|定义|下述|命题|以下|有如下|分别|assertions?|equivalent|conditions?|following)/i
const math = /[=≤≥<>≡≠∈∑∫∂∞±+*/^²³]/

function mark(x: Row, group: number) {
  const left = x.prefix.trim(), right = x.suffix.trim(), pre = x.pre.trimEnd()
  const arrow = tag(x) && (leftArrow.test(left) || rightArrow.test(right))
  const cue = mention.test(pre.slice(-26))
  const front = x.bol || debris.test(left) || /^\(\s*\d+[. ]*\)$/.test(left)
  const end = x.eol || /^[),.，。]$/.test(right)
  const asTag = tag(x) || corner(x)
  const display = asTag && end && x.r > 0.62 && !arrow
  const side = display ? 1 : front && x.x < 0.43 ? -1 : 0
  const column = display ? x.r : x.x
  const n = Number(x.num.split('.').at(-1))
  const stem = x.num.slice(0, x.num.lastIndexOf('.') + 1)
  const part = asTag && !arrow && !display && !x.eol && x.form === 'tag' &&
    !stem && n <= 30 && x.x < 0.72 && (front || /[;；]\s*$/.test(left) || /^\(\s*1[lyi]/i.test(left))
  const features: Features = [
    x.form === 'explicit', x.form === 'tag', x.form === 'bare', x.form === 'list', x.form === 'ordinal',
    x.type === 'equation', x.type === 'exercise', x.type === 'example', x.type === 'unknown',
    x.type === 'figure' || x.type === 'table', x.extended === true, x.bol, x.eol, x.wrapped,
    front, end, display, part, side, x.x, x.r, x.y, x.size, x.bold, x.role[1], x.role[2],
    n, stem.length, x.num.split('.').length, arrow, cue, follows.test(right), statement.test(right),
    transition.test(pre.slice(-26)), listCue.test(pre.slice(-60)), left.length, right.length,
    math.test(left.slice(-22)), math.test(right.slice(0, 22)), /[一-龥]/.test(pre+right),
    /\(\s*\d+(?:\.\d+)*\s*\)/.test(left), /\(\s*\d+(?:\.\d+)*\s*\)/.test(right),
    /[a-z]\s*$/i.test(left), /^\s*\d/.test(right), /[.:;。；]$/.test(left),
  ]
  return { id: x.id, x, group, side, column, front, end, display, part, asTag, arrow, cue, n, stem, features, adjacent: 0, run: 0 }
}
type Mark = ReturnType<typeof mark>
const before = (t: Row, s: Row) => t.page < s.page || (t.page === s.page && t.row < s.row)
const ordered = (z: Mark) => z.asTag ? 'tag' : z.x.form === 'bare' || z.x.form === 'ordinal' ? 'bare' : 'label'

function layoutEvidence(marks: Mark[]) {
  const heads = marks.filter((m) => !m.arrow && (m.side || m.part))
  const key = (m: Mark, n: number) => ordered(m) + '/' + m.stem + n
  const labels = groupBy(heads, (m) => key(m, m.n))
  for (const m of heads) {
    for (const gap of [-2, -1, 1, 2]) {
      const others = near(labels.get(key(m, m.n + gap)) ?? [], m.x.id, 5, 5)
      const aligned = others.filter((o) => (o.x.id - m.x.id) * gap > 0 &&
        Math.abs(o.x.page - m.x.page) <= 3 && o.group === m.group &&
        (o.side === m.side || (o.part && m.part)) && Math.abs(o.column - m.column) < 0.061)
      if (aligned.length) m.adjacent++
      if (m.part && others.some((o) => o.part && (o.x.id - m.x.id) * gap > 0 &&
        o.x.page === m.x.page && Math.abs(o.x.row - m.x.row) <= 3)) m.run++
    }
  }
}

function source(a: Mark) {
  const s = a.x
  if (excluded(s) || (s.bol && s.eol) || s.form === 'bare' || s.form === 'ordinal') return false
  if (blocked.test(s.pre.slice(-50)) || /^\s*(?:(?:in|of|from)\s+)?(?:\[|chapter\b|book\b)/i.test(s.post)) return false
  if (s.form === 'tag') {
    if (/(?:\b[A-Za-z]|\d|sin|cos|lim|log|exp|ln|Pr)$/.test(s.prefix) ||
        /(?:置换|轮换|循环记号|permutation\b|\bcycles?\b)/i.test(s.pre.slice(-50)) ||
        /^\s*(?:个|年|%|次|号文献)/.test(s.suffix)) return false
    if (a.display && !a.cue && a.adjacent) return false
  }
  return s.form === 'tag' || s.form === 'explicit' || s.form === 'list'
}

function plausible(a: Mark, b: Mark) {
  const s = a.x, t = b.x
  if (s.page === t.page && s.row === t.row || b.arrow || t.form === 'list') return false
  const pages = Math.abs(s.page - t.page)
  if (a.asTag || s.type === 'equation') {
    if (!b.asTag || (!b.side && !b.part) || (!a.stem && pages > 8)) return false
    if (a.arrow && (!b.part || !before(t, s) || pages > 1)) return false
    if (a.group !== b.group && pages > 1) return false
    return true
  }
  if (s.type === 'property' && b.part && pages <= 1 && before(t, s)) return true
  if (s.type !== t.type && !(s.type === 'exercise' && t.form === 'bare' && b.front)) return false
  if (s.type === 'figure' || s.type === 'table') return pages <= 3
  return (b.front || t.heading || t.bold > 0.45) && (!!a.stem || pages <= 8)
}

// Enumerate the same candidate pairs for offline training and in-reader prediction.
// Token ids are in reading order. Cap the local search on books with many repeated labels.
export function* pairGroups(rows: Row[], use: (x: Row) => boolean = () => true) {
  const scope = scopes(rows)
  const marks = rows.filter((x) => /^\d{1,4}(?:\.\d{1,4}){0,4}$/.test(x.num))
    .map((x) => mark(x, scope(x).group))
  layoutEvidence(marks)
  const index = groupBy(marks, (a) => a.x.num)
  for (const a of marks) {
    const s = a.x
    if (!use(s) || !source(a)) continue
    const options = near(index.get(s.num)!, s.id, 24, 12).filter((b) => plausible(a, b))
    if (!options.length) continue
    const local = options.filter((b) => b.group === a.group)
    const prior = options.filter((b) => before(b.x, s))
    const last = prior.at(-1)
    const choices = options.map((b) => {
      const t = b.x, pages = s.page - t.page
      const features: Features = [
        ...a.features, ...b.features, a.adjacent, b.adjacent, a.run, b.run, pages, Math.abs(pages), s.id - t.id,
        Math.abs(s.id - t.id), pages === 0, Math.abs(pages) <= 1, pages === 0 ? s.row - t.row : 128,
        s.type === t.type, s.form === t.form, a.group === b.group, Math.abs(a.column - b.column),
        local.length, options.length, prior.length, b === last, b === options[0],
        options.some((v) => v !== b && v.adjacent > b.adjacent), t.form === 'tag' && b.display,
        options.some((v) => v !== b && v.x.type === s.type && v.group === a.group && v.front),
      ]
      return { s,t,a,b,features }
    })
    yield choices
  }
}

type Choice = { a: Mark; b: Mark; s: Row; t: Row }
const partCue = /(?:条件|性质|结论|假设|分项|第|定义.{0,5}中|对于|证明|由|根据|(?:条件|性质|结论)\s*\(\d+\)[.、]?|cases?|parts?|assertions?|conditions?|hypotheses)\s*$/i
const titleTail = /^(?:[,，、;)。]|[中的得知给可和及与]|is\b|has\b|gives\b|implies\b|of\b|in\b|and\b|from\b)/i

// Consecutive numbers in the same margin also identify labels when the OCR
// loses the end of "(3.24)" or puts a stray glyph before "Proposition 3.24".
function aligned({ a, b, s, t }: Choice) {
  if (!before(t, s) || b.adjacent === 0 || t.wrapped || a.front && !a.cue) return false
  if (a.asTag || s.type === 'equation') {
    return a.group === b.group && b.display && !a.display && (a.cue || s.form === 'explicit') &&
      (t.form !== 'bare' || /\(\s*$/.test(t.prefix)) &&
      (a.stem ? s.page - t.page <= 40 : s.form === 'explicit' && s.page === t.page)
  }
  if (s.form !== 'explicit' || !a.cue || !b.front || t.x > 0.36 || titleTail.test(t.suffix.trimStart())) return false
  if (!a.stem && s.page - t.page > 1) return false
  if (s.type === 'exercise' && t.form === 'bare') {
    return !!a.stem && t.x < 0.28 && !!t.suffix.trim() &&
      (/[*"“‘•]/.test(t.prefix) || statement.test(t.suffix.trimStart()))
  }
  return t.form === 'explicit' && t.type === s.type && !!t.suffix.trim()
}

function structural(choices: Choice[], boundary: number) {
  const { a, s } = choices[0]
  if (!a.stem && (a.arrow || partCue.test(s.pre.slice(-30)))) {
    const parts = choices.filter(({ b,t }) => b.part && b.run && b.group === a.group &&
      before(t,s) && t.id > boundary && s.page - t.page <= 1 && !t.wrapped &&
      (t.page !== s.page || s.row - t.row <= 28))
    if (parts.length === 1 && (a.arrow || s.page === parts[0].t.page)) return parts[0]
  }
  const exact = choices.filter(aligned)
  if (exact.length === 1 && !choices.some(({ b,t }) => t !== exact[0].t &&
    b.front && t.type === s.type && t.form === 'explicit' && !titleTail.test(t.suffix.trimStart())))
    return exact[0]
}

// Apply these vetoes after ranking. Dropping the first choice must not promote
// a different occurrence of the same short number to a confident match.
function safeTarget({ a, s, t }: Choice) {
  // [(4), §43] qualifies a local number by section. OCR often drops the §.
  if (/\[\s*$/.test(s.pre) && /^\s*[,;，]\s*§?\s*\d+\.?\s*\]/.test(s.post)) return false
  if (s.type === 'figure' || s.type === 'table') {
    // Adjacent captions are not prose references. A repeated "Fig. 2 shows"
    // at the end or start of a line is not a caption either.
    if (/\b(?:fig(?:ure)?|table)\.?\s*\d+\.?\s*$/i.test(s.pre)) return false
    if (!t.bol && !/^[图表围]$/.test(t.prefix.trim())) return false
    if (/^\s*(?:also\s+)?(?:shows?|gives?|represents?|is|are)\b/i.test(t.post)) return false
  }
  if (s.type === 'example' && !a.stem && Math.abs(s.page - t.page) > 3) return false
  // "equation (1)" in running text is a mention even if it ends at the margin.
  return !(t.form === 'explicit' && t.type === 'equation' && !t.bol)
}

export function addPairs(rows: Row[], links: Map<number, RefLink[]>) {
  const address = (at: { page: number; x: number; y: number }) => [at.page, at.x, at.y].join(':')
  const anchors = new Set<string>()
  for (const ls of links.values()) for (const l of ls) anchors.add(address(l.target))
  const linked = (x: Row) => links.get(x.page)?.some(l =>
    l.segments.some(a => x.segments.some(b => a.item === b.item && a.start < b.end && b.start < a.end)))
  const free = (s: Row) => !anchors.has(address(s.at)) && !linked(s)
  // A fresh theorem or example closes the preceding list, even on a shared page.
  let last = -1
  const boundary = rows.map((x) => {
    if (x.form === 'explicit' && x.type !== 'equation' && x.bol && !x.wrapped &&
        !titleTail.test(x.suffix.trimStart())) last = x.id
    return last
  })
  const guesses: { s: Row; t: Row; score: number }[] = []
  for (const choices of pairGroups(rows, free)) {
    const exact = structural(choices, boundary[choices[0].s.id])
    if (exact) {
      if (safeTarget(exact)) guesses.push({ s: exact.s, t: exact.t, score: 1 })
      continue
    }
    const ranked = choices.map(q => ({ ...q, score: predict('pairing', q.features)[0] })).sort((u,v) => v.score - u.score)
    const { s,t,score } = ranked[0]
    if (score < 0.7 || score - (ranked[1]?.score ?? 0) < 0.15 || !safeTarget(ranked[0])) continue
    guesses.push({ s, t, score })
  }
  for (const {s,t} of guesses.sort((a,b) => b.score-a.score)) {
    if (!free(s) || linked(t) || s.kind === 'unknown') continue
    if (!links.has(s.page)) links.set(s.page, [])
    links.get(s.page)!.push({ segments:s.segments, label:s.text, target: { ...t.at, kind:s.kind, number:s.num, label:t.text } })
    anchors.add(address(t.at))
  }
}

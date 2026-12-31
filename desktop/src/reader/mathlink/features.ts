import { type Candidate, keyword, kindOf, types } from './extract.ts'
import { predict, type Features } from './trees.ts'

export const forms = ['explicit', 'list', 'named', 'context', 'bare', 'ordinal', 'tag', 'plain']
export const group = new Set(['theorem', 'lemma', 'corollary', 'proposition', 'property', 'remark'])
const stops = new Set('and the for are let then this that which from with have will can all such'.split(' '))
export const terms = (s: string) => new Set((s.toLowerCase().match(/[a-zÀ-ž]{3,}|[一-龥]/g) ?? []).filter((w) => !stops.has(w)))
export const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
const nameKey = (s: string) =>
  clean(
    s
      .replace(/^(?:the|standard|usual|classical|original|famous|ordinary|generalized|another|an?)\s+/i, '')
      .replace(/(?:theorem|lemma|inequality|definition|property|criterion|test|定理|性质|引理|不等式|定义)$/i, '')
  )
const numberFirst = new RegExp(
  '^\\s*[.:、]\\s*(?:(?:advanced|optional|hard|additional|challenge|bonus|extra|solved|supplementary|worked|fundamental|basic)\\s+)?(' +
    keyword +
    ')',
  'i'
)
const afterNumber = new RegExp('^\\s*[.:、]?\\s*(' + keyword + ')', 'i')
export const typeOnly = new RegExp('^' + keyword + '$', 'i')
export const cue =
  /(\b(?:by|from|using|used?|apply|appl(?:y|ies|ying)|according to|recall|via|see|prove|proved|proving|follows? from|given in|shown in|in|of|to|with|as|and|since|implies|invoking)|[据从按见由用依引第])\s*(?:the\s*)?$/i
export const dotted = /(?:\.\s*){3,}|⋯|…{2,}/
export const dots = (n: string) => n.split('.').length - 1
export const count = <T>(xs: T[], test: (x: T) => boolean) => xs.reduce((n, x) => n + Number(test(x)), 0)
export function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const k = key(row)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(row)
  }
  return groups
}
export function near<T extends { id: number }>(rows: T[], at: number, before: number, after = before + 1) {
  let l = 0,
    r = rows.length
  while (l < r) {
    const mid = (l + r) >>> 1
    if (rows[mid].id < at) l = mid + 1
    else r = mid
  }
  return rows.slice(Math.max(0, l - before), l + after)
}

function describe(x: Candidate, id: number) {
  const { text: s, post, pre, form, num } = x
  const after = x.kind === 'unknown' && afterNumber.exec(post)
  const type = after ? kindOf(after[1]) : x.kind
  const formal = nameKey(/^\s*(?:[.。:]\s*)?(?:\([ivx]+\)\s*)?\(([^)]{2,80})\)/i.exec(post)?.[1] ?? '')
  const name = form === 'named' ? nameKey(s) : ''
  const query =
    form === 'named'
      ? clean(
          s.replace(
            /^.*\b(?:prove|prove that|satisfy|applied|called|known as|state|satisfies|named|from|by|us|recall|obtain|proving|apply)\s+/i,
            ''
          )
        )
      : ''
  const rest = post.replace(/^[ .:。—–-]+/, '')
  const title = rest.startsWith('(')
    ? rest.slice(1).split(')')[0]
    : rest.split(/[.。:：,，;；!?]|\b(?:If|Let|Suppose|Given|For|Then|We)\b|[设若令]/)[0]
  const label = query || (title.length <= 80 ? clean(title.replace(/^(?:证明|验证|证|应用|说明|the\s+)/i, '')) : '')
  return {
    ...x,
    id,
    type,
    name,
    query,
    formal,
    label,
    title: clean(post.slice(0, 100)),
    stem: num.replace(/(?<=\d)[a-z]$/, ''),
    words: terms(pre.slice(-90) + ' ' + post.slice(0, 90)),
    after: terms(post.slice(0, 90)),
    tags: terms(s),
    future: /\b(?:next|following|below|later)\b|下|后/i.test(s),
    prev: /\b(?:previous|preceding|above|earlier|last)\b|上|前|刚才/i.test(s),
    multi: /\b(?:two|both|three|these|those)\b|[两二三几些]/i.test(s),
    math: /[=≠><≡⇒∑≤≥∫∈→]/.test(pre.slice(-28)),
    ordered: (x.bol || x.bold > 0.4) && num.includes('.') && (form === 'bare' || x.wrapped) && numberFirst.test(post),
    rank: 0,
    headsBefore: 0,
    role: [0, 0, 0],
    heading: false,
    possible: false,
  }
}
export type Row = ReturnType<typeof describe>
const style = (x: Row) => [x.form, x.kind, x.x.toFixed(1), x.bold > 0.5].join('/')
const margin = (x: Row) => x.text + '/' + x.y.toFixed(1)

// role 的三列依次为其他、声明、引用。向量各段顺序与导出的训练列一致。
export function prepare(items: Candidate[]) {
  const rows = items.map(describe)
  const groups = groupBy(rows, (x) => x.num || x.name)
  const styles = groupBy(
    rows.filter((x) => x.num && x.bol),
    style
  )
  const margins = groupBy(
    rows.filter((x) => x.y < 0.1 || x.y > 0.9),
    margin
  )
  const formal = rows.filter((x) => x.formal && (x.bol || x.bold > 0.4))
  const ranks = new Map<string, number>()
  let heads = 0
  for (const x of rows) {
    const { text: s, pre, post, num, type, form, name } = x
    x.rank = ranks.get(type) ?? 0
    if (x.bol && ['explicit', 'plain', 'bare'].includes(form)) ranks.set(type, x.rank + 1)
    const other = num || name ? groups.get(num || name)! : []
    x.role = predict('role', [
      ...forms.map((f) => f === form),
      ...types.map((t) => t === type),
      x.bol,
      x.eol,
      x.bold,
      Math.min(2, x.size),
      x.x,
      x.r,
      x.y,
      x.y < 0.069 || x.y > 0.926,
      s.length,
      x.wrapped,
      !!num,
      num.length,
      dots(num),
      /[a-z]/i.test(num),
      /[一-龥]/.test(s),
      /[A-Z]/.test(s) && !/[a-z]/.test(s),
      /[A-Z]/.test(s) && !/[a-z][A-Z]|\b[a-z]/.test(s),
      /^[A-Z]/.test(s),
      form === 'bare' && type !== 'unknown',
      /^\s*[.。:]/.test(post),
      /^\s*\(/.test(post),
      /^\s*[,，]/.test(post),
      /^\s*[.。:]\s*(?:[A-Z]|设|若|假设|令|对|证明|求|试|已知|则)/i.test(post),
      /^\s*(?:is\b|and\b|we\b|implies|gives|shows|可知|可得|得|知|可|说明|中|的|给出|表明)/i.test(post),
      /\b(?:see|using|use|from|follows|in|since|by|apply|via|of|as|prove|with|proof|recall|shows?|given|implies|to|above|previous|if)\b.{0,16}$|[从见由据知在用对按得照如].{0,6}$/i.test(
        pre.slice(-45)
      ),
      /(?:proof of|prove|证明|证)\s*$/i.test(pre.slice(-50)),
      /[.。:]\s*$/.test(pre.slice(-20)),
      /\(\s*$/.test(pre.slice(-8)),
      /(?:\band|[、，和,及与])\s*$/i.test(pre.slice(-24)),
      /\.\s?\.\s?\.|⋯|…/.test(post.slice(0, 48)),
      /\.\s?\.\s?\.|⋯|…/.test(pre.slice(-45)),
      /^(?:this|that|these|those|the |此|这|该|本)/i.test(s),
      x.future,
      x.prev,
      x.multi,
      x.math,
      /^(?:the\s+)?(?:subsequent|same|first|second|following|next|above|previous|preceding|last|this|that|our|[上下前后该此这])/i.test(
        s
      ),
      /^(?:important|following|a |simple|new |some |most |main |such |general |useful )/i.test(s),
      /proof|证明|证毕/i.test(pre.slice(-38)),
      /证明|proof/i.test(post.slice(0, 25)),
      x.prefix.trim().length,
      x.suffix.trim().length,
      /[.)]$/.test(s),
      Math.min(20, other.length),
      other.some((y) => y !== x && y.bol && y.bold > 0.4),
      other.some((y) => y !== x && y.bol && y.type === type),
      Math.min(10, margins.get(margin(x))?.length ?? 0),
      Math.min(25, styles.get(style(x))?.length ?? 0),
      !!x.formal,
      name.length > 1 && formal.some((y) => y.formal.includes(name)),
      name.length > 1 && formal.some((y) => y.formal === name),
      /^(?:the )?(?:following|next|this|previous|preceding)|上一|上述|前一|下[面一]/i.test(s),
      form === 'bare' && type !== 'unknown' && x.bol,
      form === 'named' && pre.trimEnd().endsWith('('),
    ])
    x.headsBefore = heads
    x.heading = x.role[1] >= 0.78
    x.possible =
      x.ordered || x.role[1] >= 0.08 || (x.bol && (x.bold > 0.4 || x.size > 1.03) && ['named', 'explicit', 'plain'].includes(form))
    if (x.heading) heads++
  }
  return rows
}

export function strength(s: Row, t: Row) {
  const q = s.query,
    label = typeOnly.test(t.label) ? '' : t.label
  if (!q) return 0
  if (q === label) return 5
  if (q.length >= 3 && label.length >= 3) {
    if (q.startsWith(label) || label.startsWith(q)) return 4
    if (q.includes(label) || label.includes(q)) return 3
  }
  if (s.name.length >= 2 && t.formal.includes(s.name)) return 3
  return q.length >= 3 && (t.title.slice(0, 38).includes(q) || (t.formal.length >= 3 && q.endsWith(t.formal))) ? 2 : 0
}

export const distance = (s: Row, t: Row) => Math.abs(s.headsBefore - t.headsBefore) + Number(t.id > s.id)
export const common = (a: Set<string>, b: Set<string>) => count([...a], (x) => b.has(x))
export function pair(s: Row, t: Row): Features {
  const forward = t.id > s.id,
    d = distance(s, t),
    dp = t.page - s.page
  const n = s.name,
    match = n.length > 1 && t.title.includes(n),
    same = s.type === t.type
  const words = common(s.words, t.after)
  return [
    !!s.num && s.num === t.num,
    !!s.num && s.stem === t.num,
    same,
    group.has(s.type) && group.has(t.type),
    s.type === 'unknown',
    s.type === 'remark',
    t.type === 'unknown',
    s.form === 'context',
    s.form === 'named',
    !!s.num,
    t.form === 'plain',
    !!t.num,
    s.future,
    s.prev,
    s.multi,
    forward,
    !forward && s.prev,
    forward && s.future,
    d,
    d === 1,
    d === 2,
    Math.min(90, Math.abs(dp)),
    !dp,
    dp < 0,
    Math.log1p(Math.abs(t.id - s.id)),
    !dp ? Math.abs(s.row - t.row) : 90,
    match,
    match && t.title.startsWith(n),
    common(s.tags, t.after) / Math.max(1, s.tags.size),
    words / Math.sqrt(Math.max(1, s.words.size * t.after.size)),
    words,
    !!n && t.post.toLowerCase().includes(s.text.toLowerCase()),
    s.bol,
    t.bol,
    s.bold,
    t.bold,
    s.math,
    s.id === t.id + 1,
    /\(\s*$/.test(s.pre.slice(-8)),
    /proof|证明|证/i.test(s.pre.slice(-36)),
    /^(?:this|these|该|这|此)/i.test(s.text),
    /\b(?:earlier|above|previous|preceding)\b|上述|前面|上面/i.test(s.text),
    /可知|可得|得|follows|we|implies/i.test(s.post.slice(0, 21)),
    s.form === 'tag',
    s.form === 'bare',
    t.type === 'equation',
    t.type === 'exercise',
    group.has(t.type),
    s.type === 'equation',
    s.type === 'exercise',
    group.has(s.type),
    /(?:\bby|\bfrom|\buse|\bapplying|\bapply|\busing|由|用|据|见)\s*(?:the\s*)?$/i.test(s.pre.slice(-32)),
    !!n && n === t.formal,
    !!n && t.formal.includes(n),
    !!t.formal,
    match && !['exercise', 'figure', 'table'].includes(t.type),
    !!n && t.title.includes(clean(s.text)),
    !!n && t.formal.startsWith(n),
    ['figure', 'table'].includes(t.type),
    ['figure', 'table'].includes(s.type),
    match && !forward,
    match && Math.abs(dp) < 4,
    forward === s.future,
    forward === s.future && d === 1,
    forward === s.future && d === 1 && same,
    d === 1 && same,
    s.prev && d === 2,
    same ? Math.abs(s.rank - t.rank) : 20,
    /\bproof\b|证明|证[:：]/i.test(s.pre.slice(-95)) && d === 1,
    /proof|证明/i.test(t.post.slice(0, 38)),
    Math.abs(dp) <= 1,
    match && same,
  ]
}

function orderFeatures(x: Row): Features {
  const z = x.post
  return [
    x.bol,
    x.bold,
    x.eol,
    x.size,
    x.x,
    x.y,
    x.form === 'bare',
    x.form === 'tag',
    x.form === 'explicit',
    x.form === 'ordinal',
    x.form === 'list',
    x.wrapped,
    /^\s*[.:;、]/.test(z),
    numberFirst.test(z),
    /^\s*[.:]\s*[a-z]{2,16}[.!?:]/i.test(z),
    /\.\s*\.\s*\.|⋯/.test(z.slice(0, 30)),
    /\b(?:by|from|apply|use|of|in|see|since|with|as|to|and)\b.{0,10}$|[用从见由]/i.test(x.pre.slice(-35)),
    /^\s*[.:;]\s*(?:Apply|Let|Show|Take|Use|By|Consider|Solution|Proof|Suppose|Note|Hint|解|证)/i.test(z),
    /\.\s*\.\s*\.|⋯/.test(x.pre.slice(-35)),
    x.num !== x.stem,
    !!x.prefix.trim(),
    x.type !== 'unknown',
  ]
}
export function orderScore(s: Row, t: Row, bucket: Row[]) {
  if (!(t.form === 'bare' || t.wrapped) || !s.num.includes('.')) return 0
  const a = orderFeatures(s),
    b = orderFeatures(t)
  return predict('order', [
    ...a,
    ...b,
    s.page > t.page,
    s.page === t.page,
    Math.abs(t.page - s.page),
    s.id > t.id,
    bucket.length,
    !!a[13] && !b[13],
    !!b[13] && !a[13],
    t.bold - s.bold,
    s.num === t.num,
    s.type === t.type,
    s.type === 'unknown',
    t.type === 'unknown',
    count(bucket, (y) => y.bol && y.bold > 0.5),
    /^\s*[.:]\s*\d+\.\d+/.test(s.post.slice(0, 20)),
    dots(s.num),
  ])[0]
}

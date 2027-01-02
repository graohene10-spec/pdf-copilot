import type { Candidate } from './extract.ts'
import { groupBy, near } from './features.ts'
import { predict, type Features } from './trees.ts'

// A short tag has a local scope. In a list of hypotheses the label is usually on the
// left and has prose after it. A display equation can be labelled on either side.
const before =
  /(?:\b(?:from|using|of|by|add|to|with|see|on|and|or|as|in|then|if|we get|between|case|cases|part|above|via|for|gives?|under|that|condition|equations?|substituting|relations?|formula|prove|satisfies|since|than|transformations?|differentiate|subtract|combine|thus|hence)|等式|不等式|代入|满足|成立|推出|证明|假设|积分|条件|分别|变换|显然|结论|说明|以上|利用|如下|即有|[证由从按据将对把用与及和而若得为要则见有是如知在故看式当使])\s*$/i
const after =
  /^\s*(?:[式的成立可知得到中为和与及在是推即与说左边两端给相就]|holds?\b|yields?\b|and\b|into\b|follows?\b|is\b|we\b|by\b|to\b|are\b|in\b|that\b|gives?\b|above\b|becomes?\b)/i
const transition =
  /(?:证[明毕]?|必要性|充分性|反之|反过来|等价性|蕴涵|推出|推得|验证|proof\b|conversely\b|therefore\b|thus\b|hence\b|assume\b|suppose\b)/i
const enumeration =
  /(?:等价|等值|下列|下述|如下|满足以下|条件|性质|分别为|以下|成立|equivalent\b|assertions?\b|statements?\b|following\b|conditions?\b|theorem|proposition|lemma|定理|命题|引理)/i
const series =
  /(?:\(\s*\d{1,3}\s*\)\s*(?:[,，、.:;；~一十→⇒⇔⟹↔=<>－-]|可得|推出|与|或|和|及|到|即|and|or|to|gives?|implies|follows from){0,6}\s*)\(/i
const math = /[=≤≥<>≡≠∈∑∫∂∞±+*/^²³]/
const prose = /[一-龥]{2,}|[a-z]{3}/i
const boundary = /[。.;；:：?!]\s*$/
function describe(a: Candidate, id: number) {
  const pre = a.pre.trimEnd(),
    left = a.prefix.trim(),
    right = a.suffix.trim(),
    post = a.post.trimStart()
  const n = Number(a.num)
  const side = a.form !== 'tag' ? 0 : a.bol && a.x < 0.34 ? -1 : a.eol && a.r > 0.61 ? 1 : 0
  const x = side === 1 ? a.r : a.x
  const chain = series.test((pre.slice(-21) + a.text + post.slice(0, 21)).replace(/\s/g, ''))
  const cue = before.test(pre.slice(-28)),
    tail = after.test(post)
  const step = transition.test(pre.slice(-32))
  const info = enumeration.test(pre.slice(-65))
  const eq = math.test(left.slice(-25) + right.slice(0, 25))
  const features: Features = [
    a.form === 'tag',
    a.form === 'explicit',
    a.bol,
    a.eol,
    a.wrapped,
    side,
    a.x,
    a.r,
    a.y,
    a.size,
    a.bold,
    left.length,
    right.length,
    pre.length,
    post.length,
    chain,
    cue,
    tail,
    step,
    info,
    eq,
    before.test(left),
    boundary.test(left),
    boundary.test(pre),
    /^[.,;:，。；、）)]/.test(post),
    /[:：]$/.test(pre),
    /^[=<>→⇔⇒十一~]/.test(right),
    /[(（]\s*$/.test(left),
    /[a-zA-Z]\s*$/.test(left),
    /[一-龥]/.test(pre + post),
    /^(?:(?:if|let|suppose|there|a|assume|for)\b|[若设任对凡存在则且令假])/i.test(right),
    prose.test(left.slice(-25)),
    prose.test(right.slice(0, 25)),
    prose.test(pre.slice(-25)),
    prose.test(post.slice(0, 25)),
    /\(\s*\d{1,3}\s*\)/.test(left),
    /\(\s*\d{1,3}\s*\)/.test(right),
    /^\s*['′’]/.test(right),
    n === 1,
    n <= 3,
    n,
  ]
  return { a, id, n, side, x, features, step, info, eq, chain, cue, tail, neighbors: [] as number[], support: 0 }
}
type Mark = ReturnType<typeof describe>
const distance = (a: Mark, b: Mark) => Math.abs(a.a.page - b.a.page)
const adjacent = (a: Mark, b: Mark) => (a.a.page === b.a.page ? Math.abs(a.a.row - b.a.row) : 100)
function collect(items: Candidate[]) {
  const marks = items
    .filter(
      (a) =>
        !a.extended &&
        /^(?:[1-9]\d{0,2})$/.test(a.num) &&
        (a.form === 'tag' || ((a.form === 'explicit' || a.form === 'list') && a.kind === 'equation'))
    )
    .map(describe)
  const aligned = marks.filter((t) => t.side)
  const cluster = groupBy(aligned, (t) => t.side + '/' + Math.round(t.x * 40))
  const sideIndex = groupBy(aligned, (t) => t.side + '/' + t.n)
  for (const t of marks) {
    const col = Math.round(t.x * 40)
    const freq = [-1, 0, 1].reduce((n, j) => n + (cluster.get(t.side + '/' + (col + j))?.length ?? 0), 0)
    t.features.push(freq, aligned.length, marks.length, freq / Math.max(1, aligned.length))
    for (const delta of [-2, -1, 1, 2]) {
      const neighbors = t.side ? near(sideIndex.get(t.side + '/' + (t.n + delta)) ?? [], t.id, 3, 3) : []
      const next = neighbors
        .filter((z) => (z.id - t.id) * delta > 0 && distance(t, z) <= 2 && Math.abs(z.x - t.x) <= 0.067)
        .sort((a, b) => Math.abs(a.id - t.id) - Math.abs(b.id - t.id))[0]
      t.features.push(
        next ? distance(t, next) : 5,
        next ? Math.abs(next.id - t.id) : 50,
        next ? adjacent(t, next) : 120,
        next ? Math.abs(t.x - next.x) : 1
      )
      if (next) {
        t.neighbors.push(next.id)
        t.support++
      }
    }
    t.features.push(t.support)
  }
  return marks
}
export function* clauseGroups(items: Candidate[], use: (a: Candidate) => boolean = () => true) {
  const marks = collect(items)
  const heads = groupBy(
    marks.filter((x) => x.side),
    (x) => x.a.num
  )
  const matches = groupBy(marks, (x) => x.a.num)
  for (const a of marks) {
    const s = a.a
    if (!use(s) || (s.bol && s.eol)) continue
    if (
      s.form === 'tag' &&
      (/(?:\b[A-Za-z]|\d|sin|cos|lim|log|exp|ln|Pr)$/.test(s.prefix) ||
        /(?:置换|轮换|循环记号|permutation\b|\bcycles?\b)/i.test(s.pre.slice(-32)) ||
        /^\s*(?:个|年|%|次|号文献)/.test(s.suffix))
    )
      continue
    const all = near(heads.get(s.num) ?? [], a.id, 9, 2)
      .filter(
        (t) =>
          t.id !== a.id && (t.a.page !== s.page || t.a.row !== s.row) && (t.id < a.id ? distance(t, a) <= 9 : distance(t, a) < 2)
      )
      .sort((t, u) => Math.abs(a.id - t.id) - Math.abs(a.id - u.id))
    const prior = all.filter((t) => t.id < a.id)
    const local = all.filter((t) => distance(t, a) <= 1)
    const supported = prior.filter((t) => t.support)
    const group = []
    for (const [pos, b] of all.entries()) {
      const t = b.a
      const gap = a.id - b.id
      const close = prior.filter((v) => v.id > b.id)
      const following = b.neighbors.filter((k) => k > b.id)
      const features: Features = [
        ...a.features,
        ...b.features,
        pos,
        gap,
        Math.abs(gap),
        a.id > b.id,
        Math.abs(gap) === 1,
        s.page - t.page,
        distance(a, b),
        adjacent(a, b),
        t.page === s.page,
        Math.abs(a.x - b.x),
        a.x - b.x,
        a.side === b.side,
        a.support - b.support,
        a.support + b.support,
        a.n <= 3,
        matches.get(s.num)!.length,
        all.length,
        prior.length,
        local.length,
        supported.length,
        prior[0] === b,
        all[0] === b,
        supported[0] === b,
        prior.find((v) => v.side === b.side) === b,
        following.length,
        following.some((k) => k > a.id),
        following.some((k) => k < a.id),
        close.length,
        close.filter((v) => v.support > 0).length,
        close.some((v) => v.step || v.cue || v.chain),
        Math.abs(t.size - s.size),
        (a.chain || a.step || a.cue || a.tail) && b.support > 0,
        a.neighbors.some((k) => b.neighbors.some((l) => Math.abs(k - l) === 1)),
      ]
      group.push({ s, t, features, a, b })
    }
    if (group.length) yield group
  }
}

// OCR often turns arrows in a chain of implications into horizontal strokes.
const implication = (z: Candidate) =>
  /^\s*(?:[⟺⇔→⇒⟹↔一二十－~]|[-=<]+>|推出|蕴涵|implies)\s*\(\s*\d{1,3}\s*\)/i.test(z.suffix) ||
  /\(\s*\d{1,3}\s*\)\s*(?:[⟺⇔→⇒⟹↔一二十－~]|[-=<]+>|推出|蕴涵|implies)\s*$/i.test(z.prefix)
const prime = (z: Candidate) => /^\s*['’′]/.test(z.suffix)
const badLabel = (t: Candidate) =>
  implication(t) || /\.{4}|…{2}|\(\s*[\di]+\s*\)\s*[,，、]\s*$/i.test(t.prefix) || /^\s*[,，、]\s*\(\s*\d/.test(t.suffix)

export function clauseGuesses(items: Candidate[], available: (s: Candidate) => boolean, linked: (s: Candidate) => boolean) {
  const guesses: { s: Candidate; t: Candidate; score: number }[] = []
  for (const options of clauseGroups(items, available)) {
    const { a, s } = options[0]
    if (/\(\d+\)\s*$/.test(s.prefix) || /^\s*\(\d+\)/.test(s.suffix) || /(?:\b(?:[a-z]|sin|cos|log|exp)|\d)\s*$/i.test(s.prefix))
      continue
    const arrow = implication(s)
    const strong =
      /(?:证[明]?|积分|级数|代入|故得|由|利用|结合|成立|推出|可知|证明了|得出|prove|proof of|using|from|implies)\s*$/i.test(s.pre)
    if (s.bol && a.support && !arrow && !/^\s*(?:可得|成立|蕴涵|推出|implies|holds)/i.test(s.suffix)) continue
    const candidates = options.filter(({ t, b }) => {
      if (s.chapter && t.chapter && s.chapter !== t.chapter) return false
      if (b.side === -1 && !t.eol) {
        if (!b.support && !b.eq) return false
        if (s.form !== 'tag' && !b.eq) return false
      }
      return !badLabel(t) && !linked(t) && prime(s) === prime(t)
    })
    const order = candidates
      .map(({ b, t, features }) => {
        const local = b.id < a.id && distance(a, b) <= 1 && b.side === -1 && b.support > 0
        const score = predict('clauses', features)[0]
        return { b, t, score, local }
      })
      .sort((u, v) => v.score - u.score)
    if (!order.length) continue
    const { b, t, score, local } = order[0]
    const implied = arrow && local && order.filter((x) => x.local).length === 1
    const backed = b.support >= 2 && b.id < a.id && distance(a, b) <= 3 && strong
    const cutoff = implied ? 0.05 : local && (a.chain || strong) ? 0.24 : backed ? 0.32 : b.side === -1 ? 0.46 : 0.68
    if (score < cutoff || score - (order[1]?.score ?? 0) < (implied ? 0.03 : 0.14)) continue
    guesses.push({ s, t, score })
  }
  return guesses.sort((a, b) => b.score - a.score)
}

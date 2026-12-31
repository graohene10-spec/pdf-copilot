import {
  clean,
  common,
  count,
  cue,
  dotted,
  forms,
  group,
  groupBy,
  near,
  pair,
  strength,
  terms,
  typeOnly,
  type Row,
} from './features.ts'
import { types } from './extract.ts'
import { byScore, excluded, type Guess } from './rank.ts'
import { predict, type Features } from './trees.ts'

const stop = new Set(
  'the a an are all can for this from that with one other also there than then use used using such only each since here will which some let suppose therefore may has was have our now follows stated statement result property example definition theorem remark lemma proposition corollary proof equation formula exercise chapter section previous next above following below'.split(
    ' '
  )
)
const symbols = new Set('∩∪⊆⊂⊃×∼≡≈∅∧∨∀∃∑∫∞∂∇∥⊕⊗ℝℂℕℤℚ⇒↔')
const token = new RegExp('[a-zA-ZÀ-ž]{3,}|[一-龥]{2,}|[' + [...symbols].join('') + ']', 'g')
function words(text: string) {
  const bag = new Set<string>()
  for (const w of text.toLowerCase().match(token) ?? []) {
    if (stop.has(w)) continue
    if (/^[一-龥]/.test(w)) {
      for (let i = 1; i < w.length; i++) bag.add(w.slice(i - 1, i + 1))
    } else {
      bag.add(w)
      if (w.length > 6) bag.add(w.slice(0, 5) + '~')
    }
  }
  return bag
}

function source(s: Row, phrase: string): Features {
  const pre = s.pre.slice(-65),
    q = s.text,
    post = s.post.slice(0, 55)
  return [
    s.form === 'named',
    s.prev,
    s.future,
    s.multi,
    s.bold,
    s.bol,
    s.eol,
    s.size,
    s.x,
    s.y,
    s.math,
    /[一-龥]/.test(q),
    q.length,
    /\b(?:this|these|our)\b|^[该此本这]/i.test(q),
    /\b(?:above|previous|next|following|preceding|below)\b|上|下|前|后/i.test(q),
    /\b(?:first|second|last|same|other|that|earlier)\b/i.test(q),
    typeOnly.test(q),
    /^(?:the )?(?:this|that|our|these|following|above|next|previous|preceding)/i.test(q),
    /\b(?:facts?|statements?|results?|claims?)\b|结论|结果/i.test(q),
    /\b(?:equations?|expressions?|formulas?)\b|式|公式/i.test(q),
    /s$/i.test(q),
    !!phrase,
    cue.test(pre),
    /(?:\bproof\b|证明|证毕|证[:：])/i.test(pre),
    /(?:\b(?:by|apply|using|from|via|recall|use|see)|[由据用依见])\s*(?:the\s*)?$/i.test(pre),
    /\b(?:a|an|any|each|every|some|other)\s*$/i.test(pre),
    /\b(?:since|in|as|of|and|to|for|with)\s+(?:the\s+)?$/i.test(pre),
    /\bin\s*$/i.test(pre),
    /\(\s*$/.test(pre),
    /^\s*(of|for|about|on)\b/i.test(post),
    /^\s*(is|was|are|says?|implies|gives?|shows?|applies|tells?|allows?|will|means|helps?|provides?|yields?)\b|^.{0,3}[得知可]/i.test(
      post
    ),
    /^\s*(that|to|from|we|which|with|in)\b/i.test(post),
    /^\s*[,.:;。，：]/.test(post),
    /^\s*(above|below|just|given|proved)\b/i.test(post),
    /(?:■|□|∎|证毕|[.。])\s*$/.test(pre),
    /\b(?:following|next|below|coming|later)\b|下列|下面|下述/i.test(q + post),
    dotted.test(s.prefix + s.suffix),
    s.prefix.length,
    s.suffix.length,
    s.page <= 2,
    ...types.map((t) => t === s.type),
    ...s.role,
  ]
}

function between(pool: Row[], a: number, b: number) {
  const left = Math.min(a, b),
    right = Math.max(a, b)
  return count(pool, (t) => t.id > left && t.id < right)
}

// 具名与方向引用的候选包括“不链接”。同名候选接近时放弃，避免强行选中最近的一条。
export function references(rows: Row[]) {
  const anchors = rows.filter(
    (t) =>
      t.possible &&
      (t.heading || t.ordered || (t.bol && (t.bold > 0.35 || t.role[1] > 0.42))) &&
      t.form !== 'context' &&
      t.form !== 'list'
  )
  const tokens = new Map<Row, Set<string>>(),
    index = new Map<string, Row[]>()
  for (const t of anchors) {
    const bag = words(t.post.replace(/^[ .:。—()\-]+/, '').slice(0, 95) + (t.form === 'named' ? ' ' + t.text : ''))
    tokens.set(t, bag)
    for (const w of bag) {
      if (!index.has(w)) index.set(w, [])
      index.get(w)!.push(t)
    }
  }
  const weight = (w: string) => Math.log((anchors.length + 2) / ((index.get(w)?.length ?? 0) + 1))
  const sim = (set: string[]) => set.reduce((n, w) => n + weight(w), 0)
  const out: Guess[] = []
  for (const s of rows) {
    const named = s.form === 'named'
    if (!(named || s.form === 'context') || s.bold > 0.4 || excluded(s)) continue
    if (named && s.pre.trimEnd().endsWith('(') && s.post.trimStart().startsWith(')')) continue
    const compatible = (t: Row) => s.type === t.type || (s.type === 'remark' && group.has(t.type))
    const typed = anchors.filter(compatible)
    const local = new Set([...near(anchors, s.id, 4, 4), ...near(typed, s.id, 3, 3)].filter((t) => Math.abs(s.page - t.page) <= 4))
    const phrase = (
      named
        ? s.text + (/^\s+of /i.test(s.post) ? ' ' + s.post.slice(0, 26) : '')
        : (/^\s*(?:of|for|about|on|called|known as)\s+([^.,;!?()]{1,44})/i.exec(s.post)?.[1] ??
          (/[一-龥]$/.test(s.pre) ? s.pre.slice(-10) : ''))
    )
      .toLowerCase()
      .trim()
    const specific = words(phrase),
      passage = words(s.pre.slice(-48) + ' ' + s.post.slice(0, 58))
    const scores = new Map<Row, number>()
    for (const w of new Set([...specific, ...passage])) {
      const refs = index.get(w)
      if (!refs || refs.length > Math.max(14, anchors.length * 0.2)) continue
      for (const t of refs) if (named || compatible(t)) scores.set(t, (scores.get(t) ?? 0) + weight(w) * (specific.has(w) ? 4 : 1))
    }
    const closest = (a: Row, b: Row) => Math.abs(a.id - s.id) - Math.abs(b.id - s.id)
    for (const t of [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)! || closest(a, b)).slice(0, 6)) local.add(t)
    if (s.query.length >= 2)
      for (const t of anchors
        .filter((t) => strength(s, t) >= 3)
        .sort(closest)
        .slice(0, 6))
        local.add(t)
    const pool = [...local].filter((t) => s !== t && !((s.prev && t.id > s.id) || (s.future && t.id < s.id)))
    if (!pool.length) continue
    const src = source(s, phrase),
      top = Math.max(...pool.map((t) => scores.get(t) ?? 0))
    const predictions = pool.map((t) => {
      const same = s.type === t.type,
        comp = compatible(t),
        dist = Math.abs(s.page - t.page),
        d = Math.abs(s.id - t.id)
      const follows = s.id < t.id,
        direction = s.future === follows,
        gap = between(anchors, s.id, t.id),
        skipped = between(typed, s.id, t.id)
      const bag = tokens.get(t)!,
        both = [...bag].filter((w) => specific.has(w)),
        overlap = [...bag].filter((w) => passage.has(w))
      const score = scores.get(t) ?? 0
      const prior = predict('pair', pair(s, t))[0]
      return {
        s,
        t,
        score: predict('winner', [
          ...src,
          false,
          t.heading,
          t.ordered,
          t.form === 'ordinal',
          t.form === 'tag',
          t.form === 'explicit',
          t.form === 'plain',
          t.bol,
          t.bold,
          t.size,
          t.x,
          t.y,
          !!t.num,
          t.type === 'example',
          t.type === 'exercise',
          t.type === 'definition',
          t.type === 'equation',
          group.has(t.type),
          same,
          comp,
          !dist,
          dist <= 1,
          dist,
          d,
          d <= 2,
          d === 1,
          follows,
          direction,
          gap,
          skipped,
          !gap,
          !skipped,
          comp && !skipped,
          comp && !skipped && direction,
          comp && !skipped && s.future,
          comp && !skipped && s.prev,
          comp && !gap && direction,
          comp && d <= 2,
          comp && !dist && !skipped,
          !dist && s.row === t.row,
          !dist && Math.abs(s.row - t.row) <= 3,
          strength(s, t),
          !!t.formal,
          both.length,
          sim(both),
          overlap.length,
          sim(overlap),
          both.length / Math.max(1, specific.size),
          overlap.length / Math.max(1, bag.size),
          !!both.length && comp,
          !!phrase && t.post.toLowerCase().includes(phrase),
          phrase.length >= 3 && t.title.includes(clean(phrase)),
          count(both, (w) => symbols.has(w)),
          count(overlap, (w) => symbols.has(w)),
          score,
          score > 0 && score === top,
          score / Math.max(1, top),
          pool.length,
          !!typed.length,
          ...t.role,
          prior,
        ])[0],
      }
    })
    const [best, alt] = predictions.sort(byScore)
    const none = predict('winner', [...src, true, ...Array<number>(62).fill(-1)])[0]
    const score = best.score * (1 - Math.max(none, alt?.score ?? 0))
    if (score >= (named ? 0.32 : 0.16) && (named ? strength(s, best.t) >= 2 : compatible(best.t))) out.push({ ...best, score })
  }
  return out
}

function affinity(s: Row, t: Row) {
  const name = s.query
  if (!name) return 0
  const text = clean(t.text + ' ' + t.pre.slice(-26) + ' ' + t.post.slice(0, 23))
  if (text.includes(name)) return 1
  const parts = [...new Set(Array.from({ length: name.length - 1 }, (_, i) => name.slice(i, i + 2)))]
  return count(parts, (w) => text.includes(w)) / Math.max(1, parts.length)
}

export function slides(rows: Row[]) {
  if (rows.length < 16) return
  const counters = groupBy(rows, (r) => /\b\d+\s*\/\s*(\d{2,4})\b/.exec(r.pre + ' ' + r.post)?.[1] ?? '')
  counters.delete('')
  if (
    Math.max(0, ...[...counters.values()].map((a) => a.length)) < Math.max(6, 0.08 * rows.length) ||
    count(rows, (x) => /^\d+$/.test(x.num)) < rows.length * 0.35
  )
    return
  const heads = rows.filter((t) =>
    t.form === 'tag'
      ? t.bol && ((t.eol && t.x > 0.32) || t.x > 0.85)
      : t.bold > 0.4 && (t.bol || t.size > 1.05 || t.x < 0.15) && ['explicit', 'plain', 'named', 'context'].includes(t.form)
  )
  const out: Guess[] = []
  for (const s of rows) {
    if (heads.includes(s) || excluded(s) || /^\s*\/\s*\d{2,4}\b/.test(s.post) || /\b\d+\s*\/\s*$/.test(s.pre)) continue
    const choices = heads.filter((t) =>
      s.num
        ? s.num === t.num && (s.type === t.type || s.type === 'unknown')
        : Math.abs(s.page - t.page) <= 5 || (s.type === t.type && Math.abs(s.id - t.id) < 30) || affinity(s, t) >= 0.4
    )
    const sims = choices.map((t) => affinity(s, t)),
      top = Math.max(...sims)
    const prev = choices.filter((t) => t.id < s.id),
      next = choices.filter((t) => t.id > s.id)
    const closest = [...choices].sort((a, b) => Math.abs(s.id - a.id) - Math.abs(s.id - b.id))[0]
    const candidates = choices.map((t, i) => {
      const dp = Math.abs(s.page - t.page),
        d = Math.abs(s.id - t.id),
        before = t.id < s.id
      const bag = terms(t.post.slice(0, 36) + ' ' + t.pre.slice(-24))
      const pre = s.pre.slice(-23),
        post = s.post.slice(0, 18)
      const score = predict('slides', [
        ...forms.map((f) => s.form === f),
        ...forms.map((f) => t.form === f),
        s.bol,
        s.eol,
        s.bold,
        s.size,
        s.x,
        s.r,
        s.y,
        t.bol,
        t.eol,
        t.bold,
        t.size,
        t.x,
        t.y,
        s.role[1],
        s.role[2],
        t.role[1],
        t.role[2],
        s.type === t.type,
        s.type === 'equation',
        !!s.num,
        s.future,
        s.prev,
        s.multi,
        before,
        dp,
        !dp,
        dp < 2,
        d,
        d === 1,
        t === closest,
        t === prev.at(-1),
        t === next[0],
        Math.log1p(choices.length),
        Math.min(5, prev.length),
        Math.min(5, next.length),
        count(prev, (r) => r.id > t.id),
        count(next, (r) => r.id < t.id),
        s.future === !before,
        sims[i],
        sims[i] === top,
        strength(s, t),
        common(s.words, bag) / Math.sqrt(Math.max(1, bag.size * s.words.size)),
        /[按据由以用从将见和对与在于及是]\s*$/.test(pre),
        /[×+−=]\s*$/.test(pre),
        /[a-zα-ω]$/i.test(pre),
        /证明|证毕/.test(pre),
        /方程|排列|等式|公式/.test(pre),
        /^\s*[.,，。:]/.test(post),
        /^\s*(?:可|知|有|中|式|与|和|得|即|及|的)/.test(post),
        /上一|上一屏|上述|下面|下述|刚才|上面|此|本/.test(s.text),
        s.prefix.length,
        s.suffix.length,
        !!t.formal,
        t.type === 'equation',
        t.type === 'theorem',
        s.wrapped,
        t.x > 0.5 && t.bol && t.eol,
        s.bol && s.x < 0.12 && !s.eol,
      ])[0]
      return { s, t, score }
    })
    const [best, second] = candidates.sort(byScore)
    if (best && best.score >= 0.55 && best.score - (second?.score ?? 0) >= 0.1) out.push(best)
  }
  return out
}

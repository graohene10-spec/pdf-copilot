import { count, cue, distance, dots, dotted, groupBy, near, orderScore, pair, strength, typeOnly, type Row } from './features.ts'
import { predict, type Features } from './trees.ts'

export type Guess = { s: Row; t: Row; score: number }
export const byScore = (a: Guess, b: Guess) => b.score - a.score || b.t.id - a.t.id

export function excluded(s: Row) {
  if (s.form === 'plain' || s.form === 'ordinal' || s.ordered || (s.multi && s.form === 'context')) return true
  if (
    dotted.test(s.prefix) ||
    dotted.test(s.suffix) ||
    /\b(?:other book|other text|textbook|of \[|in \[)|书上|另一本|课本上|教材上|原书/i.test(s.pre.slice(-32))
  )
    return true
  if (s.form === 'named') return s.bold > 0.45 || (s.bol && (s.size > 1.08 || (s.eol && (s.y < 0.14 || s.y > 0.9))))
  if (s.form === 'bare')
    return /^\s*[章节卷]/.test(s.post) || /(?:\b(?:section|chapter|part|volume|activity|unit|page|sec\.|pp?\.)|§)\s*$/i.test(s.pre)
  if (s.form === 'tag' && /^\d+$/.test(s.num)) {
    if (/(?<![a-z])[fghpq]$/i.test(s.prefix) && !/^\s*(?:式|成立|的两|左边|右边|代入|可得|得到|说明|中[的令]|不再)/.test(s.post))
      return true
    if (
      /轮换|輪換|置换|置換|循环记号|permutations?|\bcycles?\b|\(\s*\d{2,}\s*\)\s*(?:[=·∘*]\s*)?\(\s*\d{2,}\s*\)/i.test(
        s.pre.slice(-68) + s.text + s.post.slice(0, 38)
      )
    )
      return true
  }
  return s.form === 'explicit' && /^ex\d/i.test(s.text)
}

function verify(s: Row, candidates: Row[], bucket: Row[]) {
  const q = s.text,
    pre = s.pre,
    after = s.post,
    hit = cue.test(pre.slice(-38))
  const matches = candidates.map((t) => strength(s, t))
  const nr = count(candidates, (t) => s.type === t.type || s.type === 'unknown')
  const rivals = candidates.map((t, k) => {
    const same = s.type === t.type,
      compatible = same || s.type === 'unknown',
      exact = !!s.num && s.num === t.num
    const confidence = t.ordered ? Math.max(0.98, t.role[1]) : t.role[1]
    const sim = matches[k],
      ties = count(matches, (n) => n === sim)
    const direct = (s.future && t.id > s.id) || (s.prev && t.id < s.id)
    const dp = Math.abs(s.page - t.page),
      di = Math.abs(s.id - t.id)
    const raw = pair(s, t)
    const prior = predict('pair', raw)[0],
      order = orderScore(s, t, bucket)
    const base = prior ** 0.62 * s.role[2] ** 0.32 * confidence ** 0.06
    const value = Math.max(base, order)
    const features: Features = [
      s.role[1],
      s.role[2],
      confidence,
      t.role[2],
      t.ordered,
      t.form === 'ordinal',
      exact,
      compatible,
      nr === 1,
      candidates.length,
      t.heading,
      s.heading,
      sim,
      ties,
      sim >= 3 && ties === 1,
      sim >= 2 && hit,
      hit,
      direct,
      direct && (same || s.type === 'remark'),
      distance(s, t),
      s.page === 1,
      t.page === 1,
      s.bol,
      s.eol,
      s.size,
      s.bold,
      t.size,
      t.bold,
      s.form === 'explicit',
      s.form === 'list',
      s.form === 'bare',
      s.form === 'tag',
      s.form === 'context',
      s.form === 'named',
      dots(s.num),
      /[一-龥]/.test(q),
      s.type === 'definition',
      s.type === 'exercise',
      s.type === 'equation',
      /^(?:this|these|上|此|该|这|本)/i.test(q),
      /^(?:(?:the )?(?:following|preceding|previous|above|next)|[上下前后])/i.test(q),
      /\b(?:first|same|second|our|last|that|those)\b/i.test(q),
      typeOnly.test(q),
      /\b(?:results?|statements?|facts?|claims?|equations?)\b/i.test(q),
      /\b(?:exercises?|problems?|examples?)\b/i.test(q),
      /s$/i.test(q),
      /^\s+of\b/i.test(after),
      /^\s*(?:that|is|are|in)\s/i.test(after),
      /^\s*[.:，。]/.test(after),
      /\(\s*$/.test(pre),
      /\b(?:proof|prove)\b|证明/i.test(pre),
      /\b(?:a|an|find a|give a|some|any)\s+$/i.test(pre),
      /(?:\b(?:by|apply|via|from|using|use|see|consider|since|prove)|[用从见由据按])\s*(?:the\s*)?$/i.test(pre),
      s.prefix.trim().length,
      s.suffix.trim().length,
      t.prefix.trim().length,
      !!s.num && compatible && nr === 1 && confidence > 0.85,
      exact && hit && compatible,
      !!s.query,
      t.form === 'named',
      t.form === 'explicit',
      t.form === 'plain',
      t.form === 'tag',
      t.type === 'exercise',
      t.type === 'definition',
      t.type === 'equation',
      !!t.formal,
      t.bol,
      dp < 2,
      di,
      di === 1,
      /\b(?:previous|above|earlier|following|next|preceding)\b|上|下|前|后/i.test(q),
      t.bol && t.bold > 0.4,
      /\bn(?:o|ot)\b|\bany\b|\beach\b/i.test(pre.slice(-48)),
      t.ordered,
      false,
      exact && t.ordered,
      t.ordered && s.bold > 0.5,
      sim >= 3 && !s.bold && /[一-龥]/.test(q),
      sim >= 3 && same,
      sim >= 3 && di < 5,
      s.form === 'named' && sim >= 3 && !/\b(?:a|an|any|each)\s+$/i.test(pre.slice(-16)),
      !!s.query && sim >= 3 && ties === 1 && (hit || /^prove\b/i.test(q)),
      same && t.bol && direct && dp <= 1,
      s.form === 'context' && direct && (same || s.type === 'remark') && t.ordered,
      prior,
      order,
      base,
      value,
    ]
    return { t, value, features, raw }
  })
  rivals.sort((a, b) => b.value - a.value || b.t.id - a.t.id)
  return rivals
    .map(({ t, value, features, raw }, rank) => {
      const alt = rivals[rank ? 0 : 1]?.value ?? 0
      const score = predict('verify', [...features, value - alt, alt, rank, ...raw])[0]
      return { s, t, score }
    })
    .sort(byScore)
}

export function rank(rows: Row[]) {
  const targets = rows.filter((t) => t.possible)
  const grouped = groupBy(targets, (t) => t.num),
    buckets = groupBy(rows, (t) => t.stem)
  const typed = groupBy(targets, (t) => t.type),
    heads = rows.filter((t) => t.heading)
  const names = targets.filter((t) => t.label || t.formal || t.form === 'explicit')
  const out: Guess[] = []
  for (const s of rows) {
    if (excluded(s)) continue
    const possible = new Set<Row>()
    if (s.num) {
      for (const n of new Set([s.num, s.stem])) {
        const group = grouped.get(n) ?? []
        for (const t of group.length > 50 ? near(group, s.id, 18) : group) possible.add(t)
      }
    } else {
      for (const t of near(heads, s.id, 4)) possible.add(t)
      for (const t of near(typed.get(s.type) ?? [], s.id, 3)) possible.add(t)
      if (s.query) for (const t of names) if (strength(s, t) >= 2) possible.add(t)
    }
    const candidates = [...possible].filter((t) => {
      if (t === s || ((s.form === 'explicit' || s.form === 'list') && t.type !== s.type && t.type !== 'unknown')) return false
      if (!s.num && t.form === 'ordinal' && s.type !== 'exercise') return false
      if (!s.num && t.page === s.page && s.row === t.row && s.pre.endsWith('(') && t.id < s.id) return false
      if (s.form === 'context') {
        if ((s.future && t.id < s.id) || (s.prev && t.id > s.id) || Math.abs(t.page - s.page) > 3) return false
        if (s.type !== t.type && s.type !== 'remark' && s.type !== 'equation') return false
      }
      return s.form !== 'named' || strength(s, t) > 0
    })
    const [best, second] = verify(s, candidates, buckets.get(s.stem) ?? [])
    if (!best || best.score - (second?.score ?? 0) < 0.1) continue
    const cut =
      s.form === 'named' ? (strength(s, best.t) >= 3 && best.t.form !== 'named' ? 0.22 : 0.55) : s.form === 'context' ? 0.4 : 0.45
    if (best.score >= cut) out.push(best)
  }
  return out
}

export function scanRank(rows: Row[]) {
  const numbered = groupBy(
    rows.filter((r) => r.num),
    (r) => r.num.replaceAll('.', '')
  )
  const maybe = (t: Row) => t.bol || t.bold > 0.45 || (t.form === 'tag' && t.eol) || t.role[1] > 0.35
  const targets = rows.filter((t) => maybe(t) && t.form !== 'list' && t.form !== 'context')
  const names = targets.filter((t) => ['explicit', 'plain', 'named'].includes(t.form))
  const out: Guess[] = []
  for (const s of rows) {
    if (excluded(s)) continue
    let options: Row[]
    if (s.num) {
      const all = numbered.get(s.num.replaceAll('.', ''))!
      options = (all.length > 120 ? near(all, s.id, 28, 28) : all).filter(maybe)
    } else if (s.form === 'context') {
      options = near(targets, s.id, 7, 7).filter(
        (t) => Math.abs(s.page - t.page) < 5 && !((s.future && t.id < s.id) || (s.prev && t.id > s.id))
      )
    } else options = names.filter((t) => strength(s, t) >= 2)
    options = options.filter((t) => s !== t).sort((a, b) => Math.abs(s.id - a.id) - Math.abs(s.id - b.id))
    if (s.form === 'named') options = options.slice(0, 12)
    const top = Math.max(...options.map((t) => t.role[1]))
    const total = (x: Row) => count(options, (t) => t.type === x.type && t.num === x.num)
    const guesses: Guess[] = []
    for (const [k, t] of options.entries()) {
      if (t.page === s.page && t.row === s.row) continue
      if (s.num && s.num !== t.num && (s.num.replaceAll('.', '').length < 3 || s.type !== t.type)) continue
      const raw = pair(s, t)
      const score = predict('scan', [
        ...s.role,
        ...t.role,
        top - t.role[1],
        k,
        options.length,
        total(t),
        total(s),
        s.x,
        t.x,
        s.y,
        t.y,
        s.size,
        t.size,
        s.eol,
        t.eol,
        dots(s.num),
        dots(t.num),
        s.num.length,
        s.form === 'explicit',
        t.form === 'explicit',
        s.form === 'list',
        s.form === 'tag',
        t.form === 'tag',
        s.form === 'bare',
        t.form === 'bare',
        s.form === 'ordinal',
        s.type === 'theorem',
        t.type === 'theorem',
        s.type === 'definition',
        t.type === 'definition',
        s.type === 'equation',
        t.type === 'equation',
        s.type === 'exercise',
        s.type === 'figure',
        s.scan,
        s.prefix.trim().length,
        t.prefix.trim().length,
        s.suffix.trim().length,
        t.suffix.trim().length,
        /[一-龥]/.test(s.text),
        cue.test(s.pre.slice(-50)),
        cue.test(t.pre.slice(-35)),
        /[由用依在据照按参见知如从于得对及将和]\s*$/.test(s.pre.slice(-16)),
        /^\s*([可知得推中即与的有]|and|is|implies|gives|we|that|[。，,.])/i.test(s.post),
        /^\s*([设若假已令如考对取给]|if\b|let\b|suppose|\()/i.test(t.post),
        strength(s, t),
        /[一-龥]/.test(t.post.slice(0, 36)),
        dotted.test(t.prefix),
        dotted.test(t.suffix),
        ...raw,
        predict('pair', raw)[0],
      ])[0]
      guesses.push({ s, t, score })
    }
    const [best, next] = guesses.sort(byScore)
    if (best) {
      const score = best.score * (1 - (next?.score ?? 0))
      if (score >= 0.55) out.push({ ...best, score })
    }
  }
  return out
}

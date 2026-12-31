// 公式号既可以是超链接，也可以是落点。先看整本书的编号列，再比较同号候选。
import { count, dots, groupBy, near, type Row } from './features.ts'
import { byScore, excluded, type Guess } from './rank.ts'
import { predict, type Features } from './trees.ts'

const intro =
  /(?:由|从|用|将|按|据|由式|利用|代入|根据|见|含|得|如|与|及|在|于|和|令|是|对|为|而|使|则|\b(?:by|from|in|into|of|using|use|see|on|to|and|since|for|as|equations?|eqs?\.?|with|relations?|system|formula|condition|identity|inequality|the|satisfy|that|hence|gives?|gives us|substitute))\s*$/i
const after =
  /^\s*(?:式|左[端方]|右[端方]|得|给出|可知|说明|中的|成立|的两|可得|推[出知]|与|及|和|不再|中|是|为|得出|implies\b|gives?\b|yields?\b|and\b|holds?\b|follows?\b|is\b|in\b|we\b|be\b)/i
const math = /[=＝<>≡≤≥≠∈∑∫±→⇒≈∝∞+*/^]/
const words = /[a-zA-Z]{3,}|[一-龥]{2,}/
const unit =
  /\b(?:system|relations?|matrix|identit\w+|form|series|condition|expressions?|equations?|equ?\.|eqs?\.?|formula|equalit\w+|inequalit\w+|theorem|part|methods?|coefficients?|integrals?|means of|satisfy)\s*$/i
const chinese = /^\s*(?:式|成立|的两|左边|右边|代入|可得|得到|说明|中[的令]|不再)/

function describe(row: Row) {
  const { id, x, r, bol, eol, num, form, kind } = row
  const tag = form === 'tag',
    explicit = form === 'explicit'
  const left = row.prefix.trim(),
    right = row.suffix.trim(),
    before = row.pre.trim(),
    next = row.post.trim()
  const inner = form === 'bare' && /[《〈【{〔\[(]$/.test(left) && /^[)】〕\]〉》}]/.test(right)
  const side = tag || inner ? (r > 0.7 && (eol || inner || right.length < 3) ? 1 : x < 0.27 && (bol || inner) ? -1 : 0) : 0
  const lead = intro.test(row.pre.slice(-35)),
    tail = after.test(row.post.slice(0, 24))
  const eq = math.test(left.slice(-27) + right.slice(0, 27))
  const seq = /\)\s*(?:[，,、;；.]|和|与|及|and|or)?$/i.test(before) || /^(?:[，,、;；.]|和|与|及|and|or)?\s*\(\s*\d/i.test(next)
  const word = words.test(before.slice(-20) + next.slice(0, 20))
  const last = num.split('.').at(-1)!,
    z = /^\d{1,5}$/.test(last) ? Number(last) : -1
  const features: Features = [
    tag,
    inner,
    explicit,
    form === 'bare',
    kind === 'equation',
    kind === 'exercise',
    kind === 'example',
    x,
    r,
    row.y,
    row.size,
    bol,
    eol,
    side,
    left.length,
    right.length,
    lead,
    tail,
    eq,
    seq,
    word,
    math.test(before.slice(-12)),
    math.test(next.slice(0, 12)),
    words.test(left.slice(-18)),
    words.test(right.slice(0, 18)),
    /[一-龥]/.test(before.slice(-18) + next.slice(0, 18)),
    /^[.。，,、;；:：]/.test(next),
    /^式/.test(next),
    /[a-zA-Z0-9]$/.test(row.prefix),
    /^(?:[a-zA-Z]\s*[=+]|[=><+*/^])/.test(next),
    /\d[.、)]\s*$/.test(before),
  ]
  return {
    row,
    id,
    tag,
    inner,
    explicit,
    side,
    lead,
    tail,
    eq,
    seq,
    word,
    z,
    features,
    prefix: num.slice(0, num.length - last.length),
    col: Math.round((side === 1 ? r : x) * 50),
    strong: false,
    support: 0,
    density: 0,
  }
}
type Tag = ReturnType<typeof describe>

function columns(tags: Tag[]) {
  const cols = groupBy(
    tags.filter((a) => a.side),
    (a) => a.side + '/' + a.col
  )
  const peaks = [1, 1]
  for (const group of cols.values()) {
    const side = Number(group[0].side > 0)
    peaks[side] = Math.max(peaks[side], group.length)
  }
  const seq = groupBy(
    tags.filter((a) => a.side),
    (a) => [a.prefix, a.z, a.side].join('/')
  )
  for (const a of tags) {
    const n = a.side ? Math.max(...[-1, 0, 1].map((d) => cols.get(a.side + '/' + (a.col + d))?.length ?? 0)) : 0
    a.density = n / peaks[Number(a.side > 0)]
    a.strong = !!a.side && (a.inner || (a.row.bol && a.row.eol) || (n >= 3 && a.density > 0.14) || a.eq)
    const gaps = [-1, 1, -2, 2].map((d) => {
      const choices = seq.get([a.prefix, a.z + d, a.side].join('/')) ?? []
      const t = near(choices, a.id, 1, 1).find((t) => (d < 0 ? t.id < a.id : t.id > a.id))
      return t && a.z > 0 ? Math.abs(a.row.page - t.row.page) : 999
    })
    a.support = count(gaps, (v) => v <= 3)
    a.features.push(n, a.density, a.strong, ...gaps, a.support)
  }
}

function recover(a: Tag, ranked: Guess[], local: Tag[]) {
  const { row: s } = a
  const best = ranked[0],
    score = best.score * (1 - (ranked[1]?.score ?? 0))
  if (score >= 0.55) return { ...best, score }
  if ((s.bol && s.eol) || (a.side && a.eq && !a.tail)) return
  const post = chinese.test(s.post),
    lead = unit.test(s.pre.slice(-32))
  const chain = /\(\d+\)(?:[,，、及和与]\(\d+\)){1,6}式/.test((s.pre.slice(-28) + s.text + s.post.slice(0, 28)).replace(/\s/g, ''))
  if (!(a.lead || post || lead || chain || a.tail || (a.seq && a.word))) return
  const valid = local.filter(
    (b) =>
      b !== a &&
      (b.row.page !== s.page || b.row.row !== s.row) &&
      b.side &&
      !(b.side === 1 && b.lead && b.tail) &&
      (b.side !== -1 || b.row.eol || b.eq || b.row.x < 0.12 || b.inner) &&
      (b.inner || !chinese.test(b.row.suffix))
  )
  const target = valid.filter((b) => b.id < a.id).at(-1) ?? valid[0]
  if (!target) return
  const t = target.row,
    distance = Math.abs(s.page - t.page)
  const other = Math.min(999, ...valid.filter((b) => b !== target).map((b) => Math.abs(s.page - b.row.page)))
  if (other <= distance || (t.id > s.id && (distance || dots(s.num) < 2 || !target.inner))) return
  if (
    s.num.includes('.') &&
    (post || a.lead) &&
    target.side === 1 &&
    (distance <= 6 || (post && distance <= 16)) &&
    (target.inner || (t === best.t && best.score >= 0.08)) &&
    other >= distance + 3
  )
    return { s, t, score: 0.77 }
  if (!/^\d+$/.test(s.num)) return
  if (post && target.side === 1 && (s.num.length >= 2 || distance <= 3) && t === best.t && distance <= 20 && other >= distance + 3)
    return { s, t, score: 0.75 }
  if (s.num.length <= 2 && target.side === -1 && distance <= 3) {
    if (chain && target.eq && distance <= 1 && (a.seq || post)) return { s, t, score: 0.8 }
    if (t.x < 0.125 && t === best.t && other >= distance + 2 && best.score >= 0.035 && (lead || a.lead || (a.tail && !s.bol)))
      return { s, t, score: 0.69 }
  }
}

export function brackets(rows: Row[]) {
  const tags = rows.filter((x) => x.num && ['tag', 'bare', 'explicit'].includes(x.form)).map(describe)
  columns(tags)
  const index = groupBy(tags, (a) => a.row.num)
  const labels = groupBy(
    tags.filter((a) => a.side || (a.explicit && a.row.bol) || (a.tag && (a.row.bol || a.row.eol))),
    (a) => a.row.num
  )
  const out: Guess[] = []
  for (const a of tags) {
    const s = a.row,
      n = s.num
    if (!a.tag || excluded(s)) continue
    const section = labels.get(n) ?? [],
      others = index.get(n)!
    const local = near(section, s.id, 10, 10)
    const gap = (b: Tag) => Math.abs(s.page - b.row.page)
    const options = [...new Set([...local, ...near(others, s.id, 4)])]
      .filter((b) => a !== b)
      .sort((b, c) => gap(b) - gap(c) || Math.abs(s.id - b.id) - Math.abs(s.id - c.id) || b.id - c.id)
    const strong = options.filter((b) => b.strong),
      prev = strong.find((b) => b.id < s.id)
    const nearest = strong.length ? gap(strong[0]) : 999,
      competitor = strong.length > 1 ? gap(strong[1]) : 999
    const ranked: Guess[] = []
    for (const [order, b] of options.entries()) {
      const t = b.row,
        dist = gap(b),
        dg = s.id - t.id
      if (!dist && s.row === t.row) continue
      const first = b === strong[0]
      const certain =
        first &&
        b === prev &&
        !a.side &&
        (a.lead || a.tail) &&
        !!b.side &&
        b.support >= 1 &&
        b.density >= 0.2 &&
        (dist <= 4 || ((n.includes('.') || a.z >= 10) && dist <= 28)) &&
        competitor >= Math.max(4, dist * 2 + 1) &&
        !(s.bol && s.eol) &&
        !(s.bol && !a.tail && !a.seq)
      const score = predict('brackets', [
        ...a.features,
        ...b.features,
        n.length,
        dots(n),
        a.z,
        order,
        others.length,
        section.length,
        strong.length,
        first,
        b === prev,
        dg > 0,
        dg,
        Math.abs(dg),
        dist,
        !dist,
        s.page - t.page,
        nearest,
        competitor,
        dist - nearest,
        Math.abs(s.x - t.x),
        Math.abs(s.r - t.r),
        a.side === b.side,
        !!a.side && !!b.side,
        b.support - a.support,
        b.density - a.density,
        certain,
      ])[0]
      ranked.push({ s, t, score })
    }
    if (!ranked.length) continue
    const hit = recover(a, ranked.sort(byScore), local)
    if (hit) out.push(hit)
  }
  return out
}

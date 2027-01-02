import { cue, groupBy, near, pair, strength, type Row } from './features.ts'
import { excluded, byScore, type Guess } from './rank.ts'
import type { RefLink } from '../references.ts'
import { canonical, kindOf, keyword, type Candidate } from './extract.ts'
import { clauseGuesses } from './clauses.ts'
import { predict, type Features } from './trees.ts'

// 每本书单独统计标题和编号列，允许同一编号既是定理号也是式号。
const code = /^\s*[A-Z0-9]{4}\s+$/
const display = (a: Row) => a.form === 'tag' && (a.bol || a.eol) && (a.r > 0.64 || a.x < 0.29)
const lead = (a: Row) => a.bol || a.bold > 0.4 || a.ordered || code.test(a.prefix)
const head = (a: Row) => lead(a) || display(a) || a.heading || (a.form === 'explicit' && a.eol)
const bookKey = (x: Row) => [x.type, x.form, Math.round((x.eol ? x.r : x.x) * 28), x.bol, x.eol].join('/')
const visual = (x: Row) => [x.page, x.row].join('/')
const intro =
  /(?:[据见按用由将从依如合与及和由证知于式得对取]|[、,(]|\b(?:refer to|apply|compare|as|recall|from|use|under|cf\.|see|and|or|in|substitute|by|result|as in|using|combining|given|with))\s*(?:the\s+)?$/i
const formula = /[≥≤+=∑≠∈∫→∞≡×>≦∂⇒%]/
const title =
  /^\s*[:.。．]?\s*(?:[设若为任记令取对假给]|if\b|let\b|then\b|suppose\b|given\b|for\b|every\b|we say|a\s|there\b|\()/i
const suffix = /^\s*(?:[式得可推知即中和及与的，由于。、,)]|is\b|and\b|we\b|implies\b|gives\b|holds\b|yields\b|in\b)/i
const external =
  /(?:\b(?:in|from|of|see)\s*\[[^\]]{1,30}\].{0,18}|(?:文献|参考书|教材)\s*\[.{1,20}\].{0,12}|\[[^\]]{1,20}\s*[,;，]\s*)$/i
function chapterOf(s: Row) {
  const marker =
    /(?:第\s*([零一二三四五六七八九十百\d]+)\s*章(?:的|中)?|(?:chapter|kapitel|chapitre)\s*([IVXL]+|\d+)[,\s]+)\s*$/i
      .exec(s.prefix)
      ?.slice(1)
      .find(Boolean) ?? /^\s*(?:of|in|du|aus)\s+(?:chapter|kapitel|chapitre)\s+([IVXL]+|\d+)\b/i.exec(s.suffix)?.[1]
  return marker ? canonical(marker) : undefined
}
function allowed(s: Row) {
  if (excluded(s) || s.form === 'ordinal' || s.form === 'plain' || s.ordered || (s.multi && s.form === 'context')) return false
  if (
    external.test(s.pre.slice(-58)) ||
    /^\s*(?:(?:in|of|from|see|cf\.)\s*)?\[[^\]]{1,28}\]/i.test(s.post) ||
    code.test(s.prefix)
  )
    return false
  if (s.form === 'context') return s.type !== 'remark' && s.prev !== s.future && !/s\s*(?:above|below)?$/i.test(s.text)
  if (s.form === 'named') return s.name.length >= 2
  if (s.form === 'bare' && (!s.num.includes('.') || /^\s*[%°]/.test(s.suffix))) return false
  if (s.form === 'tag' && /(?:\b[a-zA-Z]|sin|cos|log|exp|lim|Pr|P|f|g|h)$/i.test(s.prefix) && !intro.test(s.prefix)) return false
  return !!s.num
}
function compatible(s: Row, t: Row) {
  if (s === t || (s.page === t.page && s.row === t.row) || t.form === 'list' || t.form === 'context') return false
  if (s.form === 'context')
    return (
      Math.abs(t.page - s.page) <= 1 && s.type === t.type && ((s.future && t.id > s.id) || (s.prev && t.id < s.id)) && lead(t)
    )
  if (s.form === 'named') return strength(s, t) >= 2
  if (!s.num || !t.num) return false
  if (
    t.num !== s.num &&
    !(s.stem === t.num && s.stem.includes('.')) &&
    !(
      s.scan &&
      t.num.replaceAll('.', '') === s.num.replaceAll('.', '') &&
      s.num.replaceAll('.', '').length >= 3 &&
      (s.type === t.type || t.type === 'unknown')
    )
  )
    return false
  if (s.form === 'tag' && t.type !== 'equation' && t.type !== 'unknown') return s.num.includes('.') && lead(t)
  if (s.form === 'explicit' || s.form === 'list') {
    if (s.type !== t.type && !(t.type === 'unknown' && lead(t))) return false
  }
  if (t.type === 'unknown' && s.type === 'unknown') return false
  return true
}
function shape(x: Row, freq: number): Features {
  const a = x.prefix.trim(),
    b = x.suffix.trim()
  return [
    ...x.role,
    x.bol,
    x.eol,
    x.x,
    x.r,
    x.y,
    x.size,
    x.bold,
    x.scan,
    x.wrapped,
    !!x.extended,
    x.form === 'tag',
    x.form === 'list',
    x.form === 'explicit',
    x.form === 'bare',
    x.form === 'ordinal',
    x.form === 'context',
    x.form === 'named',
    x.type === 'exercise',
    x.type === 'equation',
    x.type === 'theorem',
    x.type === 'figure',
    x.type === 'definition',
    x.type === 'unknown',
    x.num.length,
    x.num.split('.').length,
    /^\d+$/.test(x.num),
    /[a-z]/i.test(x.num),
    x.ordered,
    x.heading,
    x.possible,
    code.test(x.prefix),
    display(x),
    lead(x),
    a.length,
    b.length,
    intro.test(x.prefix),
    intro.test(x.pre.slice(-35)),
    cue.test(x.pre.slice(-40)),
    title.test(x.post),
    suffix.test(x.post),
    formula.test(a.slice(-24) + b.slice(0, 20)),
    /[一-龥]/.test(x.text),
    /[一-龥]/.test(x.pre + x.post),
    /\)\s*(?:、|[,.，]|至|及|和|与|and|or)?$/i.test(x.pre.trimEnd()),
    /^\s*(?:、|[,.，]|至|和|及|与|and|or)?\s*\(\s*\d/i.test(x.post),
    /^\s*[.。:：]/.test(x.post),
    /[(（]$/.test(a),
    /^[),.、，；。]/.test(b),
    /^\s*[(（]/.test(x.post),
    freq,
  ]
}
export type Option = { s: Row; t: Row; section: string; features: Features }
export function* options(rows: Row[], use: (s: Row) => boolean = () => true) {
  const index = groupBy(
    rows.filter((t) => t.num),
    (t) => t.num.replaceAll('.', '')
  )
  const headings = rows.filter(head)
  const names = headings.filter((t) => t.form === 'explicit' || t.form === 'plain' || t.form === 'named')
  const styles = groupBy(rows, bookKey)
  const occupied = groupBy(rows, visual)
  const shapes = rows.map((a) => shape(a, styles.get(bookKey(a))!.length))
  let chapter = ''
  const sections = rows.map((a) => (chapter = a.chapter || chapter))
  const sameRow = (a: Row) => occupied.get(visual(a))!.length
  for (const s of rows) {
    if (!use(s) || !allowed(s)) continue
    let pool: Row[]
    if (s.num) {
      pool = near(index.get(s.num.replaceAll('.', '')) ?? [], s.id, 22, 23)
      if (s.stem !== s.num && s.stem.includes('.')) pool.push(...near(index.get(s.stem.replaceAll('.', '')) ?? [], s.id, 4))
    } else if (s.form === 'context') pool = near(headings, s.id, 6, 6)
    else if (s.form === 'named') pool = names
    else continue
    const choices = pool
      .filter((t) => compatible(s, t))
      .sort((a, b) => Math.abs(a.id - s.id) - Math.abs(b.id - s.id))
      .slice(0, 22)
    if (!choices.length) continue
    const best = Math.max(...choices.map((t) => t.role[1]))
    const primary = choices.filter(head)
    const strict = primary.filter((t) => s.type === t.type)
    const prior = primary.find((t) => t.id < s.id)
    const closest = primary[0]
    const first = primary.at(-1)
    const explicitChapter = chapterOf(s)
    const wanted = explicitChapter || sections[s.id]
    const sameChapter = primary.filter((t) => wanted && sections[t.id] === wanted)
    const group: Option[] = []
    for (const [i, t] of choices.entries()) {
      const raw = pair(s, t)
      const features: Features = [
        ...shapes[s.id],
        ...shapes[t.id],
        s.type === t.type,
        s.num === t.num,
        !!s.num && s.num === t.num && s.type === t.type,
        !!s.num && s.num.includes('.'),
        s.form === t.form,
        t.page - s.page,
        Math.abs(t.page - s.page),
        s.page === t.page,
        t.id < s.id,
        Math.abs(s.id - t.id),
        sameRow(s),
        sameRow(t),
        Math.abs(s.x - t.x),
        Math.abs(s.r - t.r),
        choices.length,
        i,
        primary.length,
        strict.length,
        closest === t,
        prior === t,
        first === t,
        strict[0] === t,
        best - t.role[1],
        t.role[1] - s.role[1],
        strength(s, t),
        predict('pair', raw)[0],
        primary.length === 1 && t === closest,
        strict.length === 1 && strict[0] === t,
        closest ? Math.abs(t.page - s.page) - Math.abs(closest.page - s.page) : 0,
        Math.abs(s.page - t.page) <= 1,
        head(t),
        head(s),
        display(t) && !display(s),
        !!explicitChapter,
        !!wanted,
        !!sections[t.id],
        !!wanted && wanted === sections[t.id],
        sameChapter.length,
        sameChapter[0] === t,
        sameChapter.length === 1 && sameChapter[0] === t,
        /(?:第|[零一二三四五六七八九十百])/.test(s.text),
        /[IVXL]{2,}/.test(s.text),
        /^\s*[（(][a-hivx]{1,4}[)）]/i.test(s.suffix),
        /^[。、,，]/.test(s.suffix),
      ]
      group.push({ s, t, section: sections[t.id], features })
    }
    yield group
  }
}

// “4.15 定理”一类标题在同一本书反复出现时，可用来校验 OCR 丢失的分隔点。
function numberFirst(rows: Row[]) {
  const label = new RegExp('^\\s*[.、:]?\\s*(' + keyword + ')', 'i')
  const found = new Map<string, Row[]>()
  let count = 0
  for (const t of rows) {
    if (!t.bol || t.form !== 'bare' || !/^\d+(?:\.\d+){1,3}$/.test(t.num)) continue
    const m = label.exec(t.suffix)
    if (!m) continue
    const key = kindOf(m[1]) + '/' + t.num
    const list = found.get(key) ?? []
    list.push(t)
    found.set(key, list)
    count++
  }
  if (count < 3) return []
  const guesses = []
  for (const s of rows) {
    if (s.form !== 'explicit' || s.bol || s.extended || !allowed(s) || chapterOf(s) || !/^\d+(?:\.\d+){0,3}$/.test(s.num))
      continue
    const tail = /^(?:\s+|\s*[.$·«]\s*)(\d{1,3})(?!\d|\.\d)/.exec(s.suffix)
    const split = !s.num.includes('.') && tail && (intro.test(s.prefix) || cue.test(s.prefix))
    if (!split && !s.num.includes('.')) continue
    const num = split ? s.num + '.' + tail[1] : s.num
    const matches = found.get(s.kind + '/' + num)
    if (matches?.length !== 1) continue
    const t = matches[0]
    if (t.page > s.page || (t.page === s.page && t.row >= s.row) || (split && s.page - t.page > 12)) continue
    guesses.push({ s, t })
  }
  return guesses
}

// 旧引擎和新引擎之间按原文字项对齐，不能依赖加入补充候选后的行号。
export function recover(rows: Row[], existing: Map<number, RefLink[]>) {
  const linked = (s: Candidate) =>
    existing
      .get(s.page)
      ?.some((l) => l.segments.some((a) => s.segments.some((b) => a.item === b.item && a.start < b.end && a.end > b.start))) ??
    false
  const anchors = new Set<string>()
  const key = (x: { page: number; x: number; y: number }) => [x.page, x.x, x.y].join('/')
  for (const links of existing.values()) for (const l of links) anchors.add(key(l.target))
  const guesses: Guess[] = []
  for (const group of options(rows, (s) => !linked(s) && !anchors.has(key(s.at)))) {
    // 书中明示章号时，不能用本章同号条目补缺。只有实际看到该章的唯一同类标题才放宽阈值。
    const requested = chapterOf(group[0].s)
    const qualified = requested
      ? group.filter(
          ({ s, t, section }) =>
            section === requested &&
            t.type === s.type &&
            t.num === s.num &&
            t.form === 'explicit' &&
            lead(t) &&
            s.form === 'explicit' &&
            !s.bol
        )
      : group
    if (requested && qualified.length !== 1) continue
    if (requested) {
      const { s, t } = qualified[0]
      // 明示章号且该章恰有一处同类、同号、行首标题时，不让近处另一章的同号标题压低本条得分。
      if (t.bol && !t.wrapped && !suffix.test(t.suffix) && t.suffix.trim() && !title.test(s.suffix)) {
        guesses.push({ s, t, score: 1 })
        continue
      }
    }
    let best: Guess | undefined
    let second = 0
    for (const { s, t, features } of qualified) {
      const score = predict('recovery', features)[0]
      if (!best || score > best.score) {
        second = best?.score ?? 0
        best = { s, t, score }
      } else second = Math.max(second, score)
    }
    if (!best || best.score - second < 0.18) continue
    const { s, t, score } = best
    const caption = s.type === 'figure' && s.type === t.type && t.form === 'explicit' && Math.abs(t.page - s.page) <= 1
    const numbered =
      s.form === 'explicit' && s.num.includes('.') && s.type === t.type && lead(t) && t.form === 'explicit' && !s.bol
    if (score >= (requested ? 0.25 : caption ? 0.46 : numbered ? 0.6 : 0.8)) guesses.push(best)
  }
  for (const { s, t } of guesses.sort(byScore)) {
    if (linked(s) || linked(t) || anchors.has(key(s.at))) continue
    const kind = t.type === 'unknown' ? s.type : t.type
    if (kind === 'unknown') continue
    if (!existing.has(s.page)) existing.set(s.page, [])
    existing.get(s.page)!.push({ segments: s.segments, label: s.text, target: { ...t.at, label: t.text, kind, number: t.num } })
    anchors.add(key(t.at))
  }
  const available = (s: Candidate) => !linked(s) && !anchors.has(key(s.at))
  // The next line may start an unrelated permutation example.
  const blocked = new Set<Candidate>(
    rows.filter(
      (s) =>
        s.num &&
        (s.form === 'tag' || s.kind === 'equation') &&
        (excluded({ ...s, pre: s.prefix, post: s.suffix }) || external.test(s.pre.slice(-58)) || chapterOf(s))
    )
  )
  for (const { s, t } of [...numberFirst(rows), ...clauseGuesses(rows, (s) => available(s) && !blocked.has(s), linked)]) {
    if (!available(s) || linked(t) || s.kind === 'unknown') continue
    if (!existing.has(s.page)) existing.set(s.page, [])
    existing
      .get(s.page)!
      .push({ segments: s.segments, label: s.text, target: { ...t.at, label: t.text, kind: s.kind, number: t.num } })
    anchors.add(key(t.at))
  }
}

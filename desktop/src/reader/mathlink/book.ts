import type { RefKind, RefLink } from '../references.ts'
import { kindOf, keyword, type Candidate } from './extract.ts'
import { groupBy } from './features.ts'
import { scopes } from './structure.ts'
import { namedReferences } from './names.ts'
import { numberedReferences } from './numbering.ts'

type C = Candidate
export type Evidence = 'answer' | 'section' | 'ocr' | 'name' | 'number'
export type Offer = (e: Evidence, s: C, t: C, kind: RefKind, replace?: boolean, num?: string) => void
const intro = /(?:\b(?:from|using|of|by|in|and|apply|see|prove|with|the|to)|[据依按由将从在参见对用与或及如把和(])\s*$/i
const nextSection = /^(?:\s*(?:(?:,|and)\s*\d+)){0,3}\s*[,.:;]?\s*(?:of\s+|in\s+)?(?:§\s*|sec(?:tion)?\.?\s+)(\d+)(?!\d|\.\d)/i
const prevSection = /(?:§\s*|sec(?:tion)?\.?\s+)(\d+)\s*[,;:]?\s*(?:中的?|的)?$|第\s*(\d+)\s*节(?:中的?|的)?\s*$/i
const external =
  /(?:\[[^\]]{1,20}\].{0,14}|\[[^\]]{1,16}[,，]\s*|文献|参考书|本书以外|教材|textbook|other book|chapter\s+\w+\s*,?|第\s*[一二三四五六七八九十\d]+\s*章的?)\s*$/i
const bibliography = /^\s*,?\s*(?:(?:of\s+)?(?:§|section\b|sec\.)\s*\d+(?:\.\d+)*\s*,?\s*)?(?:in|of|from)\s*\[[^\]]{1,28}\]/i
const answer = /(?:\bans(?:wer)?s?\s*[.:]|(?:解答|答案|答)\s*[:.])/i
const loc = (x: { page: number; x: number; y: number }) => [x.page, x.x, x.y].join('/')
const ordered = new RegExp('^\\s*[.、:]?\\s*(' + keyword + ')', 'i')
const unique = <T>(xs: T[]) => (xs.length === 1 ? xs[0] : undefined)
const numeric = /^\d{1,3}(?:\.\d{1,3}){1,3}$/
const numbered = (t: C) =>
  t.form === 'explicit' &&
  t.bol &&
  t.kind !== 'unknown' &&
  !nextSection.test(t.post) &&
  !t.wrapped &&
  !/^\s*(?:的|中|可知|给出|说明|告诉|所|is\b|implies\b|of\b|and\b)/i.test(t.suffix)
const display = (t: C) => t.form === 'tag' && t.kind === 'equation' && t.eol && t.r > 0.63
const right = (t: C) =>
  display(t) || (t.form === 'bare' && t.x > 0.6 && /[【《({〔]\s*$/.test(t.prefix) && /^\s*[)】》}\]]\s*$/.test(t.suffix))
function adjacent(t: C, rows: C[], delta: number) {
  const n = t.num.split('.')
  n[n.length - 1] = String(Number(n.at(-1)) + delta)
  return rows.some(
    (a) =>
      a.num === n.join('.') && (a.page - t.page) * delta >= 0 && Math.abs(a.page - t.page) <= 2 && Math.abs(t.r - a.r) < 0.065
  )
}

function bySection(items: C[], scope: ReturnType<typeof scopes>, offer: Offer) {
  const heads = items.filter(
    (t) =>
      (numbered(t) || (t.wrapped && t.bol && t.kind === 'exercise' && scope(t).exercise)) &&
      t.kind !== 'equation' &&
      /^\d{1,3}$/.test(t.num) &&
      scope(t).section
  )
  const index = groupBy(heads, (t) => t.kind + '/' + t.num)
  const displays = items.filter((t) => display(t) && /^\d{1,3}$/.test(t.num) && scope(t).section)
  const plain = groupBy(displays, (t) => t.num)
  const sections = groupBy(displays, (t) => scope(t).group + '/' + scope(t).section)
  const full = groupBy(items.filter(display), (t) => t.num)
  for (const s of items) {
    if (s.form === 'explicit' && s.kind !== 'unknown' && /^\d{1,3}$/.test(s.num)) {
      const pre = prevSection.exec(s.prefix)
      const section = nextSection.exec(s.post)?.[1] ?? pre?.[1] ?? pre?.[2]
      const pool = index.get(s.kind + '/' + s.num) ?? []
      if (section) {
        const targets = pool.filter((t) => t !== s && scope(t).section === section)
        const t = unique(targets) ?? unique(targets.filter((x) => scope(x).group === scope(s).group))
        if (t) offer('section', s, t, s.kind, true)
      } else if (
        !s.bol &&
        scope(s).section &&
        pool.length > 1 &&
        (intro.test(s.prefix) || /^(?:\s*(?:,|and)\s*\d+)*\s+of (?:this|the present) section\b/i.test(s.suffix)) &&
        /^(?:theorem|lemma|corollary|proposition|definition|example)$/.test(s.kind)
      ) {
        const t = unique(pool.filter((t) => scope(t).group === scope(s).group && scope(t).section === scope(s).section))
        if (t && t.page <= s.page && s.page - t.page <= 5) offer('section', s, t, s.kind, true)
      }
    }
    // In a section with local display numbers the first part of (2.4) can indicate §2.
    if ((s.form !== 'tag' && s.kind !== 'equation') || !scope(s).section || display(s) || !/^\d+\.\d+$/.test(s.num)) continue
    const [part, n] = s.num.split('.')
    if (+part >= Number(scope(s).section) || !+part || !+n) continue
    const here = scope(s).group
    if (full.get(s.num)?.some((t) => scope(t).group === here)) continue
    const candidates = (plain.get(n) ?? []).filter((t) => scope(t).group === here && t.page <= s.page && s.page - t.page <= 40)
    const near = sections.get(here + '/' + part) ?? []
    const t = unique(candidates.filter((x) => scope(x).section === part && (adjacent(x, near, 1) || adjacent(x, near, -1))))
    if (!t || !candidates.some((x) => scope(x).section !== part)) continue
    offer('section', s, t, 'equation', true)
  }
}

function exercises(items: C[], scope: ReturnType<typeof scopes>, offer: Offer) {
  const headings = items.filter(
    (t) => t.kind === 'exercise' && t.bol && !scope(t).answers && (numbered(t) || t.form === 'ordinal')
  )
  const index = groupBy(headings, (t) => t.num)
  const byPage = groupBy(
    items.filter((t) => t.form === 'tag'),
    (t) => String(t.page)
  )
  for (const s of items) {
    if (s.form === 'tag' && (s.kind === 'exercise' || s.num === '6') && answer.test(s.prefix)) {
      const t = (byPage.get(String(s.page)) ?? [])
        .filter((t) => t.num === s.num && t.bol && t.row < s.row && s.row - t.row <= 10)
        .at(-1)
      if (t) offer('answer', s, t, 'exercise')
      continue
    }
    if (s.kind !== 'exercise' || !['explicit', 'ordinal', 'list'].includes(s.form) || !s.num) continue
    const ctx = scope(s)
    const possible = (index.get(s.num) ?? []).filter((t) => t !== s)
    if (ctx.answers) {
      if (!s.bol && s.form !== 'explicit') continue
      const earlier = possible.filter((t) => t.page < s.page || (t.page === s.page && t.row < s.row))
      const t = unique(earlier.filter((x) => ctx.chapter && scope(x).chapter === ctx.chapter)) ?? unique(earlier)
      if (t && (s.num.includes('.') || t.form === 'explicit' || scope(t).exercise)) offer('answer', s, t, 'exercise', true)
    } else if (
      !s.bol &&
      s.form === 'explicit' &&
      (intro.test(s.prefix) || (/^(?:习题|练习)/.test(s.text) && /^\s*\)/.test(s.suffix)))
    ) {
      if (numeric.test(s.num)) {
        const t = unique(possible.filter((x) => x.form === 'explicit'))
        if (t && s.num.split('.').length === 3) offer('answer', s, t, 'exercise')
      } else if (/^\d{1,3}$/.test(s.num)) {
        const t = unique(possible.filter((x) => Math.abs(s.page - x.page) <= 16 && scope(x).group === ctx.group))
        if (!t || t.form !== 'ordinal') continue
        const nearby = [-2, -1, 1, 2].some((delta) =>
          index.get(String(+s.num + delta))?.some((v) => v.form === 'ordinal' && Math.abs(v.page - t.page) <= 2)
        )
        if (nearby && (scope(t).exercise || +s.num >= 10)) offer('answer', s, t, 'exercise')
      }
    }
  }
}

function damagedNumber(t: C) {
  if (t.form !== 'explicit' || !/^\d{1,3}(?:\.\d{1,3})?$/.test(t.num)) return
  const m = /^(?:\s*[$,«•·.\-]{1,3}\s*|\s+)([0-9SIlO]{1,3}(?:\s*[.·\-]\s*[0-9SIlO]{1,3})?)(?![a-zA-Z0-9]|\.\d)/.exec(t.suffix)
  if (!m) return
  const n =
    t.num + '.' + m[1].replace(/\s+/g, '').replace(/[·-]/g, '.').replace(/S/g, '5').replace(/[Il]/g, '1').replace(/O/g, '0')
  if (n.split('.').length === 2 && !/[«·-]/.test(m[0])) return
  return n
}

// Correct a display only with two independent witnesses. Never match by edit distance alone.
function displayRepairs(items: C[], equations: C[], offer: Offer) {
  const mentions = groupBy(
    items.filter((s) => s.form === 'tag' && s.kind === 'equation' && !right(s)),
    (s) => String(s.page)
  )
  const known = groupBy(equations, (t) => t.num)
  const perPage = groupBy(equations, (t) => String(t.page))
  for (const t of equations) {
    const local = mentions.get(String(t.page)) ?? []
    if (/^\d{2,}[sS]$/.test(t.num)) {
      const n = t.num.slice(0, -1) + '5'
      const near = [-1, 0, 1].flatMap((i) => perPage.get(String(t.page + i)) ?? [])
      if (!known.has(n) && adjacent({ ...t, num: n }, near, 1) && adjacent({ ...t, num: n }, near, -1)) {
        for (const s of local) if (s.num === n) offer('ocr', s, t, 'equation', false, n)
      }
    }
    if (!/^\d{3,5}$/.test(t.num) || !t.eol || !t.prefix.trim()) continue
    const byDotted = groupBy(
      local.filter((s) => /^\d{1,2}\.\d{1,3}$/.test(s.num)),
      (s) => s.num
    )
    const possible = [...byDotted].filter(([num, refs]) => {
      if (refs.length < 2 || known.has(num)) return false
      const compact = num.replace('.', '')
      if (!local.some((x) => x.num === compact) || known.has(compact)) return false
      return (
        compact.length === t.num.length &&
        compact[0] === t.num[0] &&
        compact.at(-1) === t.num.at(-1) &&
        [...compact].filter((c, i) => c !== t.num[i]).length === 1
      )
    })
    const agreed = unique(possible)
    if (!agreed) continue
    const [n, refs] = agreed
    const digits = n.replace('.', '')
    if (
      perPage
        .get(String(t.page))!
        .filter(
          (v) => /^\d+$/.test(v.num) && v.num.length === digits.length && v.num[0] === digits[0] && v.num.at(-1) === digits.at(-1)
        ).length !== 1
    )
      continue
    for (const s of [...refs, ...local.filter((x) => x.num === digits)]) offer('ocr', s, t, 'equation', false, n)
  }
}

function repairs(items: C[], scope: ReturnType<typeof scopes>, offer: Offer) {
  const heads = items.filter(numbered)
  const exact = groupBy(heads, (t) => t.kind + '/' + t.num)
  const broken = new Map<string, C[]>()
  for (const t of heads) {
    const n = damagedNumber(t)
    if (!n) continue
    const key = t.kind + '/' + n
    broken.set(key, [...(broken.get(key) ?? []), t])
  }
  // A visibly corrupted last digit group sandwiched between 7.1.14 and 7.1.16.
  const orderedHeads = heads.filter((t) => t.num.includes('.'))
  for (const [i, t] of orderedHeads.entries()) {
    const [prev, next] = [orderedHeads[i - 1], orderedHeads[i + 1]]
    if (!prev || !next || prev.kind !== t.kind || next.kind !== t.kind || next.page - prev.page > 2 || !/[a-z]/i.test(t.num))
      continue
    const parts = prev.num.split('.'),
      n = Number(parts.pop()),
      prefix = parts.join('.') + '.'
    if (!t.num.startsWith(prefix) || next.num !== prefix + (n + 2)) continue
    const key = t.kind + '/' + prefix + (n + 1)
    broken.set(key, [...(broken.get(key) ?? []), t])
  }
  const equations = items.filter(right)
  displayRepairs(items, equations, offer)
  const byNumber = groupBy(equations, (t) => t.num)
  const byPage = groupBy(equations, (t) => String(t.page))
  const first = groupBy(
    items.filter((t) => t.form === 'bare' && t.bol && numeric.test(t.num) && ordered.test(t.suffix)),
    (t) => t.num
  )
  const mentions = groupBy(
    items.filter((s) => s.form === 'explicit' && !s.bol),
    (s) => [s.page, s.kind, s.num].join('/')
  )
  for (const s of items) {
    if (s.form === 'explicit' && !s.bol && s.kind !== 'unknown' && numeric.test(s.num)) {
      const key = s.kind + '/' + s.num
      const t = unique(broken.get(key) ?? [])
      const formal = unique(first.get(s.num) ?? [])
      if (formal && kindOf(ordered.exec(formal.suffix)![1]) === s.kind && formal.page <= s.page && intro.test(s.prefix)) {
        offer('ocr', s, formal, s.kind)
      }
      if (!formal && !exact.has(key) && /\.\d{3}$/.test(s.num)) {
        // A spurious trailing digit must be contradicted both by a nearby heading
        // and by an independent reference to that same heading on the source page.
        const stem = s.num.slice(0, -1)
        const v = unique(first.get(stem) ?? [])
        if (
          v &&
          s.page >= v.page &&
          s.page - v.page <= 3 &&
          kindOf(ordered.exec(v.suffix)![1]) === s.kind &&
          mentions.has([s.page, s.kind, stem].join('/'))
        )
          offer('ocr', s, v, s.kind)
      }
      if (t && !exact.get(key)?.some((x) => !scope(x).answers) && !formal && !scope(t).answers)
        offer('ocr', s, t, s.kind, true, s.num)
      const parts = s.num.split('.')
      if (parts.length === 3 && parts[0].length === 2 && !exact.has(key)) {
        const clean = s.num.slice(1)
        const v = unique(exact.get(s.kind + '/' + clean) ?? [])
        if (
          v &&
          v.page <= s.page &&
          s.page - v.page <= 1 &&
          intro.test(s.prefix) &&
          heads.some(
            (q) => q !== v && q.num.startsWith(clean.split('.').slice(0, 2).join('.') + '.') && Math.abs(q.page - s.page) <= 2
          )
        )
          offer('ocr', s, v, s.kind)
      }
    }
    if (s.form !== 'tag' || s.kind !== 'equation' || !numeric.test(s.num) || right(s)) continue
    const all = byNumber.get(s.num) ?? []
    const t = unique(all.filter((t) => scope(t).group === scope(s).group)) ?? unique(all)
    if (!t || s.page < t.page || s.page - t.page > 30) continue
    if (s.supplemental || t.form === 'bare')
      offer('ocr', s, t, 'equation', t.form === 'bare' && s.num.split('.').length >= 3 && t.page === s.page)
    else if (s.num.split('.').length >= 3 && /^\s*式/.test(s.post)) {
      const near = [-1, 0, 1].flatMap((i) => byPage.get(String(t.page + i)) ?? [])
      if (adjacent(t, near, -1) || adjacent(t, near, 1)) offer('ocr', s, t, 'equation', true)
    }
  }
}

export function refine(all: C[], links: Map<number, RefLink[]>, observe?: (e: Evidence, s: C, t: C, replaced: boolean) => void) {
  const items = all.filter((a) => !a.extended && !a.notation)
  const scope = scopes(all)
  const anchors = new Map<string, number>()
  function count(t: RefLink['target'], delta: number) {
    const k = loc(t)
    anchors.set(k, (anchors.get(k) ?? 0) + delta)
  }
  const overlap = (s: C) =>
    links
      .get(s.page)
      ?.find((l) => l.segments.some((a) => s.segments.some((b) => a.item === b.item && a.start < b.end && b.start < a.end)))
  // Reject a bibliographic qualifier even if an earlier model found a local namesake.
  for (const s of items)
    if (s.form === 'explicit' && bibliography.test(s.post)) {
      const old = overlap(s)
      if (old && old.label === s.text) {
        const page = links.get(s.page)!
        page.splice(page.indexOf(old), 1)
        if (!page.length) links.delete(s.page)
      }
    }
  for (const ls of links.values()) for (const l of ls) count(l.target, 1)
  const pending: Parameters<Offer>[] = []
  const propose: Offer = (...args) => {
    pending.push(args)
  }
  const offer: Offer = (e, s, t, kind, replace = false, num = t.num) => {
    const before = s.bol && e === 'answer' ? s.prefix : s.pre.slice(-65)
    // Polynomial rings such as Z[x] before an exercise are not bibliographic citations.
    const context = e === 'number' ? before.replace(/\b[A-Z]\[[a-z](?:,\s*[a-z])*\]/g, '') : before
    if (
      s === t ||
      external.test(context) ||
      bibliography.test(s.post) ||
      /^\s*(?:of|in|from)\s+(?:chapter\b|book\b)/i.test(s.suffix) ||
      anchors.get(loc(s.at))
    )
      return
    const old = overlap(s)
    if (old && (!replace || loc(old.target) === loc(t.at) || JSON.stringify(old.segments) !== JSON.stringify(s.segments))) return
    const outgoing = overlap(t)
    if (outgoing) {
      // A display inside a sequence or a section-qualified heading may have been mistaken for a mention.
      if (
        !replace ||
        outgoing === old ||
        !((e === 'ocr' && (display(t) || !!damagedNumber(t))) || (e === 'section' && numbered(t) && /^\s*\./.test(t.suffix)))
      )
        return
      const page = links.get(t.page)!
      page.splice(page.indexOf(outgoing), 1)
      count(outgoing.target, -1)
    }
    const target = { ...t.at, label: t.text, kind, number: num }
    if (old) {
      count(old.target, -1)
      old.target = target
    } else {
      if (!links.has(s.page)) links.set(s.page, [])
      links.get(s.page)!.push({ segments: s.segments, label: s.text, target })
    }
    count(target, 1)
    observe?.(e, s, t, !!old)
  }
  bySection(items, scope, propose)
  exercises(items, scope, propose)
  repairs(items, scope, propose)
  namedReferences(items, propose)
  numberedReferences(all, scope, propose)
  // Correct existing destinations first, so a former target can itself become a source.
  const existing = pending.filter(([, s]) => overlap(s))
  for (const guess of existing) offer(...guess)
  for (const guess of pending) if (!overlap(guess[1])) offer(...guess)
}

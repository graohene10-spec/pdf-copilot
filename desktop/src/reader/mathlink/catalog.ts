import { kindOf, keyword, type Candidate as C } from './extract.ts'
import { locator, type Locator } from './locator.ts'
import type { RefLink } from '../references.ts'
import { spanKey, type Overrides } from './spans.ts'

type Place = { chapter: string; section: string; series: number; answers: boolean; broken?: boolean }
type Target = { t: C; place: Place }
const unitKey = (c: string, s: string) => c + '/' + s
const precedes = (a: C, b: C) => a.page < b.page || (a.page === b.page && a.row < b.row)
const dottedNeighbour = (s: string, d: number) => s.replace(/\d+$/, n => String(+n + d))
const seriesKey = (x: C) => [x.kind, x.notation ?? '', x.num].join(':')
const typed = new RegExp('^\\s*[.:、]?\\s*(' + keyword + ')(?:\\s|[.:、]|$)', 'i')
const mention = /(?:[由从据见用在按和把及对与或如将证]|参阅|根据|利用|应用|注意到|代入|结合|\b(?:by|from|as|using|in|of|see|use|apply|with|and|or|to|recall|compare|per|example|equations?|eqs?\.?))\s*$/i
const continues = /^\s*(?:[,，、。;；)]|的|中|可得|知|得到|给出|说明|成立|表明|可知|推出|是|有|得证|已证|将证明|与|及|和|对于|适用|is\b|implies\b|and\b|of\b|in\b|gives\b|shows\b|we\b|holds\b|yields\b)/i
const types = new Set(['theorem', 'lemma', 'proposition', 'corollary', 'definition', 'example', 'exercise', 'property', 'equation', 'remark', 'figure', 'table', 'algorithm'])
const figure = (s: C) => s.kind === 'figure' || s.kind === 'table'
const romanProblem = (t: C) => t.kind === 'exercise' && /^(?:problem|exercise|ex\.)\s+[IVXL]+$/i.test(t.text)
const heading = (t: C) => (t.bol || romanProblem(t) && /^\s*\d+[.-]\s*$/.test(t.prefix)) &&
  !t.wrapped && !continues.test(t.suffix) &&
  !/^\s*(?:[.·]{3}|…|的|相关|相同|的证明|(?:are|enables?|can|was|will|were|has|have|follows?)\b|[（(](?:见|applied\b|with\b|[a-z]\)\s*\())/i.test(t.suffix)
const qualified = (x: Locator) => !!(x.chapter || x.section)
const exact = <T>(rows: T[]) => rows.length === 1 ? rows[0] : undefined
const keyAt = (a: { page: number; x: number; y: number }) => [a.page, a.x, a.y].join('/')

function add<T>(map: Map<string, T[]>, key: string, value: T) {
  const rows = map.get(key)
  if (rows) rows.push(value)
  else map.set(key, [value])
}

// Partition by reading order, not by page ranges. Heading-only pages are
// carried by the extractor; repeated running headers leave the scope intact.
function partition(items: C[]) {
  const events = items.flatMap(t => (t.markers ?? []).map(m => ({ ...m, page: t.page })))
  const contents = new Set(events.filter(e => e.kind === 'contents' && e.row >= 0).map(e => e.page))
  const groupHeadings = new Map<number, number>()
  for (const e of events) if (e.kind === 'exercises' && e.row >= 0)
    groupHeadings.set(e.page, (groupHeadings.get(e.page) ?? 0) + 1)
  for (const [page, count] of groupHeadings) if (count >= 4) contents.add(page)
  // A contents listing can contain both chapter titles and "Answers 291".
  // Neither may change the active chapter or move the body into the answer key.
  const numberedLines = new Map<number, number>()
  for (const s of items) if (s.bol && /\D\s+\d{1,4}\s*$/.test(s.suffix))
    numberedLines.set(s.page, (numberedLines.get(s.page) ?? 0) + 1)
  for (const [page, count] of numberedLines) if (count >= 6) contents.add(page)
  const marks = events.filter(e => !contents.has(e.page))
  // Printed page numbers can corroborate a broken section heading. Vote by
  // distinct physical page so a running title cannot outvote the entire book.
  const offsets = new Map<number, Set<number>>()
  for (const e of marks) if (e.kind === 'folio' && e.row >= 0) {
    const delta = e.page - +e.value
    if (!offsets.has(delta)) offsets.set(delta, new Set())
    offsets.get(delta)!.add(e.page)
  }
  const [first, next] = [...offsets.entries()].sort((a, b) => b[1].size - a[1].size)
  const offset = first && first[1].size >= Math.max(5, 3 * (next?.[1].size ?? 0)) ? first[0] : undefined
  // Historical books often use bare paragraph headings ("138. We have...")
  // and cite them as "Art. 138". Check both the citation and the sequence.
  const cited = new Set<string>()
  const articles = new Set<string>()
  const numbered = new Map<string, C[]>()
  for (const t of items) {
    if (contents.has(t.page)) continue
    if (t.form === 'ordinal' && !t.looseOrdinal && +t.num >= 10) add(numbered, t.num, t)
    const match = /(?:§|\b(?:Art\.|Section)\s+)\s*(\d{2,3})(?![\d.]?\d)/i.exec(t.prefix + ' ' + t.suffix)
    if (match) {
      cited.add(match[1])
      if (/^Art\./i.test(match[0])) articles.add(match[1])
    }
  }
  const articleHeading = (v: C) => /^\s*[A-Z][a-z]+ [^.=?!]{2,54}\.\s+[A-Z]/.test(v.suffix) &&
    !/^\s*(?:Find|Show|Prove|If|Let|Given|Use|Determine|From)\b/.test(v.suffix)
  for (const value of cited) {
    const choices = numbered.get(value) ?? []
    // An article can share its number with many exercises. Prefer a lone
    // heading followed by prose, corroborated below by a neighbouring article.
    const t = exact(choices) ?? (articles.has(value) && exact(choices.filter(articleHeading)))
    if (!t) continue
    const consecutive = [-1, 1].some(delta => numbered.get(String(+value + delta))?.some(v =>
      Math.abs(v.page - t.page) <= 8 && (delta > 0 ? precedes(t, v) : precedes(v, t)) &&
      (t.page !== v.page || Math.abs(t.row - v.row) > 4)))
    if (!consecutive) continue
    marks.push({ page: t.page, row: t.row, value, kind: 'unit' })
    if (articles.has(value) && articleHeading(t)) {
      const after = exact((numbered.get(String(+value + 1)) ?? []).filter(v =>
        precedes(t, v) && v.page - t.page <= 8 && articleHeading(v)))
      if (after) marks.push({ page: after.page, row: after.row, value: after.num, kind: 'unit' })
    }
  }
  marks.sort((a, b) => a.page - b.page || a.row - b.row)
  const divisions = marks.filter(m => m.kind === 'division' || m.kind === 'uncertain')
  for (const [i, e] of divisions.entries()) {
    if (e.kind === 'uncertain' && divisions[i-1]?.kind === 'division' && divisions[i+1]?.kind === 'division' &&
        +divisions[i-1].value + 1 === +e.value && +divisions[i+1].value - 1 === +e.value) e.kind = 'division'
  }
  const chapters: string[] = [], parts = new Map<string, string[]>()
  const places = new Map<C, Place>()
  const enhanced = marks.some(e => e.kind === 'unit' || e.kind === 'division')
  const explicitUnits = new Set(marks.filter(e => e.kind === 'unit').map(e => e.value))
  const decimals = new Set(marks.filter(e => e.kind === 'decimal').map(e => e.value))
  const titles = new Set(marks.filter(e => e.kind === 'title').map(e => e.value))
  let place: Place = { chapter: '', section: '', series: 0, answers: false }
  let at = 0, series = 0
  for (const s of items) {
    while (at < marks.length && (marks[at].page < s.page || (marks[at].page === s.page && marks[at].row <= s.row))) {
      const { kind, value } = marks[at++]
      if (kind === 'answers' || kind === 'solutions' || kind === 'end') {
        place = { chapter: '', section: '', series: 0, answers: kind !== 'end' }
      } else if (kind === 'answerBreak' && place.answers) {
        place = { ...place, chapter: value === 'chapter' ? '' : place.chapter, section: '', series: 0, broken: true }
      } else if (kind === 'division' || (!enhanced && kind === 'chapter')) {
        if (place.chapter === value) continue
        place = { ...place, chapter: value, section: '', series: 0, broken: false }
        if (!place.answers && !chapters.includes(value)) chapters.push(value)
      } else if (kind === 'exercises' || kind === 'series') {
        place = { ...place, series: ++series }
      } else {
        const implicit = kind === 'title' ? titles : kind === 'decimal' ? decimals : undefined
        if (implicit) {
          if (place.answers) continue
          if (!implicit.has(dottedNeighbour(value, 1)) && !implicit.has(dottedNeighbour(value, -1))) continue
          if (kind === 'title' && (place.series || +place.section >= 10) &&
              +value < 10 && !explicitUnits.has(value) && +value !== +place.section + 1)
            continue
        } else if (kind !== 'unit' && (enhanced || kind !== 'section')) continue
        if (place.section === value) continue
        // A repeated "§11" in a running head can be read as "§ii" (II).
        // Do not rewind into an earlier numbered section of this chapter.
        if (kind === 'unit' && place.chapter && +value < +place.section &&
            parts.get(place.chapter)?.includes(value)) continue
        place = { ...place, section: value, series: 0, broken: false }
        const list = parts.get(place.chapter)
        if (!place.answers && !list?.includes(value)) add(parts, place.chapter, value)
      }
    }
    places.set(s, place)
  }
  const exerciseChapters = new Set<string>()
  for (const p of places.values()) if (!p.answers && p.series) exerciseChapters.add(p.chapter)
  return { places, chapters, parts, contents, offset, exerciseChapters }
}

type Regions = ReturnType<typeof partition>
const relative = (value: string) => ['-', '+', '='].includes(value)
function resolvePart(value: string, local: string, list: string[]) {
  if (!relative(value)) return value
  if (value === '=') return local || undefined
  const i = list.indexOf(local)
  return i < 0 ? undefined : list[i + (value === '+' ? 1 : -1)]
}

// One posting list per exact kind, notation and number. A distant target in
// another chapter must survive even if hundreds of closer numbers repeat.
class Entries {
  all: Target[] = []
  chapters = new Map<string, Target[]>()
  sections = new Map<string, Target[]>()
  units = new Map<string, Target[]>()
  series = new Map<string, Target[]>()

  insert(t: C, place: Place) {
    const entry = { t, place }
    this.all.push(entry)
    add(this.chapters, place.chapter, entry)
    if (place.section) {
      add(this.sections, unitKey(place.chapter, place.section), entry)
      add(this.units, place.section, entry)
    }
    if (place.series) add(this.series, String(place.series), entry)
  }

  query(r: Regions, p: Place, q: Locator, exercise: boolean) {
    const c = q.chapter ? resolvePart(q.chapter, p.chapter, r.chapters) : p.chapter
    if (c === undefined) return []
    if (q.page && r.offset !== undefined) {
      const page = q.page + r.offset
      const onPage = this.all.filter(v => v.t.page === page && (!q.chapter || v.place.chapter === c))
      if (onPage.length === 1 || !qualified(q)) return onPage
    }
    if (q.section) {
      const list = r.parts.get(c) ?? []
      let section = resolvePart(q.section, p.section, list)
      if (!section) return []
      if (c && !list.includes(section) && list.includes(c + '.' + section)) section = c + '.' + section
      const inside = this.sections.get(unitKey(c, section))
      if (!inside && list.includes(section)) {
        // e.g. a figure between problems 21.1 and 21.2 still belongs to §21.
        const children = this.chapters.get(c)?.filter(v => v.place.section.startsWith(section + '.'))
        if (children?.length) return children
      }
      if (inside || q.chapter || relative(q.section) || list.includes(section)) return inside ?? []
      // Some books number sections consecutively over the entire volume.
      return this.units.get(section) ?? []
    }
    if (q.chapter) return this.chapters.get(c) ?? []
    if (p.answers && exercise) {
      // An absent exercise in the answer key's section must not silently
      // resolve to the same number in another section or a numbered summary.
      const local = p.section ? this.sections.get(unitKey(c, p.section)) :
        (r.parts.get(c)?.length ? undefined : this.chapters.get(c))
      return (local ?? []).filter(v => !r.exerciseChapters.has(c) || v.place.series || v.t.form === 'explicit')
    }
    if (exercise && p.series) return this.series.get(String(p.series)) ?? []
    if (p.section) {
      const local = this.sections.get(unitKey(c, p.section))
      if (local) return local
    }
    return this.chapters.get(c) ?? []
  }
}

function display(t: C) {
  if (t.kind !== 'equation' || t.form !== 'tag' || t.wrapped || !t.eol) return false
  if (/(?:\)\s*[,，]\s*|\b(?:producing|representing|ordinate[s]? of|derived of)\s*)$/i.test(t.prefix)) return false
  if (mention.test(t.prefix) || /(?:\b[a-z]|sin|cos|log|exp|lim|ln)\s*$/i.test(t.prefix)) return false
  return t.r >= 0.63 || t.bol && t.x < 0.24
}

function ordinal(t: C, pool: Map<string, C[]>, regions: Regions) {
  const here = regions.places.get(t)!
  let count = 0
  for (const delta of [-2, -1, 1, 2]) {
    const near = pool.get(String(+t.num + delta))
    if (near?.some(v => regions.places.get(v) === here && (Math.abs(v.x - t.x) < 0.06 ||
        t.looseOrdinal && Math.abs(Math.abs(v.x - t.x) - 0.5) < 0.04) &&
        Math.abs(v.page - t.page) <= 2 && (delta > 0 ? precedes(t, v) : precedes(v, t)))) count++
  }
  return t.looseOrdinal ? count >= 2 || (count === 1 && !!here.series) : count > 0 || !!here.series
}

function catalogue(items: C[], regions: Regions) {
  const entries = new Map<string, Entries>(), heads = new Set<C>(), ordinals = new Map<string, C[]>()
  const requests = new Map<C, Locator>()
  let list: C[] = []
  for (const s of items) {
    if (regions.contents.has(s.page)) continue
    if (s.form === 'ordinal') add(ordinals, s.num, s)
    if (s.form === 'ordinal' && !s.looseOrdinal && regions.places.get(s)!.answers) requests.set(s, {})
    if (!s.num || !['explicit', 'list', 'tag'].includes(s.form)) continue
    const previous = list.at(-1)
    const q = locator(s)
    if (s.form === 'list' && previous?.kind === s.kind && s.page === previous.page && s.row <= previous.row + 1) {
      // "Theorems 2 and 3 of Chapter I" shares the qualifier in either direction.
      Object.assign(q, requests.get(previous))
      if (qualified(q) || q.external) for (const candidate of list) requests.set(candidate, q)
      list.push(s)
    } else list = s.form === 'explicit' ? [s] : []
    requests.set(s, q)
  }
  for (const t of items) {
    const place = regions.places.get(t)!
    if (!t.num || place.answers || t.wrapped || regions.contents.has(t.page)) continue
    let kind = t.kind
    if (t.form === 'ordinal') {
      if (!ordinal(t, ordinals, regions)) continue
    } else if (t.form === 'bare' && t.bol) {
      const label = typed.exec(t.suffix)
      if (!label) continue
      kind = kindOf(label[1])
    } else if (t.form === 'tag') {
      if (!display(t)) continue
    } else if (t.form !== 'explicit' || !heading(t) || kind === 'equation' || kind === 'unknown') continue
    const query = requests.get(t)
    if (query && (qualified(query) || query.external)) continue
    const key = seriesKey({ ...t, kind })
    let rows = entries.get(key)
    if (!rows) entries.set(key, rows = new Entries())
    rows.insert(t, place)
    heads.add(t)
  }
  // Globally numbered statements may have dozens of mentions at line starts.
  // Require independent repeated labels across chapters before treating a
  // dotted identifier as a number that resets in each chapter.
  const repeats = new Map<string, Set<string>>()
  for (const pool of entries.values()) {
    if (pool.chapters.size < 2) continue
    const id = pool.all[0].t.num
    if (!/^\d+\.\d+$/.test(id)) continue
    for (const chapter of pool.chapters.keys()) {
      if (!chapter) continue
      if (!repeats.has(chapter)) repeats.set(chapter, new Set())
      repeats.get(chapter)!.add(id)
    }
  }
  return { entries, heads, requests, repeats }
}

function citation(s: C) {
  if (!types.has(s.kind) || !s.num || s.looseOrdinal || s.form === 'bare') return false
  // Matrices and lists of roots following an exercise number often contain
  // identical neighbouring entries. They are not a list of distinct links.
  if (s.form === 'list' && /\b(\d+)\s*,\s*\1\b/.test(s.pre.slice(-22) + s.text + s.post.slice(0, 6))) return false
  if (s.wrapped && /\b(?:EXERCISES|PROBLEMS)\s+AND\s*$/i.test(s.prefix)) return false
  if (s.wrapped && s.row === 0 && /(?:EXERCISES|PROBLEMS)\s*\d/.test(s.text)) return false
  if (s.kind === 'exercise' && /^(?:习题|练习)/.test(s.text) && /^\s*[A-D]?\s*第\s*[\d一二三四五六七八九十]/.test(s.post)) return false
  if (s.kind === 'equation' && (s.num === '0' || /^第.{1,6}个/.test(s.text) ||
      /^式/.test(s.text) && /[形式样模]\s*$/.test(s.prefix))) return false
  if (s.kind === 'equation' && s.form === 'tag' &&
      (/(?:\b[a-z]|\d|sin|cos|log|exp|lim|ln)\s*$/i.test(s.prefix) ||
      /^\s*(?:[⇒→⇔=+*]|个|年|%|次)/.test(s.suffix))) return false
  return !/^\s*(?:[.·]{3}|…)/.test(s.suffix)
}

function localCue(s: C) {
  if (s.form === 'list') return true
  if (s.kind === 'equation' && s.form === 'tag') return mention.test(s.prefix)
  return !s.bol && (mention.test(s.prefix) || continues.test(s.suffix))
}

export function applyCatalogue(items: C[], links: Map<number, RefLink[]>) {
  const overrides: Overrides = new Map()
  const regions = partition(items)
  const { entries, heads, requests, repeats } = catalogue(items, regions)
  const positions = new Map(items.map(t => [keyAt(t.at), regions.places.get(t)!]))
  const anchors = new Set([...links.values()].flatMap(ls => ls.map(l => keyAt(l.target))))
  const replace = (s: C, old: RefLink | undefined, dest?: C, override = true) => {
    if (override) {
      if (!overrides.has(s.page)) overrides.set(s.page, new Set())
      overrides.get(s.page)!.add(spanKey(s.segments))
    }
    const page = links.get(s.page) ?? []
    if (dest && s.kind !== 'unknown') {
      const target = { ...dest.at, kind: s.kind, number: s.num, label: dest.text }
      if (old) old.target = target
      else page.push({ label: s.text, segments: s.segments, target })
      anchors.add(keyAt(target))
    } else if (old) page.splice(page.indexOf(old), 1)
    if (page.length) links.set(s.page, page)
    else links.delete(s.page)
  }
  // A repeated declaration can itself look like a reference to the previous
  // chapter. Remove that edge before using the declaration as a destination.
  for (const t of heads) {
    if (romanProblem(t) && /^\s*\d+[.-]\s*$/.test(t.prefix) && /^\s*\./.test(t.suffix)) {
      const old = links.get(t.page)?.find(l => spanKey(l.segments) === spanKey(t.segments))
      if (old && /^\d+[.)]/.test(old.target.label)) replace(t, old)
      continue
    }
    if (t.form !== 'explicit' || !/^\s*[.:、]?\s*(?:设|若|令|求|假设|已知|let\b|suppose\b|prove\b|find\b|if\b)/i.test(t.suffix))
      continue
    const pool = entries.get(seriesKey(t))!
    if (pool.chapters.size < 2 && pool.sections.size < 2) continue
    const old = links.get(t.page)?.find(l => spanKey(l.segments) === spanKey(t.segments))
    if (old && pool.all.some(v => v.t !== t && keyAt(v.t.at) === keyAt(old.target))) replace(t, old)
  }
  for (const [s, q] of requests) {
    if (heads.has(s) || !citation(s)) continue
    const p = regions.places.get(s)!
    if (p.broken && s.form === 'ordinal') {
      const old = links.get(s.page)?.find(l => spanKey(l.segments) === spanKey(s.segments))
      replace(s, old)
      continue
    }
    if (p.answers && (s.kind !== 'exercise' ||
        !qualified(q) && ((!p.chapter && (regions.chapters.length || !p.section)) ||
        !p.section && regions.parts.get(p.chapter)?.length))) continue
    const pool = entries.get(seriesKey(s))
    const explicit = qualified(q)
    const strong = explicit || p.answers || (!!q.page && regions.offset !== undefined)
    if (s.kind === 'exercise' && /\[[^\]]+\bfor\s+[A-Z][a-z]+,\s*(?:Art\.|§)\s*\d+,\s*$/i.test(s.pre)) continue
    if (!strong && !q.external && (!pool || !(p.chapter || p.section || p.series) || !localCue(s))) continue
    const old = links.get(s.page)?.find(l => l.segments.some(a => s.segments.some(b =>
      a.item === b.item && a.start < b.end && b.start < a.end)))
    if (old && spanKey(old.segments) !== spanKey(s.segments)) continue
    if (p.answers && old && !explicit && (!p.section || s.num.includes('.'))) continue
    if (!strong && s.kind === 'equation' && /^第[一二三四五六七八九十]+式$/.test(s.text)) continue
    if (q.external) {
      if (explicit) replace(s, old)
      continue
    }
    let matches = pool?.query(regions, p, q, s.kind === 'exercise') ?? []
    if (romanProblem(s)) {
      // Some authors switch between Exercise VI and Exercise 6. A typed
      // heading can support this switch, a bare "6." cannot.
      const roman = matches.filter(v => romanProblem(v.t))
      matches = roman.length ? roman : matches.filter(v => v.t.form === 'explicit')
    }
    // A later exercise set may have lost its heading in OCR. "9. From
    // the answer to Ex. 1" can still identify an earlier problem on this page.
    if (!strong && p.series && s.kind === 'exercise' && matches.length > 1 &&
        +(/^\s*(\d+)[.、]/.exec(s.prefix)?.[1] ?? 0) > +s.num) {
      const earlier = matches.filter(({ t }) => precedes(t, s))
      if (earlier.length === 1 && earlier[0].t.page === s.page &&
          earlier[0].t.form === 'ordinal' && !earlier[0].t.looseOrdinal) matches = earlier
    }
    const target = exact(matches)?.t
    if (strong && !target) {
      if (!explicit && p.answers && old && p.section) {
        const prior = positions.get(keyAt(old.target))
        if (prior && (prior.chapter !== p.chapter || prior.section !== p.section)) replace(s, old)
      }
      if (!explicit || q.section && relative(q.section) && !matches.length) continue
      if (!q.chapter && s.kind === 'equation' && !matches.length && old &&
          Math.abs(s.page - old.target.page) <= 1 && /\bArt\.\s*\d+/i.test(s.suffix)) continue
      if (!q.chapter && q.section && !relative(q.section) && !regions.parts.get(p.chapter)?.includes(q.section) &&
          !pool?.units.has(q.section) && !pool?.sections.size) continue
      const known = q.chapter ? regions.chapters.length : q.section && regions.parts.size
      if (known && (pool?.all.length || old) && !s.num.includes('.')) replace(s, old)
      continue
    }
    if (!target || target.page === s.page && target.row === s.row || anchors.has(keyAt(s.at))) continue
    // A section number alone cannot justify changing (1) to (I).
    if (s.kind === 'equation' && /^[IVXL]+$/.test(target.text.replace(/[()\s]/g, '')) && /\d/.test(s.text)) continue
    if (!strong) {
      if (figure(s) || !precedes(target, s)) continue
      if (old && /^Ex\.\s*\d/i.test(s.text) && /^Example\b/i.test(old.target.label)) continue
      if (s.kind === 'exercise' && /^Ex\.\s*[IVXL]+$/i.test(s.text) && /^\.\s*\d/.test(s.post)) continue
      const duplicate = pool!.all.length > 1
      if (duplicate && s.num.includes('.') &&
          (s.num.split('.').length !== 2 || pool!.chapters.size < 2 || (repeats.get(p.chapter)?.size ?? 0) < 3))
        continue
      if (!duplicate && !(s.num.includes('.') && target.form !== 'ordinal')) continue
      if (!duplicate && (old || s.page - target.page > 40)) continue
      if (old && keyAt(old.target) !== keyAt(target.at)) {
        const prior = positions.get(keyAt(old.target))
        if (!prior || prior.chapter === p.chapter && prior.section === p.section &&
            (s.kind !== 'exercise' || prior.series === p.series)) continue
        if (s.num.includes('.') && s.kind !== 'equation') continue
      }
      if (!s.num.includes('.') && s.page - target.page > 8) continue
      if (s.kind === 'equation' && !s.num.includes('.') && !p.section &&
          !(p.chapter && pool!.chapters.size > 1 && target.r >= 0.63)) continue
      if (matches[0].place.section !== p.section && duplicate) continue
    }
    if (links.get(target.page)?.some(l => spanKey(l.segments) === spanKey(target.segments))) continue
    replace(s, old, target, strong || pool!.all.length > 1)
  }
  return overrides
}

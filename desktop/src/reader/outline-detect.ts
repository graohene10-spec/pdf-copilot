import { layout, type PageText } from './references.ts'

export type DetectedHeading = { title: string; page: number; y: number; depth: number }
type Arranged = ReturnType<typeof layout>
type Printed = ReturnType<typeof parts> & { title: string; label: string; indent: number; aligned: boolean
  bracket?: boolean; chapter?: boolean; split?: boolean; sequence?: boolean; separate?: Printed[] }
type Anchor = { page: number; y: number; number: string; margin: string; order: number; styled: boolean }
type Candidate = DetectedHeading & Anchor & { key: string; style: string }

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '')
function contents(s: string, i: number) {
  const text = s.replace(/\s/g, '').replace(/^[·•][ivxlcdm\d]+[·•]|[·•][ivxlcdm\d]+[·•]$/ig, '')
  return /^(?:contents|tableofcontents|目[录錄])[.：:]?$/i.test(text) || i < 3 &&
    /^[\p{Script=Han}\d]{1,3}册目[录錄][.：:]?$/u.test(text)
}
const preview = /^(?:[\p{Script=Han}\d]{1,3}册)?目[录錄]预告$/u
const matter = (s: string) => /^(?:(?:[上下中]册)?(?:前言|序言)|preface|index(?: of .+)?|epilogue|bibliography)$/i.test(s) || preview.test(s)
const prefix = /^(?:([第笫]\s*([\d零〇一二三四五六七八九十百]+)\s*([章节]))|(?:(chapter|section|part|appendix)\s+|(§|S(?=[A-Z]\.\d))\s*)?([IVXLCDM]+(?:\.i?\d+)+|(?:\d+|[A-Z])(?:\.\d+)*|[IVXLCDM]+)[.:]?(?=\s|$|[\u3400-\u9fff]))\s*/i
function parts(title: string) {
  const m = prefix.exec(title)
  if (!m) return { name: title, number: '', depth: 0, explicit: false }
  const number = (m[2] || m[6]).toUpperCase()
  // 单字母也可能是英语冠词；只有带字母序号的目录或连续正文才采用它。
  return { name: title.slice(m[0].length), number,
    depth: m[3] === '节' || /section/i.test(m[4] || '') || m[5] ? Math.max(1, number.split('.').length - 1) : number.split('.').length - 1,
    explicit: !!(m[1] || m[4] || m[5]) }
}
const section = /^(?:[§S]\s*)?([\dOoIl]+)\s*[.·:]\s*([\dOoIl]+)(?!\s*[.·]\s*[\dOoIl])(?=\s|$|[\u3400-\u9fff])\s*/
const ordinalPrefix = /^(\d+|I|[ISlO]{1,3}(?=,)|\{\))\s*[.,]?\s+(?=[A-Za-z])/
const romanChild = /^[IVXLCDM]+\.i?\d+\b/
function tocParts(title: string) {
  if (romanChild.test(title)) return parts(title)
  const m = section.exec(title)
  if (m) return { name: title.slice(m[0].length), number: (m[1] + '.' + m[2]).replace(/[Oo]/g, '0').replace(/[Il]/g, '1'),
    depth: 1, explicit: /^[§S]/.test(title) }
  const en = ordinalPrefix.exec(title)
  if (en) return { name: title.slice(en[0].length), number: en[1], depth: 0, explicit: false }
  return parts(title)
}
const labelPattern = /^(?:\d{1,4}|(?=[ivxlcdm]+$)m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3}))$/i
function folio(label: string) {
  if (/^\d/.test(label)) return +label
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }
  const digits = [...label.toLowerCase()].map(c => values[c])
  return digits.reduce((n, d, i) => n + (d < digits[i + 1] ? -d : d), 0)
}
function ordinal(number: string) {
  const n = number.split('.').at(-1)!
  if (labelPattern.test(n)) return folio(n)
  const digits = '零一二三四五六七八九'
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(n)) {
    const [tens, units] = n.split('十')
    return 10 * (tens ? digits.indexOf(tens) : 1) + (units ? digits.indexOf(units) : 0)
  }
  return n.length === 1 && digits.includes(n) ? digits.indexOf(n) : NaN
}
const excluded = /^(?:(?:习题|练习|定理|引理|命题|推论|例题|图|表)\s*[（(\d]|(?:theorem|lemma|example|proposition|figure|table|exercise|problem|definition)\s+[\d(]|prove\b|show that\b|求证|证明[：:])/i
const leaders = /(?:[.．·…⋯•]\s*){2,}/
const caps = (s: string) => /^[A-Z][A-Z\d\s,.'’():&—–-]+$/.test(s) && /[A-Z]{3}/.test(s)
function tocRow(text: string, indent: number): Printed | undefined {
  // 老书有时列出整章的起止页，导航只用起页。
  text = text.replace(/^(?:[\-*]\s+(?=\d+\.)|\.\s+(?=[A-Z]))/, '').replace(/(\d)\s*[—–-]\s*\d+\s*$/, '$1')
  const dots = leaders.exec(text)
  const field = /(?:\t| {2,})(\d(?: ?\d){0,3}|[SOIl]{1,3})\s*$/.exec(text)
  const end = dots ? text.slice(dots.index + dots[0].length).trim() : field?.[1] ??
    /(?:\s|[.．·…⋯])(\d{1,4}|[ivxlcdm]+)\s*$/i.exec(text)?.[1] ?? ''
  const bracket = !!dots && /^[］\]]\s*\d{1,3}$/.test(end)
  const tail = end.replace(bracket ? /[\s］\]]/g : /\s/g, '').toLowerCase()
  const label = labelPattern.test(tail) ? tail : ''
  const left = dots ? text.slice(0, dots.index).replace(/\s+,$/, '') : label || field ? text.trimEnd().slice(0, -end.length) : text
  const title = clean(left.replace(/[.．·…⋯]\s*$/, '')), p = tocParts(title)
  const roman = /^([IVXLCDM]+)\.?\s+(.+)$/.exec(title)
  if (roman && caps(roman[2]) && label) return { ...p, name: roman[2], number: roman[1], title, label, indent, aligned: true, chapter: true }
  if (!/\p{L}/u.test(title) || title.length > 130 || excluded.test(p.name) || (!label && (!p.number || !p.name) && !matter(title)) ||
      !/^(?:[\p{L}\d(（§"'“]|\{\))/u.test(title) || /^(?:chapter|part|section)$/i.test(title) || /[—–-]$/.test(title)) return
  return { ...p, name: p.name.replace(/^Part\s+[IVXLCDM]+:\s*/i, ''), title, label, indent, aligned: !!dots || /\s{2,}$|\t$/.test(left), bracket, split: /\d\s+\d/.test(end) }
}

function tocLines(lines: Arranged['columns'][number]['lines'], i: number, h: number) {
  const l = lines[i], text = l.text.trim(), next = lines[i + 1]
  let row = tocRow(text, l.x)
  if (!next || l.y - next.y > 5 * h) return { row, i }
  const tail = next.text.trim()
  if (/^chapter\s+[ivxlcdm]+$/i.test(text) && caps(tail)) {
    const title = clean(text + ' ' + tail)
    return { row: { ...parts(title), title, label: '', indent: l.x, aligned: true, chapter: true }, i: i + 1 }
  }
  if (row?.number && !row.label && leaders.test(text) && /^\d{1,4}$/.test(tail))
    return { row: { ...row, label: tail }, i: i + 1 }
  const following = lines[i + 2]?.text
  if (row?.label && !row.number && section.exec(tail)?.[0] === tail && (!following || !/\p{L}/u.test(following) || tocParts(following).number))
    return { row: { ...row, ...tocParts(tail + ' ' + row.title), title: clean(tail + ' ' + row.title), sequence: true }, i: i + 1 }
  const detached = /^(?:[.．·…⋯•]\s*){2,}(\d{1,4})$/.exec(text)
  if (detached) {
    row = tocRow(tail, next.x)
    if (row?.number && !row.label && !leaders.test(tail) && !(i && tocRow(lines[i - 1].text, l.x)?.label === ''))
      return { row: { ...row, label: detached[1], aligned: true }, i: i + 1 }
    return { row: undefined, i }
  }
  if (row?.number && !row.label && !leaders.test(text) && /^\p{L}/u.test(tail) && !tocParts(tail).number) {
    const rest = tocRow(tail, next.x)
    if (leaders.test(tail) || rest?.label) {
      const chinese = /\p{Script=Han}$/u.test(text) && /^\p{Script=Han}/u.test(tail)
      const joined = tocRow(text + (chinese ? '' : ' ') + tail, l.x)
      if (joined && (/^[a-z]/.test(tail) || romanChild.test(text) || chinese)) {
        // 无编号的一行本身也可能是目录项；中文没有大小写提示，用正文核实折行。
        if (chinese) joined.separate = rest ? [row, rest] : [row]
        return { row: joined, i: i + 1 }
      }
    }
  }
  return { row, i }
}

function numberedRows(source: Printed[], corroborated: (number: string, name: string) => boolean) {
  const printed = source.map((row, index) => ({ ...row, index, disputed: false }))
  let previous: typeof printed[number] | undefined
  for (const r of printed) {
    if (!r.label || r.bracket || r.split) continue
    if (previous && isNaN(+previous.label) === isNaN(+r.label) && folio(previous.label) > folio(r.label)) previous.disputed = r.disputed = true
    previous = r
  }
  const chapters = printed.some((r, i) => r.chapter && (!r.label || ordinalPrefix.test(printed[i + 1]?.title || '')))
  const sections = printed.filter(r => !r.chapter && ordinalPrefix.test(r.title))
  const ordinals = new Map<Printed, string>()
  const restart = (r: typeof sections[number]) => r.number === '1' && printed[r.index - 1]?.chapter
  if (chapters) for (const [i, r] of sections.entries()) {
    const next = sections[i + 1]
    const before = restart(r) ? NaN : Number(sections[i - 1]?.number), after = next && !restart(next) ? +next.number : NaN
    if (after === before + 2) ordinals.set(r, String(before + 1))
    else if (!i && r.number === 'I' && after === 2) ordinals.set(r, '1')
    else if (!/^\d+$/.test(r.number) || (+r.number <= before || +r.number >= after) &&
        +r.number !== before + 1 && +r.number !== after - 1)
      ordinals.set(r, isFinite(before) && corroborated(String(before + 1), r.name) ? String(before + 1) : '')
  }
  const siblings = printed.filter(r => r.number.includes('.') || /^[第笫]/.test(r.title))
  const rejected = new Set<Printed>()
  let chapter = NaN, currentMajor = NaN
  for (const [i, r] of siblings.entries()) {
    if (/^[第笫].*章/.test(r.title)) { currentMajor = chapter = ordinal(r.number); continue }
    const original = parts(r.title)
    const [major, minor] = r.number.split('.')
    const first = r.number !== original.number && section.exec(r.title)?.[1]
    if (first && !/\d/.test(first)) {
      // 首段也可能是附录字母；只有当前章或下一章才采用数字读法。
      if (+major !== currentMajor && +major !== currentMajor + 1) Object.assign(r, original)
    } else if (r.sequence || r.number !== original.number) {
      const neighbor = (n: number) => siblings[n]?.number.startsWith(major + '.') ? +siblings[n].number.split('.')[1] : NaN
      const prev = neighbor(i - 1), next = neighbor(i + 1)
      if (isFinite(chapter) && chapter !== +major || +minor <= prev || +minor >= next ||
          !(+minor > prev || +minor < next)) { rejected.add(r); continue }
    }
    if (r.depth === 1 && r.number.includes('.')) currentMajor = Number(r.number.split('.')[0])
  }
  return printed.filter(r => !rejected.has(r) && ordinals.get(r) !== '' && (chapters || !/^(?:\{\)|[ISlO]{2,},)/.test(r.title))).map(r =>
    chapters && !r.chapter && (ordinalPrefix.test(r.title) || /^\d+\.\d+/.test(r.number)) ?
      { ...r, number: ordinals.get(r) ?? r.number, depth: r.number.includes('.') ? 2 : 1 } : r)
}

// 同号且长度接近才比较字形；短标题相差一字时尤其容易撞名。
function closeName(a: string, b: string) {
  if (a === b) return true
  const limit = Math.min(3, Math.floor(Math.min(a.length, b.length) / 4))
  if (!limit || Math.abs(a.length - b.length) > limit) return false
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const next = [i], from = Math.max(1, i - limit), to = Math.min(b.length, i + limit)
    if (from > 1) next[from - 1] = limit + 1
    for (let j = from; j <= to; j++) next[j] = Math.min((row[j] ?? limit + 1) + 1, next[j - 1] + 1, row[j - 1] + +(a[i - 1] !== b[j - 1]))
    row = next
  }
  return row[b.length] <= limit
}

type Site = Anchor & { name: string }
const only = <T,>(values: T[]) => values.length === 1 ? values[0] : undefined
function append<K, T>(map: Map<K, T[]>, k: K, value: T) {
  const group = map.get(k)
  if (group) group.push(value)
  else map.set(k, [value])
}
function nearby(pages: (number | undefined)[]) {
  const lo: number[] = [], hi: number[] = []
  let prev = -Infinity, next = Infinity
  for (let i = 0, j = pages.length - 1; j >= 0; i++, j--) {
    lo[i] = prev; hi[j] = next
    prev = Math.max(prev, pages[i] ?? -Infinity); next = Math.min(next, pages[j] ?? Infinity)
  }
  return (i: number, page: number, sides = 0) => +isFinite(lo[i]) + +isFinite(hi[i]) >= sides && page >= lo[i] && page <= hi[i]
}

export function createOutlineDetector() {
  const printed: Printed[] = [], candidates: Candidate[] = []
  const tops = new Map<number, number>(), tocPages = new Set<number>()
  const margins = new Map<string, Set<number>>(), labels = new Map<string, Set<number>>()
  const wanted = new Set<string>()
  const sites = new Map<string, Site[]>(), chapterHeads: Site[] = []
  let afterToc = false, exercises = false, order = 0
  function addPage(page: PageText, { columns, h }: Arranged = layout(page)) {
    const n = page.page
    const first = columns.map(c => c.lines[0]).sort((a, b) => b.y - a.y)[0]
    tops.set(n, page.view?.[3] ?? (first ? first.y + first.boxes[0].h : 0))
    const announcement = first && preview.test(first.text.replace(/\s/g, ''))
    const marker = columns.some(c => c.lines.some((l, i) => contents(l.text, i)))
    if (!announcement && (marker || afterToc)) {
      const rows: Printed[] = []
      let inside = afterToc, signatures = 0
      for (const col of columns) {
        for (let i = 0; i < col.lines.length; i++) {
          const l = col.lines[i]
          if (contents(l.text, i)) { inside = true; continue }
          if (!inside) continue
          // 有些书把整章各节排成一个段落，页码后用分号断开，行末仍可能断词。
          if (/^[A-Z]\.\s/.test(l.text) && /;\s*[A-Z]\./.test(l.text)) {
            let paragraph = l.text
            while (!/\d\.\s*$/.test(paragraph) && col.lines[i + 1] && col.lines[i + 1].x >= l.x - h * .8 &&
                !/^\d+\s+\p{L}/u.test(col.lines[i + 1].text)) {
              const next = col.lines[++i].text
              paragraph = paragraph.endsWith('-') ? paragraph.slice(0, -1) + next : paragraph + ' ' + next
            }
            for (const entry of paragraph.replace(/\.\s*$/, '').split(';')) {
              const row = tocRow(entry.trim(), l.x)
              if (row && /^[A-Z]\.\s/.test(row.title)) rows.push({ ...row, depth: 1, aligned: true })
            }
            signatures++
            continue
          }
          const parsed = tocLines(col.lines, i, h), row = parsed.row
          i = parsed.i
          if (!row) continue
          rows.push(row)
          if (leaders.test(l.text) || row.label && (row.aligned || /\t|\s{2,}/.test(l.text))) signatures++
        }
      }
      if (marker || (signatures && rows.filter(r => r.label || r.aligned).length * 4 >= columns.reduce((s, c) => s + c.lines.length, 0))) {
        // 左右页的页边距会交替；只在本页用缩进区分无编号的小节。
        const alternatives = rows.flatMap(r => r.separate ? [r, ...r.separate] : [r]), base = Math.min(...alternatives.map(r => r.indent))
        for (const row of alternatives) {
          if (!row.number) row.depth = Math.min(2, Math.max(0, Math.round((row.indent - base) / (1.5 * h))))
          wanted.add(key(row.name))
        }
        printed.push(...rows)
        tocPages.add(n); afterToc = true
        return
      }
    }
    if (columns.length) afterToc = false
    const bottom = Math.min(...columns.map(c => c.lines.at(-1)!.y))
    const inBand = (y: number) => !page.view || y < page.view[1] + (page.view[3] - page.view[1]) * .13 ||
      y > page.view[1] + (page.view[3] - page.view[1]) * .85
    for (const col of columns) {
      const lines = col.lines.filter(line => {
        if (announcement && line !== first) return false
        if (line.y < first.y - .38 * h && line.y > bottom + .38 * h) return true
        const text = line.text.trim()
        if (labelPattern.test(text)) {
          const label = text.toLowerCase()
          if (!labels.has(label)) labels.set(label, new Set())
          labels.get(label)!.add(n)
        }
        return !page.view || !inBand(line.y) || /^(?:chapter|part)\s+[ivxlcdm\d]+$/i.test(text) ||
          !(/^[·•]?[\divxlcdm]+[·•]?\s+|\s+[\]］]?\s*[\divxlcdm]+$|[·•][\divxlcdm]+[·•]$/i.test(text) ||
            /^\d+(?:\.\d+)+\.\s/.test(text) && text === text.toUpperCase())
      })
      for (const [i, line] of lines.entries()) {
        const text = line.text.trim(), box = line.boxes[0], next = lines[i + 1]
        const position = { page: n, y: line.y + box.h, order: order++ }
        const last = line.boxes.at(-1)!, large = last.h > h * 1.12
        function isStyled(p: { number: string; explicit?: boolean }, k: string) {
          const before = lines[i - 1]
          const spaced = (!before || before.y - line.y > 1.7 * h) && (!next || line.y - next.y > 1.4 * h)
          const different = !!last.font && !!next && !!before && before.boxes[0].font === next.boxes[0].font && last.font !== next.boxes[0].font
          const bold = /bold|heavy|black/i.test((last.font || '') + (page.styles?.[last.font || '']?.fontFamily || ''))
          return (large || bold || different && spaced) && (!p.number || p.explicit || spaced) && (!exercises || wanted.has(k))
        }
        function marginOf(title: string) {
          if (!inBand(line.y) || line !== col.lines[0] && line !== col.lines.at(-1)) return ''
          const margin = Math.round(line.y / 3) + '/' + Math.round(box.h) + '/' + key(title.replace(/^\d+\s+[|—–-]\s*|\s+[|—–-]?\s*\d+$/g, ''))
          if (!margins.has(margin)) margins.set(margin, new Set())
          margins.get(margin)!.add(n)
          return margin
        }
        if (printed.length && /^(?:[\d§SoOlI笫第*]|chapter\s)/i.test(text)) {
          const inline = /^\*?\s*(\d+)\s*[.,]\s+(?=[A-Za-z])/.exec(text)
          const p = inline ? { number: inline[1], name: text.slice(inline[0].length, inline[0].length + 180) } :
            tocParts(text.replace(/^(\d+)[,.](\d+)[,.]?(?=\s)/, '$1.$2'))
          const chapter = /^chapter\s+([IVXLCDMY*]+)$/i.exec(text)
          if (chapter && next && /^\p{Lu}/u.test(next.text) && line.y - next.y < 5 * h) {
            chapterHeads.push({ ...position, name: next.text, number: chapter[1].toUpperCase(),
              styled: isStyled(p, key(next.text)), margin: marginOf(text + ' ' + next.text) })
          } else if (p.number && p.name && p.name.length <= 180 && !excluded.test(p.name) && (inline || p.number.includes('.') || /^[第笫]/.test(text))) {
            append(sites, p.number, { ...position, ...p, styled: isStyled(p, key(p.name)), margin: marginOf(text) })
          }
        }
        if (text.length > 150 || !/\p{L}/u.test(text) && !/^[§\d]/.test(text)) continue
        let title = clean(text)
        const p = parts(title)
        let name = p.name
        if (!name && p.number && next && line.y - next.y < box.h * 5 &&
            (p.explicit || large) && next.boxes[0].h >= h * 1.12 && next.text.length < 120 && !/^(?:§|\d|第.{1,4}[章节])/u.test(next.text)) {
          name = clean(next.text)
          title += ' ' + name
        }
        if (!name && !p.explicit || p.depth > 2 || excluded.test(name) || leaders.test(title)) continue
        if (/^[第笫].*章/.test(title) && (/[。，．.,]$/.test(title) || /[，,]/.test(name) && key(name).length >= 16 &&
            (/[，,]\s*(?:这|其中|我们)/.test(name) || next && line.right >= col.right - h && line.y - next.y <= 1.8 * h))) continue
        if (/^(?:exercises?|problems?|习题|练习)$/i.test(name)) exercises = true
        else if (p.explicit || p.number && large && p.depth === 0) exercises = false
        const k = key(name), styled = isStyled(p, k)
        if (!styled && !p.explicit && !wanted.has(k) && !(i === 0 && matter(k))) continue
        const margin = marginOf(title)
        // 无编号章名需要跨页复现同一版式，且只考虑页首与正文拉开距离的大字行。
        const opening = i <= 2 && box.h >= h * 1.4 && (!next || line.y - next.y > h * 2) &&
          /^[\p{Lu}\p{Script=Han}][\p{L}\p{M} －–—'-]{1,70}$/u.test(title) && !/^(?:exercises?|problems?|proof|习题|练习)$/i.test(title)
        candidates.push({ ...position, title, depth: p.depth, key: k, number: p.number,
          margin, styled, style: opening ? (box.font || '') + '/' + Math.round(box.h) : '' })
      }
    }
  }

  function finish(): DetectedHeading[] {
    const firstY = (local: Anchor[], number: string) => local.sort((a, b) =>
      (number && +(b.number === number) - +(a.number === number)) || +b.styled - +a.styled ||
      +!b.margin - +!a.margin || a.order - b.order)[0]?.y
    const inBody = (c: { margin: string }) => !c.margin || margins.get(c.margin)!.size === 1
    const body = candidates.filter(inBody)
    const byName = new Map<string, Candidate[]>(), byNumber = new Map<string, Candidate[]>()
    for (const c of body) {
      append(byName, c.key, c)
      if (c.number && c.styled && !c.margin) append(byNumber, c.number, c)
    }
    let result: (DetectedHeading & { order: number })[] = []
    if (printed.length >= 2) {
      // 罗马数字和正文分别投票。相同页码的一排小节只算一票。
      const votes = [new Map<number, Set<string>>(), new Map<number, Set<string>>()]
      function vote(label: string, page: number) {
        const group = votes[+isNaN(+label)], delta = page - folio(label)
        if (!group.has(delta)) group.set(delta, new Set())
        group.get(delta)!.add(label)
      }
      for (const [label, pages] of labels) if (pages.size === 1) vote(label, [...pages][0])
      function winner(group: Map<number, Set<string>>) {
        const [a, b] = [...group].sort((a, b) => b[1].size - a[1].size)
        return a && a[1].size >= 2 && (!b || a[1].size > 2 * b[1].size) ? a[0] : undefined
      }
      const folioOffsets = votes.map(winner)
      function matchingSites(number: string, name: string) {
        const k = key(name)
        return (sites.get(number) || []).filter(s => inBody(s) && (closeName(k, key(s.name)) ||
          /^\d+$/.test(number) && /^[a-z]/i.test(name) && [...s.name.matchAll(/\.(?=\s|$)/g)].some(m => closeName(k, key(s.name.slice(0, m.index))))))
      }
      const corroborated = (number: string, name: string) => matchingSites(number, name).length > 0
      const rows = numberedRows(printed.flatMap(r => r.separate && !corroborated(r.number, r.name) ? r.separate : [r]), corroborated)
      const occurrences = new Map<string, number>(), numbers = new Map<string, number>()
      for (const row of rows) {
        const k = key(row.title)
        occurrences.set(k, (occurrences.get(k) || 0) + 1)
        numbers.set(row.number, (numbers.get(row.number) || 0) + 1)
      }
      const matches = rows.map(r => (byName.get(key(r.name)) || []).filter(c => !r.number || c.number === r.number ||
        !c.number && r.label && !r.bracket && !r.split && r.number === parts(r.title).number))
      const chapterMatch = (k: string, s: Site) => {
        const name = key(s.name)
        return inBody(s) && (closeName(k, name) || name.length >= 12 && closeName(k.slice(0, name.length), name))
      }
      const hits = rows.map((row, i) => {
        const k = key(row.name)
        if (row.chapter) return chapterHeads.filter(s => s.number === row.number && chapterMatch(k, s))
        const scanned = numbers.get(row.number) === 1 ? matchingSites(row.number, row.name) : []
        const exact = matches[i].length ? matches[i] : scanned
        if (row.label && !row.bracket && !row.split && occurrences.get(key(row.title)) === 1) {
          if (exact.length === 1) vote(row.label, exact[0].page)
          const delta = folioOffsets[+isNaN(+row.label)], page = folio(row.label) + (delta ?? NaN)
          // 两个独立页脚提出的偏移，可以用该页的长标题再核实一票。
          if (delta !== undefined && (exact.some(s => s.page === page) || (sites.get(row.number) || []).some(s =>
            s.page === page && inBody(s) && k.length >= 4 && key(s.name).startsWith(k)))) vote(row.label, page)
        }
        return [...matches[i], ...scanned]
      })
      const offsets = votes.map(winner)
      const pageOf = (label: string) => {
        if (!label) return
        const offset = offsets[+isNaN(+label)], pages = labels.get(label)
        return offset !== undefined ? folio(label) + offset : pages?.size === 1 ? [...pages][0] : undefined
      }
      const raw = rows.map(r => r.bracket ? undefined : pageOf(r.label))
      const confirmed = raw.map((p, i) => hits[i].some(c => c.page === p) ? p : undefined)
      const bounded = nearby(confirmed)
      // 相同的标题可以在别页重现，只有印刷页码失序、残损或偏移未定时才查正文补页。
      const possible = raw.map((p, i) => p !== undefined && !rows[i].split && !rows[i].disputed && bounded(i, p) && tops.has(p) && !tocPages.has(p) &&
        (offsets[+isNaN(+rows[i].label)] !== undefined || !matches[i].some(c => c.styled && c.page !== p)) ? p : undefined)
      const monotone = nearby(possible)
      const printedPages = possible.map((p, i) => confirmed[i] ?? (p !== undefined && monotone(i, p) ? p : undefined))
      const between = nearby(printedPages)
      const findPage = (i: number, accepts: (p: number) => boolean) => occurrences.get(key(rows[i].title)) === 1 ?
        only([...new Set(hits[i].map(s => s.page).filter(accepts))]) : undefined
      const pages = printedPages.map((p, i) => p ?? (rows[i].label && !rows[i].bracket && !rows[i].split ?
        findPage(i, p => between(i, p)) : undefined))
      const within = nearby(pages)
      const romanParts = rows.some(r => /^[IVXLCDM]+\s+Part\s+[IVXLCDM]+:/i.test(r.title))
      const hasParts = !romanParts && rows.some((r, i) => /^(?:Part\s+)?II\s+/.test(r.title) && /^\d+\s/.test(rows[i + 1]?.title || ''))
      let part = false
      for (const [i, row] of rows.entries()) {
        if (row.chapter) continue
        const division = hasParts && /^(?:Part\s+)?[IVX]+\s+/.test(row.title)
        if (division) part = true
        const depth = (matter(row.title) || romanParts && !row.number ? 0 : row.depth) + +(part && !division)
        if (depth > 2) continue
        let page = pages[i]
        if (page === undefined && (row.split || row.bracket || row.disputed)) {
          const options = row.bracket ? [pageOf(row.label), pageOf('1' + row.label)] : [raw[i]]
          if (options.every(p => p !== undefined)) page = only(options.filter(p => within(i, p!, 2)))
        }
        page ??= findPage(i, p => within(i, p, 1))
        if (page === undefined || !tops.has(page) || tocPages.has(page)) continue
        let local = hits[i].filter(s => s.page === page)
        if (row.number.includes('.')) {
          // 目录可能缩写或改写标题，只在已知页内放宽同号行的文字匹配。
          const k = key(row.name)
          local.push(...(sites.get(row.number) || []).filter(s => s.page === page && inBody(s) && k.length >= 4 && key(s.name).startsWith(k)))
          if (!local.length) local = (byNumber.get(row.number) || []).filter(c => c.page === page)
        }
        if (!row.number && !matter(row.title) && (!row.aligned || !local.length && depth > 0) && !matches[i].some(c => c.page === page && c.styled)) continue
        if (!local.length && (/^[a-z]/.test(row.title) && !(row.number.includes('.') && section.test(row.title)) || /[,，\-]$/.test(row.title) ||
            !/\p{L}{2}|\p{Script=Han}/u.test(row.name) || row.number === '1' && /^I[.\s]/.test(row.title))) continue
        result.push({ title: row.title, depth, page, y: firstY(local, row.number) ?? tops.get(page)!, order: row.index })
      }
      const ordered = nearby(result.map(r => r.page)), trusted = new Set(rows.filter((_, i) => printedPages[i] !== undefined).map(r => r.index))
      result = result.filter((r, i) => trusted.has(r.order) || ordered(i, r.page))
      const placed = new Map(result.map(r => [r.order, r]))
      for (const [i, row] of rows.entries()) {
        if (!row.chapter) continue
        const child = placed.get(row.index + 1), first = child?.depth === 1 ? child.page : undefined
        const page = pages[i] ?? only(hits[i].filter(s => within(i, s.page) && (first === undefined || s.page <= first)))?.page ?? first
        if (page === undefined) continue
        // 罗马章号也可能损坏；在章首页用章名核实第二行。
        const local = chapterHeads.filter(s => s.page === page && chapterMatch(key(row.name), s))
        result.push({ title: row.title, depth: 0, page, y: firstY(local, row.number) ?? tops.get(page)!, order: row.index })
      }
    }
    if (result.length < 2) {
      result.length = 0
      // 无印刷目录时，普通数字题号太多；只留同一父项中按阅读顺序相邻的醒目编号。
      const groups = new Map<string, Candidate[]>()
      let chapter = ''
      for (const c of body) {
        const p = parts(c.title)
        if (!c.number || (!p.explicit && !c.styled) || /[。;；!?]/.test(c.title) ||
            !p.explicit && (!/[\p{L}]{2}|\p{Script=Han}/u.test(p.name) || /[.,，]$|[=<>+]/.test(c.title)) ||
            /^(?:exercises?|problems?|习题|练习)\s*[\d.:]*$/i.test(p.name)) continue
        if (!p.explicit && !/^\d/.test(c.number)) continue
        if (c.depth === 0 && p.explicit) chapter = c.number
        const group = c.depth + '/' + (c.number.includes('.') ? c.number.slice(0, c.number.lastIndexOf('.')) : c.depth ? chapter : '')
        append(groups, group, c)
      }
      for (const siblings of groups.values()) {
        for (const [i, c] of siblings.entries()) {
          if (i && ordinal(c.number) === ordinal(siblings[i - 1].number) + 1 ||
              i + 1 < siblings.length && ordinal(c.number) + 1 === ordinal(siblings[i + 1].number) ||
              parts(c.title).explicit && siblings.length === 1) result.push(c)
        }
      }
      if (!result.length) {
        const styles = new Map<string, Candidate[]>()
        for (const c of body) if (c.style && !c.number) append(styles, c.style, c)
        for (const rows of styles.values()) if (rows.length >= 3 &&
            new Set(rows.map(c => c.page)).size === rows.length && new Set(rows.map(c => c.key)).size === rows.length) result.push(...rows)
      }
    }
    result.sort((a, b) => a.page - b.page || a.order - b.order)
    // 有的书同时印了简目和详目，同一页同一标题只跳转一次。
    const unique = new Map<string, DetectedHeading>()
    for (const { title, page, y, depth } of result) {
      const id = page + '/' + key(title)
      if (!unique.has(id)) unique.set(id, { title, page, y, depth })
    }
    return unique.size >= 2 ? [...unique.values()] : []
  }
  return { addPage, finish }
}

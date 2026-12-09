import { layout, type PageText } from './references.ts'

export type DetectedHeading = { title: string; page: number; y: number; depth: number }
type Arranged = ReturnType<typeof layout>
type Printed = { title: string; label: string; depth: number; indent: number; aligned: boolean }
type Candidate = DetectedHeading & { number: string; key: string; margin: string; order: number; styled: boolean; style: string }

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '')
const contents = (s: string) => /^(?:contents|tableofcontents|目录|目錄)[.：:]?$/i.test(s.replace(/\s/g, ''))
const prefix = /^(?:(第\s*([\d零〇一二三四五六七八九十百]+)\s*([章节]))|(?:(chapter|section|part|appendix)\s+|(§)\s*)?((?:\d+|[A-Z])(?:\.\d+)*|[IVXLCDM]+)[.:]?(?=\s|$|[\u3400-\u9fff]))\s*/i
function parts(title: string) {
  const m = prefix.exec(title)
  if (!m) return { name: title, number: '', depth: 0, explicit: false }
  const number = (m[2] || m[6]).toUpperCase()
  // 单字母也可能是英语冠词；只有带字母序号的目录或连续正文才采用它。
  return { name: title.slice(m[0].length), number,
    depth: m[3] === '节' || /section/i.test(m[4] || '') || m[5] ? Math.max(1, number.split('.').length - 1) : number.split('.').length - 1,
    explicit: !!(m[1] || m[4] || m[5]) }
}
const labelPattern = /^(?:\d{1,4}|(?=[ivxlcdm]+$)m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3}))$/i
function folio(label: string) {
  if (/^\d/.test(label)) return +label
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }
  const digits = [...label.toLowerCase()].map(c => values[c])
  return digits.reduce((n, d, i) => n + (d < digits[i + 1] ? -d : d), 0)
}
const excluded = /^(?:(?:习题|练习|定理|引理|命题|推论|例题|图|表)\s*[（(\d]|(?:theorem|lemma|example|proposition|figure|table|exercise|problem|definition)\s+[\d(]|prove\b|show that\b|求证|证明[：:])/i
const leaders = /(?:[.．·…⋯]\s*){2,}/
function tocRow(text: string, indent: number): Printed | undefined {
  // 老书有时列出整章的起止页，导航只用起页。
  text = text.replace(/(\d)\s*[—–-]\s*\d+\s*$/, '$1')
  const m = /(\d{1,4}|[ivxlcdm]+)\s*$/i.exec(text)
  if (!m || !labelPattern.test(m[1])) return
  const left = text.slice(0, m.index)
  if (!/[\s.．·…⋯]$/.test(left)) return
  const title = clean(left.replace(/(?:[.．·…⋯]\s*)+$/, ''))
  if (!/\p{L}/u.test(title) || title.length > 130 || leaders.test(title) || excluded.test(parts(title).name) ||
      !/^[\p{L}\d(（§"'“]/u.test(title) || /^(?:chapter|part|section)$/i.test(title) || /[—–-]$/.test(title)) return
  return { title, label: m[1].toLowerCase(), depth: parts(title).depth, indent, aligned: /\s{2,}$|\t$/.test(left) || leaders.test(left) }
}

export function createOutlineDetector() {
  const printed: Printed[] = [], candidates: Candidate[] = []
  const tops = new Map<number, number>(), tocPages = new Set<number>()
  const margins = new Map<string, Set<number>>(), labels = new Map<string, Set<number>>()
  const wanted = new Set<string>()
  let afterToc = false, exercises = false
  function addPage(page: PageText, { columns, h }: Arranged = layout(page)) {
    const n = page.page
    const first = columns[0]?.lines[0]
    tops.set(n, page.view?.[3] ?? (first ? first.y + first.boxes[0].h : 0))
    const marker = columns.some(c => c.lines.some(l => contents(l.text)))
    if (marker || afterToc) {
      const rows: Printed[] = []
      let inside = afterToc, signatures = 0
      for (const col of columns) {
        for (let i = 0; i < col.lines.length; i++) {
          const l = col.lines[i]
          if (contents(l.text)) { inside = true; continue }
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
          const row = tocRow(l.text, l.x)
          if (row) {
            rows.push(row)
            if (leaders.test(l.text) || /\t|\s{2,}/.test(l.text)) signatures++
          }
        }
      }
      if (marker || (rows.length && signatures && rows.length * 4 >= columns.reduce((s, c) => s + c.lines.length, 0))) {
        // 左右页的页边距会交替；只在本页用缩进区分无编号的小节。
        const base = Math.min(...rows.map(r => r.indent))
        for (const row of rows) {
          if (!parts(row.title).number) row.depth = Math.min(2, Math.max(0, Math.round((row.indent - base) / (1.5 * h))))
          wanted.add(key(parts(row.title).name))
          printed.push(row)
        }
        tocPages.add(n); afterToc = true
        return
      }
    }
    if (columns.length) afterToc = false
    for (const col of columns) {
      for (const [i, line] of col.lines.entries()) {
        const edge = i === 0 || i === col.lines.length - 1
        const text = line.text.trim()
        if (edge && labelPattern.test(text)) {
          const label = text.toLowerCase()
          if (!labels.has(label)) labels.set(label, new Set())
          labels.get(label)!.add(n)
        }
        if (text.length > 150 || !/\p{L}/u.test(text) && !/^[§\d]/.test(text)) continue
        const box = line.boxes[0], last = line.boxes.at(-1)!, large = last.h > h * 1.12
        const bold = /bold|heavy|black/i.test((last.font || '') + (page.styles?.[last.font || '']?.fontFamily || ''))
        let title = clean(text)
        const p = parts(title)
        let name = p.name
        const next = col.lines[i + 1]
        if (!name && p.number && next && line.y - next.y < box.h * 5 &&
            (p.explicit || large) && next.boxes[0].h >= h * 1.12 && next.text.length < 120 && !/^(?:§|\d|第.{1,4}[章节])/u.test(next.text)) {
          name = clean(next.text)
          title += ' ' + name
        }
        if (!name && !p.explicit || p.depth > 2 || excluded.test(name) || leaders.test(title)) continue
        if (/^(?:exercises?|problems?|习题|练习)$/i.test(name)) exercises = true
        else if (p.explicit || p.number && large && p.depth === 0) exercises = false
        const before = col.lines[i - 1]
        const spaced = (!before || before.y - line.y > 1.7 * h) && (!next || line.y - next.y > 1.4 * h)
        const different = !!last.font && !!next && !!before && before.boxes[0].font === next.boxes[0].font && last.font !== next.boxes[0].font
        const k = key(name), styled = (large || bold || different && spaced) && (!p.number || p.explicit || spaced) && (!exercises || wanted.has(k))
        if (!styled && !p.explicit && !wanted.has(k)) continue
        let margin = ''
        if (edge && (!page.view || line.y < page.view[1] + (page.view[3] - page.view[1]) * .13 ||
            line.y > page.view[1] + (page.view[3] - page.view[1]) * .85)) {
          margin = Math.round(line.y / 3) + '/' + Math.round(box.h) + '/' + key(title.replace(/^\d+\s+[|—–-]\s*|\s+[|—–-]?\s*\d+$/g, ''))
          if (!margins.has(margin)) margins.set(margin, new Set())
          margins.get(margin)!.add(n)
        }
        // 无编号章名需要跨页复现同一版式，且只考虑页首与正文拉开距离的大字行。
        const opening = i <= 2 && box.h >= h * 1.4 && (!next || line.y - next.y > h * 2) &&
          /^[\p{Lu}\p{Script=Han}][\p{L}\p{M} －–—'-]{1,70}$/u.test(title) && !/^(?:exercises?|problems?|proof|习题|练习)$/i.test(title)
        candidates.push({ title, page: n, y: line.y + box.h, depth: p.depth, key: k, number: p.number,
          order: candidates.length, margin, styled, style: opening ? (box.font || '') + '/' + Math.round(box.h) : '' })
      }
    }
  }

  function finish(): DetectedHeading[] {
    const body = candidates.filter(c => !c.margin || margins.get(c.margin)!.size === 1)
    const byName = new Map<string, Candidate[]>()
    for (const c of body) {
      if (!byName.has(c.key)) byName.set(c.key, [])
      byName.get(c.key)!.push(c)
    }
    const result: (DetectedHeading & { order: number })[] = []
    if (printed.length >= 2) {
      // 罗马数字和正文分别投票。相同页码的一排小节只算一票。
      const votes = [new Map<number, Set<string>>(), new Map<number, Set<string>>()]
      function vote(label: string, page: number) {
        const group = votes[+isNaN(+label)], delta = page - folio(label)
        if (!group.has(delta)) group.set(delta, new Set())
        group.get(delta)!.add(label)
      }
      for (const [label, pages] of labels) if (pages.size === 1) vote(label, [...pages][0])
      const occurrences = new Map<string, number>()
      for (const row of printed) {
        const k = key(row.title)
        occurrences.set(k, (occurrences.get(k) || 0) + 1)
      }
      const matches = printed.map(row => {
        const p = parts(row.title)
        const hits = (byName.get(key(p.name)) || []).filter(c => !c.number || !p.number || c.number === p.number)
        if (hits.length === 1 && occurrences.get(key(row.title)) === 1) vote(row.label, hits[0].page)
        return hits
      })
      const offsets = votes.map(group => {
        const [a, b] = [...group].sort((a, b) => b[1].size - a[1].size)
        return a && a[1].size >= 2 && (!b || a[1].size > 2 * b[1].size) ? a[0] : undefined
      })
      const hasParts = printed.some((r, i) => /^(?:Part\s+)?II\s+/.test(r.title) && /^\d+\s/.test(printed[i + 1]?.title || ''))
      let part = false
      for (const [i, row] of printed.entries()) {
        const p = parts(row.title)
        const division = hasParts && /^(?:Part\s+)?[IVX]+\s+/.test(row.title)
        if (division) part = true
        const depth = row.depth + +(part && !division)
        if (depth > 2) continue
        const offset = offsets[+isNaN(+row.label)]
        const pages = labels.get(row.label)
        const expected = offset !== undefined ? folio(row.label) + offset : pages?.size === 1 ? [...pages][0] : undefined
        const hits = matches[i], strong = hits.filter(c => c.styled && !c.margin)
        const unique = occurrences.get(key(row.title)) === 1
        const hit = (unique && strong.length === 1 ? strong[0] : undefined) || hits.find(c => c.page === expected) ||
          (unique && hits.length === 1 && (hits[0].styled || expected === undefined) ? hits[0] : undefined)
        const page = hit?.page ?? expected
        if (page === undefined || !tops.has(page) || tocPages.has(page)) continue
        // OCR 会把 67 读成 07。仅靠印刷页码跳转时，不能让它越过附近同一套页码的条目。
        if (!hit && [-2, -1, 1, 2].some(step => {
          const other = printed[i + step]
          return other && isNaN(+other.label) === isNaN(+row.label) && step * (folio(other.label) - folio(row.label)) < 0
        })) continue
        if (!p.number && (!row.aligned || !hit && depth > 0) && !hit?.styled) continue
        if (!hit && (/^[a-z]|[,，\-]$/.test(row.title) || !/\p{L}{2}|\p{Script=Han}/u.test(p.name))) continue
        result.push({ title: row.title, depth, page, y: hit?.y ?? tops.get(page)!, order: i })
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
        if (!groups.has(group)) groups.set(group, [])
        groups.get(group)!.push(c)
      }
      const ordinal = (c: Candidate) => {
        const n = c.number.split('.').at(-1)!
        if (labelPattern.test(n)) return folio(n)
        const digits = '零一二三四五六七八九'
        if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(n)) {
          const [tens, units] = n.split('十')
          return 10 * (tens ? digits.indexOf(tens) : 1) + (units ? digits.indexOf(units) : 0)
        }
        return n.length === 1 && digits.includes(n) ? digits.indexOf(n) : NaN
      }
      for (const siblings of groups.values()) {
        for (const [i, c] of siblings.entries()) {
          if (i && ordinal(c) === ordinal(siblings[i - 1]) + 1 ||
              i + 1 < siblings.length && ordinal(c) + 1 === ordinal(siblings[i + 1]) ||
              parts(c.title).explicit && siblings.length === 1) result.push(c)
        }
      }
      if (!result.length) {
        const styles = new Map<string, Candidate[]>()
        for (const c of body.filter(c => c.style && !c.number)) {
          if (!styles.has(c.style)) styles.set(c.style, [])
          styles.get(c.style)!.push(c)
        }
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

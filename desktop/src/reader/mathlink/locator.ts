import { canonical, type Candidate } from './extract.ts'
import type { Marker } from './structure.ts'

const count = '(?:\\d{1,4}(?:\\.\\d{1,3}){0,2}|[零〇一二三四五六七八九十百]{1,6}|[IVXL]{1,7}(?![a-z]))'
const ch = '(?:第\\s*(' + count + ')\\s*章|\\b(?:chapter|chap\\.?|ch\\.?|kapitel|chapitre)\\s+(' + count + '))'
const sec = '(?:第\\s*(' + count + ')\\s*节|(?:§|\\b(?:section|sec\\.|article|art\\.)\\s+)\\s*(' + count + '))'
const chapterHead = new RegExp('^' + ch, 'i')
const sectionHead = new RegExp('^' + sec, 'i')
const heading = /^(?:[的中]|[,.、:]?\s*(?:定理|引理|例题?|习题|命题|性质|公式|theorem|lemma|example|exercise|definition|problem|formula)\s*[\d一二三四五六七八九十(]|(?:in|of|from|and|is|gives|shows|see)\b)/i
const token = new RegExp(
  ch + '|' + sec +
    '|(上(?:一)?|下(?:一)?|前一|后一|本)(章|节)|\\b(?:the\\s+)?(previous|preceding|last|next|following|this|present)\\s+(chapter|section)\\b',
  'gi'
)
const toNumber = (value: string) => canonical(value.toUpperCase())

// Additional events are consumed only by the per-book catalogue. They do not
// change the chapter features learned by earlier models.
export function markDivision(events: Marker[], row: number, line: string) {
  if (line.length > 110 || /[.·]{3}|…{2}/.test(line)) return
  if (row < 3) {
    const folio = /^(?:(\d{1,4})(?:\s+[A-Z一-龥].*)?|[A-Z一-龥].*\s+(\d{1,4}))$/.exec(line.trim())
    if (folio) events.push({ kind: 'folio', row, value: folio[1] ?? folio[2] })
  }
  let text = line.trim().replace(/^[•·.*■\-–]?\s*\d{1,4}\s*[•·.*■\-–]?\s*(?=第|chapter\b|§)/i, '')
    .replace(/^[•·.*■\-–]\s*(?=第|chapter\b|§)/i, '')
  // In scans a centred heading can be joined to a fragment in a different column.
  const separate = /^(?:[A-Z]\d+[^。]{0,9}\s+|.{1,10}\s{2,})(第[一二三四五六七八九十\d]+[章节])$/.exec(text)
  if (separate) text = separate[1]
  if (/^(?:总?复习[题題]|review exercises|review problems)[.]?$/i.test(text)) {
    events.push({ kind: 'unit', row, value: 'review' }, { kind: 'series', row, value: 'review' })
    return
  }
  // Do not carry the previous answer block across a damaged divider. In
  // particular, a missing chapter number cannot be inferred from proximity.
  if (/^(?:[一二三四五六七八九十]+章|第\s*[章节]|复习.)$/.test(text)) {
    events.push({ kind: 'answerBreak', row, value: text.endsWith('章') ? 'chapter' : 'section' })
    return
  }
  if (row < 4 && /^(?:(?:\d+|[ivxl]+)\s+)?(?:目\s*[录錄次]|(?:table of )?contents)(?:\s+(?:\d+|[ivxl]+))?$/i.test(text)) {
    events.push({ kind: 'contents', row, value: '' })
    return
  }
  if (row < 3 && /^(?:answers|solutions|answer key|hints and solutions)\.(?:\s+\d+)?$/i.test(text) ||
      /^(?:(?:chapter|appendix|section)\s+)?(?:[a-z]|\d+(?:\.\d+)*|[IVXL]+)[.:]?\s+(?:solutions?|hints and solutions|answers|answer key)(?:\s+(?:for|to|of)\s+(?:the\s+)?(?:selected\s+)?(?:problems|exercises))?[.]?$/i.test(text) ||
      /^(?:附录\s*[A-Z一二三\d]|第\s*[\d一二三四五六七八九十]+\s*章|\d+[.、])\s*(?:习题|练习)?(?:参考)?(?:答案|题解|解答|提示与解答)$/.test(text)) {
    events.push({ kind: 'solutions', row, value: '' })
    return
  }
  if (/[\[\]]/.test(text) && !/^\[?\d+[.、]/.test(text)) return
  // Roman chapter headings sometimes lose the stem of an I. Preserve a
  // possible reading, but use it only between two consecutive neighbours.
  const noisy = /^CHAPTER\s+([IVXL]*[tl1][IVXLtl1]*)[.]?$/.exec(text)
  if (noisy && row < 5 && !/^\d+$/.test(noisy[1])) {
    const value = toNumber(noisy[1].replace(/[tl1]/g, 'I'))
    if (value) events.push({ kind: 'uncertain', row, value })
    return
  }
  const chapter = chapterHead.exec(text)
  let division = ''
  if (chapter) {
    const rest = text.slice(chapter[0].length).trim()
    if (/^(?:[_）);]|[(（]\s*(?:see|section|§|page|p\.|参见|见)|[,.]?\s*(?:and|of|from|in|see|we)\b)/i.test(rest)) return
    if (/^(?:[的中]|[.、,:]?\s*(?:定理|引理|习题\s*\d|第\s*\d+\s*题|theorem\b|lemma\b|exercise\s+\d))/i.test(rest) ||
        /^[a-z]/.test(rest) && !/^(?:section|sec\.)\s+\d/.test(rest)) return
    division = toNumber(chapter[1] ?? chapter[2])
    if (!division) return
    text = rest.replace(/^[.,:、]\s*/, '')
  }
  const section = sectionHead.exec(text)
  if (section) {
    const rest = text.slice(section[0].length).trim()
    if (heading.test(rest) || /^(?:[,，;)）]|第\s*\d+\s*题|[（(]\d)/.test(rest)) return
    const value = toNumber(section[1] ?? section[2])
    if (division) events.push({ kind: 'division', row, value: division })
    if (value) events.push({ kind: 'unit', row, value })
    return
  }
  if (division) events.push({ kind: 'division', row, value: division })
  const decimal = /^(\d{1,3}\.\d{1,3})[.]?\s+([A-Z一-龥][^=<>。?!]{2,54})$/.exec(text)
  if (decimal && !/^(?:定理|若|设|求|证明|令|假设|例|Show|If|Let|Find|Prove|Theorem|Lemma|Exercise|Definition)/.test(decimal[2]))
    events.push({ kind: 'decimal', row, value: decimal[1] })
  const series = /^(?:习题|练习题?|课后习题|问题|exercises|problems|problem set)\s+(\d+(?:\.\d+)*|[IVXL]+)[.:]?\s*$/i.exec(text)
  if (series) events.push({ kind: 'series', row, value: toNumber(series[1]) })
}

export type Locator = { chapter?: string; section?: string; page?: number; external?: boolean }
const between = /^(?:[\s,、:，()（）]*(?:(?:see|of|in)\s+|的)?)$/i
const lead = /^(?:[\s,，:、.(（]*)(?:(?:of|in|from|see)\s+(?:the\s+)?)?$/i
const tail = /^[\s,，、:）)]*(?:中(?:的)?|的|内(?:的)?)?\s*(?:式|公式)?\s*$/
const offset = (s: string) =>
  /^(?:上|前|previous|preceding|last)/i.test(s) ? '-' : /^(?:下|后|next|following)/i.test(s) ? '+' : '='

function read(text: string, prefix: boolean): Locator {
  const found = Array.from(text.matchAll(token))
  const result: Locator = {}
  let last = prefix ? text.length : 0
  for (const m of prefix ? found.reverse() : found) {
    const start = m.index, end = start + m[0].length
    const gap = prefix ? text.slice(end, last) : text.slice(last, start)
    const first = !result.chapter && !result.section
    if (!(first ? (prefix ? tail : lead) : between).test(gap)) break
    const key = m[1] || m[2] || /^(?:章|chapter)$/i.test(m[6] ?? m[8]) ? 'chapter' : 'section'
    const value = m[5] || m[7] ? offset(m[5] ?? m[7]) : toNumber(m[1] ?? m[2] ?? m[3] ?? m[4])
    if (!value || result[key]) break
    result[key] = value
    last = prefix ? start : end
  }
  return result
}

const potential = /章|节|§|\b(?:chapter|chap\.?|ch\.|kapitel|chapitre|section|sec\.|article|art\.)/i
export function locator(s: Candidate): Locator {
  let prefix = s.prefix, suffix = s.suffix
  // A newline can split a compound locator. Don't borrow the page's running title.
  if (/(?:第[\d一二三四五六七八九十]+章|chapter\s+\w+|§\s*\d+)[,，的:]\s*$/i.test(s.pre.slice(0, -prefix.length || undefined)) ||
      /(?:由|见|据|from|by|see)\s*(?:第.{1,8}[章节]|§\s*\d+)\s*(?:中|的|中的)?\s*$/i.test(s.pre))
    prefix = s.pre.slice(-80)
  if (/(?:\b(?:of|in|section|chapter)|§|第|、)\s*$/i.test(suffix) ||
      !s.bol && /^\s*[,，]?\s*$/.test(suffix) &&
      /^\s*(?:[,，(]|(?:and|of|in)\b|\b(?:section|chapter)\b|第.{1,5}[章节]|§)/i.test(s.post))
    suffix = s.post.slice(0, 68)
  if (s.form === 'explicit' && /s\s+\d/i.test(s.text))
    suffix = suffix.replace(/^(?:\s*(?:,|and)\s*\d+){1,5}(?=\s+(?:of|in)\s+)/i, '')
  const left = potential.test(prefix) ? read(prefix, true) : {}
  // "A solution to Exercise 6.18 in Section 7.86" locates the solution.
  // It does not renumber the original exercise.
  const solution = s.kind === 'exercise' && s.num.includes('.') &&
    /(?:\bsolutions?\s+to|解答|答案)\s*$/i.test(prefix) && /^\s*(?:in\b|的?(?:解答|答案))/i.test(suffix)
  // In "subtract (5) from (6) (§ 52)" the parenthesis points to the
  // operation, not to a different section's equation number.
  const operation = s.kind === 'equation' && /^\s*\(\s*§/.test(suffix) &&
    /\b(?:subtract|add|multiply|divide)\b.*\)\s+(?:from|to|by)\s*$/i.test(prefix)
  const right = !solution && !operation && potential.test(suffix) ? read(suffix, false) : {}
  // "§4 Theorem 1, §6 Theorem 2" starts a second reference after the comma.
  const result = { ...right, ...left }
  const page = /^\s*[,，]?\s*(?:p\.|page)\s*(\d{1,4})\b/i.exec(s.post) ??
    (result.chapter || result.section ? /^[^;。]{0,58}?(?:\bpage\s+|\bp\.\s*)(\d{1,4})\b/i.exec(s.post) : null)
  if (page) result.page = Number(page[1])
  if (/(?:文献|参考书|教材|《[^》]{1,20}》|\[\d+\]|\[[\w.-]+[,;])\s*(?:中的?|的|in\s+)?\s*(?:第[^。；]{0,24}[章节](?:中的?|的)?|(?:chapter|section|§).{0,25})?\s*$/i.test(prefix) ||
      /^\s*(?:[,，]?\s*(?:of|in|from)\s+)?\[[^\]]{1,28}\]/i.test(suffix) ||
      (result.chapter || result.section) && /^[^。]{0,54}\b(?:of|in|from)\s*\[[^\]]+\]/i.test(suffix))
    result.external = true
  return result
}

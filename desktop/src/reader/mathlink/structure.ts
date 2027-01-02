import type { Candidate } from './extract.ts'

// Keep structural evidence separate from the feature stream of the earlier models.
export type Marker = {
  row: number
  kind: 'section' | 'title' | 'chapter' | 'answers' | 'exercises' | 'end'
    | 'division' | 'unit' | 'series' | 'decimal' | 'solutions' | 'contents' | 'uncertain' | 'folio'
    | 'answerBreak'
  value: string
}

export function markLine(events: Marker[], row: number, line: string, chapter: string) {
  const text = line.trim()
  if (!text || text.length > 170 || /[.·]{3}|…{2}/.test(text)) return
  const mark = (kind: Marker['kind'], value = '') => events.push({ row, kind, value })
  if (chapter) mark('chapter', chapter)
  if (text.length < 68) {
    const compact = text.replace(/\s/g, '')
    if (
      /^(?:附录[一二三\dA-D]?[”"、.:]?|第[一二三四五六七八九十\d]+章)?(?:部分|精选|课后|各章)?(?:练习|习题|问题|例题|思考题)?(?:的)?(?:参考)?(?:提示及解答|提示与解答|答案与提示|答案|解答|题解|解题提示|参考解答)\s*\d*$/.test(
        compact
      ) ||
      /^(?:appendix\s*(?:[a-z][.: -])?\s*)?(?:hints and solutions|solutions|answers|answer key|selected answers|hints and answers)(?:\s+(?:to|for|of)\s+(?:the\s+)?(?:selected\s+)?(?:odd[- ]numbered\s+)?(?:problems|exercises))?(?:\s+\d+)?$/i.test(
        text
      )
    )
      mark('answers')
    else if (/^(?:终章|索引|参考文献|附表|bibliography|index|references)$/i.test(text)) mark('end')
    else if (/^(?:课后)?(?:习题|练习题?|问题|exercises|problems)(?:\s*[\d.]+)?$/i.test(text)) mark('exercises')
  }
  const section = /^(?:§\s*|(?:section|sec\.)\s+)(\d{1,3})(?!\d|\.\d)(?=[.:、\s]|$)|^第\s*(\d{1,3})\s*节/i.exec(text)
  if (section) {
    mark('section', section[1] ?? section[2])
    return
  }
  // Older English textbooks use "22. The Multiplication of Matrices." and cite "§ 22".
  const numbered = /^(\d{1,3})\.\s*([A-Z](?:[a-z]|\s)[^.?!:;=]{2,90})/.exec(text)
  if (
    numbered &&
    !/^(?:Show|Find|Determine|Prove|If|Let|When|Using|Suppose|Give|Compute|Check|Use|By|What|Which|Generalize|Do|State|Reduce)\b/.test(
      numbered[2]
    )
  ) {
    const words = numbered[2].split(/\s+/)
    if (
      words.filter((w) => /^[A-Z][a-z]/.test(w)).length >= 2 ||
      (/^[A-Z][a-z]{5,}$/.test(numbered[2]) && text.includes(numbered[2] + '.'))
    )
      mark('title', numbered[1])
  }
}

export function scopes(items: Candidate[]) {
  const events = items.flatMap((a) => (a.markers ?? []).map((e) => ({ ...e, page: a.page })))
  const implicit = new Set(events.filter((e) => e.kind === 'title').map((e) => Number(e.value)))
  const map = new Map<Candidate, { chapter: string; section: string; group: number; answers: boolean; exercise: boolean }>()
  let chapter = '',
    section = '',
    group = 0,
    answers = false,
    exercise = false,
    i = 0
  for (const s of items) {
    while (i < events.length && (events[i].page < s.page || (events[i].page === s.page && events[i].row <= s.row))) {
      const e = events[i++]
      if (e.kind === 'answers' || e.kind === 'end') {
        answers = e.kind === 'answers'
        exercise = false
        section = ''
      } else if (e.kind === 'chapter' && chapter !== e.value) {
        chapter = e.value
        section = ''
        exercise = false
        group++
      } else if (e.kind === 'exercises') exercise = true
      else if (e.kind === 'section' || (e.kind === 'title' && (implicit.has(+e.value - 1) || implicit.has(+e.value + 1)))) {
        if (section !== e.value) exercise = false
        section = e.value
      }
    }
    map.set(s, { chapter, section, group, answers, exercise })
  }
  return (s: Candidate) => map.get(s)!
}

import type { RefLink } from '../references.ts'
import { kindOf, type Candidate } from './extract.ts'
import { pair, prepare, type Row } from './features.ts'
import { byScore, excluded, rank, scanRank, type Guess } from './rank.ts'
import { predict } from './trees.ts'
import { references, slides } from './specialists.ts'
import { brackets } from './brackets.ts'
import { recover } from './recovery.ts'
import { refine } from './book.ts'
import { addPairs } from './pairing.ts'
import { applyCatalogue } from './catalog.ts'
import type { ModelOutput } from './spans.ts'

// 只接受给出方向的单数引用，遇到其他类型的声明就停止，不能一路跨章寻找。
function directional(rows: Row[]) {
  const guesses: Guess[] = []
  for (const s of rows) {
    if (s.form !== 'context' || s.bold > 0.45 || excluded(s) || s.prev === s.future) continue
    if (
      s.type === 'remark' ||
      /s\s*(?:above|below)?$/i.test(s.text) ||
      (s.text.startsWith('前') && s.pre.trimEnd().endsWith('先'))
    )
      continue
    if (
      /^\s*[:：]\s*\([a-z0-9ivx]+\)|\b(?:of|in) (?:the )?(?:previous|following|next) (?:section|chapter|page)/i.test(
        s.post.slice(0, 32)
      )
    )
      continue
    const step = s.future ? 1 : -1
    for (let i = 1; i <= (s.future ? 6 : 20); i++) {
      const t = rows[s.id + i * step]
      if (!t || Math.abs(s.page - t.page) > 1) break
      if (
        !t.heading ||
        !t.num ||
        !((t.form === 'explicit' && (t.bol || t.bold > 0.45)) || t.ordered || (t.form === 'tag' && t.eol && t.x > 0.5))
      )
        continue
      const gap = (t.row - s.row) * step
      if (s.page === t.page && gap <= 0) continue
      if (s.type !== t.type && t.type === 'equation') continue
      if (s.type !== t.type || (s.page === t.page && s.future && gap > 12)) break
      if (s.type === 'equation' && (t.page !== s.page || i > 2 || gap > (i === 2 ? 12 : 4))) break
      if ((s.type === 'example' || s.type === 'exercise') && i > 10) break
      const score = (0.56 + 0.16 * s.role[2] + 0.17 * predict('pair', pair(s, t))[0] + 0.11 * t.role[1]) * (1 - s.role[1])
      if (score >= 0.49) guesses.push({ s, t, score })
      break
    }
  }
  return guesses
}

/** 阅读器已有编号和章节解析。本地模型只提出补充，歧义处宁可留空。 */
export function resolve(candidates: Candidate[]) {
  return resolveModel(candidates).links
}

export function resolveModel(candidates: Candidate[]): ModelOutput {
  const all = candidates.filter((a) => !a.supplemental)
  const items = all.filter((a) => !a.extended)
  const rows = prepare(items)
  const output = new Map<number, RefLink[]>()
  const targets = new Set(rows.filter((x) => x.heading).map((x) => x.id))
  const sources = new Set<number>()
  function accept(guesses: Guess[]) {
    for (const { s, t } of guesses.sort(byScore)) {
      if (targets.has(s.id) || sources.has(s.id) || sources.has(t.id) || s === t) continue
      if (s.num && t.num !== s.num && s.stem !== t.num && !(s.scan && t.num.replaceAll('.', '') === s.num.replaceAll('.', '')))
        continue
      if (s.form === 'tag' && t.type !== 'equation' && t.type !== 'unknown') continue
      if (s.form === 'explicit' || s.form === 'list') {
        if (t.type !== s.type && !(t.type === 'unknown' && t.bol)) continue
      }
      if (s.form === 'context' && ((s.prev && s.future) || (s.prev && s.id < t.id) || (s.future && s.id > t.id))) continue
      const kind = t.type === 'unknown' ? s.type : t.type
      if (kind === 'unknown') continue
      if (!output.has(s.page)) output.set(s.page, [])
      output.get(s.page)!.push({ segments: s.segments, label: s.text, target: { ...t.at, label: t.text, kind, number: t.num } })
      sources.add(s.id)
      targets.add(t.id)
    }
  }
  const deck = slides(rows)
  if (deck) accept(deck)
  accept(rank(rows))
  if (!deck) accept(references(rows))
  accept(directional(rows))
  if (rows.length && rows.filter((x) => x.scan).length * 2 >= rows.length) {
    // 扫描版常把“2.34 定理”拆成相邻文字项。打分时按“定理 2.34”理解，点击区域不变。
    const reordered = items.map((item) => {
      if (!item.bol || !['bare', 'tag', 'ordinal'].includes(item.form)) return item
      const match =
        /^\s*[.、:。]?\s*(定义|命题|定理|引理|推论|例题|例|注记|性质|习题|theorem|proposition|lemma|corollary|definition|exercise|example)/i.exec(
          item.post
        )
      return match
        ? {
            ...item,
            kind: kindOf(match[1]),
            form: 'explicit' as const,
            text: match[1] + ' ' + item.num,
            post: item.post.slice(match[0].length),
          }
        : item
    })
    accept(scanRank(prepare(reordered)))
  }
  accept(brackets(rows))
  const expanded = items.length === all.length ? rows : prepare(all)
  recover(expanded, output)
  refine(candidates, output)
  addPairs(expanded, output)
  return { links: output, overrides: applyCatalogue(candidates, output) }
}

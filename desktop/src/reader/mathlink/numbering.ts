import { kindOf, keyword, type Candidate as C } from './extract.ts'
import type { RefKind } from '../references.ts'
import type { Offer } from './book.ts'
import type { scopes } from './structure.ts'
import { groupBy } from './features.ts'

type Scope = ReturnType<typeof scopes>
const ordered = new RegExp(
  '^\\s*[.:、]?\\s*(?:[⋆*★]+\\s*)?(?:[a-z]{1,16}[- ]+){0,4}?(' + keyword + ')(?=[.\\s(:/]|$|[一-龥])', 'i'
)
const equationCue = /(?:不等式|等式|公式|关系式|式|由|代入|根据|利用|联立|见|\b(?:from|using|by|see|equations?|eqs?\.?))\s*$/i
const circleJoin = /(?:[①-⑳❶-❿][′’']?\s*(?:[、,，–—~与及和或]|以及|and|or|to)\s*)+$/i

function letterHead(t: C): RefKind | undefined {
  if (!t.bol || t.wrapped) return
  if (t.kind === 'unknown') {
    const match = ordered.exec(t.suffix)
    if (match && !/^\s*[.:]?\s*(?:and|or|of|in|see|from|by|is|implies)\b/i.test(t.suffix)) return kindOf(match[1])
  } else if (/^\s*(?:[.:、]\s*)?(?:设|若|求|证明|Show\b|Let\b|Prove\b|Find\b|Suppose\b|If\b)/i.test(t.suffix))
    return t.kind
}

// A source may be a bare list member. Only accept a full, unique, explicitly typed book heading.
function letters(items: C[], scope: Scope, offer: Offer) {
  const heads = new Map<C, RefKind>()
  for (const t of items) {
    const kind = letterHead(t)
    if (kind && !scope(t).answers) heads.set(t, kind)
  }
  // A line may end in a reference like "Exercise 2.4.C." Keep weak type-first
  // headings only in books that don't use the number-first convention for this type.
  const numberFirst = new Set([...heads].filter(([t]) => t.kind === 'unknown').map(([, k]) => k))
  for (const t of items) {
    if (t.kind !== 'unknown' && t.bol && !t.wrapped && !scope(t).answers && !numberFirst.has(t.kind) &&
        /^\s*[.:、]\s+[\p{Lu}一-龥]/u.test(t.suffix)) heads.set(t, t.kind)
  }
  const index = groupBy([...heads.keys()], (t) => t.num)
  for (const s of items) {
    if (heads.has(s) || /^\s*(?:\.{3}|…)/.test(s.suffix)) continue
    const matches = index.get(s.num)?.filter((t) => s.kind === 'unknown' || heads.get(t) === s.kind)
    if (matches?.length === 1) offer('number', s, matches[0], heads.get(matches[0])!)
  }
}

// Keep circled numbers distinct from parenthesized numbers, including primes such as ④′.
function circles(items: C[], scope: Scope, offer: Offer) {
  const labels = items.filter((t) => t.eol && t.r >= 0.63 && !equationCue.test(t.prefix.replace(circleJoin, '')))
  const index = groupBy(labels, (t) => t.num)
  for (const s of items) {
    if (!equationCue.test(s.pre.replace(circleJoin, ''))) continue
    const targets = index.get(s.num)?.filter((t) =>
      t !== s && scope(t).group === scope(s).group && t.page <= s.page && s.page - t.page <= 8 &&
      (t.page !== s.page || t.row < s.row)
    )
    if (targets?.length === 1) offer('number', s, targets[0], 'equation')
  }
}

const bracket = /^(?:\(\d+(?:\.\d+)*\)|〔\d+(?:\.\d+)*〕|【\d+(?:\.\d+)*】)$/
const sequence = /(?:\s*(?:\(\d+(?:\.\d+)*\)|〔\d+(?:\.\d+)*〕|【\d+(?:\.\d+)*】)\s*(?:[,，、]|[和与及或至到–—~]|以及|and|or|to)\s*(?:(?:and|or)\s+)?)+$/i
const listStart = /(?:\b(?:see|by|from|using|in|apply|as|of|with)|[见据由按用与和及对如将])\s*$/i
const plural = /(?:theorems|lemmas|examples|exercises|definitions|propositions|corollaries|equations|figures|tables)\b/i

function lists(items: C[], scope: Scope, offer: Offer) {
  const heads = new Set<C>()
  for (const t of items) {
    if (t.notation || scope(t).answers || !t.num || t.wrapped) continue
    if (t.form === 'tag' && t.r > 0.65 && t.eol && bracket.test(t.text) &&
        !equationCue.test(t.prefix.replace(sequence, ''))) heads.add(t)
    // A line starting "formula (1)." can be the end of a prose sentence.
    // For equations, accept only the display tags above.
    if (t.form === 'explicit' && t.kind !== 'equation' && t.bol && !t.extended &&
        /^\s*(?:[.:、(]|设|若|求|证明|Show\b|Let\b|Prove\b|Find\b|Suppose\b|If\b)/i.test(t.suffix))
      heads.add(t)
  }
  const byNumber = groupBy([...heads], (t) => t.kind + '/' + t.num)
  function add(s: C) {
    if (heads.has(s) || !/^\d{1,4}(?:\.\d{1,4}){0,4}$/.test(s.num)) return
    const options = byNumber.get(s.kind + '/' + s.num)
    if (!options?.length || s.kind === 'unknown') return
    const local = options.filter((t) => scope(t).group === scope(s).group)
    const selected = local.length ? local : options
    if (selected.length !== 1) return
    const t = selected[0]
    if (!s.num.includes('.') && (!local.length || Math.abs(t.page - s.page) > 8)) return
    offer('number', s, t, s.kind)
  }
  let first: C | undefined
  for (const s of items) {
    if (s.notation || s.supplemental) continue
    if (s.form === 'tag' && bracket.test(s.text) && equationCue.test(s.pre.replace(sequence, ''))) add(s)
    if (s.extended) continue
    if (s.form === 'list' && first && first.kind === s.kind && first.page === s.page &&
        s.row <= first.row + 1 && first.num.split('.').length === s.num.split('.').length) {
      add(first)
      add(s)
    } else {
      first = s.form === 'explicit' && (plural.test(s.text) || listStart.test(s.pre)) ? s : undefined
    }
  }
}

export function numberedReferences(items: C[], scope: Scope, offer: Offer) {
  letters(items.filter((s) => s.notation === 'letter'), scope, offer)
  circles(items.filter((s) => s.notation === 'circle'), scope, offer)
  lists(items, scope, offer)
}

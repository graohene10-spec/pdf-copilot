import type { Candidate } from './extract.ts'
import type { Offer } from './book.ts'
import type { RefKind } from '../references.ts'

// Cross-language matches require an actual title or parenthesized alias in this volume.
const families = [
  ['chain rule', '链式法则', '链锁法则', '链式规则', '锁链规则', '复合函数求导法则'],
  ['product rule', '乘积法则', '乘法法则'],
  ['quotient rule', '商法则', '商的求导法则'],
  ['inverse function theorem', '反函数定理', '逆函数定理'],
  ['implicit function theorem', '隐函数定理'],
  ['mean value theorem', '中值定理', '微分中值定理'],
  ['intermediate value theorem', '介值定理'],
  ['fundamental theorem of calculus', '微积分基本定理'],
  ['Fubini theorem', '富比尼定理', '富宾尼定理', '福比尼定理'],
  ['Stokes theorem', '斯托克斯定理', '斯托克司定理'],
  ['Green theorem', '格林定理', '格林公式'],
  ['Taylor theorem', '泰勒定理', '泰勒公式'],
  ['Rolle theorem', '罗尔定理', '洛尔定理'],
  ['Cauchy Schwarz inequality', '柯西施瓦茨不等式', '柯西施瓦兹不等式'],
  ['Gauss Bonnet theorem', '高斯博内定理', '高斯博内公式'],
  ['Pythagorean theorem', '勾股定理', '毕达哥拉斯定理'],
  ['Fermat last theorem', '费马大定理', '费尔马大定理', '费马最后定理'],
  ['Heine Borel theorem', '海涅博雷尔定理', '有限覆盖定理'],
  ['dominated convergence theorem', '控制收敛定理', '支配收敛定理'],
  ['monotone convergence theorem', '单调收敛定理'],
  ['Cayley Hamilton theorem', '凯莱哈密顿定理', '哈密顿凯莱定理'],
  ['Hahn Banach theorem', '哈恩巴拿赫定理'],
  ['Banach fixed point theorem', '巴拿赫不动点定理'],
  ['Zorn lemma', '佐恩引理', '左恩引理'],
  ['Fatou lemma', '法图引理', '法杜引理'],
]
const normalize = (name: string) =>
  name
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/^(?:the|a|an)\s+/, '')
    .replace(/[^\p{L}\p{N}]/gu, '')
const family = new Map(families.flatMap((group, i) => group.map((s) => [normalize(s), i] as const)))
const suffix = /(?:定理|命题|法则|准则|规则|公式|不等式|引理|原理|恒等式|公理)$/
const eng = /(?:theorem|inequality|formula|lemma|identity|rule|criterion|principle|axiom)$/i
const generic =
  /^(?:一个|两个|下列|下述|另一|以上|如下|上面|下面|我们|这个|那个|这些|本节|下个|前述|上述|以下|基本|相应|previous|following|preceding|next|last|another|above|below|first|second|third|this|such)(?:定理|命题|公式|引理|theorem|lemma|rule|formula)$/
function key(raw: string) {
  const text = raw
    .trim()
    .replace(
      /^(?:满足|而|关于|得到|根据|或者|称作|应用|证明|使用|现由|借助|按照|通过|所谓|结合|此即|就是|再由|从而|可用|和|或|由|按|用|依|称|及|从|与|对|是|再|据|当|该|证|这|的)+/,
      ''
    )
  const tag = normalize(text)
  return !generic.test(tag) &&
    ((suffix.test(tag) && tag.replace(suffix, '').length >= 2) || (eng.test(tag) && tag.replace(eng, '').length >= 3))
    ? tag
    : ''
}
const zh = /[一-龥a-zÀ-ž–—-]{2,22}?(?:定理|命题|不等式|公式|规则|恒等式|准则|法则|原理|公理)/gi
const english =
  /(?:[a-zÀ-ž][a-zÀ-ž'’–—-]*\s+){1,6}(?:theorem|lemma|inequality|identity|formula|principle|criterion|rule|axiom)\b/gi
const after = /^(?:\s*[。.:”"'、\-]?\s*)(?:若|设|任|令|对于|如果|假设|给定|当|每个|任何|在|let\b|suppose\b|if\b|for\b)/i
function aliases(t: Candidate) {
  const values = new Set<string>()
  if (!t.bol || t.wrapped || /[.·]{3}|…{2}|[oe]{5}/i.test(t.suffix)) return values
  const add = (raw: string) => {
    const k = key(raw)
    if (k) values.add(k)
  }
  if (t.form === 'named') {
    if (after.test(t.suffix) || t.eol || /^[.:。]/.test(t.suffix.trim())) add(t.text)
    return values
  }
  if (t.form !== 'explicit' && t.form !== 'ordinal' && t.form !== 'bare') return values
  if (t.form === 'explicit' && (!t.num || t.kind === 'figure' || t.kind === 'table')) return values
  let title = t.suffix.trim()
  if (/^[({【]$/.test(title)) {
    const prev = t.pre.match(/([一-龥]{4,17})\s*[)}】]/)
    if (prev) add(prev[1])
  }
  if (!title) return values
  title = title.replace(/^[.、:：。]\s*/, '')
  // Only accept an alias near the start. A theorem mentioned in the body is not its title.
  const m = /^[({【“]([^(){}【】]{2,65})[)}】”]/.exec(title)
  if (m) {
    add(m[1])
    if (t.kind === 'theorem' && /^[A-ZÀ-Ž][\p{L}–— -]{2,38}$/u.test(m[1]) && !eng.test(m[1])) add(m[1] + ' theorem')
  }
  const field = title.replace(/(?<=[一-龥])\s*[-—–]\s*(?=[一-龥])/g, '-')
  const start = field.replace(/^(?:证明|验证|证|试证|求证)\s*/, '')
  for (const z of start.matchAll(zh)) {
    if (z.index > 1) continue
    const tail = start.slice(z.index + z[0].length)
    if (!tail || /^\s*(?:[。.)}”】:、,]|设|若|假|令)/.test(tail)) {
      add(z[0])
      if (/[—–-]/.test(z[0])) add(z[0].split(/[—–-]/).at(-1)!)
    }
  }
  if (t.kind === 'exercise') {
    const alias = /^(?:证明|验证|试证)[^()]{1,14}\(([^()]{3,20})\)/.exec(title)
    if (alias) add(alias[1])
  }
  for (const z of start.matchAll(english))
    if (z.index <= 1 && /^\s*(?:[.:)]|$)/.test(start.slice(z.index + z[0].length))) add(z[0])
  return values
}
export function namedReferences(items: Candidate[], offer: Offer) {
  const index = new Map<string, Set<Candidate>>()
  const lookup = (n: string) => index.get(n) ?? new Set<Candidate>()
  const formal = new Set<Candidate>()
  const following = new Map<Candidate, Candidate>()
  const fuzzy = new Map<string, string[]>()
  for (const [i, t] of items.entries()) {
    if (t.form === 'named' && t.bol && t.eol) {
      const heading = items
        .slice(i + 1, i + 6)
        .find(
          (x) =>
            x.page === t.page &&
            x.bol &&
            x.row > t.row &&
            x.row - t.row <= 4 &&
            x.form === 'bare' &&
            /^\s*(?:定理|引理|命题|Theorem\b|Lemma\b)/i.test(x.suffix)
        )
      if (heading) following.set(t, heading)
    }
    for (const n of aliases(t)) {
      if (!index.has(n) && suffix.test(n) && n.length >= 5) {
        const id = n.slice(-2) + n.length
        if (!fuzzy.has(id)) fuzzy.set(id, [])
        fuzzy.get(id)!.push(n)
      }
      if (!index.has(n)) index.set(n, new Set())
      index.get(n)!.add(following.get(t) ?? t)
      formal.add(t)
    }
  }
  for (const s of items) {
    if (
      s.form !== 'named' ||
      formal.has(s) ||
      !s.text ||
      s.kind === 'unknown' ||
      /^\s*[\d.]+(?:\s+[一-龥]{1,4}\s*[-–]?)?\s*$/.test(s.prefix) ||
      /(?:\bcalled|\bknown as|\breferred to as)\s+(?:the\s+)?$/i.test(s.prefix) ||
      /[.·]{3}|…{2}|[oe]{5}/i.test(s.suffix) ||
      /(?:theorem|lemma|rule|定理|命题|公式|习题|练习)\s*[\d.-]*\s*\(\s*$/i.test(s.prefix)
    )
      continue
    const n = key(s.text)
    if (!n) continue
    const same = lookup(n)
    const pool = new Set(same)
    const group = family.get(n)
    if (!pool.size && group !== undefined) for (const v of families[group]) for (const t of lookup(normalize(v))) pool.add(t)
    // OCR often breaks a hyphenated surname at the dash. Require a matching other half.
    if (!pool.size && suffix.test(n) && n.length === 4) {
      const left = /([一-龥]{2})\s*[-—–]\s*$/.exec(s.prefix)?.[1]
      if (left)
        for (const [name, anchors] of index) {
          if (name.length !== n.length || name.slice(-2) !== n.slice(-2) || [...n].filter((c, i) => c !== name[i]).length !== 1)
            continue
          for (const t of anchors) if (t.suffix.replace(/\s/g, '').includes(left) && Math.abs(t.page - s.page) <= 4) pool.add(t)
        }
    }
    if (!pool.size && suffix.test(n) && n.length >= 5) {
      for (const other of fuzzy.get(n.slice(-2) + n.length) ?? []) {
        // Damage to a single character, with both the kind and a distinctive stem left intact.
        if ([...n].filter((ch, i) => ch !== other[i]).length !== 1) continue
        for (const t of lookup(other)) if (Math.abs(t.page - s.page) <= 6) pool.add(t)
      }
    }
    const numbered = [...pool].filter((t) => t.form === 'explicit')
    const targets = numbered.length ? numbered : [...pool]
    if (targets.length !== 1) continue
    const t = targets[0]
    if (s.page === t.page && Math.abs(s.row - t.row) <= 1 && (s.row === t.row || /^[({]$/.test(t.suffix.trim()))) continue
    if (s.bol && !/^(?:满足|由|按|根据|利用)/.test(s.text) && !after.test(s.post) && !s.suffix.trim()) continue
    if (t.page > s.page + 3 && (!same.size || t.form !== 'explicit')) continue
    const kind: RefKind = t.kind === 'unknown' || t.form === 'ordinal' ? s.kind : t.kind
    offer('name', s, t, kind, same.has(t) && t.form === 'explicit' && t.kind === s.kind && Math.abs(t.page - s.page) <= 12)
  }
}

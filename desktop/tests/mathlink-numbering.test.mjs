import test from 'node:test'
import assert from 'node:assert/strict'
import { createExtractor } from '../src/reader/mathlink/extract.ts'
import { resolve } from '../src/reader/mathlink/resolve.ts'
import { supplement } from '../src/reader/mathlink/client.ts'
import { serializeReferences, deserializeReferences } from '../src/reader/reference-cache.ts'

function scan(...pages) {
  const extract = createExtractor()
  const rows = pages.flatMap((lines, i) =>
    extract({
      page: i + 1,
      view: [0, 0, 600, 800],
      items: lines.map((s, j) => {
        const [str, x, y] = typeof s === 'string' ? [s, 40, 730 - 32 * j] : s
        return { str, width: str.length * 7, height: 12, transform: [12, 0, 0, 12, x, y] }
      }),
    })
  )
  return { rows, links: resolve(rows) }
}
const hits = (links, p) => (links.get(p) ?? []).map((x) => [x.label, x.target.page, x.target.label])

test('完整字母层级可指向编号在前的标题，保留 I 和 O，分别链接并列项和跨页后文', () => {
  const { links } = scan(
    ['For Z[x] use Exercises 6.2.I, 6.2.O, and 6.2.F.', 'See Exercise 6.2.F of [Lee].'],
    ['6.2.F. EASY EXERCISE. Factor the polynomial.', '6.2.I. IMPORTANT EXERCISE. Compute the degree.'],
    ['6.2.O. EXERCISE. Give a counterexample.']
  )
  assert.deepEqual(hits(links, 1), [
    ['Exercises 6.2.I', 2, '6.2.I'],
    ['6.2.O', 3, '6.2.O'],
    ['6.2.F', 2, '6.2.F'],
  ])
  assert.deepEqual(hits(links, 2), [])
})

test('小写 l 和 o 留给 OCR 数字纠错，大写 I 和 O 作为独立字母尾号', () => {
  const { rows } = scan(['定理 3.3.l 设函数连续。', '由式(3.4.o)可得。', 'See Exercises 3.3.I and 3.4.O.'])
  assert.deepEqual(rows.filter(x => x.notation === 'letter').map(x => x.num), ['3.3.I', '3.4.O'])
  assert.ok(rows.some(x => x.extended && x.num === '3.3.1'))
  assert.ok(rows.some(x => x.extended && x.num === '3.4.0'))
})

test('不吞掉下一句的 A，不把不同类别、外部文献或重号当作唯一编号', () => {
  const { rows, links } = scan(
    ['2.3.C. EXERCISE. Find a root.', '2.3.D. EXERCISE. Prove the claim.'],
    ['2.3.C. EXERCISE. Give another proof.'],
    ['See Theorem 2.3.D.', 'Use Exercise 2.3.C.', 'See [Xu, Exercise 2.3.D].', 'By Exercise 2.3. A proof follows.']
  )
  assert.equal(rows.some((x) => x.text.includes('2.3. A')), false)
  assert.deepEqual(hits(links, 3), [])
})

test('模型仅补全被截短的前缀，原始索引保持不变，缓存重放后保留完整点击区间', () => {
  const { links } = scan(['4.1.B. EXERCISE. Find the limit.'], ['Use Exercise 4.1.B here.'])
  const full = links.get(2)[0]
  const prefix = { label: 'Exercise 4.1', target: { ...full.target, label: 'Exercise 4.1', number: '4.1', page: 2 },
    segments: [{item: 0, start: 4, end: 16}] }
  const rules = new Map([[2, [prefix]]])
  const result = supplement(rules, links)
  assert.equal(result.count, 1)
  assert.deepEqual(result.links.get(2), [full])
  assert.deepEqual(full.segments, [{ item: 0, start: 4, end: 18 }])
  assert.equal(rules.get(2)[0], prefix)
  const id = JSON.stringify([['test'], 2, 10, 'aaa'])
  const stored = deserializeReferences(serializeReferences(result.delta, id, '6.4'), id, '6.4', 2)
  assert.deepEqual(supplement(rules, stored.links).links, result.links)
  const neighbor = { ...prefix, segments: [{item: 0, start: 17, end: 19}] }
  assert.equal(supplement(new Map([[2, [prefix, neighbor]]]), links).count, 0)
})

test('圆圈式号和括号式号分开处理，支持撇号并跳过正文分项与无依据的数字', () => {
  const { links } = scan(
    [['(2)', 505, 720], ['②', 505, 660], ['③', 505, 600], ['②′', 505, 540]],
    ['由不等式②、③和②’得证。', '名单②、③。', '② 任一正数。', '由式(2)得证。']
  )
  const result = hits(links, 2)
  assert.deepEqual(result.filter(([label]) => /[②③]/.test(label)), [
    ['②', 1, '②'], ['③', 1, '③'], ['②’', 1, '②′'],
  ])
  assert.ok(result.some(([, , target]) => target === '(2)'))
})

test('中英文并列编号、特殊括号和范围仅生成有真实文字的落点', () => {
  const { links } = scan(
    ['Theorem 4.1. Let x be a root.', 'Theorem 4.2. Let y be a root.', 'Theorem 4.3. Let z be a root.'],
    [['〔2.1〕', 500, 730], ['〔2.2〕', 500, 670], ['〔2.3〕', 500, 610]],
    ['See Theorems 4.1, 4.2, and 4.3.', '由定理4.1以及4.3可得。', '由式〔2.1〕～〔2.3〕可得。']
  )
  const result = hits(links, 3)
  assert.deepEqual(result.map((x) => x[2]).sort(), [
    'Theorem 4.1', 'Theorem 4.1', 'Theorem 4.2', 'Theorem 4.3', 'Theorem 4.3', '〔2.1〕', '〔2.3〕'
  ])
})

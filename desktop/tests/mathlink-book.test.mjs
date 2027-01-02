import test from 'node:test'
import assert from 'node:assert/strict'
import { createExtractor } from '../src/reader/mathlink/extract.ts'
import { resolve } from '../src/reader/mathlink/resolve.ts'
import { refine } from '../src/reader/mathlink/book.ts'

function book(...pages) {
  const extract = createExtractor()
  return pages.flatMap((lines, i) =>
    extract({
      page: i + 1,
      view: [0, 0, 600, 800],
      items: lines.map((str, j) => ({
        str,
        width: str.length * 8,
        height: 12,
        transform: [12, 0, 0, 12, /^\(\d+[sS]?\)$/.test(str) ? 500 : 55, 725 - j * 35],
        fontName: 'ocr',
      })),
    })
  )
}
const destinations = (items, page) =>
  resolve(items)
    .get(page)
    ?.map((l) => [l.label, l.target.page, l.target.label]) ?? []
test('明示节号优先于本节重号，前置和后置节号均可跨页', () => {
  const items = book(
    ['§ 1. Spaces', 'Theorem 1. A closed subspace is complete.'],
    ['§ 2. Maps', 'Theorem 1. Every isometry is continuous.'],
    ['§ 3. Applications', 'By Theorem 1, § 1, the space is complete.', 'As in §2, Theorem 1, use continuity.']
  )
  const links = resolve(items)
    .get(3)
    .filter((l) => l.label === 'Theorem 1')
  assert.deepEqual(links.map((l) => [l.segments[0].item, l.target.page]).sort(), [
    [1, 1],
    [2, 2],
  ])
})
test('局部式号使用同章同节的连续边栏编号，不把当前节的 (2) 当作 (1.2)', () => {
  const items = book(['第1章', '§1. 函数', '(1)', '(2)'], ['§2. 积分', '(1)', '(2)', 'Using (1.2), we obtain the result.'])
  assert.deepEqual(
    destinations(items, 2).filter(([label]) => label === '(1.2)'),
    [['(1.2)', 1, '(2)']]
  )
})
test('仅含标题的分隔页也能标记答案区，重复题号不直接认成答案', () => {
  const body = ['练习 2.1.3 求此方程的实数解。', '练习 2.1.4 证明根是唯一的。']
  const answers = ['练习 2.1.3 答案如下。', '练习 2.1.4 使用反证法。']
  const refs = destinations(book(body, ['习题答案'], answers), 3)
  assert.deepEqual(refs.sort(), [
    ['练习 2.1.3', 1, '练习 2.1.3'],
    ['练习 2.1.4', 1, '练习 2.1.4'],
  ])
  const empty = new Map()
  refine(book(body, body), empty)
  assert.equal(empty.size, 0)
})
test('Ans. 中的字母分项回指同题语境的小问', () => {
  const items = book(['(a) Let n be even.', '(b) Let n be odd.', 'Ans. (a) 15, (b) 12.'])
  const links = resolve(items).get(1)
  assert.deepEqual(links.map((x) => [x.segments[0].item, x.label, x.target.y]).sort(), [
    [2, '(a)', 737],
    [2, '(b)', 702],
  ])
})
test('具名引用可匹配另一语种的标题和有限的单字 OCR 误读', () => {
  const items = book(
    ['定理 3.7 (富比尼定理) 设函数绝对可积。', '定理 3.8 (费尔马大定理) 设 n 大于 2。'],
    ['Apply Fubini’s theorem to this integral.', '由狼尔马大定理可知。']
  )
  assert.deepEqual(destinations(items, 2).sort(), [
    ['Fubini’s theorem', 1, '定理 3.7'],
    ['狼尔马大定理', 1, '定理 3.8'],
  ])
})
test('OCR 异常只校验编号，保留 PDF.js 原始字符位置', () => {
  const mention = '由定理 3.5.3 可知。'
  const items = book(['定理 3.5$.3 每个紧空间上连续实函数有界。'], [mention])
  const link = resolve(items).get(2)[0]
  assert.equal(link.target.number, '3.5.3')
  assert.equal(link.target.page, 1)
  const [part] = link.segments
  assert.equal(mention.slice(part.start, part.end), '定理 3.5.3')
  const tags = book(['(604)', '(60s)', '(606)', 'We use (605) above.'])
  assert.ok(destinations(tags, 1).some(([s, , t]) => s === '(605)' && t === '(60s)'))
})
test('拒绝外部引用、无依据的数字纠错和有歧义的别名', () => {
  const foreign = book(
    ['§ 1. Spaces', 'Theorem 2. Let X be compact.'],
    ['§ 2. Sets', 'Theorem 2. Let S be finite.'],
    ['See Theorem 2, § 5, in [9].']
  )
  assert.deepEqual(destinations(foreign, 3), [])
  for (const input of [
    [['定理 3.5$.3 设函数光滑。'], ['见文献[3]的定理 3.5.3。', 'See Theorem 3.5.3 in [7].']],
    [['定理 8.1 (隐函数定理) 设函数光滑。', '定理 8.2 (隐函数定理) 设函数解析。'], ['由隐函数定理可得结论。']],
    [['(60s)', 'We use (605) above.']],
    [['定理 3.5$.3 设函数光滑。', '定理 3.5$.3 设函数连续。'], ['由定理 3.5.3 可知。']],
    [
      ['§1. Tasks', 'Theorem 1. Let X be compact.'],
      ['§2. Sets', 'By Theorem 1, § 8, we are done.'],
    ],
  ]) {
    const out = new Map()
    refine(book(...input), out)
    assert.equal(out.size, 0, JSON.stringify(input))
  }
})

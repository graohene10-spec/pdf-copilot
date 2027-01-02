import test from 'node:test'
import assert from 'node:assert/strict'
import { createExtractor } from '../src/reader/mathlink/extract.ts'
import { resolveModel } from '../src/reader/mathlink/resolve.ts'
import { supplement } from '../src/reader/mathlink/client.ts'
import { serializeReferences, deserializeReferences } from '../src/reader/reference-cache.ts'

function scan(...sections) {
  const extract = createExtractor()
  const items = sections.flatMap((lines, i) => extract({
    page: i + 1,
    view: [0, 0, 600, 800],
    items: lines.map((value, j) => {
      const [str, x] = Array.isArray(value) ? value : [value, 45]
      return { str, width: str.length * 7, height: 12, transform: [12, 0, 0, 12, x, 750 - j * 28], fontName: 'ocr' }
    }),
  }))
  return { items, result: resolveModel(items) }
}

function hits(index, page, item) {
  return (index.get(page) ?? []).filter(l => l.segments[0].item === item)
    .sort((a, b) => a.segments[0].start - b.segments[0].start)
    .map(l => [l.label, l.target.page, l.target.label])
}

test('同一页的节边界和空白分隔页生效，重复页眉不重置小节，完整限定可跨章', () => {
  const { result } = scan(
    ['第一章'], ['第一节', '定理 1 设 x 为实数。', '第二节', '定理 1 设 y 为复数。'],
    ['第一章', '由定理 1 可知。', '根据上一节的定理 1 可知。'],
    ['第二章', '第一节', '定理 1 设 z 为整数。', '根据第一章第二节的定理 1 可知。', '由第一章定理 1 可知。']
  )
  const loc = (page, line) => result.links.get(page)?.find(l => l.segments[0].item === line)?.target
  assert.equal(loc(3, 1)?.y, 678)
  assert.equal(loc(3, 2)?.y, 734)
  assert.deepEqual([loc(4, 3)?.page, loc(4, 3)?.y], [2, 678])
  assert.equal(loc(4, 4), undefined)
  assert.deepEqual(hits(result.links, 4, 2), [])
})

test('行首的复合章节引用不改变当前位置，并列项共用后置章号，外部引用跳过', () => {
  const heads = ['Section 1', 'Theorem 2. Let x be real.', 'Theorem 3. Let y be positive.']
  const { result } = scan(['Chapter I', ...heads], ['Chapter II', ...heads,
    'Chapter I, Section 1, Theorem 2 gives a bound.',
    'By Theorem 2 we obtain the result.',
    'See Theorems 2 and 3 of Chapter I.',
    'See [7, Chapter I, Theorem 2].',
    'By Theorem 3 of Section 1 of Chapter I the claim follows.'])
  assert.deepEqual(hits(result.links, 2, 4), [['Theorem 2', 1, 'Theorem 2']])
  assert.deepEqual(hits(result.links, 2, 5), [['Theorem 2', 2, 'Theorem 2']])
  assert.deepEqual(hits(result.links, 2, 6), [['Theorems 2', 1, 'Theorem 2'], ['3', 1, 'Theorem 3']])
  assert.deepEqual(hits(result.links, 2, 7), [])
  assert.deepEqual(hits(result.links, 2, 8), [['Theorem 3', 1, 'Theorem 3']])
})

test('跨行章号只限定前一条引用，章标题可混用数字与有相邻章佐证的 OCR 罗马数字', () => {
  const statement = 'THEOREM 4. Let x be real.'
  const { links } = scan(['CHAPTER 1', 'Section 12', statement], ['CHAPTER It', statement],
    ['CHAPTER III', statement, 'By Theorem 4,', 'Chapter I (Section 12), we have the result.',
      'From Theorem 4 we know the claim.', 'Compare Theorem 4 of Chapter II.']).result
  assert.deepEqual(hits(links, 3, 2), [['Theorem 4', 1, 'THEOREM 4']])
  assert.deepEqual(hits(links, 3, 4), [['Theorem 4', 3, 'THEOREM 4']])
  assert.deepEqual(hits(links, 3, 5), [['Theorem 4', 2, 'THEOREM 4']])
})

test('节内小号保留所属节，答案区带句点的标题不能漏识别，后续题组不挤掉本页的原题', () => {
  const { result } = scan(['Chapter I', '§21 Geometry', '21.1. Simple surfaces', 'Figure 88. A model',
    '21.2. Plane curves', 'Exercises', '1. Find an example.', '2. From the answer to Ex. 1 show that x is positive.'],
    ['1. Find another example.', '2. Show that y is real.', 'See Figure 88 of §21.'],
    ['ANSWERS.'], ['§21 Geometry', '1. Impossible.', '2. Impossible.'],
    ['§22 Curves', '1. Impossible.', '2. Impossible.'])
  assert.deepEqual(hits(result.links, 1, 7), [['Ex. 1', 1, '1.']])
  assert.deepEqual(hits(result.links, 2, 2), [['Figure 88', 1, 'Figure 88']])
  for (const page of [4, 5]) for (const link of result.links.get(page) ?? []) assert.ok(link.target.page < 3)
})

test('引用 Art. 时区分同号题目和正文条目，跨条目回指公式', () => {
  const { result } = scan(['Chapter I', 'Exercises', '29. Find the perimeter.', '30. Show that x is positive.'],
    ['28. First result. Let x be real.', '29. Derivative of a power. Let u be a function.', ['(6)', 500]],
    ['30. Explicit functions. Let u be positive.', ['(6)', 500], 'Hence, using (6), Art. 29, we have the result.'])
  assert.deepEqual(hits(result.links, 3, 2), [['(6)', 2, '(6)']])
})

test('答案不能回退到另一节或小结，复习题单独成组，损坏的答案分隔不会沿用上一节', () => {
  const { result } = scan(['第五章', '第一节', '习题', '1. 画出抛物线。', '2. 求交点。'],
    ['第二节', '1. 本节小结。', '习题', '2. 求斜率。', '3. 求面积。'],
    ['复习题', '1. 求直线方程。', '2. 求坐标。'],
    ['习题答案', '第五章', '第二节', '1. 此处题号缺失。', '2. 斜率为零。', '第 节', '3. 面积为一。'],
    ['复习题', '1. 答案如图。'])
  assert.deepEqual(hits(result.links, 4, 3), [])
  assert.deepEqual(hits(result.links, 4, 4), [['2.', 2, '2.']])
  assert.deepEqual(hits(result.links, 4, 6), [])
  assert.deepEqual(hits(result.links, 5, 1), [['1.', 3, '1.']])
})

test('带段号的罗马数字 Problem 与同章阿拉伯数字练习分别查询', () => {
  const { result } = scan(['Chapter I', '10. Problem III. Between two points draw a curve.',
    'Exercises', '2. Find the area.', '3. Determine the maximum.', 'Exercise 6. Let x be real.'],
    ['Chapter II', 'We had in Problem III of Chapter I the same condition.', 'See Exercise VI of Chapter I.'])
  assert.deepEqual(hits(result.links, 2, 1), [['Problem III', 1, 'Problem III']])
  assert.deepEqual(hits(result.links, 2, 2), [['Exercise VI', 1, 'Exercise 6']])
})

test('Ex. 1 可能指 Example 1，未标类别的题号不能覆盖临近的明确例题', () => {
  const segments = [{ item: 0, start: 0, end: 5 }]
  const src = { label: 'Ex. 1', segments }
  const previous = { ...src, target: { page: 3, label: 'Example 1', number: '1', kind: 'example' } }
  const attempt = { ...src, target: { page: 2, label: '1.', number: '1', kind: 'exercise' } }
  const result = supplement(new Map([[4, [previous]]]), {
    links: new Map([[4, [attempt]]]), overrides: new Map([[4, new Set(['0:0:5'])]]),
  })
  assert.deepEqual(hits(result.links, 4, 0), [['Ex. 1', 3, 'Example 1']])
  assert.equal(result.overrides.size, 0)
  assert.equal(result.delta.size, 0)
})

test('章节索引先定位远端目标，不受邻近候选数量限制，不串书', () => {
  const chapters = Array.from({ length: 55 }, (_, i) => [
    'Chapter ' + (i + 1), 'Section 1', 'Lemma 1. Let x be real.', 'Theorem 1. Let y be real.',
  ])
  const query = ['See Lemma 1 of Chapter 1.', 'See Theorem 1 of Chapter 2.', 'See Lemma 1 of Chapter 99.']
  const { links } = scan(...chapters, query).result
  assert.deepEqual(hits(links, 56, 0), [['Lemma 1', 1, 'Lemma 1']])
  assert.deepEqual(hits(links, 56, 1), [['Theorem 1', 2, 'Theorem 1']])
  assert.deepEqual(hits(links, 56, 2), [])
  assert.equal(scan(query).result.links.size, 0)
})

test('习题、答案和目录分区，题号丢标点时使用相邻题号校验', () => {
  const { result } = scan(
    ['CONTENTS', 'CHAPTER I. SETS', 'ANSWERS 291'],
    ['第一章', '§2 集合', '习题', '1. 求集合的补集。', '30. 求集合的基数。', ['32 c', 340], ['33 举例说明。', 340]],
    ['§3 概率', '习题', '1. 求事件概率。', '31. 证明下式。', '32. 证明独立性。', '参阅第 2 节第 32 题。'],
    ['习题答案'], ['第一章', '第二节', '1. 答案为空集。'], ['第三节', '1. 答案为零。']
  )
  assert.deepEqual(hits(result.links, 3, 5), [['第 32 题', 2, '32']])
  assert.deepEqual(hits(result.links, 5, 2), [['1.', 2, '1.']])
  assert.deepEqual(hits(result.links, 6, 1), [['1.', 3, '1.']])
})

test('限定章节时可纠正规则和排除缺章目标，缓存重放一致，规则和相邻区间不变', () => {
  const { items, result } = scan(
    ['第一章', '§1 集合', ['(1)', 500], ['(2)', 500]],
    ['第二章', '§1 空间', ['(1)', 500], ['(2)', 500], '由第一章第一节式(2)可知。', '由第八章第一节式(1)可知。']
  )
  const refs = items.filter(s => s.page === 2 && s.row >= 4 && s.kind === 'equation')
  const lines = refs.map(s => ({
    label: s.text, segments: s.segments, target: { ...s.at, number: s.num, label: '(' + s.num + ')', kind: s.kind },
  }))
  lines.push({ ...lines[0], label: '邻', segments: [{ item: 4, start: 0, end: 1 }] })
  const rules = new Map([[2, lines]])
  const original = structuredClone(rules)
  const merged = supplement(rules, structuredClone(result))
  assert.deepEqual(hits(merged.links, 2, 4), [['邻', 2, '(2)'], ['式(2)', 1, '(2)']])
  assert.deepEqual(hits(merged.links, 2, 5), [])
  assert.deepEqual(rules, original)
  const id = JSON.stringify([['book'], 2, 123, 'hash'])
  const raw = serializeReferences(rules, id, '6', false, undefined, { links: merged.delta, overrides: merged.overrides })
  const stored = deserializeReferences(raw, id, '6', 2, true)
  assert.deepEqual(supplement(stored.links, stored.model).links, merged.links)
  assert.deepEqual(deserializeReferences(raw, id, '6', 2).links, original)
  const bad = JSON.parse(raw)
  bad[6][2] = [[2, 999]]
  const fallback = deserializeReferences(JSON.stringify(bad), id, '6', 2, true)
  assert.equal(fallback.stale, true)
  assert.equal(fallback.model, undefined)
  assert.deepEqual(fallback.links, original)
})

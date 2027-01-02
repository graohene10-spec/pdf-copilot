import test from 'node:test'
import assert from 'node:assert/strict'
import { createExtractor } from '../src/reader/mathlink/extract.ts'
import { prepare } from '../src/reader/mathlink/features.ts'
import { addPairs } from '../src/reader/mathlink/pairing.ts'

function scan(...pages) {
  const extract = createExtractor()
  return prepare(pages.flatMap((lines, i) => extract({
    page: i + 1,
    view: [0, 0, 600, 800],
    items: lines.map((line, j) => {
      const [str, x] = typeof line === 'string' ? [line, 40] : line
      return { str, width: str.length * 7, height: 12, transform: [12, 0, 0, 12, x, 730 - 32 * j] }
    }),
  })).filter(x => !x.supplemental))
}

function match(rows, links = new Map()) {
  addPairs(rows, links)
  return [...links.values()].flat().map(({ label, target }) => [label, target.page, target.label])
}

test('同列式号缺右括号，标题前多出引号，保留 OCR 原文和落点', () => {
  const rows = scan(
    [['(7.21)', 500], ['(7.22', 500], ['(7.23)', 500], '命题 7.1 设集合非空。', '”命题 7.2 设映射连续。'],
    ['由(7.22)可得。', '根据命题 7.2 可知。']
  )
  assert.deepEqual(match(rows).sort(), [['(7.22)', 1, '7.22'], ['命题 7.2', 1, '命题 7.2']])
})

test('同一行有两个分项，蕴涵两端分别回到相应条件', () => {
  const rows = scan(['证明下列条件等价。', '(1) X 为闭集； (2) Y 为开集。', '(3) X 有界； (4) Y 紧。', '证明 (2) ⇒ (4)。'])
  assert.deepEqual(match(rows), [['(2)', 1, '(2)'], ['(4)', 1, '(4)']])
})

test('区分节号限定、外部引用和函数值，避免覆盖既有跳转', () => {
  const rows = scan(
    [['(1)', 500], ['(2)', 500], ['(3)', 500], '定理 3.1 设函数连续。', '定理 3.2 设区间非空。'],
    ['See [(2), §43].', 'See [(2), 43].', '参见 [12, 定理 3.2]。', '取 f(2) 为常数。', '根据定理 3.2 可知。']
  )
  const ref = rows.find(x => x.page === 2 && x.text === '定理 3.2' && x.bol === false && x.pre.endsWith('根据'))
  const links = new Map([[2, [{ segments: ref.segments, label: ref.text, target: { page: 7, label: '原有目标', x: 40, y: 90 } }]]])
  assert.deepEqual(match(rows, links), [['定理 3.2', 7, '原有目标']])
})

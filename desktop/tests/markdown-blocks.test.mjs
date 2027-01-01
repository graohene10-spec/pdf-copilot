import test from 'node:test'
import assert from 'node:assert/strict'
import { createMarkdownAnchor, MARK_LINE } from '../src/reader/markdown-anchor.ts'
import { rememberBlockHeights } from '../src/reader/markdown-blocks.ts'

test('文首留白不需要建全文行号索引，滚动后没有行号也要保留首组的滚动空间', () => {
  const scroll = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 772 }) }
  const first = { dataset: { sourceLine: '1' }, getBoundingClientRect: () => ({ top: 79 - scroll.scrollTop }) }
  const group = { style: {}, getBoundingClientRect: () => ({ height: 842, bottom: 79 - scroll.scrollTop + 842 }) }
  let scans = 0
  const { anchorAt } = createMarkdownAnchor({
    scroll, body: { querySelector: () => first }, sourceBlocks() { scans++; return [first] },
  })
  assert.deepEqual(anchorAt(MARK_LINE), {})
  assert.equal(scans, 0)
  scroll.scrollTop = 40
  assert.deepEqual(anchorAt(scroll.scrollTop + MARK_LINE, true), {})
  rememberBlockHeights([group], 1, scroll.getBoundingClientRect().bottom)
  assert.equal(group.style.containIntrinsicBlockSize, 'auto 842px')
})

test('长文定位只在命中的分组内读段落，段前空隙仍能找到上一组末段', () => {
  const measured = []
  const groups = Array.from({ length: 1000 }, (_, i) => ({
    getBoundingClientRect: () => ({ top: i * 100 }),
    querySelectorAll: () => [10, 55].map(y => ({
      dataset: { sourceLine: String(i * 2 + (y === 10 ? 1 : 2)) },
      getBoundingClientRect() { measured.push(i); return { top: i * 100 + y } },
    })),
  }))
  const { blockAtTop } = createMarkdownAnchor({ heavy: true, body: { children: groups }, sourceBlocks() { throw Error('全文遍历') } })
  assert.equal(blockAtTop(75030).dataset.sourceLine, '1501')
  assert.equal(blockAtTop(75005).dataset.sourceLine, '1500')
  assert.deepEqual([...new Set(measured)], [750, 749])
})

test('切走只读到视口底部，测高覆盖整批，按缩放换算并保留小数像素', () => {
  const events = []
  const groups = [450, 600.75, 300].map((height, i) => ({
    getBoundingClientRect() {
      events.push('read ' + i)
      return { height, bottom: [171.25, 772, 1072][i] }
    },
    style: { set containIntrinsicBlockSize(value) { events.push('write ' + i + ' ' + value) } },
  }))
  rememberBlockHeights(groups, 1.5, 772)
  assert.deepEqual(events, ['read 0', 'read 1', 'write 0 auto 300px', 'write 1 auto 400.5px'])
  events.length = 0
  rememberBlockHeights(groups, 1)
  assert.deepEqual(events, ['read 0', 'read 1', 'read 2', 'write 0 auto 450px', 'write 1 auto 600.75px', 'write 2 auto 300px'])
})

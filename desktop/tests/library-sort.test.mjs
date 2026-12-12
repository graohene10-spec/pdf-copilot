import test from 'node:test'
import assert from 'node:assert/strict'
import { byRecent, SORTS, sortValue } from '../src/library/sort.ts'

test('文档库排序菜单的顺序和名称', () => {
  assert.deepEqual(SORTS.map(item => [item.key, item.label]), [
    ['default', '默认排列'], ['added', '加入时间'], ['read', '阅读时间'],
    ['name', '文件名称'], ['size', '文件大小'], ['kind', '文件类别'],
  ])
})

test('最近阅读从新到旧，没打开过的文档按加入时间排', () => {
  const older = { addedAt: 1, lastOpenedAt: 3 }
  const unread = { addedAt: 4, lastOpenedAt: 0 }
  const reopened = { addedAt: 2, lastOpenedAt: 5 }
  assert.deepEqual([older, unread, reopened].sort(byRecent), [reopened, unread, older])
  assert.equal(byRecent(unread, { addedAt: 2, lastOpenedAt: 4 }), 0)
})

test('按阅读时间比较时未读算零，加入时间和大小各自比较，默认键不区分先后', () => {
  const a = { addedAt: 8, lastOpenedAt: 0, size: 12 }
  const b = { addedAt: 2, lastOpenedAt: 5, size: 20 }
  assert.equal(sortValue(a, b, 'read'), -5)
  assert.equal(sortValue(a, b, 'added'), 6)
  assert.equal(sortValue(a, b, 'size'), -8)
  assert.equal(sortValue(a, b, 'default'), 0)
})

test('文件名中的数字按数值比较，忽略大小写', () => {
  assert.ok(sortValue({ name: '第2章.pdf' }, { name: '第10章.pdf' }, 'name') < 0)
  assert.equal(sortValue({ name: 'Book.PDF' }, { name: 'book.pdf' }, 'name'), 0)
})

test('按类别先比较文档类型，再比较扩展名，最后比较完整文件名', () => {
  const first = { kind: 'markdown', name: 'z.markdown' }
  const second = { kind: 'markdown', name: 'a.md' }
  assert.ok(sortValue({ kind: 'markdown', name: 'z' }, { kind: 'pdf', name: 'a' }, 'kind') < 0)
  assert.ok(sortValue(first, second, 'kind') < 0)
  assert.ok(sortValue(second, { kind: 'markdown', name: 'b.md' }, 'kind') < 0)
})

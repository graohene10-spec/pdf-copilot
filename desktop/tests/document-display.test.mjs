import test from 'node:test'
import assert from 'node:assert/strict'
import { size, progressPercent, stemOf } from '../src/library/document-display.ts'

test('文件大小至少显示 1 KB，达到 1 MB 后保留一位小数', () => {
  assert.equal(size(0), '1 KB')
  assert.equal(size(1536), '2 KB')
  assert.equal(size(1024 * 1024 - 1), '1024 KB')
  assert.equal(size(1024 * 1024), '1.0 MB')
  assert.equal(size(1.25 * 1024 * 1024), '1.3 MB')
})

test('阅读进度取整到百分比，缺省为零，范围限制在 0 到 100', () => {
  assert.equal(progressPercent({}), 0)
  assert.equal(progressPercent({ progress: -0.2 }), 0)
  assert.equal(progressPercent({ progress: 0.125 }), 13)
  assert.equal(progressPercent({ progress: 1.2 }), 100)
})

test('改名时只去掉末尾的一个支持的文档扩展名，忽略大小写', () => {
  for (const ext of ['PDF', 'md', 'MarkDown', 'mdown', 'htm', 'HTML']) {
    assert.equal(stemOf('笔记.pdf.' + ext), '笔记.pdf')
  }
  assert.equal(stemOf('笔记.md.bak'), '笔记.md.bak')
  assert.equal(stemOf('笔记'), '笔记')
})

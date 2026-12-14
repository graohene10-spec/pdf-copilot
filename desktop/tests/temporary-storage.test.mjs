import test from 'node:test'
import assert from 'node:assert/strict'
import { documentSetting, importFiles, mergeImports } from '../src/sdk/browser.ts'

function record(id, path, temporary) {
  const doc = { id, path, size: 3, modifiedAt: 100, tags: ['保留'], progress: 0.4 }
  if (temporary !== undefined) doc.temporary = temporary
  return { doc, data: Uint8Array.of(1, 2, 3), text: '正文' }
}

test('临时导入保留旧库身份，批内重复只返回首次状态', () => {
  const old = record('old', 'old.md')
  const retained = record('kept', 'kept.md', true)
  const { changes, docs } = mergeImports([old, retained], [
    record('a', 'old.md'), record('b', 'new.md'), record('c', 'new.md'), record('d', 'kept.md'),
  ], 'temporary')
  assert.deepEqual(docs.map(d => [d.id, d.previous, !!d.temporary]), [
    ['old', 'library', false], ['b', 'new', true], ['kept', 'temporary', true],
  ])
  assert.deepEqual(changes.map(r => r.doc.id), ['b'])
  assert.ok(!('temporary' in old.doc))
  assert.ok(!('previous' in changes[0].doc))
})

test('重复导入转正只改标记，保留原字节、索引和阅读记录', () => {
  const kept = record('kept', 'book.md', true)
  const expected = structuredClone(kept)
  expected.doc.temporary = false
  const { docs, changes } = mergeImports([kept], [record('a', 'book.md'), record('b', 'book.md')], 'library')
  assert.deepEqual(changes, [expected])
  assert.deepEqual(docs, [{ ...expected.doc, previous: 'temporary' }])
})

test('预览在写入前校验整个批次', async () => {
  const first = new File(['有效'], 'a.md')
  await assert.rejects(importFiles([first, new File(['invalid'], 'b.pdf')]), /PDF/)
  await assert.rejects(importFiles([first, new File([Uint8Array.of(255)], 'b.md')]), TypeError)
})

test('专用键按完整文档 ID 匹配，扫描孤块只收数字后缀', () => {
  for (const key of ['bookmarks.v1.a', 'cover.v1.a', 'ink.v1.a', 'pdf.references.a', 'md.references.a',
    'pdf.aiscan.a', 'pdf.aiscan.a.902', 'ai.conversations.v1.a', 'learn.map.v1.a']) {
    assert.ok(documentSetting(key, 'a'), key)
  }
  for (const key of ['cover.v1.index', 'bookmarks.order.v1', 'ink.v1.aa', 'pdf.aiscan.a.', 'pdf.aiscan.aa.1',
    'pdf.aiscan.a.1x', 'pdf.aiscan.a.1.2', 'ai.conversations.books.v1', 'learn.map.books.v1']) {
    assert.equal(documentSetting(key, 'a'), false, key)
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { graphMarkdown, graphPointer, graphUnavailable } from '../src/graph/document.ts'

test('图文档只存原书和内容哈希，普通 Markdown、坏指向和新版本不接管', () => {
  const pointer = { source: 'book-3', content: '12ab'.repeat(16) }
  const text = graphMarkdown(pointer)
  assert.deepEqual(JSON.parse(text.split('\n')[1]), { v: 1, ...pointer })
  const parse = raw => graphPointer(new TextEncoder().encode(raw))
  assert.deepEqual(parse(text.replaceAll('\n', '\r\n')), pointer)
  for (const other of ['# 示例\n' + text, text + '正文', text.replace('book-3', 'book-3~2'),
    text.replace(pointer.content, 'hash'), text.replace('"v":1', '"v":2'), text.replace('{', '')]) {
    assert.equal(parse(other), undefined)
  }
  assert.equal(graphUnavailable(true, 0), '扫描版暂不支持')
  assert.equal(graphUnavailable(false, 14), '没认出编号命题')
  assert.equal(graphUnavailable(false, 15), undefined)
})

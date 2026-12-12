import test from 'node:test'
import assert from 'node:assert/strict'
import { shotKey, imageFiles } from '../src/ai/composer-images.ts'

test('截图的 key 取完整长度和末尾 40 个字符，短图串保留全部内容', () => {
  const tail = '0123456789'.repeat(4)
  assert.equal(shotKey('abcd'), '4:abcd')
  assert.equal(shotKey('x' + tail), '41:' + tail)
})

test('附图按 MIME 类型筛选，保留图片的原始顺序和重复项', () => {
  const png = { type: 'image/png' }, svg = { type: 'image/svg+xml' }
  const files = [svg, { type: 'text/plain' }, png, { name: 'photo.jpg', type: '' }, png]
  assert.deepEqual(imageFiles(files), [svg, png, png])
})

test('文件列表为 undefined 或 null 时没有附图', () => {
  assert.deepEqual(imageFiles(), [])
  assert.deepEqual(imageFiles(null), [])
})

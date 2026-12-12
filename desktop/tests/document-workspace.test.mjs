import test from 'node:test'
import assert from 'node:assert/strict'
import { sourceId, isCopy, readerPaneStyle } from '../src/document/workspace.ts'

test('连续切换时缓存栏立即让出宽度，回文档库时全部隐藏', () => {
  const cached = ['a', 'b', 'c']
  for (const active of ['a', 'b', 'a', 'b', null]) {
    const panels = active ? [`doc:${active}`] : []
    const visible = cached.filter(id => readerPaneStyle(panels, id).display !== 'none')
    assert.deepEqual(visible, active ? [active] : [])
  }
})

test('并排时原件和副本各占一栏，顺序包含中间的助手', () => {
  const panels = ['doc:a~1', 'assistant', 'doc:a']
  assert.deepEqual(readerPaneStyle(panels, 'a~1'), { order: 0 })
  assert.deepEqual(readerPaneStyle(panels, 'a'), { order: 2 })
  assert.deepEqual(readerPaneStyle(panels, 'b'), { display: 'none' })
})

test('原始标签沿用文档编号，没有当前标签时保留 undefined', () => {
  assert.equal(sourceId('book-1'), 'book-1')
  assert.equal(isCopy('book-1'), false)
  assert.equal(sourceId(undefined), undefined)
})

test('带多位序号的副本指向原文档', () => {
  assert.equal(isCopy('book-1~10'), true)
  assert.equal(sourceId('book-1~10'), 'book-1')
})

test('标签含有波浪号就算副本，原编号取第一个波浪号之前的部分', () => {
  assert.equal(isCopy('book~draft'), true)
  assert.equal(sourceId('book~draft~2'), 'book')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { sourceId, isCopy } from '../src/document/workspace.ts'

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

import test from 'node:test'
import assert from 'node:assert/strict'
import { reorderIndex } from '../src/ui/reorder.ts'

const rows = (...tops) => tops.map(offsetTop => ({ offsetTop }))

test('首组未排满，后面的未分组卡片按实际行列上下移动', () => {
  const cards = rows(40, 40, 330, 330, 330, 330, 600, 600, 600)
  assert.equal(reorderIndex(cards, 3, 'ArrowDown'), 7)
  assert.equal(reorderIndex(cards, 7, 'ArrowUp'), 3)
  assert.equal(reorderIndex(cards, 5, 'ArrowUp'), 1)
  assert.equal(reorderIndex(cards, 5, 'ArrowDown'), 8)
})

test('隔着标题或折叠组只移到相邻可见行，左右仍逐张移动', () => {
  const cards = rows(0, 0, 0, 350, 800, 800)
  assert.equal(reorderIndex(cards, 2, 'ArrowDown'), 3)
  assert.equal(reorderIndex(cards, 5, 'ArrowUp'), 3)
  assert.equal(reorderIndex(cards, 3, 'ArrowRight'), 4)
  assert.equal(reorderIndex(cards, 3, 'ArrowLeft'), 2)
})

test('首尾仍限于可见范围，单列逐项移动，其他键不参与排序', () => {
  const cards = rows(0, 0, 0, 300, 300)
  assert.equal(reorderIndex(cards, 2, 'ArrowUp'), 0)
  assert.equal(reorderIndex(cards, 3, 'ArrowDown'), 4)
  assert.equal(reorderIndex(cards, 0, 'ArrowLeft'), 0)
  assert.equal(reorderIndex(cards, 4, 'ArrowRight'), 4)
  assert.equal(reorderIndex(rows(0, 56, 160), 1, 'ArrowDown'), 2)
  assert.equal(reorderIndex(cards, 1, 'Enter'), undefined)
})

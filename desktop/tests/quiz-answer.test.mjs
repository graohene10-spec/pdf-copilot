import test from 'node:test'
import assert from 'node:assert/strict'
import { answerLabel } from '../src/ai/quiz-answer.ts'

test('单题优先显示跳过或不知道，未判对错时显示已作答', () => {
  assert.equal(answerLabel([{ skipped: true, dontKnow: true }]), '跳过')
  assert.equal(answerLabel([{ dontKnow: true, correct: false }]), '不知道')
  assert.equal(answerLabel([{ text: '我的答案' }]), '已作答')
})

test('单题按四档把握程度追加标签，未选择时只显示对错', () => {
  assert.equal(answerLabel([{ correct: false, sure: 0 }]), '答错 · 蒙的')
  assert.equal(answerLabel([{ correct: true, sure: 1 }]), '答对 · 不太确定')
  assert.equal(answerLabel([{ correct: true, sure: 2 }]), '答对 · 比较确定')
  assert.equal(answerLabel([{ correct: false, sure: 3 }]), '答错 · 确定')
  assert.equal(answerLabel([{ correct: true }]), '答对')
})

test('多题一起提交时只显示题数，跳过的题也计入', () => {
  assert.equal(answerLabel([{ correct: true, sure: 3 }, { skipped: true }]), '答了 2 题')
})

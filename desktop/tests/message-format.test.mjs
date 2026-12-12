import test from 'node:test'
import assert from 'node:assert/strict'
import { activityNote, seconds, count } from '../src/ai/message-format.ts'

test('回答进度隐藏通用状态，保留具体进度原文', () => {
  assert.equal(activityNote({}), '')
  for (const activity of ['思考中', '正在回答', '准备上下文', 'AI 思考中']) {
    assert.equal(activityNote({ activity }), '')
  }
  assert.equal(activityNote({ activity: '准备上下文 2/3' }), '准备上下文 2/3')
})

test('用时按整秒显示，最少为零秒，满一分钟后显示分和秒', () => {
  assert.equal(seconds(-1), '0s')
  assert.equal(seconds(999), '0s')
  assert.equal(seconds(59999), '59s')
  assert.equal(seconds(60000), '1m 0s')
  assert.equal(seconds(125999), '2m 5s')
})

test('上下文计数满千用 k，满万后不再保留小数', () => {
  assert.equal(count(), '0')
  assert.equal(count(0), '0')
  assert.equal(count(999), '999')
  assert.equal(count(1000), '1.0k')
  assert.equal(count(9999), '10.0k')
  assert.equal(count(10000), '10k')
  assert.equal(count(10500), '11k')
})

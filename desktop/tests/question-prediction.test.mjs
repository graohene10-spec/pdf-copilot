import { test } from 'node:test'
import assert from 'node:assert/strict'
import { predictionHistory } from '../src/ai/use-question-prediction.ts'

test('下一问预测跳过空消息和失败的回答，按原顺序只带角色与正文', () => {
  const messages = [
    { role: 'user', content: '为什么？', images: ['图片'] },
    { role: 'assistant', content: '未完成的回复', failed: true },
    { role: 'assistant', content: '' },
    { role: 'assistant', content: '  解释  ', reasoning: '思考过程', stopped: true },
  ]
  assert.deepEqual(predictionHistory(messages), [
    { role: 'user', content: '为什么？' },
    { role: 'assistant', content: '  解释  ' },
  ])
})

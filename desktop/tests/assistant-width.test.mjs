import test from 'node:test'
import assert from 'node:assert/strict'
import { initialAssistantWidth, draggedAssistantWidth } from '../src/ui/use-assistant-width.ts'

test('打开助手时默认宽度限制在 320 到 420，记住的宽度从 300 起按窗口限宽', () => {
  assert.equal(initialAssistantWidth(0, 1000), 320)
  assert.equal(initialAssistantWidth(299, 1280), 346)
  assert.equal(initialAssistantWidth(0, 2000), 420)
  assert.equal(initialAssistantWidth(300, 1000), 300)
  assert.equal(initialAssistantWidth(740, 1001), 601)
  assert.equal(initialAssistantWidth(350, 480), 300)
})

test('两侧把手的拖动方向相反，主栏宽度取整且最窄 300，最宽为窗口的六成', () => {
  assert.equal(draggedAssistantWidth(380, 25.6, 1, 1000), 406)
  assert.equal(draggedAssistantWidth(380, 25.6, -1, 1000), 354)
  assert.equal(draggedAssistantWidth(380, 200, -1, 1000), 300)
  assert.equal(draggedAssistantWidth(380, -300, -1, 1000), 600)
  assert.equal(draggedAssistantWidth(380, 100, 1, 480), 300)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { noteLabel, excerptLabel, plainText } from '../src/ai/message-preview.ts'

test('消息和摘录按主对话、附属对话和自身显示来源', () => {
  for (const [from, label] of [['main', '来自主对话'], ['side', '来自附属对话'], ['self', '摘录']]) {
    assert.equal(noteLabel({ note: from }), label)
    assert.equal(excerptLabel(from), label)
  }
})

test('回答预览去掉 Markdown 标记和来源编号，合并空白并保留普通方括号', () => {
  assert.equal(plainText('  # 标题\n> **重点**[S1]  | _示例_ [Sdoc-2]\n`代码` ~~划线~~ [注]  '), '标题 重点 示例 代码 划线 [注]')
})

test('回答预览略过代码块，将块级公式替换为占位文字，保留行内公式内容', () => {
  assert.equal(plainText('开头```js\n$$x$$\n```中间$$\na+b\n$$结尾 $x+y$'), '开头 中间 [公式] 结尾 x+y')
})

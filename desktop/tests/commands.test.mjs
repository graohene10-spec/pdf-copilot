import test from 'node:test'
import assert from 'node:assert/strict'
import { COMMANDS } from '../src/ai/commands.ts'

test('斜杠命令保留菜单顺序、参数占位、名称和提示', () => {
  assert.deepEqual(COMMANDS.map(({ name, args, label, hint }) => [name, args, label, hint]), [
    ['/btw', '问题', '顺便问一句', '问一个旁支问题，不写入对话记录'],
    ['/compress', '要求（可选）', '压缩对话', '立即压缩对话，腾出上下文'],
    ['/usage', '', '查看用量', '本次会话的 token 用量与上下文占用'],
    ['/summary', '', '总结文档', '为这份文档写一份总结，可存入文档库'],
    ['/learn', '', '学习', '一步步带你读懂一段内容'],
    ['/outline', '', '调整大纲', '拖动换次序，右键安排每个节点'],
  ])
})

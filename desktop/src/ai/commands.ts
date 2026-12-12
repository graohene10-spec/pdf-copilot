export const COMMANDS = [
  { name: '/btw', args: '问题', label: '顺便问一句', hint: '问一个旁支问题，不写入对话记录' },
  { name: '/compress', args: '要求（可选）', label: '压缩对话', hint: '立即压缩对话，腾出上下文' },
  { name: '/usage', args: '', label: '查看用量', hint: '本次会话的 token 用量与上下文占用' },
  { name: '/summary', args: '', label: '总结文档', hint: '为这份文档写一份总结，可存入文档库' },
  { name: '/learn', args: '', label: '学习', hint: '一步步带你读懂一段内容' },
  { name: '/outline', args: '', label: '调整大纲', hint: '拖动换次序，右键安排每个节点' },
]

type BtwTurn = { id: string; question: string; answer: string; startedAt: number; finishedAt?: number }
export type Btw = { turns: BtwTurn[]; running: boolean; error: string; controller: AbortController }

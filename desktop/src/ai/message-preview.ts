import type { Message } from './workspace'

export type QuotePop = { from: 'main' | 'side'; text: string; left: number; top: number; rect: DOMRect }
export const noteLabel = (message: Message) => message.note === 'main' ? '来自主对话' : message.note === 'side' ? '来自附属对话' : '摘录'
export const excerptLabel = (from: string) => from === 'main' ? '来自主对话' : from === 'side' ? '来自附属对话' : '摘录'

export type Mark = { id: string; top: number; text: string; answer: string; current: boolean; pinned: boolean }
// 预览里不显示 Markdown、公式与引用标记的源码。
export function plainText(source: string) {
  return source.replace(/```[\s\S]*?```/g, ' ').replace(/\$\$[\s\S]*?\$\$/g, ' [公式] ').replace(/\$([^$\n]+)\$/g, '$1').replace(/\[S[\w-]+\]/g, '').replace(/[#>*_`|~]+/g, '').replace(/\s+/g, ' ').trim()
}

import type { DocumentSelection } from '../document/workspace'
import type { Jump } from './contract'

export function sourceLabel(source: Jump) {
  return source.line ? `第 ${source.line} 行` : `第 ${source.page} 页`
}

export function documentLabel(kind: string, ask: { page?: number }) {
  return kind === 'pdf' ? `文档 · 第 ${ask.page || 1} 页` : '文档'
}

export function captureLabel(selection: DocumentSelection) {
  return selection.image ? `已框选第 ${selection.page} ${selection.rect?.space === 'markdown' ? '行' : '页'}的图表或公式` : `已选择 ${selection.text.length} 个字符`
}

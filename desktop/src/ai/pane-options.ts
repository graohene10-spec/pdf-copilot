import type { MemoryMode } from './memory'

// 记忆的三种用法。说明里把「读」和「记」都说到，免得只知道一半。
export const MEMORY_MODES: { id: MemoryMode; label: string; note: string }[] = [
  { id: 'book', label: '本书', note: '只用这本书里记下的' },
  { id: 'all', label: '全局', note: '用所有书里记下的' },
  { id: 'off', label: '不用', note: '不读记忆，这段对话也不记' },
]

export const EFFORT_LABELS: Record<string, string> = { '': '默认', none: '不思考', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '极致' }

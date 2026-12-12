import type { Doc } from '../sdk/types'

export const byRecent = (a: Doc, b: Doc) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt)

// 排序方式：默认是最近阅读或自己拖好的顺序；也可以按加入时间、大小、名称、类别、阅读时间排，再点一次切换升降序。
export type SortKey = 'default' | 'added' | 'size' | 'name' | 'kind' | 'read'
export const SORTS: { key: SortKey; label: string }[] = [{ key: 'default', label: '默认排列' }, { key: 'added', label: '加入时间' }, { key: 'read', label: '阅读时间' }, { key: 'name', label: '文件名称' }, { key: 'size', label: '文件大小' }, { key: 'kind', label: '文件类别' }]

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
export function sortValue(a: Doc, b: Doc, key: SortKey) {
  switch (key) {
    case 'added': return a.addedAt - b.addedAt
    case 'read': return (a.lastOpenedAt || 0) - (b.lastOpenedAt || 0)
    case 'size': return a.size - b.size
    case 'name': return collator.compare(a.name, b.name)
    case 'kind': return collator.compare(a.kind, b.kind) || collator.compare(a.name.split('.').pop() || '', b.name.split('.').pop() || '') || collator.compare(a.name, b.name)
    default: return 0
  }
}

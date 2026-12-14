import type { Doc } from '../sdk/types'

export type Row =
  | { type: 'heading'; key: string; groupId: string; count: number }
  | { type: 'document'; key: string; doc: Doc; grouped: boolean; start: boolean; end: boolean }

export function buildRows(docs: Doc[], members: Record<string, string>, folded: ReadonlySet<string>): Row[] {
  const counts = new Map<string, number>()
  for (const doc of docs) {
    const id = members[doc.id]
    if (id) counts.set(id, (counts.get(id) || 0) + 1)
  }
  const rows: Row[] = []
  const collapsed = new Set<string>()
  docs.forEach((doc, index) => {
    const groupId = members[doc.id]
    if (collapsed.has(groupId)) return
    const start = !!groupId && (index === 0 || members[docs[index - 1].id] !== groupId)
    if (start) {
      rows.push({ type: 'heading', key: `group:${groupId}:${doc.id}`, groupId, count: counts.get(groupId)! })
      if (folded.has(groupId)) {
        collapsed.add(groupId)
        return
      }
    }
    const end = !!groupId && (index === docs.length - 1 || members[docs[index + 1].id] !== groupId)
    rows.push({ type: 'document', key: doc.id, doc, grouped: !!groupId, start, end })
  })
  return rows
}

export function replaceVisibleOrder(all: Doc[], visible: string[]): string[] {
  const shown = new Set(visible)
  let index = 0
  return all.map(doc => shown.has(doc.id) ? visible[index++] : doc.id)
}

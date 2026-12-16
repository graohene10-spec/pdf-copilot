import { reactive } from 'vue'
import { isDesktop, library, type Doc } from '../sdk'
import { forgetOcr } from '../reader/ocr/cache.ts'
import { sourceId } from '../document/workspace.ts'
import { byRecent } from './sort.ts'

export const temporaryDocuments = reactive(new Map<string, Doc>())
export function isTemporary(id: string) { return temporaryDocuments.has(sourceId(id)) }

function syncTemporary(doc: Doc) {
  if (doc.temporary) temporaryDocuments.set(doc.id, doc)
  else temporaryDocuments.delete(doc.id)
}

type Workspace = {
  updateLocal: (doc: Doc) => Doc
  refresh: () => Promise<void>
  isOpen: (id: string) => boolean
  forgetDocument: (id: string) => Promise<void>
}
export let workspace: Workspace
export function temporaryShelf(category: string, query: string, groupId: string): Doc[] {
  if (category !== 'all' || query || groupId) return []
  return [...temporaryDocuments.values()].filter(doc => !workspace.isOpen(doc.id)).sort(byRecent)
}

export async function loadTemporary(app: Workspace) {
  workspace = app
  const list = await library.listTemporary()
  temporaryDocuments.clear()
  for (const doc of list) syncTemporary(doc)
}

// 只有导入和切换能改变身份。进度、收藏等写入返回的整行可能早于本次切换。
export function applyDocument(doc: Doc) {
  syncTemporary(workspace.updateLocal(doc))
}
export function updateMetadata(doc: Doc) {
  applyDocument({ ...doc, temporary: isTemporary(doc.id) })
}

// 共享名册的读改写不能和另一份删除交错，转正、重新导入也要先等上一份完成。
let pending = Promise.resolve()
export function inOrder<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation)
  pending = result.then(() => {}, () => {})
  return result
}

export function setTemporary(ids: Iterable<string>, value: boolean): Promise<void> {
  return inOrder(async () => {
    // 排队期间可能已关签或重导，轮到本批时再读取剩余目标。
    const targets = new Set(Array.from(ids, id => sourceId(id)))
    if (!targets.size) return
    const docs = await library.setTemporary([...targets], value)
    for (const doc of docs) applyDocument(doc)
    if (isDesktop && value) await Promise.all(docs.filter(doc => doc.kind === 'pdf').map(doc => forgetOcr(doc.id)))
    await workspace.refresh()
  })
}

import { library } from '../sdk'
import { sourceId } from '../document/workspace'
import { forgetDocument as forgetChats } from '../ai/workspace'
import { forgetDocument as forgetMemory } from '../ai/memory'
import { forgetDocument as forgetLearning } from '../ai/learning-map'
import { forgetDocument as forgetExplanations, savedExplanations } from '../ai/explain'
import { forgetDocument as forgetGroups } from './groups'
import { forgetDocument as forgetBookmarks } from './bookmarks'
import { forgetDocument as forgetCovers } from './covers'
import { inOrder, isTemporary, temporaryDocuments, workspace } from './temporary'
import { shouldPurge } from './retention'

export function purgeTemporary(documentId: string): Promise<void> {
  const id = sourceId(documentId)
  return inOrder(async () => {
    if (!isTemporary(id) || workspace.isOpen(id)) return
    await workspace.forgetDocument(id)
    await forgetGroups(id)
    await forgetBookmarks(id)
    await forgetCovers(id)
    await forgetExplanations(id)
    await forgetChats(id)
    await forgetMemory(id)
    await forgetLearning(id)
    await library.purgeTemporary(id)
    temporaryDocuments.delete(id)
  })
}

export async function sweepTemporary(nowMs: number, recovering: ReadonlySet<string>) {
  for (const doc of temporaryDocuments.values()) {
    if (recovering.has(doc.id) || !await shouldPurge(doc, nowMs, library, savedExplanations)) continue
    try { await purgeTemporary(doc.id) } catch { /* 这一份下次再清，继续检查其余文档。 */ }
  }
}

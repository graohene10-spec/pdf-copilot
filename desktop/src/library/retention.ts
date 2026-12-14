import type { Doc, Library } from '../sdk/types'

export type WorkSnapshot = {
  conversations: { messages: unknown[] }[]
  bookmarks: { kind?: string }[]
  pages: Record<string, unknown[]>
  cards: { text: string }[]
  notes: { text: string }[]
}

export function hasWork(data: WorkSnapshot): boolean {
  return data.conversations.some(chat => chat.messages.length > 0)
    || data.bookmarks.some(mark => mark.kind !== 'return')
    || Object.values(data.pages).some(page => page.length > 0)
    || data.cards.some(card => card.text.trim())
    || data.notes.some(note => note.text.trim())
}

export function expired(doc: Pick<Doc, 'lastOpenedAt' | 'addedAt'>, nowMs: number): boolean {
  return nowMs >= (doc.lastOpenedAt || doc.addedAt) + 7 * 86400000
}

// 直接读落盘数据。阅读界面用的加载器在读取失败时会返回空列表，不能据此删书。
export async function shouldPurge(doc: Doc, nowMs: number, library: Pick<Library, 'getSetting'>,
  explanations: (id: string) => Promise<Pick<WorkSnapshot, 'cards' | 'notes'>>): Promise<boolean> {
  if (expired(doc, nowMs)) return true
  const id = doc.id
  try {
    const [chats, marks, ink, saved] = await Promise.all([
      library.getSetting('ai.conversations.v1.' + id), library.getSetting('bookmarks.v1.' + id),
      library.getSetting('ink.v1.' + id), explanations(id),
    ])
    const conversations: WorkSnapshot['conversations'] = chats === null ? [] : JSON.parse(chats).list
    const pages: WorkSnapshot['pages'] = ink === null ? {} : JSON.parse(ink).pages
    if (conversations.some(chat => !Array.isArray(chat.messages))) return false
    if (typeof pages !== 'object' || Array.isArray(pages) || Object.values(pages).some(page => !Array.isArray(page))) return false
    return !hasWork({
      conversations, pages,
      bookmarks: marks === null ? [] : JSON.parse(marks),
      ...saved,
    })
  } catch { return false }
}

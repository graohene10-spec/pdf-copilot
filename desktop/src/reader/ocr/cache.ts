import type { PageContent } from '../page-text.mjs'

export const OCR_FORMAT = 1
type Key = [documentId: string, page: number]
type Record = { identity: string, format: number, language: string, content?: PageContent, scanned?: number[] }
type Storage = {
  get(key: Key): Promise<Record | undefined>
  put(key: Key, value: Record): Promise<void>
}

// 页码 0 是语言头。记录随文档库条目分组，同一页换文件、语言或格式后覆盖旧值。
let database: Promise<IDBDatabase>
function open() {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('kaizhi-ocr', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('pages')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export const disk: Storage = {
  async get(key) {
    const db = await open()
    return new Promise((resolve, reject) => {
      const request = db.transaction('pages').objectStore('pages').get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  },
  async put(key, value) {
    const db = await open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('pages', 'readwrite')
      tx.objectStore('pages').put(value, key)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
  },
}

export async function forgetOcr(id: string) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('pages', 'readwrite')
    tx.objectStore('pages').delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]))
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

export async function openCache(id: string, identity: string, languages: string[], initial: string, storage?: Storage) {
  const memory = new Map<number, PageContent>()
  const matches = (row: Record) => row.format === OCR_FORMAT && row.identity === identity
  const header = await storage?.get([id, 0])
  const valid = header && matches(header) && languages.includes(header.language) ? header : undefined
  let language = valid?.language ?? initial
  return {
    get language() { return language },
    get signature() { return `|ocr:${OCR_FORMAT}:${language}` },
    scanned: valid?.scanned,
    async finish(scanned: number[]) {
      await storage?.put([id, 0], { identity, format: OCR_FORMAT, language, scanned })
    },
    async read(page: number) {
      if (memory.has(page)) return memory.get(page)
      const row = await storage?.get([id, page])
      if (row && matches(row) && row.language === language && row.content) {
        remember(page, row.content)
        return row.content
      }
    },
    async write(page: number, content: PageContent) {
      if (content.lang !== language) {
        language = content.lang!
        memory.clear()
      }
      remember(page, content)
      if (!storage) return
      const info = { identity, format: OCR_FORMAT, language }
      await Promise.all([storage.put([id, 0], info), storage.put([id, page], { ...info, content })])
    },
  }

  function remember(page: number, content: PageContent) {
    memory.set(page, content)
    // 落盘的书只保留最近一小段，临时文档随阅读器释放。
    if (storage && memory.size > 12) memory.delete(memory.keys().next().value!)
  }
}

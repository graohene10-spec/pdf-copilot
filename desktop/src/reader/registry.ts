import { ref, shallowRef } from 'vue'
import type { ReaderEntry } from '../document/workspace'
import { retainReaderEntries } from './cache-policy.mjs'
import type { ReaderInstance } from './contract'

export function createReaderRegistry(activeId: () => string | undefined, paneIds: () => string[]) {
  const reader = ref<ReaderInstance>()
  const readerCache = shallowRef<ReaderEntry[]>([])
  const instances = new Map<string, ReaderInstance>()

  function bind(id: string, value: ReaderInstance | null) {
    // KeepAlive 切走时 ref 会清空，缓存中的实例仍要留到淘汰。
    if (value) instances.set(id, value)
    if (activeId() === id) reader.value = value || undefined
  }
  function retainReaders(entries: ReaderEntry[], id: string) {
    const retained = retainReaderEntries(entries, id, paneIds())
    for (const entry of readerCache.value) if (!retained.includes(entry)) instances.delete(entry.id)
    readerCache.value = retained
  }
  function evictReader(id: string) {
    readerCache.value = readerCache.value.filter(entry => entry.id !== id)
    instances.delete(id)
  }
  function visibleReaders() {
    return paneIds().map(id => instances.get(id)).filter((instance): instance is ReaderInstance => Boolean(instance))
  }
  function getReaderCacheStats() {
    return readerCache.value.map(entry => ({ id: entry.id, bytes: entry.size, active: activeId() === entry.id, ...instances.get(entry.id)?.getCacheStats?.() }))
  }

  return {
    reader, readerCache, bind, retainReaders, evictReader, visibleReaders, getReaderCacheStats,
    get: (id: string) => instances.get(id),
    clear: () => instances.clear(),
  }
}

import { library } from '../sdk'

export function removeId(value: Record<string, unknown> | string[], id: string): boolean {
  if (Array.isArray(value)) {
    const before = value.length
    for (let i = before - 1; i >= 0; i--) if (value[i] === id) value.splice(i, 1)
    return value.length !== before
  }
  return Object.hasOwn(value, id) && delete value[id]
}

export function removeEntries(entries: Record<string, { documentId: string }>, id: string): boolean {
  let changed = false
  for (const [key, entry] of Object.entries(entries)) {
    if (entry.documentId === id) { delete entries[key]; changed = true }
  }
  return changed
}

export async function forgetSetting<T>(key: string, id: string, remove?: (value: T, id: string) => boolean) {
  const raw = await library.getSetting(key)
  if (raw === null) return
  const value = JSON.parse(raw)
  if ((remove || removeId)(value, id)) await library.setSetting(key, JSON.stringify(value))
}

export function forgetLocal(key: string, id: string) {
  const raw = localStorage.getItem(key)
  if (raw === null) return
  const value = JSON.parse(raw)
  if (removeId(value, id)) localStorage.setItem(key, JSON.stringify(value))
}

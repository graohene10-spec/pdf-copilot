import type { Doc } from '../sdk/types'

export function size(bytes: number) { return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB` }
export function progressPercent(doc: Doc) { return Math.round(Math.min(1, Math.max(0, doc.progress || 0)) * 100) }
export const stemOf = (name: string) => name.replace(/\.(pdf|md|markdown|mdown)$/i, '')

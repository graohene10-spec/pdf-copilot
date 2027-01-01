import type { Doc } from '../sdk/types'

export function size(bytes: number) { return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB` }
export function progressPercent(doc: Doc) { return Math.round(Math.min(1, Math.max(0, doc.progress || 0)) * 100) }
export const documentExtensions = ['pdf', 'md', 'markdown', 'mdown', 'html', 'htm']
const suffix = new RegExp('\\.(' + documentExtensions.join('|') + ')$', 'i')
export const stemOf = (name: string) => name.replace(suffix, '')
export function documentKind(name: string): Doc['kind'] | undefined {
  const ext = suffix.exec(name)?.[1].toLowerCase()
  if (ext) return ext === 'pdf' ? 'pdf' : ext === 'html' || ext === 'htm' ? 'html' : 'markdown'
}
export function formatName(kind: string, short = false) {
  return kind === 'pdf' ? 'PDF' : kind === 'html' ? 'HTML' : short ? 'MD' : 'Markdown'
}
export function documentIcon(kind: string, temporary = false) {
  return (kind === 'pdf' ? 'file' : kind === 'html' ? 'html' : 'markdown') + (temporary ? '-temp' : '')
}

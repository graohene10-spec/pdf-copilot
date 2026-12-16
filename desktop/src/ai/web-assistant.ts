import { MAX_AI_PANELS, type AiPanel, type DocumentSelection } from '../document/workspace.ts'

export const ASSISTANT_MODES = ['builtin', 'claude', 'chatgpt', 'gemini', 'deepseek', 'custom'] as const
export type Mode = typeof ASSISTANT_MODES[number]
export type Site = Exclude<Mode, 'builtin'>
export const ASSISTANT_NAMES: Record<Mode, string> = {
  builtin: '内置', claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', deepseek: 'DeepSeek', custom: '自定义',
}

const SITE_HOSTS = {
  claude: 'claude.ai', chatgpt: 'chatgpt.com', gemini: 'gemini.google.com', deepseek: 'chat.deepseek.com',
}

export function assistantName(mode: Mode, customHost?: string) {
  return mode === 'custom' && customHost ? customHost : ASSISTANT_NAMES[mode]
}

export function assistantHostLabel(site: Site, customUrl: string, host: string): string {
  const selected = site === 'custom' ? new URL(customUrl).hostname : SITE_HOSTS[site]
  return host === selected ? '' : host
}

export function isAssistantMode(value: unknown): value is Mode {
  return ASSISTANT_MODES.some(mode => mode === value)
}

export function customAssistantUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const input = value.trim()
  if (!input) return ''
  if (!/^https:\/\/[^/]/i.test(input) || /[\s\p{Cc}\\?#]/u.test(input)) return null
  const url = URL.parse(input)
  if (!url || url.username || url.password) return null
  const host = url.hostname.replace(/\.$/, '')
  if (host.split('.').includes('') || /(^|\.)(localhost|invalid|test|example)$/.test(host)) return null
  if (['0.0.0.0', '[::]', '[::1]', '[::ffff:0:0]'].includes(host)) return null
  if (/^127\.\d+\.\d+\.\d+$/.test(host) || /^\[::ffff:7f[\da-f]{2}:/.test(host)) return null
  return input
}

export function selectAssistant(mode: Mode, customUrl: string): Mode | 'settings' {
  return mode === 'custom' && !customAssistantUrl(customUrl) ? 'settings' : mode
}

const LAST_SITE_KEY = 'kaizhi.assistant.last-site'

export function rememberWebSite(site: Site) {
  try { localStorage.setItem(LAST_SITE_KEY, site) } catch { /* 只在这次有效 */ }
}

export function assistantToPreload({ defaultAssistant, customUrl }: { defaultAssistant: Mode; customUrl: string }): Site | null {
  const available = (mode: unknown): mode is Site =>
    isAssistantMode(mode) && mode !== 'builtin' && selectAssistant(mode, customUrl) !== 'settings'
  if (available(defaultAssistant)) return defaultAssistant
  try {
    const last = localStorage.getItem(LAST_SITE_KEY)
    return available(last) ? last : null
  } catch { return null }
}

export function assistantOnOpen(saved: { defaultAssistant: Mode; customUrl: string }, previous?: { defaultAssistant: Mode; mode: Mode }): Mode {
  if (previous?.defaultAssistant === saved.defaultAssistant && selectAssistant(previous.mode, saved.customUrl) !== 'settings') return previous.mode
  return saved.defaultAssistant
}

type AssistantRoute =
  | { kind: 'reuse'; panel: AiPanel; mode: Mode }
  | { kind: 'create'; doc: string | null; mode: Mode }
  | { kind: 'full' }

/** 传入全部栏，隐藏的固定栏也占名额。网页只占跟随栏。 */
export function routeAssistant(panels: readonly AiPanel[], tabId: string, mode: Mode, pinned: string | null = null): AssistantRoute {
  const target = pinned === null ? mode : 'builtin'
  const panel = panels.find(item => item.doc === pinned)
    ?? (pinned === null && mode === 'builtin' ? panels.find(item => item.doc === tabId) : undefined)
  if (panel) return { kind: 'reuse', panel, mode: target }
  if (panels.length >= MAX_AI_PANELS) return { kind: 'full' }
  return { kind: 'create', doc: pinned, mode: target }
}

export type WebAction = { tabId: string; mode: Site; sequence: number; selection: DocumentSelection }

/** 保留临时标签和副本的完整编号。切走再切回、清理或新动作都应递增序号。 */
export function isCurrentWebAction(action: WebAction, current: {
  tabId: string | undefined; mode: Mode; sequence: number; selection: DocumentSelection | undefined
}): boolean {
  return action.sequence === current.sequence && action.tabId === current.tabId
    && action.mode === current.mode && action.selection === current.selection
}

export async function writeWebClipboard(content: string | Blob) {
  if (typeof content === 'string') await navigator.clipboard.writeText(content)
  else await navigator.clipboard.write([new ClipboardItem({ 'image/png': content })])
}

export async function offerWebSelection(action: WebAction, io: {
  current: () => boolean
  write: typeof writeWebClipboard
  failed: () => void
  paste: () => Promise<void>
  consume: () => void
}, text?: string) {
  let content: string | Blob
  if (text !== undefined) content = text
  else {
    const { image, imagePending } = action.selection
    const png = imagePending ? await imagePending.catch(() => '') : image
    if (!png) return
    const binary = atob(png.slice('data:image/png;base64,'.length))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i)
    content = new Blob([bytes], { type: 'image/png' })
  }
  if (!io.current()) return
  try { await io.write(content) }
  catch { if (io.current()) io.failed(); return }
  if (!io.current()) return
  await io.paste()
  if (io.current()) io.consume()
}

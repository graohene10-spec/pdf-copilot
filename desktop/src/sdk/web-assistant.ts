import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { Box } from '../ui/webview-layout'

export type { Box }
export type Site = 'claude' | 'chatgpt' | 'gemini' | 'deepseek' | 'custom'
export type WebState = { id: number; phase: 'loading' | 'ready' | 'failed'; host: string }

export const open = (site: Site) => invoke<number>('web_assistant_open', { site })
export const move = (id: number, rect: Box) => invoke<void>('web_assistant_move', { id, rect })
export const visible = (id: number, show: boolean) => invoke<void>('web_assistant_visible', { id, show })
export const destroy = (id: number) => invoke<void>('web_assistant_destroy', { id })
export const paste = (id: number) => invoke<void>('web_assistant_paste', { id })
export const clear = () => invoke<void>('web_assistant_clear')

export function listenState(fn: (state: WebState) => void) {
  return getCurrentWebview().listen<WebState>('assistant-web-state', event => fn(event.payload))
}

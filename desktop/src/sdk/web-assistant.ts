import { invoke, listen } from './web-assistant-bridge.ts'
import type { Site } from '../ai/web-assistant'
import type { Box } from '../ui/webview-layout'

export type { Box, Site }
export type WebState = { id: number; phase: 'loading' | 'ready' | 'failed'; host: string }

export const open = (site: Site) => invoke<number>('web_assistant_open', { site })
export const move = (id: number, rect: Box) => invoke<void>('web_assistant_move', { id, rect })
export const visible = (id: number, show: boolean) => invoke<void>('web_assistant_visible', { id, show })
export const destroy = (id: number) => invoke<void>('web_assistant_destroy', { id })
export const paste = (id: number) => invoke<void>('web_assistant_paste', { id })
export const clear = () => invoke<void>('web_assistant_clear')

export function listenState(fn: (state: WebState) => void) {
  return listen<WebState>('assistant-web-state', fn)
}

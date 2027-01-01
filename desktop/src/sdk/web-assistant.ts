import { invoke, listen } from './web-assistant-bridge.ts'
import type { Site } from '../ai/web-assistant'
import type { Box } from '../ui/webview-layout'

export type { Box, Site }
export type WebState = { id: number; phase: 'loading' | 'content' | 'ready' | 'failed'; host: string }
export type Background = readonly [number, number, number]

export const warm = () => invoke<void>('web_assistant_warm')
export const open = (site: Site, background: Background) => invoke<number>('web_assistant_open', { site, background })
export const move = (id: number, rect: Box) => invoke<void>('web_assistant_move', { id, rect })
export const visible = (id: number, show: boolean, background: Background, temporary = false) => invoke<void>('web_assistant_visible', { id, show, background, ...(temporary && { temporary }) })
export const destroy = (id: number) => invoke<void>('web_assistant_destroy', { id })
export const paste = (id: number) => invoke<void>('web_assistant_paste', { id })
export const clear = () => invoke<void>('web_assistant_clear')

export function listenState(fn: (state: WebState) => void) {
  return listen<WebState>('assistant-web-state', fn)
}

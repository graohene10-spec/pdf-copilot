import type { Doc } from '../sdk/types'
import type { View } from '../reader/contract'
import type { createReaderBindings } from '../reader/bindings'

export type CaptureFrame = { left: number; top: number; width: number; height: number }
export type CaptureSource = 'right' | 'tool'
export type DocumentSelection = { text: string; page: number; image?: string; imagePending?: Promise<string>; rect?: any; captureFrame?: CaptureFrame; captureSource?: CaptureSource }
export type SelectionPayload = { documentId: string; selection: DocumentSelection }
export type OpenTab = { doc: Doc; view?: View; selection?: DocumentSelection; htmlMode?: 'reader' | 'original' }
export type ReaderEntry = { id: string; doc: Doc; size: number; graph?: import('../graph/document').GraphPointer; bindings: ReturnType<typeof createReaderBindings> }
export type AiPanel = { key: string; doc: string | null; conversation?: string; width: number; side?: number }

export const MAX_PANES = 3
export const MAX_AI_PANELS = 3

// 缓存栏是否占宽和排列顺序一起更新。v-show 在 TransitionGroup 里要等离场回调才隐藏，
// 连续切换时旧回调可能移走新一轮的离场样式，空栏就会把正在恢复的正文挤窄。
export function readerPaneStyle(panels: readonly string[], id: string) {
  const order = panels.indexOf(`doc:${id}`)
  return order < 0 ? { display: 'none' } : { order }
}

// 同一本书再开一份时，标签用 `原编号~序号`：文件、对话、标记都按原编号共用，阅读位置各自独立、不写回文档库。
export function sourceId(id: string): string; export function sourceId(id: string | undefined): string | undefined
export function sourceId(id: string | undefined) { return id?.split('~')[0] }
export function isCopy(id: string) { return id.includes('~') }

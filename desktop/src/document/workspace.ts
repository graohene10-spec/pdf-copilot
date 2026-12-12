import type { Doc } from '../sdk/types'
import type { MdEvents, PdfEvents, Start, View } from '../reader/contract'

export type CaptureFrame = { left: number; top: number; width: number; height: number }
export type DocumentSelection = { text: string; page: number; image?: string; imagePending?: Promise<string>; rect?: any; captureFrame?: CaptureFrame }
export type SelectionPayload = { documentId: string; selection: DocumentSelection }
export type OpenTab = { doc: Doc; view?: View; selection?: DocumentSelection }
type ReaderEvents = {
  [K in 'ready' | 'progress' | 'selection' | 'text' | 'error' | 'leave']: (...args: PdfEvents[K] | MdEvents[K]) => void
} & {
  'font-size-change': (...args: MdEvents['fontSizeChange']) => void
}
export type ReaderEntry = { id: string; doc: Doc; size: number; bytes: Uint8Array; view?: Start; events: ReaderEvents }
export type AiPanel = { key: string; doc: string | null; conversation?: string; width: number; side?: number }

export const MAX_PANES = 3
export const MAX_AI_PANELS = 3

// 同一本书再开一份时，标签用 `原编号~序号`：文件、对话、标记都按原编号共用，阅读位置各自独立、不写回文档库。
export function sourceId(id: string): string; export function sourceId(id: string | undefined): string | undefined
export function sourceId(id: string | undefined) { return id?.split('~')[0] }
export function isCopy(id: string) { return id.includes('~') }

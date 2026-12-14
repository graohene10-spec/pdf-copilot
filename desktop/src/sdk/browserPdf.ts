import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { isDesktop } from './index'
import { browserPdfMock } from './browser'
import type { ExternalFile } from './types'

export type ExternalPdf = ExternalFile & { id: string }
export interface PdfInbox {
  listen(pending: () => void): Promise<() => void>
  next(): Promise<ExternalPdf | null>
  finish(id: string, ok: boolean): Promise<void>
}

export interface PdfRegistration {
  status(): Promise<boolean>
  setEnabled(enabled: boolean): Promise<void>
  showFolder(): Promise<void>
}

export const browserPdf: PdfInbox & PdfRegistration = isDesktop ? {
  listen: pending => getCurrentWebview().listen('browser-pdf-pending', pending),
  next: () => invoke('browser_pdf_next'),
  finish: (id, ok) => invoke('browser_pdf_finish', { id, ok }),
  status: () => invoke('browser_pdf_status'),
  setEnabled: enabled => invoke('browser_pdf_set', { enabled }),
  showFolder: () => invoke('browser_pdf_folder'),
} : browserPdfMock

import { invoke } from '@tauri-apps/api/core'

export interface OcrLanguages {
  languages: string[]
  maxImageDimension: number
}

export type OcrWord = [text: string, x: number, y: number, width: number, height: number]
export interface OcrPage {
  w: number
  h: number
  angle: number | null
  lines: { text: string, words: OcrWord[] }[]
}

export function ocrLanguages() {
  return invoke<OcrLanguages>('ocr_languages')
}

export function ocrImageSize(width: number, height: number, maxImageDimension: number) {
  const scale = Math.min(1, maxImageDimension / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** 每像素一个灰度字节，逐行紧排。像素直接作为二进制请求体。 */
export function recognizeGray(gray: Uint8Array, width: number, height: number, language: string) {
  return invoke<OcrPage>('ocr_recognize', gray, {
    headers: {
      'x-ocr-language': language,
      'x-ocr-width': String(width),
      'x-ocr-height': String(height),
    },
  })
}

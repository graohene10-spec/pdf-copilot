import type { PDFPageProxy } from 'pdfjs-dist'
import { ocrImageSize, recognizeGray, type OcrLanguages, type OcrPage } from './engine.ts'
import { ocrContent } from './items.mjs'

export function needsScan(strings: string[]) {
  let count = 0
  for (const str of strings) for (const char of str) {
    if (/\S/.test(char) && ++count >= 20) return false
  }
  return true
}

export function preferredLanguage(languages: string[], locale: string) {
  const base = locale.split('-')[0]
  return languages.find(tag => tag === locale) ?? languages.find(tag => tag.split('-')[0] === base) ?? languages[0]
}

function mostlyLatin(page: OcrPage) {
  const text = page.lines.map(line => line.text).join('')
  const letters = text.match(/\p{Letter}/gu) ?? []
  const latin = letters.filter(char => /\p{Script=Latin}/u.test(char)).length
  return latin >= 12 && latin * 2 > letters.length
}

export function grayPixels(rgba: Uint8ClampedArray, gray: Uint8Array, offset: number) {
  let ink = 0
  for (let i = 0, j = offset; i < rgba.length; i += 4, j++) {
    const value = (77 * rgba[i] + 150 * rgba[i + 1] + 29 * rgba[i + 2]) >> 8
    gray[j] = value
    if (value < 235) ink++
  }
  return ink
}

async function render(page: PDFPageProxy, width: number, height: number, current: () => boolean) {
  const viewport = page.getViewport({ scale: 1 })
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!
  try {
    const task = page.render({
      canvas: null, canvasContext: context, viewport, background: 'white', annotationMode: 0,
      transform: [width / viewport.width, 0, 0, height / viewport.height, 0, 0],
    })
    task.onContinue = (resume: () => void) => current() ? resume() : task.cancel()
    await task.promise
    // 分段读像素，滚动、翻页可以在两段之间打断大图的灰度转换。
    const gray = new Uint8Array(width * height)
    let ink = 0, since = performance.now()
    for (let y = 0; y < height; y += 256) {
      if (!current()) return
      ink += grayPixels(context.getImageData(0, y, width, Math.min(256, height - y)).data, gray, width * y)
      if (performance.now() - since > 6) {
        await new Promise(resolve => setTimeout(resolve, 0))
        since = performance.now()
      }
    }
    // 忽略纸面的少量孤立噪点。
    return ink > gray.length * .00001 ? gray : null
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function scanPage(page: PDFPageProxy, info: OcrLanguages, language: string, current: () => boolean,
  { raster = render, recognize = recognizeGray, onInk }: {
    raster?: typeof render, recognize?: typeof recognizeGray, onInk?: () => void
  } = {}) {
  const measured = globalThis.ocrTrial?.timePage(page.pageNumber)
  const viewport = page.getViewport({ scale: 1 })
  const size = (dpi: number) => ocrImageSize(viewport.width * dpi / 72, viewport.height * dpi / 72, info.maxImageDimension)
  const high = size(300), low = size(200)
  const gray = await raster(page, high.width, high.height, current)
  if (!current()) return
  if (!gray) return { items: [], styles: {}, lang: language }
  onInk?.()
  globalThis.ocrTrial?.ink()
  let main = await recognize(gray, high.width, high.height, language)
  if (!current()) return
  const english = info.languages.find(tag => /^en(-|$)/i.test(tag))
  if (page.pageNumber <= 5 && english && !language.startsWith('en') && mostlyLatin(main)) {
    language = english
    main = await recognize(gray, high.width, high.height, language)
    if (!current()) return
  }
  let other
  if (high.width !== low.width || high.height !== low.height) {
    const small = await raster(page, low.width, low.height, current)
    if (!current()) return
    if (small) other = await recognize(small, low.width, low.height, language)
    if (!current()) return
  }
  const content = ocrContent(main, other, viewport, language)
  measured?.(content.items, language)
  return content
}

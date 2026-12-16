import type { PDFPageProxy, PageViewport, TextLayer } from 'pdfjs-dist'
import { ocrLanguages } from './engine.ts'
import { disk, openCache } from './cache.ts'
import { needsScan, preferredLanguage, scanPage } from './scan.ts'

type View = {
  number: number
  ready: boolean
  disposed: boolean
  page: PDFPageProxy
  viewport: PageViewport
  text: HTMLDivElement
  layer: TextLayer
}
type Viewer = {
  pdfjs: { TextLayer: typeof TextLayer }
  currentPage: number
  views: Map<number, View>
  suspended: boolean
  lastScroll: number
}

// 并排阅读时也只让一页占用高清画布和引擎。
let turn = Promise.resolve()

export function visibleOcr(viewer: Viewer, id: string, identity: Promise<string | null>, temporary: () => boolean) {
  const originals = new WeakMap<HTMLDivElement, Pick<View, 'text' | 'layer'>>()
  let checked = new WeakSet<HTMLDivElement>()
  let enabled = false, busy = false
  let timer: ReturnType<typeof setTimeout>
  let session: ReturnType<typeof start> | undefined
  const rest = () => viewer.lastScroll + 200 - performance.now()

  async function start() {
    const info = await ocrLanguages()
    if (!info.languages.length) return
    const book = await identity
    const cache = await openCache(id, book ?? '', info.languages, preferredLanguage(info.languages, navigator.language),
      book && !temporary() ? disk : undefined)
    return { info, cache }
  }

  function restore() {
    checked = new WeakSet()
    for (const view of viewer.views.values()) {
      const original = originals.get(view.text)
      if (!original) continue
      original.text.id = view.text.id
      original.text.style.visibility = view.text.style.visibility
      view.text.replaceWith(original.text)
      Object.assign(view, original)
    }
  }

  async function process(view: View, native: HTMLDivElement) {
    const current = () => enabled && !viewer.suspended && !view.disposed && view.ready && view.text === native && rest() <= 0
    if (!current()) return
    const state = await (session ??= start())
    if (!current() || !state) return
    const { cache, info } = state
    let content = await cache.read(view.number)
    if (!current()) return
    if (!content) {
      content = await scanPage(view.page, info, cache.language, current)
      if (!content || !current()) return
      if (content.lang !== cache.language) restore()
      await cache.write(view.number, content)
    }
    if (!current() || !content.items.length) return

    const text = native.cloneNode(false) as HTMLDivElement
    text.lang = cache.language
    text.dataset.ocr = ''
    const layer = new viewer.pdfjs.TextLayer({ textContentSource: content, container: text, viewport: view.viewport })
    await layer.render()
    if (!current()) return
    text.id = native.id
    originals.set(text, { text: native, layer: view.layer })
    native.replaceWith(text)
    view.text = text
    view.layer = layer
  }

  function schedule() {
    if (!enabled || viewer.suspended || busy) return
    clearTimeout(timer)
    timer = setTimeout(next, Math.max(0, rest()))
  }

  function next() {
    if (!enabled || viewer.suspended) return
    if (rest() > 0) return schedule()
    const distance = (view: View) => Math.abs(view.number - viewer.currentPage)
    const view = [...viewer.views.values()].filter(v => v.ready && !checked.has(v.text) && !originals.has(v.text))
      .sort((a, b) => distance(a) - distance(b)).find(v => {
        if (needsScan(v.layer.textContentItemsStr)) return true
        checked.add(v.text)
        return false
      })
    if (!view) return
    const native = view.text
    checked.add(native)
    busy = true
    turn = turn.then(() => process(view, native)).catch(error => {
      if (enabled && !view.disposed) console.warn(error)
    }).finally(() => {
      if (viewer.suspended || !view.ready || rest() > 0) checked.delete(native)
      busy = false
      schedule()
    })
  }

  function enable(value: boolean) {
    enabled = value
    if (value) schedule()
    else { clearTimeout(timer); restore() }
  }
  return { enable, schedule }
}

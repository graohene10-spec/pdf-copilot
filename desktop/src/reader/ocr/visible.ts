import type { PDFDocumentProxy, PDFPageProxy, PageViewport, TextLayer } from 'pdfjs-dist'
import { providePageText, readPageText, type PageContent } from '../page-text.mjs'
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
  slot: HTMLElement
  links: HTMLElement
  layer: TextLayer
}
type Viewer = {
  pdf: PDFDocumentProxy
  pdfjs: { TextLayer: typeof TextLayer }
  currentPage: number
  views: Map<number, View>
  suspended: boolean
  lastScroll: number
}
type Events = {
  progress(done: number | null): void
  layer(view: View): void
  language(): void
}

// 并排阅读时也只让一页占用高清画布和引擎。
let turn = Promise.resolve()

export function visibleOcr(viewer: Viewer, id: string, identity: Promise<string | null>, temporary: boolean, events: Events) {
  const pdf = viewer.pdf
  const originals = new WeakMap<HTMLDivElement, Pick<View, 'text' | 'layer'>>()
  const pending = new Set<number>()
  const scanned = new Set<number>()
  const requests = new Map<number, ((content?: PageContent) => void)[]>()
  let enabled = false, busy = false, failed = false, generation = 0
  let timer: ReturnType<typeof setTimeout>
  let session: ReturnType<typeof start> | undefined
  let state: Awaited<ReturnType<typeof start>>
  let detach: (() => void) | undefined
  let finish: () => void
  let ready = Promise.resolve()
  let lastAction = -Infinity
  const rest = () => Math.max(lastAction, viewer.lastScroll) + 200 - performance.now()

  async function start() {
    globalThis.ocrTrial?.begin(pdf.numPages)
    const info = await ocrLanguages()
    if (!info.languages.length) return
    const book = await identity
    const cache = await openCache(id, book ?? '', info.languages, preferredLanguage(info.languages, navigator.language),
      book && !temporary ? disk : undefined)
    if (cache.scanned) for (const page of cache.scanned) scanned.add(page)
    else for (let page = 1; page <= pdf.numPages; page++) pending.add(page)
    return { info, cache }
  }

  function restore() {
    for (const view of viewer.views.values()) {
      const original = originals.get(view.text)
      if (!original) continue
      original.text.id = view.text.id
      original.text.style.visibility = view.text.style.visibility
      view.text.replaceWith(original.text)
      Object.assign(view, original)
      events.layer(view)
    }
  }

  async function display(view: View, content: PageContent, current: () => boolean) {
    const native = view.text
    const text = native.cloneNode(false) as HTMLDivElement
    text.lang = content.lang!
    text.dataset.ocr = ''
    const layer = new viewer.pdfjs.TextLayer({ textContentSource: content, container: text, viewport: view.viewport })
    await layer.render()
    if (!current() || view.disposed || !view.ready || view.text !== native) return
    text.id = native.id
    originals.set(text, { text: native, layer: view.layer })
    native.replaceWith(text)
    view.text = text
    view.layer = layer
    events.layer(view)
  }

  // 搜索、助手等只等所需的一页，和阅读器共用同一个队列。
  function read(number: number) {
    if (!enabled) return
    if (state && !pending.has(number)) return scanned.has(number) ? state.cache.read(number) : undefined
    return new Promise<PageContent | undefined>(resolve => {
      const waiting = requests.get(number) ?? []
      waiting.push(resolve)
      requests.set(number, waiting)
      schedule()
    })
  }

  function release(number: number, content?: PageContent) {
    for (const resolve of requests.get(number) ?? []) resolve(content)
    requests.delete(number)
  }

  function choose() {
    const requested = requests.keys().next().value
    if (viewer.suspended) return requested
    const here = viewer.currentPage
    for (const number of [here, here - 1, here + 1, ...viewer.views.keys()]) {
      const view = viewer.views.get(number)
      if (pending.has(number) || (scanned.has(number) && view?.ready && !originals.has(view.text))) return number
    }
    return requested ?? pending.values().next().value
  }

  function progress() { events.progress(pdf.numPages - pending.size) }

  async function process(number: number, current: () => boolean) {
    const { cache, info } = state!
    if (!pending.has(number) && !scanned.has(number)) return
    const view = viewer.views.get(number)
    let content = await cache.read(number)
    if (!current()) return
    if (!content) {
      const page = view?.page ?? await pdf.getPage(number)
      try {
        if (!current()) return
        const native = view?.ready ? undefined : await readPageText(page)
        if (!current()) return
        const strings = native ? native.items.map(item => item.str) : view!.layer.textContentItemsStr
        if (!needsScan(strings)) return native
        content = await scanPage(page, info, cache.language, current, { onInk: progress })
        if (!content || !current()) return
        if (content.lang !== cache.language) {
          // 开头几页确定改用英文后，之前用另一种语言认过的页也要重做。
          for (const page of scanned) pending.add(page)
          scanned.clear()
          restore()
          events.language()
        }
        await cache.write(number, content)
      } finally {
        if (!viewer.views.has(number)) page.cleanup()
      }
    }
    if (!current() || !content.items.length) return
    scanned.add(number)
    if (view?.ready && !view.disposed && !viewer.suspended && !originals.has(view.text)) await display(view, content, current)
    return content
  }

  function schedule() {
    if (!enabled || !state || busy || (viewer.suspended && !requests.size)) return
    clearTimeout(timer)
    timer = setTimeout(next, Math.max(0, rest()))
  }

  function next() {
    if (!enabled || !state) return
    if (rest() > 0) return schedule()
    const number = choose()
    if (number === undefined) return
    const run = generation
    const current = () => run === generation && (!viewer.suspended || requests.has(number)) && rest() <= 0
    busy = true
    turn = turn.then(async () => {
      if (!current()) return
      let content
      try {
        content = await process(number, current)
      } catch (error) {
        if (!current()) return
        console.warn(error)
        failed = true
        scanned.delete(number)
      }
      if (!current()) return
      release(number, content)
      if (!pending.delete(number)) return
      if (!pending.size) {
        globalThis.ocrTrial?.finish(failed)
        events.progress(null)
        finish()
        if (!failed) await state!.cache.finish([...scanned])
      } else if (scanned.size) progress()
    }).catch(console.warn).finally(() => {
      busy = false
      schedule()
    })
  }

  function dispose() {
    if (!enabled) return
    enabled = false
    ++generation
    clearTimeout(timer)
    detach?.()
    for (const number of requests.keys()) release(number)
    finish()
    events.progress(null)
  }

  const signature = () => enabled && scanned.size ? state!.cache.signature : ''

  function enable(value: boolean) {
    if (enabled === value) return
    if (!value) { dispose(); restore(); return }
    enabled = true
    const run = ++generation
    ready = new Promise(resolve => { finish = resolve })
    detach = providePageText(pdf, id, identity, read, () => state && !pending.size ? signature() : undefined)
    void (session ??= start()).then(result => {
      if (run !== generation) return
      state = result
      if (!state) return dispose()
      if (!pending.size) finish()
      schedule()
    }).catch(error => {
      if (run === generation) { console.warn(error); enable(false) }
    })
  }
  return {
    enable, schedule, dispose,
    interact() { lastAction = performance.now() },
    get ready() { return ready },
    get signature() { return signature() },
  }
}

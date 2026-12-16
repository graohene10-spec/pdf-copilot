// AI 识别书内引用的运行部分：统计有字的页、按设置的并发一页一页问、每页回来就存、暂停与续扫、重开书时读回。
// 入口在书内链接按钮的菜单里：open() 打开确认框，扫描中 pause() 暂停；按钮的进度环看 state（done / total / status）。
import { reactive } from 'vue'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { complete, refscanChoice } from '../ai/complete'
import { getModel } from '../ai/providers.mjs'
import { loadApiKey } from '../ai/settings.mjs'
import { lowestEffort } from '../ai/translate-model'
import { library } from '../sdk'
import { pacer } from './pace.mjs'
import { readPageText } from './page-text.mjs'
import { SCAN_PROMPT, UNREACHABLE, anchorPage, chunkOf, deserializeChunk, deserializeManifest, estimateTokens, mergeLinks, pagePrompt, parseMentions, reanchorPage, scanKey, scannedLinks, serializeChunk, serializeManifest, textSize, unreachable, type Mention, type ScanManifest, type ScanRecord } from './ai-refscan'
import type { PageText, RefLink } from './references'

export type RefScan = ReturnType<typeof createRefScan>

/** 等 ms 毫秒；中途暂停就不等了。 */
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
  })
}
/** 每页都会碰上的错（密钥、额度、请求格式，或者重试完还在限流）：整个扫描停下。 */
const stop = (error: any) => Object.assign(error, { fatal: true })

/** identity：书的身份（referenceIdentity），存下的结果认它；changed：扫到的链接有变化，阅读器重铺下划线；error：要告诉读者的错误（提示条）。 */
export function createRefScan(o: { pdf: PDFDocumentProxy; documentId: string; identity: string; pdfjs: string; temporary: boolean; changed: () => void; error: (message: string) => void }) {
  const book = o.identity, records = new Map<number, ScanRecord>()
  let manifest: ScanManifest = { pdfjs: o.pdfjs, textPages: null, chunks: [] }
  let run: AbortController | undefined, counting: Promise<void> | undefined, saving: Promise<unknown> = Promise.resolve(), disposed = false
  // stale：存下的落点是在别的 pdf.js 版本下算的，重新落好之前不用；lowest：选的是最低思考强度（估算用）。
  let stale = false, lowest = true, frame = 0
  // 这一轮扫成了几页；offline：连着几次连不上（一页都没扫成时用来提早停下）。
  let scanned = 0, offline = 0
  // remaining、tokens：还要扫的页数和估算的 token，对话框里显示。
  const state = reactive({ ready: false, status: 'idle' as 'idle' | 'scanning' | 'paused' | 'done', empty: false, done: 0, total: 0,
    dialog: false, counting: false, remaining: 0, tokens: 0, model: '', concurrency: 4 })

  // 一帧里扫完好几页也只重铺一次。
  const changed = () => { frame ||= requestAnimationFrame(() => { frame = 0; if (!disposed) o.changed() }) }
  async function textOf(n: number): Promise<PageText> {
    const page = await o.pdf.getPage(n)
    const content = await readPageText(page, 'page', o.pdf)
    return { page: n, items: content.items, styles: content.styles, view: page.view }
  }
  const left = () => (manifest.textPages || []).filter(([page]) => !records.has(page))
  /** 按已扫的页定状态：全扫完是完成，扫过一些是暂停，一页没扫是空闲。 */
  function settle() {
    const rest = left()
    Object.assign(state, { empty: manifest.textPages?.length === 0, done: records.size, total: manifest.textPages?.length || 0, remaining: rest.length, tokens: estimateTokens(rest, lowest),
      status: manifest.textPages && !rest.length ? 'done' : records.size ? 'paused' : 'idle' })
  }

  const writeManifest = () => library.setSetting(scanKey(o.documentId), serializeManifest(book, manifest))
  const writeChunk = (k: number) => library.setSetting(scanKey(o.documentId, k), serializeChunk(book, [...records].filter(([page]) => chunkOf(page) === k)))
  /** 一页回来就存它所在的那一块；按次序写，后写的总是最新的。存不进去这次阅读照样用。 */
  function save(task: () => Promise<unknown>) { if (!o.temporary) saving = saving.then(task).catch(() => {}) }
  const saveChunk = (k: number) => save(async () => {
    await writeChunk(k)
    if (!manifest.chunks.includes(k)) { manifest.chunks.push(k); await writeManifest() }
  })

  async function restore() {
    const saved = !o.temporary && deserializeManifest(await library.getSetting(scanKey(o.documentId)).catch(() => null), book)
    if (saved) {
      manifest = saved
      const chunks = await Promise.all(saved.chunks.map(k => library.getSetting(scanKey(o.documentId, k)).then(raw => deserializeChunk(raw, book)).catch(() => null)))
      for (const chunk of chunks) for (const [page, record] of chunk || []) records.set(page, record)
      stale = saved.pdfjs !== o.pdfjs
      if (saved.pdfjs.split('|ocr:')[1] !== o.pdfjs.split('|ocr:')[1]) manifest.textPages = null
    }
    if (disposed) return
    settle(); state.ready = true
    if (stale) void reanchor()
    else if (records.size) changed()
  }
  /** pdf.js 换了版本：按存下的行原文在后台重新落点（不花 token），落好了再铺、再存。 */
  async function reanchor() {
    const pause = pacer()
    for (const [page, record] of [...records]) {
      const text = await textOf(page)
      if (disposed) return
      records.set(page, reanchorPage(text, record))
      await pause()
    }
    stale = false; manifest.pdfjs = o.pdfjs
    changed()
    save(async () => { for (const k of manifest.chunks) await writeChunk(k); await writeManifest() })
  }

  /** 统计有字的页和每页要发的字数，存进清单，以后不再数。 */
  async function count() {
    state.counting = true
    const pages: [number, number, number][] = [], pause = pacer()
    for (let n = 1; n <= o.pdf.numPages; n++) {
      const prompt = pagePrompt(await textOf(n))
      if (disposed) return
      if (prompt) pages.push([n, ...textSize(prompt)])
      await pause()
    }
    manifest.textPages = pages
    save(writeManifest)
    state.counting = false
    settle()
    if (state.empty) state.dialog = false
  }

  /** 打开确认框（空闲或暂停时；第一次打开时在后台统计页数）。没填 Key 只弹提示条。 */
  async function open() {
    if (state.status === 'scanning' || state.status === 'done' || state.empty || state.dialog) return
    let picked
    try { picked = await refscanChoice() } catch (error: any) { return o.error(error.message) }
    const { settings, choice } = picked
    const local = settings.provider === 'custom' && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(settings.baseUrl || '')
    if (!local && !(await loadApiKey(settings.provider))) return o.error('请先在 设置 → AI → 引用识别 里选一家已填 API Key 的服务。')
    const model = getModel(settings.provider, choice.model), efforts = model?.efforts || []
    lowest = efforts.length ? choice.effort === lowestEffort(model) : ['', 'none', 'low'].includes(choice.effort)
    Object.assign(state, { model: model?.name || choice.model, concurrency: settings.refscan.concurrency, dialog: true })
    settle()
    if (!manifest.textPages) counting ??= count()
  }
  function cancel() { state.dialog = false }

  /**
   * 问一页。限流、服务端出错：等一会儿再问，越等越久，五次后还不行就整个停下；
   * 回答不完整、不是 JSON、连不上：隔一秒再问，三次都不行就算了，这一页留着不扫。其余的错（密钥、额度、请求格式）直接停下。
   * 连不上的错换成一句中文；一页都还没扫成就连着 6 次连不上，多半是断网或地址填错，马上停下告诉读者，不必把整本书试完。
   */
  async function ask(page: PageText, signal: AbortSignal): Promise<Mention[]> {
    const user = pagePrompt(page)
    for (let busy = 0, flaky = 0; ;) {
      try {
        const mentions = parseMentions(await complete({ kind: 'refscan', system: SCAN_PROMPT, json: true, messages: [{ role: 'user', content: user }], signal }))
        if (mentions) return mentions
        throw new Error('模型的回答不是 JSON。')
      } catch (caught: any) {
        if (signal.aborted) throw caught
        const lost = unreachable(caught), error = lost ? new Error(UNREACHABLE) : caught, status = error?.status
        offline = lost ? offline + 1 : 0
        if (lost && !scanned && offline >= 6) throw stop(error)
        if (status === 429 && !/quota|balance/i.test(error.message) || status >= 500) {
          if (++busy > 5) throw stop(error)
          await wait(Math.min(60_000, 1000 * 2 ** busy) * (1 + Math.random() / 2), signal)
        } else if (status) throw stop(error)
        else if (++flaky < 3) await wait(1000, signal)
        else throw error
      }
    }
  }

  async function start() {
    // 对话框淡出时「开始」还点得到：连点两下只开一轮。
    if (run) return
    state.dialog = false
    const controller = new AbortController(), queue = left().map(([page]) => page)
    run = controller; state.status = 'scanning'
    let last: any
    scanned = 0; offline = 0
    const worker = async () => {
      for (let n; !controller.signal.aborted && (n = queue.shift());) {
        try {
          const page = await textOf(n), mentions = await ask(page, controller.signal)
          if (disposed) return
          records.set(n, anchorPage(page, mentions)); scanned++
          state.done = records.size
          saveChunk(chunkOf(n))
          changed()
        } catch (error: any) {
          if (controller.signal.aborted) return
          last = error
          if (error.fatal) { controller.abort(); o.error(error.message) }
        }
      }
    }
    await Promise.all(Array.from({ length: state.concurrency }, worker))
    if (run !== controller || disposed) return
    run = undefined
    // 一页都没扫成（多半是断网）：把最后的错告诉读者；有的页没扫成就停在暂停，读者再点接着扫。
    if (!scanned && last && !last.fatal) o.error(last.message)
    settle()
  }
  function pause() { run?.abort(); run = undefined; settle() }

  return {
    state, restore, open, cancel, start, pause,
    /** 规则链接和 AI 扫过的页合起来；还没扫过（或落点还没按新版本重算）就是规则的。 */
    links: (rule: Map<number, RefLink[]> | null) => records.size && !stale ? mergeLinks(rule, scannedLinks(records, rule)) : rule,
    dispose() { disposed = true; run?.abort(); cancelAnimationFrame(frame) },
  }
}

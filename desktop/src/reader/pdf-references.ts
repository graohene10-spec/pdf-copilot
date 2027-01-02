import { computed, ref, shallowRef } from 'vue'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { buildReferenceIndex, drawReferenceLinks, type RefLink } from './ref-links'
import { deserializeReferences, packReferences, referenceCacheKey, referenceIdentity, serializeReferences, unpackReferences } from './reference-cache'
import { finishedState, indexingState, progressState, refIdle, restoredState, type RefState } from './reference-status'
import type { DetectedHeading } from './outline-detect'
import { createRefScan, type RefScan } from './ai-refscan-run'
import { library } from '../sdk'
import { createJob, supplement } from './mathlink/client'
import type { ModelOutput } from './mathlink/spans'

type ReferenceView = {
  number: number
  ready: boolean
  disposed: boolean
  links: HTMLElement
  layer?: { textDivs: HTMLElement[] }
}

type ReferenceHost = {
  readonly pdf: PDFDocumentProxy | null | undefined
  readonly pdfjsVersion: string
  readonly modelDefault: boolean
  readonly textReady: Promise<void> | undefined
  readonly temporary: boolean
  readonly documentId: string | undefined
  readonly data: Uint8Array
  readonly epoch: number
  readonly views: Iterable<ReferenceView>
  readonly outline: readonly { title: string; page?: number; depth: number }[]
  showDetected(value: { items: DetectedHeading[]; textless: boolean }): Promise<void>
  error(message: string): void
}

export function usePdfReferences(host: ReferenceHost) {
  // 书内链接的识别状态（工具条上的按钮）：只在读者点「识别」时读整本书，结果存在本地，之后打开直接用。
  const refState = ref<RefState>(refIdle)
  let references: Map<number, RefLink[]> | null = null
  // 规则和可选本地模型先合并，再沿用 LLM 的合并策略。linkCount 是最终链接总数。
  let localLinks: Map<number, RefLink[]> | null = null
  const linkCount = ref(0)
  const modelCount = ref<number | null>(null)
  const usingModel = ref(false)
  let job: AbortController | undefined
  function invalidate() {
    ++refRun
    job?.abort()
    job = undefined
    usingModel.value = false
  }
  // LLM 识别引用（菜单里「LLM识别」打开它的确认框）；用得上时把进度交给按钮。
  const refScan = shallowRef<RefScan>()
  const aiScanState = computed(() => refScan.value?.state.ready && !refScan.value.state.empty ? refScan.value.state : null)
  function showReferences(links: Map<number, RefLink[]>, model?: Map<number, RefLink[]> | ModelOutput) {
    const combined = model && supplement(links, model)
    localLinks = combined?.links ?? links
    modelCount.value = combined?.count ?? null
    refreshReferences()
    return combined && { links: combined.delta, overrides: combined.overrides }
  }
  function refreshReferences() {
    const links = refScan.value ? refScan.value.links(localLinks) : localLinks
    if (!links) return
    references = links; linkCount.value = [...links.values()].reduce((sum, list) => sum + list.length, 0)
    for (const view of host.views) if (view.ready && !view.disposed) underlineSoon(view, links)
  }
  // 本书的身份（打开时算一次）和目录页码就绪：识别要用。
  let identityReady: Promise<string | null> = Promise.resolve(null), outlineReady: Promise<void> = Promise.resolve()
  let refRun = 0, refBefore = refIdle
  function reset(clearPeeks: () => void) {
    references = null; refState.value = refIdle; invalidate(); clearPeeks()
    modelCount.value = null
    refScan.value?.dispose(); refScan.value = undefined; localLinks = null; linkCount.value = 0
    let outlineDone = () => {}
    outlineReady = new Promise(resolve => { outlineDone = resolve })
    return outlineDone
  }
  function identify() {
    identityReady = host.documentId ? referenceIdentity(host.pdf!, host.data).catch(() => null) : Promise.resolve(null)
    return identityReady
  }
  async function restore() {
    const current = host.epoch, ready = host.textReady
    const [identity, raw] = await Promise.all([
      identityReady, host.documentId && !host.temporary ? library.getSetting(referenceCacheKey(host.documentId)).then(unpackReferences).catch(() => null) : null,
      ready,
    ])
    if (!identity || current !== host.epoch || ready !== host.textReady) return
    if (refState.value.phase === 'none') {
      const stored = deserializeReferences(raw, identity, host.pdfjsVersion, host.pdf!.numPages, true)
      if (stored) {
        showReferences(stored.links, stored.model); refState.value = restoredState(stored)
        // 以前存下的扫描版记录没有目录这一项：直接按扫描版说，和工具条的「没有文字层」一致。
        if (stored.outline || stored.textless) void host.showDetected({ items: stored.outline ?? [], textless: stored.textless })
      }
    }
    refScan.value = createRefScan({ pdf: host.pdf!, documentId: host.documentId!, identity, pdfjs: host.pdfjsVersion, temporary: host.temporary, changed: () => { if (current === host.epoch) refreshReferences() }, error: host.error })
    void refScan.value.restore()
  }
  function textChanged() {
    invalidate()
    refScan.value?.dispose()
    refScan.value = undefined
    refState.value = refIdle
    showReferences(new Map())
    void restore()
  }
  /** 识别（或重新识别）：读完整本书才换上新结果并存起来；中途停止或换了文档就丢掉，回到之前的状态，旧链接一直留着。 */
  async function startReferences(model = host.modelDefault) {
    if (!host.pdf || refState.value.phase === 'indexing') return
    const current = host.epoch, run = ++refRun, document = host.pdf, key = host.documentId && referenceCacheKey(host.documentId)
    usingModel.value = model
    refBefore = refState.value
    refState.value = indexingState(refBefore)
    const identity = await identityReady
    await Promise.all([outlineReady, host.textReady])
    const stale = () => run !== refRun || current !== host.epoch
    if (stale()) return
    let worker: ReturnType<typeof createJob> | undefined
    if (model) {
      job = new AbortController()
      try { worker = createJob(job.signal) } catch { /* Worker 不可用时仍完成规则识别。 */ }
    }
    const result = await buildReferenceIndex(document, host.outline, stale, pages => {
      if (!stale()) refState.value = progressState(refState.value, pages, document.numPages + Number(model))
    }, worker?.page).catch(() => null)
    const extra = result && !stale() && worker && !result.textless ? await worker.result() : null
    worker?.cancel()
    if (stale()) return
    job = undefined
    usingModel.value = false
    if (!result) { refState.value = refBefore; return }
    if (model && !result.textless && !extra) host.error('本地模型未能运行，本次显示规则识别结果。')
    const delta = showReferences(result.links, extra ?? undefined)
    refState.value = finishedState(result.links, result.textless)
    if (result.outline) void host.showDetected({ items: result.outline, textless: result.textless })
    if (key && identity && !host.temporary) {
      try {
        const pack = (model?: ModelOutput) => packReferences(serializeReferences(result, identity, host.pdfjsVersion, result.textless, result.outline, model))
        const value = await pack(delta) ?? (delta ? await pack() : null)
        if (value && !stale()) await library.setSetting(key, value)
      } catch { /* 本次阅读继续使用刚建好的索引。 */ }
    }
  }
  function stopReferences() { invalidate(); refState.value = refBefore }

  /** 下划线等空下来再铺：页面刚提交的那一帧里量文字位置会逼浏览器把整页重排一遍，晚一点出现不要紧。
   *  到时这一页又重画了（换了链接层）或索引重建了，就不铺这一回。 */
  function underlineSoon(view: ReferenceView, index: Map<number, RefLink[]>) {
    const layer = view.links
    requestIdleCallback(() => { if (!view.disposed && view.links === layer && references === index) drawReferenceLinks(view, index.get(view.number)) }, { timeout: 300 })
  }
  function onPageReady(view: ReferenceView) {
    if (references) underlineSoon(view, references)
  }
  function dispose() { invalidate(); refScan.value?.dispose() }

  return {
    refState, linkCount, modelCount, usingModel, refScan, aiScanState, startReferences, stopReferences,
    reset, identify, restore, textChanged, onPageReady, dispose,
  }
}

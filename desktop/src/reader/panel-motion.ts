import { onBeforeUnmount, ref } from 'vue'
import { restoreLeavingPanel } from '../ui/panel-transition.ts'
import { hold } from '../ui/webview-occlusion.ts'
import type { ReaderPort } from './contract'

type PanelReader = Pick<ReaderPort, 'freezePaper' | 'holdPanelResize' | 'fitWidth'>
type PanelMotionOptions = {
  visibleReaders: () => PanelReader[]
  hasPanelFit: () => boolean
}

export function usePanelMotion({ visibleReaders, hasPanelFit }: PanelMotionOptions) {
  const fitRequest = ref(0)
  const resizingPanels = new Map<Element, boolean>()
  let releasePanels: (() => void) | undefined
  let fitAfterPanelResize = false
  const resizeGeneration = new WeakMap<Element, symbol>()

  function freezeArticles(frozen: boolean) {
    for (const instance of visibleReaders()) instance.freezePaper?.(frozen)
  }

  function beforePanelChange() {
    if (hasPanelFit() && !window.matchMedia('(max-width: 720px)').matches) for (const instance of visibleReaders()) instance.holdPanelResize?.(true)
  }
  function holdMountedReader(value: PanelReader | undefined) {
    if (value?.holdPanelResize && resizingPanels.size && !window.matchMedia('(max-width: 720px)').matches) value.holdPanelResize(true)
  }

  // Windows inside the workspace: only assistant windows change the documents' width when they come and go.
  function panelResizeStart(element: Element, entering: boolean) { if (element.classList.contains('ai-panel')) paneResizeStart(element, entering) }
  function panelResizeEnd(element: Element, cancelled = false) { if (resizingPanels.has(element)) paneResizeEnd(element, cancelled) }
  function paneResizeStart(element: Element, entering: boolean) {
    releasePanels ||= hold()
    resizeGeneration.set(element, Symbol())
    resizingPanels.set(element, entering)
    // 收放期间整个窗口的玻璃先不做背景模糊（见 motion.css）：面板每一帧都在变宽，模糊跟着重算是掉帧的主要来源。
    document.documentElement.dataset.paneMotion = ''
    freezeArticles(true)
    if (hasPanelFit() && !window.matchMedia('(max-width: 720px)').matches) for (const instance of visibleReaders()) instance.holdPanelResize?.(true, entering)
    // 关闭时面板留在原位做完收拢动画，阅读区在动画结束后才一次性展开，PDF 只重新适配一次。
    if (entering) restoreLeavingPanel(element)
  }
  function paneResizeEnd(element: Element, cancelled = false) {
    // 动画开头那一帧很慢时（比如新面板正在生成折射贴图），Vue 的兜底计时器会在弹簧刚起步就报告结束；
    // 等宽度真正停下再让 PDF 按最终宽度适配，否则会按半途的宽度判断“没超宽”。
    const springing = cancelled ? [] : element.getAnimations().filter(animation => 'transitionProperty' in animation && animation.playState === 'running')
    if (springing.length) {
      const generation = resizeGeneration.get(element)
      void Promise.allSettled(springing.map(animation => animation.finished)).then(() => { if (resizeGeneration.get(element) === generation) paneResizeEnd(element) })
      return
    }
    resizeGeneration.delete(element)
    restoreLeavingPanel(element)
    if (resizingPanels.get(element) && !cancelled) fitAfterPanelResize = true
    resizingPanels.delete(element)
    if (!resizingPanels.size) {
      releasePanels?.()
      releasePanels = undefined
      delete document.documentElement.dataset.paneMotion
      freezeArticles(false)
      if (hasPanelFit()) {
        const targets = visibleReaders().filter(instance => instance.holdPanelResize)
        for (const target of targets) target.holdPanelResize!(false, fitAfterPanelResize)
        if (!targets.length && fitAfterPanelResize) fitRequest.value++
      }
      fitAfterPanelResize = false
    }
  }

  const sideAnimating = ref(new Set<string>())
  const sideTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let releaseSides: (() => void) | undefined
  function animateSide(key: string, width: number) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!reduced) {
      releaseSides ||= hold()
      clearTimeout(sideTimers.get(key))
      sideAnimating.value = new Set([...sideAnimating.value, key])
      // 和助手栏开合一样（见 paneResizeStart）：阅读区每帧都在让位，玻璃先停掉背景模糊、Markdown 正文先定住宽度，免得每帧整片重算模糊、重新断行。
      document.documentElement.dataset.paneMotion = ''; freezeArticles(true)
      if (hasPanelFit()) for (const instance of visibleReaders()) instance.holdPanelResize?.(true, width > 0)
      const timer = setTimeout(() => {
        sideTimers.delete(key)
        if (!sideTimers.size) { releaseSides?.(); releaseSides = undefined }
        const next = new Set(sideAnimating.value); next.delete(key); sideAnimating.value = next
        if (!next.size && !resizingPanels.size) { delete document.documentElement.dataset.paneMotion; freezeArticles(false); for (const instance of visibleReaders()) instance.holdPanelResize?.(false, true) }
      }, 520)
      sideTimers.set(key, timer)
    }
  }

  const widthHooks = {
    holdResize() {
      if (hasPanelFit()) for (const instance of visibleReaders()) instance.holdPanelResize?.(true)
    },
    releaseResize(fit: boolean) {
      if (!resizingPanels.size) for (const instance of visibleReaders()) instance.holdPanelResize?.(false, fit)
    },
  }

  let translateFit: ReturnType<typeof setTimeout> | undefined
  function refitReaders() { for (const instance of visibleReaders()) void instance.fitWidth?.() }
  function scheduleTranslateFit() {
    clearTimeout(translateFit); translateFit = setTimeout(refitReaders, 750)
  }

  onBeforeUnmount(() => {
    clearTimeout(translateFit)
    for (const timer of sideTimers.values()) clearTimeout(timer)
    releaseSides?.()
    releasePanels?.()
    for (const element of resizingPanels.keys()) resizeGeneration.delete(element)
    if (resizingPanels.size || sideAnimating.value.size) {
      delete document.documentElement.dataset.paneMotion
      freezeArticles(false)
    }
  })

  return {
    fitRequest, beforePanelChange, holdMountedReader, panelResizeStart, panelResizeEnd, paneResizeStart, paneResizeEnd,
    sideAnimating, animateSide, widthHooks, refitReaders, scheduleTranslateFit,
  }
}

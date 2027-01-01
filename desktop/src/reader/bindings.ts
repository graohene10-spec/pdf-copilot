import { sourceId } from '../document/workspace.ts'
import type { Doc } from '../sdk/types'
import type { AppPreferences } from '../settings/model'
import type { KeepReturn, MdEvents, MdProps, PdfEvents, PdfProps, Start } from './contract'

type Handlers<Events extends Record<string, unknown[]>> = {
  [K in keyof Events as `on${Capitalize<string & K>}`]: (...args: Events[K]) => void
}
type Actions = Omit<Handlers<PdfEvents> & Handlers<MdEvents>, 'onLeave'> & { keepReturn: KeepReturn }
type Settings = {
  readonly preferences: Pick<AppPreferences, 'pdf' | 'markdown'>
  readonly fitRequest: number
  readonly findShortcut: string
  readonly shortcuts: Record<string, string>
  readonly rightCapture: boolean
  readonly assistantOpen: boolean
  readonly externalPending: boolean
}

export function createReaderBindings(doc: Doc, bytes: Uint8Array, view: Start | undefined, settings: Settings, actions: Actions) {
  const documentId = sourceId(doc.id)
  const onLeave = (position: Parameters<KeepReturn>[0], kept: (done: boolean) => void) => kept(actions.keepReturn(position))

  // 每个缓存条目只建一次监听，页码、进度和偏好仍在渲染时读取。
  return () => {
    const common = {
      data: bytes, documentId, initialPage: doc.page || 1,
      zoomStep: settings.preferences.pdf.zoomStep / 100,
      findShortcut: settings.findShortcut, shortcuts: settings.shortcuts, rightCapture: settings.rightCapture,
      onReady: actions.onReady, onProgress: actions.onProgress, onCaptureStart: actions.onCaptureStart, onSelection: actions.onSelection,
      onText: actions.onText, onError: actions.onError, onLeave, onZoomStep: actions.onZoomStep,
    }
    const pdfOnly = {
      externalPending: settings.externalPending,
      sidebarFitEnabled: settings.preferences.pdf.fitOnPanelOverflow,
      initialZoom: settings.preferences.pdf.initialZoom === 'fit-width' ? 'fit' : settings.preferences.pdf.initialZoom / 100,
      fitRequest: settings.fitRequest, pageLayout: settings.preferences.pdf.pageLayout,
      coverAlone: settings.preferences.pdf.coverAlone, assistantOpen: settings.assistantOpen,
      onPageLayout: actions.onPageLayout, onPresent: actions.onPresent, onAssistant: actions.onAssistant,
    } as const
    const mdOnly = {
      initialProgress: doc.progress || 0,
      fontSize: settings.preferences.markdown.fontSize, contentWidth: settings.preferences.markdown.contentWidth,
      onFontSizeChange: actions.onFontSizeChange,
    }

    // 快照本身没有格式标记。另一端专有的输入和监听仍透传到根元素。
    const bindings = doc.kind === 'pdf'
      ? withFallthrough({ ...common, ...pdfOnly, initialView: view as PdfProps['initialView'] } satisfies PdfProps & Handlers<PdfEvents>, mdOnly)
      : withFallthrough({ ...common, ...mdOnly, initialView: view as MdProps['initialView'] } satisfies MdProps & Handlers<MdEvents>, pdfOnly)

    // 保留模板的短横线、v-on 对象生成的事件名和绑定次序。
    return {
      data: bindings.data,
      'document-id': bindings.documentId,
      ...(doc.kind === 'html' && { html: true }),
      ...(doc.kind === 'pdf' && { ocr: settings.preferences.pdf.ocr }),
      ...(doc.kind === 'pdf' && settings.preferences.pdf.referenceMode === 'mathlink' && { 'reference-mode': 'mathlink' }),
      ...(doc.kind === 'pdf' && bindings.externalPending && { 'external-pending': true }),
      'initial-page': bindings.initialPage,
      'initial-progress': bindings.initialProgress,
      'sidebar-fit-enabled': bindings.sidebarFitEnabled,
      'initial-zoom': bindings.initialZoom,
      'zoom-step': bindings.zoomStep,
      'fit-request': bindings.fitRequest,
      'font-size': bindings.fontSize,
      'content-width': bindings.contentWidth,
      'find-shortcut': bindings.findShortcut,
      shortcuts: bindings.shortcuts,
      'initial-view': bindings.initialView,
      'page-layout': bindings.pageLayout,
      'cover-alone': bindings.coverAlone,
      'right-capture': bindings.rightCapture,
      onReady: bindings.onReady,
      onProgress: bindings.onProgress,
      onCaptureStart: bindings.onCaptureStart,
      onSelection: bindings.onSelection,
      onText: bindings.onText,
      onError: bindings.onError,
      'onFont-size-change': bindings.onFontSizeChange,
      onLeave: bindings.onLeave,
      onPageLayout: bindings.onPageLayout,
      onZoomStep: bindings.onZoomStep,
      onPresent: bindings.onPresent,
      'assistant-open': bindings.assistantOpen,
      onAssistant: bindings.onAssistant,
    }
  }
}

function withFallthrough<Props, Attrs>(props: Props, attrs: Attrs) {
  return { ...props, ...attrs }
}

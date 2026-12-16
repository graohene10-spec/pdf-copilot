import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useSettings } from '../../src/settings/index.ts'
import { createOcrTrial } from './ocr-metrics.mjs'

window.nativeSmoke = {
  watchOcr(reader) {
    globalThis.ocrTrial = createOcrTrial(reader)
  },
  useCustomAssistant(customUrl) {
    const prefs = useSettings().preferences.value
    const { assistant, appearance } = prefs
    const { defaultAssistant, customUrl: url } = assistant
    this.restoreAssistant = () => {
      Object.assign(assistant, { defaultAssistant, customUrl: url })
      prefs.appearance = appearance
    }
    Object.assign(assistant, { customUrl, defaultAssistant: 'custom' })
    return appearance.style
  },
  layoutStyle(style) {
    const prefs = useSettings().preferences.value
    prefs.appearance = { ...prefs.appearance, style }
    // 已打开的栏保持自定义站。返回内置后，下一项冒烟仍能用默认值重新开栏。
    prefs.assistant.defaultAssistant = 'builtin'
  },
  captureStyle(style) {
    const prefs = useSettings().preferences.value
    prefs.appearance = { ...prefs.appearance, style }
  },
  async watchWeb() {
    this.navigations = []
    this.stopWeb = await getCurrentWebview().listen('assistant-web-state', ({ payload }) => {
      if (payload.phase === 'loading') this.navigations.push(payload.id)
    })
  },
  async listenPdf() {
    await getCurrentWebview().once('browser-pdf-pending', () => { this.pending = true })
  },
}

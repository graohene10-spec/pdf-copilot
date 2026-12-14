import { reactive } from 'vue'
import type { PdfRegistration } from '../sdk/browserPdf'

export function createBrowserPdfSettings(api: PdfRegistration) {
  const bridge = reactive({
    original: null as boolean | null,
    enabled: false,
    opening: false,
    get dirty(): boolean { return this.original !== null && this.enabled !== this.original },
    async load() {
      bridge.original = await api.status().catch(() => null)
      bridge.enabled = bridge.original === true
    },
    async save() {
      if (!bridge.dirty) return
      try {
        await api.setEnabled(bridge.enabled)
        bridge.original = bridge.enabled
      } catch {
        bridge.enabled = bridge.original === true
        throw new Error('登记失败')
      }
    },
    async showFolder() {
      bridge.opening = true
      try {
        await api.showFolder()
        return ''
      } catch {
        return '打开失败'
      } finally {
        bridge.opening = false
      }
    },
  })
  return bridge
}

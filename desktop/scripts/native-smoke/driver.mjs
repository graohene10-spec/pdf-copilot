import { getCurrentWebview } from '@tauri-apps/api/webview'
import { openExternal } from '../../src/library/imports.ts'
import { bindWebviewLayout } from '../../src/ui/webview-layout.ts'
import { move, visible } from '../../src/sdk/web-assistant.ts'
import { useSettings } from '../../src/settings/index.ts'

window.nativeSmoke = {
  openExternal,
  useCustomAssistant(customUrl) {
    const { assistant } = useSettings().preferences.value
    const { defaultAssistant, customUrl: url } = assistant
    this.restoreAssistant = () => Object.assign(assistant, { defaultAssistant, customUrl: url })
    Object.assign(assistant, { customUrl, defaultAssistant: 'custom' })
  },
  async listenPdf() {
    await getCurrentWebview().once('browser-pdf-pending', () => { this.pending = true })
  },
  mountWeb(id) {
    const slot = document.createElement('div')
    slot.className = 'web-slot'
    slot.style.cssText = 'position:relative;flex:1;min-height:0;margin:8px'
    const style = document.createElement('style')
    style.textContent = '.ai-main:has(> .web-slot) > :not(.ai-header,.web-slot) { display:none!important }'
    slot.append(style)
    document.querySelector('.ai-panel .ai-main').append(slot)
    let sync = Promise.resolve()
    const unbind = bindWebviewLayout(slot, rect => {
      sync = sync.then(async () => {
        if (rect) await move(id, rect)
        await visible(id, Boolean(rect))
      })
    })
    this.builtin = () => {
      unbind()
      slot.remove()
      return sync
    }
  },
}

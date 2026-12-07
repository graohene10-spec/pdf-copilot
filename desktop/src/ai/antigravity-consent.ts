import { createApp, reactive } from 'vue'
import { loadSettings, saveSettings, useSettings } from '../settings'

// 用 Antigravity 有被 Google 停用账号的风险：设置里常驻一行提示；第一次换成 Antigravity、或第一次用它发请求（老用户早就选好了它）前弹一次确认，确认过就哪儿都不再问。
export const ANTIGRAVITY_RISK = 'Google 可能把这种用法判为违反 Antigravity 条款，并停用账号的 Antigravity。'

/** 确认框开着没有。AntigravityConsent.vue 照着它显示。 */
export const consent = reactive({ open: false })
let answer: ((ok: boolean) => void) | undefined
let asking: Promise<boolean> | undefined
let mounted = false

/** 已经确认过（同步读，不必等）。设置还没读进来时算没确认。 */
export function antigravityAccepted(): boolean {
  const { preferences, loaded } = useSettings()
  return loaded.value && preferences.value.assistant.antigravityAccepted
}

/** 这一处要用 Antigravity，而读者还没确认过：发请求前得先问（读者亲手发起的），或者这次不发（后台自己发的）。 */
export function needsAntigravityConsent(provider: unknown): boolean {
  return provider === 'antigravity' && !antigravityAccepted()
}

/** 读者在确认框里选了取消，或是后台请求没确认过就不发：什么都没发出去。各处按「什么都没发生」处理；漏到界面上也只是「已停止」。 */
export class AntigravityDeclined extends Error {
  readonly code = 'ANTIGRAVITY_DECLINED'
  constructor() { super('已停止') }
}
export const declinedAntigravity = (error: unknown) => (error as any)?.code === 'ANTIGRAVITY_DECLINED'

/** 能不能用 Antigravity 发这次请求。ask：读者亲手发起的，没确认过就问；后台自己发的不弹框，没确认过就不发。 */
export async function antigravityAllowed(ask: boolean): Promise<boolean> {
  if (ask) return confirmAntigravity()
  return (await loadSettings()).assistant.antigravityAccepted
}

/** 第一次用 Antigravity 前问一次：选「继续使用」就记进设置，以后不再问。返回读者是否继续。几处同时来问只弹一个框。 */
export function confirmAntigravity(): Promise<boolean> {
  asking ??= (async () => {
    if ((await loadSettings()).assistant.antigravityAccepted) return true
    await mountDialog()
    const ok = await new Promise<boolean>(resolve => { answer = resolve; consent.open = true })
    if (ok) {
      const latest = await loadSettings()
      try { await saveSettings({ ...latest, assistant: { ...latest.assistant, antigravityAccepted: true } }) } catch { /* 存不进去：这次照样继续，下次再问 */ }
    }
    return ok
  })().finally(() => { asking = undefined })
  return asking
}

export function answerConsent(ok: boolean) {
  consent.open = false
  const done = answer
  answer = undefined
  done?.(ok)
}

// 确认框挂在应用根节点里（玻璃、折射跟着生效），不依赖哪个面板开着：设置里、阅读助手里、框选快捷提问都可能先用到它。
async function mountDialog() {
  if (mounted) return
  mounted = true
  const { default: Dialog } = await import('../components/AntigravityConsent.vue')
  const host = document.createElement('div')
  ;(document.getElementById('app') || document.body).appendChild(host)
  createApp(Dialog).mount(host)
}

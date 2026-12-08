/**
 * 一次性的模型调用（翻译、/btw、/compress）：读当前 AI 设置，流式返回文字，并把用量记进账本。
 * fast：用小而快的模型（与问题预判相同的选择），翻译这类不需要深思的事用它。
 */
import { loadAiSettings, loadApiKey, translationSettings, explainSettings, visualSettings, askSettings, refscanSettings } from './settings.mjs'
import { fastModel } from './predict'
import { estimateTokens } from './workspace'
import { recordUsage, type UsageKind } from './usage'
import { concreteChoice } from './translate-model'
import { inventoryOf, isNative, loadInventory } from './native-models'
import { AntigravityDeclined, antigravityAllowed, needsAntigravityConsent } from './antigravity-consent'

/** 翻译一定用具体的模型与强度：Codex 还没读过模型列表就先读一次，不把空模型交给 Codex 的默认配置。 */
let inventoryRequest: Promise<any[]> | undefined
async function translationChoice(settings: any, what = '翻译', keepSavedModel = false) {
  if (keepSavedModel && isNative(settings.provider) && settings.model && settings.effort) return { model: settings.model, effort: settings.effort }
  const { getProvider } = await import('./providers.mjs')
  let models: any[] = isNative(settings.provider) ? inventoryOf(settings.provider) : getProvider(settings.provider)?.models || []
  if (isNative(settings.provider) && !models.length) {
    inventoryRequest ??= loadInventory(settings.provider).finally(() => { inventoryRequest = undefined })
    models = await inventoryRequest!
  }
  const choice = concreteChoice(models, settings.model || '', settings.effort || '', getProvider(settings.provider)?.defaultModel, !isNative(settings.provider) || keepSavedModel)
  if (!choice.model) throw new Error(`请先在 设置 → AI → ${what}用的 AI 里选一个模型。`)
  return choice
}

// 翻译用的连接预热：提前和服务商握手（TCP + TLS），真正翻译时直接复用，不必再等建连。
const warmed = new Map<string, number>()
const WARM_FOR = 240_000
function originOf(baseUrl: string) { try { return new URL(baseUrl).origin } catch { return '' } }
/** 只发一个不带密钥的小请求；连接留在 Rust 端的连接池里。浏览器预览里不做（跨域只会报错）。 */
export function warmTranslation() {
  if (!(globalThis as any).__TAURI_INTERNALS__) return
  const settings: any = translationSettings(loadAiSettings())
  const origin = isNative(settings.provider) ? '' : originOf(settings.baseUrl || '')
  if (!origin || Date.now() - (warmed.get(origin) || 0) < WARM_FOR) return
  warmed.set(origin, Date.now())
  void (async () => {
    try {
      const { transportFetch } = await import('./transport.mjs')
      const response = await transportFetch(String(settings.baseUrl).replace(/\/+$/, '') + '/models', { method: 'GET', signal: AbortSignal.timeout(8000) })
      await response.text()
    } catch { warmed.delete(origin) }
  })()
}

export type CompleteOptions = { kind: UsageKind; messages: { role: 'user' | 'assistant' | 'system'; content: string; images?: string[] }[]; fast?: boolean; signal: AbortSignal; onDelta?: (text: string, all: string) => void; onReasoning?: (text: string) => void
  /** 快速解释里的可视化讲解：用「可视化讲解」那一栏选的 AI，并把 Intelligent UI 的写法告诉模型。 */
  visual?: boolean; extraInstructions?: string
  /** 解释卡片上的自由提问：用「自由提问」那一栏选的 AI。 */
  ask?: boolean
  /** 后台自己发的（整理记忆、自动压缩）：读者没确认过 Antigravity 时不弹确认框，这次就不发。 */
  background?: boolean
  /** 整段换掉阅读助手的系统提示；json：要模型只回 JSON（引用识别）。 */
  system?: string; json?: boolean }

/** 选中文字时调用：快速解释用的是 Codex 的话，先把下一段会话备好（见 native.mjs 的 warmNativeThread）。 */
let prewarmedAt = 0, previousKey = ''
export async function prewarmExplain(visual = false) {
  const now = Date.now()
  try {
    const shown: any = visual ? visualSettings(loadAiSettings()) : null
    const settings: any = shown || explainSettings(loadAiSettings())
    if (settings.provider !== 'codex') return
    const key = JSON.stringify([visual, settings.model || '', shown?.visual?.share || ''])
    if (previousKey === key && now - prewarmedAt < 8000) return
    prewarmedAt = now; previousKey = key
    const own = shown ? shown.visual.share === 'own' : true
    const choice = own ? await translationChoice(settings, visual ? '可视化讲解' : '快速解释', true) : { model: settings.model || '' }
    const { warmNativeThread } = await import('./native.mjs')
    await warmNativeThread({ model: choice.model || '', quickExplain: true })
  } catch { /* 预热失败不影响之后的提问 */ }
}
/**
 * 这次调用用哪一栏的设置。翻译有自己的一套（可与阅读助手共用服务商），其余沿用阅读助手的设置。
 * 可视化讲解、自由提问各有一栏：跟着阅读助手时，就用阅读助手当前的模型和强度。
 */
function slotOf(options: Pick<CompleteOptions, 'kind' | 'visual' | 'ask'>) {
  const slot = options.visual ? 'visual' : options.ask ? 'ask' : ''
  const visual: any = slot === 'visual' ? visualSettings(loadAiSettings()) : slot === 'ask' ? askSettings(loadAiSettings()) : null
  const settings: any = visual || (options.kind === 'translate' ? translationSettings(loadAiSettings()) : options.kind === 'explain' ? explainSettings(loadAiSettings()) : loadAiSettings())
  return { slot, visual, settings }
}
/** 这次调用会用 Antigravity，而读者还没确认过：先问过再动界面（快速解释、翻译在建卡片之前问）。 */
export function completeNeedsConsent(options: Pick<CompleteOptions, 'kind' | 'visual' | 'ask'>) { return needsAntigravityConsent(slotOf(options).settings.provider) }
/** 引用识别用哪家、哪个模型和强度：打开确认框时先看一眼（对话框里显示模型名）。 */
export async function refscanChoice() {
  const settings: any = await refscanSettings()
  return { settings, choice: await translationChoice(settings, '引用识别') }
}
export async function complete(options: CompleteOptions): Promise<string> {
  // 引用识别有自己的一栏（只用 API Key 服务），没选过时按 refscanSettings 的规则挑。
  const { slot, visual, settings } = options.kind === 'refscan' ? { slot: '', visual: null, settings: await refscanSettings() as any } : slotOf(options)
  // 第一次用 Antigravity 前先问，取消了就什么都不发；后台自己发的不弹框，没确认过就不发。
  if (needsAntigravityConsent(settings.provider) && !(await antigravityAllowed(!options.background))) throw new AntigravityDeclined()
  const own = visual ? visual[slot].share === 'own' : options.kind === 'translate' || options.kind === 'explain' || options.kind === 'refscan'
  const apiKey = isNative(settings.provider) ? '' : await loadApiKey(settings.provider)
  const keyless = settings.provider === 'custom' && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(settings.baseUrl || '')
  if (!isNative(settings.provider) && !apiKey && !keyless) throw new Error('请先在设置里连接 AI 服务。')
  options.signal.throwIfAborted()
  const choice = own ? await translationChoice(settings, slot === 'visual' ? '可视化讲解' : slot === 'ask' ? '自由提问' : options.kind === 'explain' ? '快速解释' : options.kind === 'refscan' ? '引用识别' : '翻译', options.kind === 'explain')
    : options.fast ? fastModel(settings) : { model: settings.model || '', effort: settings.effort || '' }
  const { streamChat } = await import('./providers.mjs')
  let text = '', reported: { input?: number; output?: number; reasoning?: number } | undefined
  const started = Date.now()
  try {
    await streamChat({ ...settings, ...choice, quickExplain: options.kind === 'explain', useSavedTier: options.kind === 'explain' && Boolean(settings.model && settings.effort), fast: own ? settings.fast : options.fast ? false : settings.fast, tier: own ? settings.tier : options.fast ? '' : settings.tier, apiKey, signal: options.signal, messages: options.messages, ...(options.extraInstructions ? { extraInstructions: options.extraInstructions } : {}), system: options.system, json: options.json,
      onDelta: (delta: string) => { text += delta; options.onDelta?.(delta, text) }, onReasoning: (delta: string) => options.onReasoning?.(delta),
      onUsage: (usage: { input?: number; output?: number; reasoning?: number }) => { reported = { input: (reported?.input || 0) + (usage.input || 0), output: (reported?.output || 0) + (usage.output || 0), reasoning: (reported?.reasoning || 0) + (usage.reasoning || 0) } } })
    // 刚用过的连接还在池里，不必马上再预热。
    if (options.kind === 'translate') { const origin = originOf(settings.baseUrl || ''); if (origin) warmed.set(origin, Date.now()) }
  } finally {
    recordUsage({ kind: options.kind, provider: settings.provider, model: choice.model || settings.model || '', ms: Date.now() - started, estimated: !reported,
      input: reported?.input ?? estimateTokens(options.messages.map(item => item.content).join('\n')), output: reported?.output ?? estimateTokens(text), reasoning: reported?.reasoning || 0 })
  }
  return text
}

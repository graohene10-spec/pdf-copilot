/**
 * 预判读者的下一个问题（像 Codex / Claude Code 的输入建议）：输入框空着、且有上下文时，
 * 让一个小而快的模型读一下当前页、选区和最近的对话，给出一句最可能的问题。
 * 结果按上下文缓存；任何新输入、发送或上下文变化都会取消在途请求。
 */
import { loadAiSettings, loadApiKey, predictSettings } from './settings.mjs'
import { inventoryOf, isNative } from './native-models.ts'
import { readPageText } from '../reader/page-text.mjs'

type PredictContext = {
  document: { id: string; title: string; kind: string }
  page: number
  /** 文档上下文开关关着时不读当前页原文，只用选区和对话。 */
  includePage?: boolean
  selection?: string
  history: { role: string; content: string }[]
  /** 问题水平：基础 / 标准 / 深入 / 拓展（设置里选）。 */
  level?: string
}

// 每一档要什么样的问题。说的是问题的难度和拓展性，和用哪个模型来猜无关。
const LEVELS: Record<string, string> = {
  basic: '问题水平：基础。问一个帮读者确认自己读懂了的问题——某个词、记号或某一句话是什么意思。',
  standard: '问题水平：标准。问一个弄清「这一步为什么成立」的问题——推理的依据、某个条件用在了哪里。',
  deep: '问题水平：深入。问一个有思考量的问题：某个条件去掉会怎样、有没有反例、和前文哪个结论有什么联系、这个证明的关键想法是什么。不要问「这是什么意思」「能否举个例子」「能再解释一下吗」这类泛泛的问题。',
  expert: '问题水平：拓展。问一个超出这一页的问题：这个结论能不能推广、它的假设是否必要、换一个角度或在别的领域里对应着什么、它引出了哪个更深的问题。像一位认真的研究者会问的那样；不要问定义、不要求举例、不要让助手复述。',
}

const cache = new Map<string, string>()
const remember = (key: string, value: string) => { cache.delete(key); cache.set(key, value); if (cache.size > 60) cache.delete(cache.keys().next().value!) }

// 小模型：DeepSeek 用 Flash、OpenAI 用 Mini、Claude 用 Haiku（低思考），都尽量少思考；其他服务用当前模型；Codex 用当前模型的最低思考强度。
export function fastModel(settings: any): { model: string; effort: string } {
  if (settings.provider === 'deepseek') return { model: 'deepseek-flash', effort: 'none' }
  if (settings.provider === 'gemini') return { model: 'gemini-3.8-flash', effort: 'low' }
  if (settings.provider === 'openai') return { model: 'gpt-5.4-mini', effort: 'none' }
  if (settings.provider === 'anthropic') return { model: 'claude-haiku-5-5', effort: 'low' }
  if (settings.provider === 'glm') return { model: settings.model || 'glm-4.6', effort: 'none' }
  if (!isNative(settings.provider)) return { model: settings.model || '', effort: '' }
  const efforts: string[] = inventoryOf(settings.provider).find((item: any) => item.id === (settings.model || ''))?.efforts || []
  return { model: settings.model || '', effort: ['none', 'minimal', 'low'].find(item => efforts.includes(item)) || '' }
}

// 阅读位置的原文：同一份文档只打开一次，空闲 90 秒后释放。
let source: { id: string; pdf?: any; text?: string; close: () => Promise<void> | void; timer?: ReturnType<typeof setTimeout> } | undefined
async function pageText(document: PredictContext['document'], page: number) {
  if (source?.id !== document.id) {
    const previous = source; source = undefined
    void previous?.close()
    const { openAiContext } = await import('../document/ai-context.mjs')
    const resource = await openAiContext(document, { page }, new AbortController().signal)
    source = { id: document.id, pdf: resource.context.pdf, text: resource.context.text, close: resource.close }
  }
  const current = source!
  clearTimeout(current.timer)
  current.timer = setTimeout(() => { if (source === current) { source = undefined; void current.close() } }, 90_000)
  if (current.text !== undefined) return current.text.split('\n').slice(Math.max(0, page - 1), page + 80).join('\n').slice(0, 1800)
  const proxy = await current.pdf.getPage(Math.min(Math.max(1, page), current.pdf.numPages))
  const content = await readPageText(proxy, 'page', current.pdf)
  return content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join(content.styles.ocr ? '' : ' ').replace(/\s+/g, ' ').trim().slice(0, 1800)
}

/** Keeps the first line of the reply as a single question; drops quotes, numbering and labels. */
export function cleanQuestion(text: string) {
  const line = text.replace(/\r/g, '').split('\n').map(item => item.trim()).find(Boolean) || ''
  const question = line.replace(/^(问题|预测|question)\s*[:：]\s*/i, '').replace(/^[-*•\d.、)\s]+/, '').replace(/^["“'‘「『]+|["”'’」』]+$/g, '').trim()
  return question.length > 120 ? '' : question
}

export function predictionKey(context: PredictContext) {
  const last = context.history.at(-1)
  return [context.level || 'deep', context.document.id, context.page, context.includePage === false ? 'no-page' : 'page', (context.selection || '').slice(0, 160), context.history.length, last?.content.length || 0].join('|')
}

export async function predictQuestion(context: PredictContext, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  const key = predictionKey(context)
  if (cache.has(key)) return cache.get(key)!
  const settings: any = predictSettings(loadAiSettings())
  const own = settings.predict.share === 'own'
  // 跟着阅读助手、而它用的是 Antigravity：不预判（见 predictSettings）。
  if (!own && settings.provider === 'antigravity') return ''
  // 自己选了 Antigravity、而读者还没确认过它的风险：预判是后台自己发的，不弹确认框，先不预判。
  if (settings.provider === 'antigravity') { const { antigravityAllowed } = await import('./antigravity-consent'); if (!(await antigravityAllowed(false))) return '' }
  const apiKey = isNative(settings.provider) ? '' : await loadApiKey(settings.provider)
  if (!isNative(settings.provider) && !apiKey) return ''
  signal.throwIfAborted()
  const text = context.includePage === false ? '' : await pageText(context.document, context.page).catch(() => '')
  signal.throwIfAborted()
  const recent = context.history.slice(-4).map(item => `${item.role === 'user' ? '读者' : '助手'}：${item.content.replace(/\s+/g, ' ').slice(0, 500)}`).join('\n')
  const prompt = [
    '请替这位读者想一个接下来值得向阅读助手提出的问题。只输出这个问题本身：一句话、具体（点名文中的对象，不要空泛）、不超过 40 个字，使用读者使用的语言；不要解释、编号或引号。',
    LEVELS[context.level || 'deep'] || LEVELS.deep,
    `[文档] 《${context.document.title}》${context.document.kind === 'pdf' ? ` 第 ${context.page} 页` : ''}`,
    text && `[当前阅读位置的原文节选]\n${text}`,
    context.selection && `[读者选中的文字]\n${context.selection.slice(0, 800)}`,
    recent && `[最近的对话]\n${recent}`,
  ].filter(Boolean).join('\n\n')
  const { streamChat } = await import('./providers.mjs')
  signal.throwIfAborted()
  let reply = ''
  const local = new AbortController()
  const stop = () => local.abort()
  signal.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(stop, 25_000)
  try {
    // 单独选了模型就用选的那个；跟着阅读助手时用它那家的小模型。
    await streamChat({ ...settings, ...(own && settings.model ? { model: settings.model, effort: settings.effort || '' } : fastModel(settings)), apiKey, signal: local.signal, messages: [{ role: 'user', content: prompt }],
      onDelta: (delta: string) => { reply += delta; if (reply.length > 200 || reply.includes('\n')) local.abort() } })
  } catch (error) {
    // 读到第一行后主动停下也算成功；其他失败（没网、额度）就不显示建议。
    if (!reply || signal.aborted) throw error
  } finally {
    clearTimeout(timer); signal.removeEventListener('abort', stop)
    if (reply) { const { recordUsage } = await import('./usage'); recordUsage({ kind: 'predict', provider: settings.provider, model: fastModel(settings).model || settings.model || '', ms: 0, estimated: true, input: Math.ceil(prompt.length / 2), output: Math.ceil(reply.length / 2), reasoning: 0 }) }
  }
  signal.throwIfAborted()
  const question = cleanQuestion(reply)
  if (question) remember(key, question)
  return question
}

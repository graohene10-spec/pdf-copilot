// opt-174 这批小毛病的检查共用：浏览器预览（Vite + 仓库自带的浏览器 mock）、一次性浏览器页、本机假模型。
// 规矩：页面只放行本机 Vite 和假模型，其余请求一律 abort；不用任何真实账号、真实 key。端口只用 1640–1659。
// 截图、结果写到调用的人给的目录（命令行第一个参数），提交的文件里不写本机路径。
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startVite as startViteBase, launch, GPU_ARGS, newPage, seed, setAppearance, toLibrary, openDoc, openSettings, closeSettings, settled, sleep } from '../constructivist/lib.mjs'

export { launch, GPU_ARGS, seed, setAppearance, toLibrary, openDoc, openSettings, closeSettings, settled, sleep }
export const STYLES = ['glass', 'crystal', 'warm', 'sketch', 'constructivist']
export const STYLE_NAME = { glass: '液态玻璃', crystal: '水晶', warm: '暖色极简', sketch: '铅笔草稿', constructivist: '构成主义' }
export const SIZES = { wide: { width: 2576, height: 1378 }, small: { width: 1280, height: 800 } }
export const tone = theme => theme === 'light' ? '浅色' : '深色'

export function checkPort(port) {
  // 统一入口 ui-check.mjs 给了端口（UI_CHECK_PORT）就照它的，不再限 1640–1659。
  if (!process.env.UI_CHECK_PORT && !(port >= 1640 && port <= 1659)) throw new Error(`端口只用 1640–1659，给的是 ${port}`)
  return port
}
export const startVite = port => startViteBase(checkPort(port))

/** 输出目录：命令行第一个参数；结果记在 <out>/report.json。 */
export function output(fallback) {
  const out = resolve(process.argv[2] || fallback); mkdirSync(out, { recursive: true })
  const results = []
  const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail === undefined ? '' : JSON.stringify(detail)}`) }
  const note = (name, detail) => { results.push({ name, note: true, detail }); console.log(`NOTE  ${name}  ${JSON.stringify(detail)}`) }
  const save = extra => writeFileSync(join(out, 'report.json'), JSON.stringify({ passed: results.filter(r => r.ok).length, failed: results.filter(r => r.ok === false && !r.note).length, ...extra, results }, null, 1))
  return { out, results, check, note, save, failed: () => results.filter(r => r.ok === false && !r.note).length }
}

/** 一次性配置里开一页，导览关掉。allowed 里放假模型的源。 */
export async function session(browser, origin, { allowed = [], ...options } = {}) {
  const s = await newPage(browser, { origin, allowed: [origin, ...allowed], ...options })
  await s.page.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })); if (!localStorage.getItem('tour.v1')) localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
  await s.page.goto(origin)
  return s
}

/** 标签页崩掉（别的代理也在跑无头浏览器）时重试一次。 */
export async function retry(label, run) {
  try { return await run() } catch (error) {
    if (!/Target crashed|has been closed|Target page, context or browser has been closed/.test(String(error))) throw error
    console.log(`RETRY  ${label}：${String(error).slice(0, 160)}`)
    return run()
  }
}

// ---- 假模型（OpenAI 兼容的 /chat/completions 流，一次答完） ---------------------------------------------
export async function startModel(port) {
  checkPort(port)
  const state = { requests: [], models: [], answer: '好的。这一段讲的是特征值与特征向量的定义和几何意义。' }
  const server = createServer(async (request, response) => {
    response.setHeader('access-control-allow-origin', '*')
    response.setHeader('access-control-allow-headers', 'authorization,content-type')
    response.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS')
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return }
    let body = ''; for await (const chunk of request) body += chunk
    let payload = {}
    try { payload = JSON.parse(body || '{}') } catch {}
    state.requests.push({ url: request.url, model: payload.model })
    if (payload.model) state.models.push(payload.model)
    // 要测服务端报错时：state.fail = { status, body }，流式请求照这个回
    if (state.fail && payload.stream) { response.writeHead(state.fail.status, { 'content-type': 'application/json' }); response.end(JSON.stringify(state.fail.body)); return }
    if (!payload.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: '好' }, finish_reason: 'stop' }] })); return }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    const send = content => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`)
    // 主对话的问题（带着文档上下文）回 state.answer；别的小请求（猜你想问、起标题）回一句短话
    const last = [...(payload.messages || [])].reverse().find(item => item.role === 'user')
    const text = typeof last?.content === 'string' ? last.content : (last?.content || []).map(part => part.text || '').join('')
    send(text.includes('[用户当前阅读的文档]') ? state.answer : '好的。这一段讲的是特征值与特征向量的定义和几何意义。')
    response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
  })
  await new Promise(done => server.listen(port, '127.0.0.1', done))
  return { state, origin: `http://127.0.0.1:${port}`, close: () => { server.closeAllConnections(); return new Promise(done => server.close(done)) } }
}
/** 让页面用本机假模型（DeepSeek 兼容的 chat 协议）。 */
export async function configureAi(page, base, modelId = 'deepseek-flash') {
  await page.evaluate(async ({ base, modelId }) => {
    const settings = await import('/src/ai/settings.mjs')
    await settings.saveAiSettings({ ...settings.loadAiSettings(), provider: 'deepseek', baseUrl: base, protocol: 'chat', model: modelId, effort: 'high', rememberKey: false }, 'synthetic-local-key')
  }, { base, modelId })
}

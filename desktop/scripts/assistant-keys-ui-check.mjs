// 阅读助手的四样东西：↑↓ 翻以前发过的问题、双击问题进编辑、Esc 停回答（和放映 / 全屏的先后）、回答下面三颗操作的新名字。
// 规矩：不用任何真实账号或 key。模型请求只放行到本机的假模型（127.0.0.1:1621，一次吐几个字，慢慢往外写），其余请求一律 abort。
// 开发服务器用 1620；配置文件用 Node 原生加载、缓存放 artifacts，不往 node_modules 里写东西。
// 用法：node scripts/assistant-keys-ui-check.mjs [截图目录]   不给目录时截图放 artifacts/assistant-keys。
import { createServer as createViteServer } from 'vite'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch, settled, sleep, ROOT } from './constructivist/lib.mjs'
import { samplePdf } from '../../tests/fixtures/pdf.mjs'

const VITE_PORT = Number(process.env.UI_CHECK_PORT || 1620), MODEL_PORT = Number(process.env.UI_CHECK_MODEL_PORT || 1621) // 统一入口 ui-check.mjs 用环境变量给端口
const origin = `http://127.0.0.1:${VITE_PORT}`, modelOrigin = `http://127.0.0.1:${MODEL_PORT}`
const shots = resolve(process.argv[2] || process.env.UI_CHECK_OUT || join(ROOT, 'artifacts', 'assistant-keys'))
const results = [], notes = [], errors = [], blocked = []
let page, browser, vite

// ---- 假模型：OpenAI 兼容的 /chat/completions 流 ----------------------------------------------
const ANSWERS = [
  [/几何意义/, '特征向量是矩阵作用下**方向不变**的那些向量，特征值是它们被拉长或压短的倍数。\n\n- 特征值大于 1：沿这个方向拉长\n- 介于 0 和 1：压短\n- 等于 1：这个方向上的向量原样不动'],
  [/二维/, '取 $A=\\begin{pmatrix}2&0\\\\0&\\tfrac12\\end{pmatrix}$：$x$ 轴方向的向量被拉长成 2 倍，$y$ 轴方向的被压成一半。所以 $(1,0)$ 和 $(0,1)$ 都是特征向量，对应的特征值是 $2$ 和 $\\tfrac12$。'],
]
const SLOW = '特征值是负数，说明矩阵在这个方向上不只是伸缩，还把向量**翻了个面**：方向反过来，长度乘上 $|\\lambda|$。比如 $\\lambda=-1$ 就是关于原点的反射，二维里沿某条直线翻折时，垂直于这条直线的方向就是特征值为 $-1$ 的特征向量。再往下看行列式：它等于所有特征值的乘积，所以奇数个负特征值会让行列式变成负数，也就是整个变换改变了定向……'
let mode = 'fast', aborted = 0, lastModel = ''
const live = new Set()
const model = createServer(async (request, response) => {
  response.setHeader('access-control-allow-origin', '*')
  response.setHeader('access-control-allow-headers', 'authorization,content-type')
  response.setHeader('access-control-allow-methods', 'POST,OPTIONS')
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return }
  let body = ''; for await (const chunk of request) body += chunk
  let payload = {}
  try { payload = JSON.parse(body || '{}') } catch {}
  const last = [...(payload.messages || [])].reverse().find(item => item.role === 'user')
  const text = typeof last?.content === 'string' ? last.content : (last?.content || []).map(part => part.text || '').join('')
  const main = text.includes('[用户当前阅读的文档]') || (mode === 'slow' && text.includes('学术翻译引擎'))
  if (main) lastModel = payload.model
  if (!payload.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: '好' }, finish_reason: 'stop' }] })); return }
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  const send = content => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`)
  const end = () => response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
  if (!main || mode === 'fast') { send(main ? (ANSWERS.find(([pattern]) => pattern.test(text))?.[1] || '好的。') : '好'); end(); return }
  const chars = [...SLOW], job = { done: false }
  let at = 0
  live.add(job)
  const timer = setInterval(() => { if (at < chars.length) send(chars.slice(at, at += 2).join('')) }, 180)
  const close = () => { job.done = true; clearInterval(timer); live.delete(job) }
  job.finish = () => { if (job.done) return; close(); end() }
  response.on('close', () => { if (!job.done) { close(); aborted++ } })
})
await new Promise(done => model.listen(MODEL_PORT, '127.0.0.1', done))

// ---- 小工具 ----------------------------------------------------------------------------------
function check(label, ok, detail) { results.push({ label, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); console.log(`${ok ? '✔' : '✘'} ${label}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`) }
/** 只记下看到的样子、不判对错（原有的行为，写进报告让主人定）。 */
function note(label, detail) { notes.push({ label, detail }); console.log(`· ${label} — ${JSON.stringify(detail)}`) }
async function until(condition, label, tries = 150) {
  for (let i = 0; i < tries; i++) { if (await condition()) return; await sleep(100) }
  throw new Error(`等不到：${label}`)
}
const MAIN = '.ai-pane:not(.embedded):not(.translate-pane)'
const main = () => page.locator(MAIN).first()
const column = () => main().locator(':scope > .ai-columns > .ai-main')
const prompt = () => column().locator('textarea[aria-label="向 AI 提问"]')
const side = () => main().locator('.ai-side .ai-pane.embedded')
const sidePrompt = () => side().locator('textarea[aria-label="向 AI 提问"]')
const busy = (scope = column()) => scope.locator('.send-button.stop').count().then(count => count > 0)
const value = (field = prompt()) => field.inputValue()
const caret = (field = prompt()) => field.evaluate(element => [element.selectionStart, element.selectionEnd])
const fullscreen = () => page.evaluate(() => Boolean(document.fullscreenElement))
const presenting = () => page.locator('.pdf-reader.presenting').count().then(count => count > 0)
const answers = () => column().locator('.ai-message.assistant')
const questions = () => column().locator('.ai-message.user .user-question')
async function press(key, field = prompt()) { await field.press(key); await sleep(60) }
async function setPrompt(text, field = prompt(), at = text.length) { await field.click(); await field.fill(text); await field.evaluate((element, at) => element.setSelectionRange(at, at), at) }
/** 发一个问题。slow：慢慢写、不收尾，等写出一点字再返回；否则等它答完。 */
async function ask(text, { slow = false, field = prompt(), scope = column() } = {}) {
  mode = slow ? 'slow' : 'fast'
  const before = await scope.locator('.ai-message.assistant').count(), running = live.size
  await setPrompt(text, field); await field.press('Enter')
  if (slow) {
    await until(() => live.size > running, `${text} 开始写`)
    await until(async () => ((await scope.locator('.ai-message.assistant').last().locator('.answer-body').textContent().catch(() => '')) || '').length > 12, `${text} 写出几个字`)
  } else await until(async () => await scope.locator('.ai-message.assistant').count() > before && !(await busy(scope)) && await scope.locator('.ai-message.assistant').last().locator('.answer-meta').count() > 0, `${text} 答完`)
}
async function idle(scope = column()) { await until(async () => !(await busy(scope)), '停下来') }
async function setAppearance(patch) {
  await page.evaluate(async patch => {
    const { useSettings } = await import('/src/settings/index.ts'); const s = useSettings()
    const value = JSON.parse(JSON.stringify(s.preferences.value)); Object.assign(value.appearance, patch); await s.save(value)
  }, patch)
  await sleep(700); await settled(page)
}
/** 模型设置：DeepSeek，地址换成本机的假模型，key 是假的（只在这页内存里）。 */
async function configureAi(modelId = 'deepseek-flash') {
  await page.evaluate(async ({ base, modelId }) => {
    const settings = await import('/src/ai/settings.mjs')
    await settings.saveAiSettings({ ...settings.loadAiSettings(), provider: 'deepseek', baseUrl: base, protocol: 'chat', model: modelId, effort: 'high', rememberKey: false }, 'synthetic-local-key')
  }, { base: modelOrigin, modelId })
}
async function openDoc(name) {
  for (let i = 0; i < 5 && !(await page.locator('.document-card').count()); i++) { const back = page.getByRole('button', { name: '返回文档库' }); if (await back.count()) await back.first().click().catch(() => {}); else await page.locator('.tab-library').first().click().catch(() => {}); await sleep(600) }
  await page.getByRole('button', { name: `打开 ${name}`, exact: true }).click()
  if (name.endsWith('.pdf')) await page.locator('.page-ready').first().waitFor({ timeout: 60000 })
  else await page.locator('.markdown-paper').first().waitFor()
  await sleep(600)
}
async function openAssistant() {
  if (!(await main().count())) await page.getByRole('button', { name: '阅读助手', exact: true }).first().click()
  await prompt().waitFor(); await settled(page); await sleep(400)
}
async function newConversation() {
  const button = main().locator('.ai-header .header-button[aria-label="新对话"]')
  if (await button.isEnabled()) await button.click()
  await sleep(300)
  const toggle = column().getByRole('switch', { name: '文档上下文', exact: true })
  if (await toggle.isChecked()) await toggle.uncheck({ force: true })
}
const storedHistory = () => page.evaluate(async () => JSON.parse(await (await import('/src/sdk/index.ts')).library.getSetting('ai.prompt.history.v1') || '[]'))
async function shot(name, clip = true) {
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
  if (!clip) return
  const box = await main().boundingBox()
  if (box) await page.screenshot({ path: join(shots, `${name}-pane.png`), clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: Math.min(box.width + 24, page.viewportSize().width - Math.max(0, box.x - 12)), height: Math.min(box.height + 24, page.viewportSize().height - Math.max(0, box.y - 12)) } })
}

// ---- 起服务、灌假数据 ----------------------------------------------------------------------------
const vendor = { name: 'pdfjs-vendor', configureServer(server) {
  server.middlewares.use('/vendor/pdfjs/', (req, res, next) => {
    const rel = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, 'node_modules/pdfjs-dist', rel)
    if (!existsSync(file) || !/^(cmaps|standard_fonts|wasm|iccs)$/.test(rel.split('/')[1])) return next()
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'); res.end(readFileSync(file))
  })
} }
const NOTE = '# 线性代数笔记\n\n## 特征值与特征向量\n\n对方阵 $A$，若存在非零向量 $v$ 使 $Av=\\lambda v$，就称 $\\lambda$ 是特征值、$v$ 是对应的特征向量。\n\n几何上看，$A$ 把 $v$ 只做伸缩，不改变它所在的直线。\n\n## 行列式\n\n行列式等于全部特征值的乘积。\n'
try {
  vite = await createViteServer({ root: ROOT, configLoader: 'native', cacheDir: join(ROOT, 'artifacts', 'vite-assistant-keys'), logLevel: 'error', plugins: [vendor], optimizeDeps: { entries: ['index.html'] }, server: { host: '127.0.0.1', port: VITE_PORT, strictPort: true, watch: null, fs: { strict: false } } })
  await vite.listen()
  browser = await launch()
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light', permissions: ['clipboard-read', 'clipboard-write'] })
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} })
  page = await context.newPage(); page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error') errors.push(`[console] ${message.text()}`) })
  await page.route(/^(https?|wss?):\/\//, route => { const url = route.request().url(); if (url.startsWith(origin) || url.startsWith(modelOrigin)) return route.continue(); blocked.push(url); return route.abort() })
  await page.goto(origin); await page.locator('.app-shell').waitFor()
  await page.evaluate(async ({ note, pdf }) => {
    const { importDroppedDocuments } = await import('/src/sdk/index.ts')
    const { useSettings } = await import('/src/settings/index.ts')
    const s = useSettings(); await s.load()
    const value = JSON.parse(JSON.stringify(s.preferences.value))
    Object.assign(value.appearance, { style: 'warm', theme: 'light', libraryView: 'grid' })
    value.assistant.predictQuestions = false
    value.assistant.greeting = { style: 'custom', custom: '今天想读懂哪一段？' }
    await s.save(value)
    const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    await importDroppedDocuments([new File([bytes(note)], '线性代数笔记.md', { type: 'text/markdown', lastModified: 1 })])
    await importDroppedDocuments([new File([bytes(pdf)], '矩阵讲义.pdf', { type: 'application/pdf', lastModified: 2 })])
  }, { note: Buffer.from(NOTE).toString('base64'), pdf: Buffer.from(samplePdf(4)).toString('base64') })
  await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(1000); await settled(page)
  await configureAi()
  await openDoc('线性代数笔记.md'); await openAssistant(); await newConversation()

  // ---- 4. 回答下面三颗操作的新名字 ----------------------------------------------------------------
  await ask('特征值和特征向量有什么几何意义？')
  await ask('能举一个二维的例子吗？')
  const meta = answers().last().locator('.answer-meta')
  await answers().last().hover()
  const labels = await meta.locator('button').evaluateAll(list => list.map(button => [button.getAttribute('aria-label'), button.dataset.tip]))
  check('回答下面三颗操作：复制、重试（模型名）、分支（aria-label 和悬停提示都改了）', JSON.stringify(labels) === JSON.stringify([['复制', '复制'], ['重试（DeepSeek Flash）', '重试（DeepSeek Flash）'], ['分支', '分支']]), labels)
  check('旧名字不见了（复制回答 / 重新生成 / 从这里分支）', await main().locator('[aria-label="复制回答"], [aria-label="重新生成"], [aria-label="从这里分支"], [data-tip="从这里开一个分支对话"]').count() === 0)
  check('问题下面的「复制问题」没动', await column().locator('.ai-message.user').last().locator('[aria-label="复制问题"]').count() === 1)
  await meta.getByRole('button', { name: '重试（DeepSeek Flash）', exact: true }).hover()
  await page.locator('.glass-tooltip:not([hidden])').waitFor()
  check('悬停「重试」的提示写着模型名', (await page.locator('.glass-tooltip:not([hidden]) span').first().textContent()) === '重试（DeepSeek Flash）')
  await meta.getByRole('button', { name: '复制', exact: true }).click()
  await until(() => meta.locator('[aria-label="已复制"]').count().then(count => count === 1), '已复制')
  check('点「复制」后照旧变成「已复制」', true, await page.evaluate(() => navigator.clipboard.readText()).then(text => text.slice(0, 20)))
  // 换个模型：名字跟着变
  await column().getByRole('button', { name: '选择模型与思考强度', exact: true }).click()
  await column().getByRole('group', { name: '模型与思考强度', exact: true }).getByRole('option', { name: 'DeepSeek V4 Pro', exact: true }).click()
  await page.keyboard.press('Escape'); await sleep(400)
  check('换成 DeepSeek V4 Pro 后，重试写的是新模型', await meta.locator('[aria-label="重试（DeepSeek V4 Pro）"]').count() === 1)
  await column().getByRole('button', { name: '选择模型与思考强度', exact: true }).click()
  await column().getByRole('group', { name: '模型与思考强度', exact: true }).getByRole('option', { name: 'DeepSeek Flash', exact: true }).click()
  await page.keyboard.press('Escape'); await sleep(400)
  // 说不出名字（模型留空，用默认）：只写「重试」
  await main().getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await main().waitFor({ state: 'detached' })
  await page.evaluate(async () => { const settings = await import('/src/ai/settings.mjs'); settings.saveModelChoice('', '') })
  await openAssistant()
  check('模型留空时只写「重试」', await answers().last().locator('.answer-meta [aria-label="重试"]').count() === 1, await answers().last().locator('.answer-meta button').evaluateAll(list => list.map(button => button.getAttribute('aria-label'))))
  await main().getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await main().waitFor({ state: 'detached' })
  await configureAi(); await openAssistant()

  // ---- 1. ↑ / ↓ 翻历史 ----------------------------------------------------------------------------
  await setPrompt('还没写完的草稿')
  await press('ArrowUp'); check('↑：换成最近发过的一条', await value() === '能举一个二维的例子吗？')
  check('只有一行的一条：光标放在行尾', JSON.stringify(await caret()) === JSON.stringify([11, 11]), await caret())
  await press('ArrowUp'); check('再按 ↑：更早的一条', await value() === '特征值和特征向量有什么几何意义？')
  await press('ArrowUp'); check('最早一条再按 ↑：不动', await value() === '特征值和特征向量有什么几何意义？')
  await press('ArrowDown'); check('↓：往回翻', await value() === '能举一个二维的例子吗？')
  await press('ArrowDown'); check('翻回最新之后再按 ↓：草稿回来了，一个字不少', await value() === '还没写完的草稿')
  await press('ArrowDown'); check('没在翻时 ↓ 不动', await value() === '还没写完的草稿')
  // 多行草稿：光标不在第一行时 ↑ 只是往上走一行
  await setPrompt('第一行\n第二行\n第三行')
  await press('ArrowUp'); const lineTwo = await caret()
  check('多行草稿，光标在最后一行按 ↑：只往上走一行，不换内容', await value() === '第一行\n第二行\n第三行' && lineTwo[0] > 3 && lineTwo[0] <= 7, lineTwo)
  await press('ArrowUp'); check('再按 ↑：到第一行，还是不换', await value() === '第一行\n第二行\n第三行')
  await press('ArrowUp'); check('在第一行再按 ↑：才换成发过的', await value() === '能举一个二维的例子吗？')
  await press('ArrowDown'); check('↓：多行草稿原样回来', await value() === '第一行\n第二行\n第三行')
  // 一段很长、没有回车、折成好几行的话：在中间几行按 ↑ 也只是往上走
  const long = '请把这一节里特征值和特征向量的定义、几何意义和行列式的关系连起来讲一遍，最好配一个二维的例子，再说说特征值是负数或者零的时候分别意味着什么。'.repeat(2)
  await setPrompt(long)
  const rows = await prompt().evaluate(element => Math.round(element.scrollHeight / parseFloat(getComputedStyle(element).lineHeight)))
  await press('ArrowUp')
  check('折成几行的一段话，光标在末尾按 ↑：只往上走一行（按屏幕上的行算）', await value() === long && (await caret())[0] < long.length, { rows, caret: await caret() })
  await prompt().evaluate(element => element.setSelectionRange(0, 0))
  await press('ArrowUp'); check('光标到了第一行再按 ↑：换成发过的', await value() === '能举一个二维的例子吗？')
  await press('ArrowDown'); check('↓：长草稿原样回来', await value() === long)
  // 输入法拼字、命令菜单开着：不拦
  await setPrompt('拼字中')
  await prompt().evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', isComposing: true, bubbles: true, cancelable: true })))
  await sleep(80); check('输入法正在拼字时（isComposing 的 ↑，合成事件）：不翻', await value() === '拼字中')
  await setPrompt('/')
  await column().locator('.command-menu').waitFor()
  const picked = () => column().locator('.command-menu [aria-selected="true"] b').textContent()
  const first = await picked(); await press('ArrowDown'); const second = await picked()
  check('斜杠命令菜单开着时：↑↓ 归菜单，输入框不换', first !== second && await value() === '/', [first, second])
  await press('Escape'); check('（命令菜单里按 Esc 照旧清空输入）', await value() === '')
  // 翻出来的改了再发：一动手就是新草稿
  await setPrompt('')
  await press('ArrowUp'); await prompt().press('End'); await prompt().pressSequentially('，换成 3×3 的')
  await press('ArrowUp'); check('翻出来的改过以后再按 ↑：从最近一条重新开始翻', await value() === '能举一个二维的例子吗？')
  await press('ArrowDown'); check('↓：改过的那句当草稿回来', await value() === '能举一个二维的例子吗？，换成 3×3 的')
  await prompt().fill('')
  // 多行的一条：往前翻光标放在开头，接着 ↑ 直接更早；往后翻放在末尾
  await setPrompt('先看这三步：\n1. 求特征多项式\n2. 解出特征值')
  await prompt().press('Enter'); await idle(); await until(() => value().then(text => text === ''), '发出去清空')
  await press('ArrowUp'); check('多行的一条翻出来：光标在开头（第一行）', await value() === '先看这三步：\n1. 求特征多项式\n2. 解出特征值' && (await caret())[0] === 0, await caret())
  await press('ArrowUp'); check('接着按 ↑：直接到更早的一条，不用先爬过它的每一行', await value() === '能举一个二维的例子吗？')
  await press('ArrowDown'); const back = await value(), end = await caret()
  check('↓ 回到多行的那条：光标在末尾', back === '先看这三步：\n1. 求特征多项式\n2. 解出特征值' && end[0] === back.length, end)
  await press('ArrowDown'); check('再 ↓：回到空草稿', await value() === '')
  // 连着发两遍一样的，只记一条；记在本机设置里
  await ask('好的，谢谢'); await ask('好的，谢谢')
  const saved = await storedHistory()
  check('历史存在本机设置 ai.prompt.history.v1，连着重复的只留一条', JSON.stringify(saved) === JSON.stringify(['特征值和特征向量有什么几何意义？', '能举一个二维的例子吗？', '先看这三步：\n1. 求特征多项式\n2. 解出特征值', '好的，谢谢']), saved)
  // 正在翻时换到别的对话：原来那段对话的草稿不会被翻出来的字顶掉
  await setPrompt('草稿甲'); await press('ArrowUp')
  const firstTitle = ((await main().locator('.title-text').textContent()) || '').trim()
  await main().locator('.ai-header .header-button[aria-label="新对话"]').click(); await sleep(400)
  check('（换到新对话：输入框是空的）', await value() === '')
  await main().getByRole('button', { name: '对话记录', exact: true }).click(); await main().locator('.history-menu').waitFor()
  await main().locator('.history-menu .history-item:not(.current) .history-open').filter({ hasText: firstTitle }).first().click(); await sleep(500)
  check('正在翻历史时换到别的对话、再换回来：原来的草稿「草稿甲」还在，不是翻出来的那句', await value() === '草稿甲', { title: firstTitle, value: await value() })
  await prompt().fill('')
  // 附属对话用的是同一个输入组件，共用同一份历史
  await main().locator('.ai-header .side-toggle').click(); await sidePrompt().waitFor(); await settled(page); await sleep(500)
  await sidePrompt().click(); await press('ArrowUp', sidePrompt())
  check('附属对话的输入框里 ↑：翻的是同一份历史', await value(sidePrompt()) === '好的，谢谢')
  await press('ArrowDown', sidePrompt())
  // 换一份文档、重开页面后还在
  await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(1000); await configureAi()
  await openDoc('矩阵讲义.pdf'); await openAssistant()
  await prompt().click(); await press('ArrowUp')
  check('重开应用、换到另一份文档：↑ 照样翻到以前发的', await value() === '好的，谢谢')
  await press('ArrowDown')
  if (await side().count()) await main().locator('.ai-header .side-toggle').click()
  await openDoc('线性代数笔记.md'); await openAssistant()
  if (!(await questions().count())) {
    await main().getByRole('button', { name: '对话记录', exact: true }).click(); await main().locator('.history-menu').waitFor()
    await main().locator('.history-menu .history-open').filter({ hasText: firstTitle }).first().click(); await questions().first().waitFor()
  }

  // ---- 2. 双击问题进编辑 --------------------------------------------------------------------------
  await page.evaluate(() => { window.__picked = []; document.addEventListener('selectionchange', () => { const selection = getSelection(); if (selection && !selection.isCollapsed && selection.anchorNode?.parentElement?.closest('.user-question')) window.__picked.push(selection.toString()) }) })
  const target = questions().first(), text = await target.textContent()
  await target.dblclick()
  const editor = column().locator('.question-editor textarea')
  await editor.waitFor()
  const editState = await editor.evaluate(element => ({ focused: document.activeElement === element, value: element.value, start: element.selectionStart, end: element.selectionEnd }))
  check('双击问题：进入编辑，焦点在编辑框里，光标在末尾', editState.focused && editState.value === text && editState.start === text.length && editState.end === text.length, editState)
  check('双击时没有选中问题里的词（没有一闪而过的选区）', (await page.evaluate(() => window.__picked)).length === 0, await page.evaluate(() => window.__picked))
  await press('Escape', editor); check('（编辑框里按 Esc 照旧取消编辑）', await editor.count() === 0)
  // 正在回答：最后一问双击不进编辑；更早的一问和编辑键一样还能改（会另开分支）
  await ask('那特征值是负数时呢？', { slow: true })
  const lastQuestion = questions().last()
  await lastQuestion.dblclick(); await sleep(300)
  check('正在回答时双击最后一问：不进编辑（编辑键这时也是灰的）', await editor.count() === 0 && await column().locator('.ai-message.user').last().locator('[aria-label="编辑问题"]').isDisabled())
  await questions().first().dblclick(); await editor.waitFor()
  check('正在回答时双击更早的一问：和编辑键一样可以改', await column().locator('.ai-message.user').first().locator('[aria-label="编辑问题"]').isEnabled())

  // ---- 3. Esc ------------------------------------------------------------------------------------
  // 第 1 级：临时的东西先关
  await press('Escape', editor)
  check('Esc 第 1 级：正在回答时编辑框开着，Esc 先关编辑框，回答接着写', await editor.count() === 0 && await busy() && live.size === 1)
  await main().getByRole('button', { name: '对话记录', exact: true }).click(); await main().locator('.history-menu').waitFor()
  await page.keyboard.press('Escape'); await sleep(300)
  check('Esc 第 1 级：对话记录弹层开着，Esc 先关弹层，回答接着写', await main().locator('.history-menu').count() === 0 && await busy() && live.size === 1)
  check('正在回答时「重试」是灰的，提示「正在回答，完成后才能重试」', await answers().first().locator('.answer-meta button').nth(1).evaluate(button => button.disabled && button.dataset.tip === '正在回答，完成后才能重试'))
  // 第 2 级：停回答（焦点在输入框里）
  const abortedBefore = aborted
  await prompt().click(); await page.keyboard.press('Escape')
  await idle()
  const stopped = answers().last()
  const kept = (await stopped.locator('.answer-body').textContent()) || ''
  check('Esc 第 2 级：正在回答时 Esc 停下回答，已写出的字留着，标「已停止」（和点停止一样）', aborted === abortedBefore + 1 && kept.length > 12 && await stopped.locator('.meta-flag').textContent() === '已停止', { kept: kept.slice(0, 30) })
  // 第 3 级：没在回答时才退出全屏
  await page.keyboard.press('F11'); await until(fullscreen, '进全屏')
  await page.keyboard.press('Escape'); await until(async () => !(await fullscreen()), '退全屏')
  check('Esc 第 3 级：没在回答时，Esc 退出全屏', true)
  // 全屏 + 正在回答：第一下只停，第二下才退
  await ask('那特征值是负数时呢？', { slow: true })
  await page.keyboard.press('F11'); await until(fullscreen, '进全屏')
  await page.keyboard.press('Escape'); await sleep(250)
  const afterFirst = { fullscreen: await fullscreen(), live: live.size }
  await page.keyboard.press('Escape'); await until(async () => !(await fullscreen()), '第二下退全屏')
  check('全屏中正在回答：第一下 Esc 只停回答、还在全屏，紧接着第二下才退出全屏', afterFirst.fullscreen && afterFirst.live === 0, afterFirst)
  // 停下之后一直按着 Esc：自动重复的那几下不退全屏
  await ask('那特征值是负数时呢？', { slow: true })
  await page.keyboard.press('F11'); await until(fullscreen, '进全屏')
  await page.keyboard.down('Escape'); await sleep(200); await page.keyboard.down('Escape'); await page.keyboard.down('Escape'); await sleep(250)
  const held = { fullscreen: await fullscreen(), live: live.size }
  await page.keyboard.up('Escape'); await page.keyboard.press('Escape'); await until(async () => !(await fullscreen()), '松开再按退全屏')
  check('停下之后按住 Esc 不放：自动重复的那几下不退全屏；松开再按一下才退', held.fullscreen && held.live === 0, held)
  // 助手收起时在后台写的回答：Esc 不停它，照常退全屏
  await ask('那特征值是负数时呢？', { slow: true })
  await main().getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await main().waitFor({ state: 'detached' })
  await page.keyboard.press('F11'); await until(fullscreen, '进全屏')
  await page.keyboard.press('Escape'); await until(async () => !(await fullscreen()), '退全屏')
  check('助手收起时在后台写的回答：Esc 不停它，照常退出全屏', live.size === 1)
  await openAssistant()
  check('重新打开助手：回答还在写', await busy())
  await page.keyboard.press('Escape'); await idle()
  check('打开后看得见了，Esc 才停它', live.size === 0)
  // 附属对话：两边都在写，焦点在哪边停哪边
  await main().locator('.ai-header .side-toggle').click(); await sidePrompt().waitFor(); await settled(page); await sleep(400)
  await ask('那特征值是负数时呢？', { slow: true })
  await ask('那特征值是负数时呢？', { slow: true, field: sidePrompt(), scope: side() })
  await sidePrompt().click(); await page.keyboard.press('Escape'); await idle(side())
  check('主对话、附属对话都在写，焦点在附属对话里：Esc 只停附属对话', await busy() && live.size === 1)
  await page.keyboard.press('Escape'); await idle()
  check('焦点还在附属对话、它已经停了：下一下 Esc 停主对话', live.size === 0)
  // 在主对话里换模型：附属对话里的「重试」写什么、实际发的是哪个模型（只记下来，不判对错）
  const sideRetry = () => side().locator('.ai-message.assistant').last().locator('.answer-meta button').nth(1).getAttribute('aria-label')
  const sideBefore = await sideRetry()
  await column().getByRole('button', { name: '选择模型与思考强度', exact: true }).click()
  await column().getByRole('group', { name: '模型与思考强度', exact: true }).getByRole('option', { name: 'DeepSeek V4 Pro', exact: true }).click()
  await page.keyboard.press('Escape'); await sleep(400)
  const sideAfter = await sideRetry(), sideChip = ((await side().getByRole('button', { name: '选择模型与思考强度', exact: true }).textContent()) || '').trim()
  await ask('好的，谢谢', { field: sidePrompt(), scope: side() })
  note('主对话里换成 DeepSeek V4 Pro 之后的附属对话', { retryBefore: sideBefore, retryAfter: sideAfter, sideModelButton: sideChip, sideRetryNow: await sideRetry(), sentModel: lastModel })
  await column().getByRole('button', { name: '选择模型与思考强度', exact: true }).click()
  await column().getByRole('group', { name: '模型与思考强度', exact: true }).getByRole('option', { name: 'DeepSeek Flash', exact: true }).click()
  await page.keyboard.press('Escape'); await sleep(400)
  await main().locator('.ai-header .side-toggle').click(); await sleep(500)
  // 放映 + 助手开着 + 正在回答：第一下只停，第二下才退出放映
  await openDoc('矩阵讲义.pdf'); await openAssistant(); await newConversation()
  // 快速解释卡片（没钉住）开着、助手正在回答、焦点在输入框：Esc 只归有焦点的那一块。第一下停回答，卡片留着；点一下卡片再按才收起卡片
  await ask('那特征值是负数时呢？', { slow: true })
  await prompt().click()
  await page.evaluate(async () => { const { runExplain } = await import('/src/ai/explain.ts'); runExplain({ term: '特征值', context: '特征值与特征向量' }, 420, 320) })
  await page.locator('.explain-card').first().waitFor()
  // 用 focus 不用 click：点在卡片外面会把没钉住的卡片关掉（卡片自己的规矩）
  await prompt().focus(); await page.keyboard.press('Escape'); await idle()
  const withCard = { cards: await page.locator('.explain-card').count(), live: live.size }
  check('快速解释卡片开着、助手正在回答、焦点在输入框：第一下 Esc 停回答，卡片留着', withCard.cards === 1 && withCard.live === 0, withCard)
  await page.locator('.explain-card').first().click({ position: { x: 10, y: 10 } }); await page.keyboard.press('Escape'); await sleep(400)
  check('点一下卡片再按 Esc：收起卡片', await page.locator('.explain-card').count() === 0)
  await page.locator('.present-toggle').first().click()
  await until(presenting, '进放映'); await sleep(800); await settled(page)
  check('放映时助手窗口还开着、看得见', await main().isVisible())
  await ask('那特征值是负数时呢？', { slow: true })
  await page.keyboard.press('Escape'); await sleep(300)
  const inShow = { presenting: await presenting(), live: live.size }
  await idle()
  await page.keyboard.press('Escape'); await until(async () => !(await presenting()), '退放映')
  check('放映中助手开着、正在回答：第一下 Esc 只停回答、还在放映；第二下才退出放映', inShow.presenting && inShow.live === 0, inShow)
  await until(async () => !(await fullscreen()), '放映带的全屏也退了').catch(() => {})
  // 翻译栏（AI 翻译，卡片上有「停止」）：也算「正在生成」
  await openDoc('线性代数笔记.md')
  if (await main().count()) { await main().getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await main().waitFor({ state: 'detached' }) }
  await page.getByRole('button', { name: '翻译', exact: true }).first().click()
  const pane = page.locator('.translate-pane'), source = pane.getByRole('textbox', { name: '要翻译的文字', exact: true })
  await source.waitFor(); await pane.getByRole('radiogroup', { name: '翻译服务', exact: true }).getByRole('radio', { name: 'AI', exact: true }).click()
  const translating = () => pane.locator('.tp-card.running').count().then(count => count > 0)
  async function translateSlowly(text) { mode = 'slow'; const running = live.size; await source.fill(text); await source.press('Enter'); await until(() => live.size > running, '开始翻译'); await until(translating, '卡片在翻译') }
  await translateSlowly('An eigenvector keeps its direction under the map.')
  await press('Escape', source)
  check('翻译栏输入框里 Esc：正在翻译就先停（和点「停止」一样），翻译栏不关', await until(async () => !(await translating()), '翻译停下').then(() => true) && await pane.isVisible() && live.size === 0)
  await press('Escape', source); await sleep(300)
  check('（没在翻译时，翻译栏里 Esc 照旧关掉翻译栏）', await pane.count() === 0)
  await page.getByRole('button', { name: '翻译', exact: true }).first().click(); await source.waitFor()
  await translateSlowly('The determinant is the product of the eigenvalues.')
  await page.locator('.markdown-paper').first().click({ position: { x: 30, y: 30 } })
  await page.keyboard.press('F11'); await until(fullscreen, '进全屏')
  await page.keyboard.press('Escape'); await sleep(300)
  const translateFirst = { fullscreen: await fullscreen(), translating: await translating(), open: await pane.isVisible() }
  check('焦点在正文、全屏中、翻译栏正在翻译：Esc 不碰翻译（翻译栏没有焦点），第一下就退出全屏', !translateFirst.fullscreen && translateFirst.translating && translateFirst.open, translateFirst)
  // 点一下翻译栏（焦点掉到 body 也算），Esc 才停翻译
  await pane.locator('.tp-card').first().click({ position: { x: 8, y: 8 } }); await page.keyboard.press('Escape')
  check('点一下翻译栏再按 Esc：停下翻译，翻译栏不关', await until(async () => !(await translating()), '翻译停下').then(() => true) && await pane.isVisible())
  await pane.getByRole('button', { name: '关闭翻译栏', exact: true }).click(); await pane.waitFor({ state: 'detached' })

  // ---- 截图：两种窗口 × 浅色深色 × 暖色极简、构成主义 -------------------------------------------
  await openDoc('线性代数笔记.md'); await openAssistant()
  for (const [width, height] of [[2576, 1378], [1280, 800]]) {
    await page.setViewportSize({ width, height }); await sleep(500)
    for (const style of ['warm', 'constructivist']) for (const theme of ['light', 'dark']) {
      const name = `${width}x${height}-${style}-${theme}`
      await setAppearance({ style, theme })
      await newConversation()
      await ask('特征值和特征向量有什么几何意义？'); await ask('能举一个二维的例子吗？')
      // 提示出现那一刻定位置、之后不跟着动：回答刚收尾时版面还会挪一下，挪完再重新指一次，直到提示紧挨着按钮
      const retry = answers().last().locator('.answer-meta button').nth(1), tooltip = page.locator('.glass-tooltip:not([hidden])')
      for (let i = 0; i < 5; i++) {
        await page.mouse.move(5, 5); await sleep(700); await settled(page)
        await retry.hover(); await tooltip.waitFor(); await sleep(450)
        const a = await retry.boundingBox(), t = await tooltip.boundingBox()
        if (a && t && Math.min(Math.abs(t.y - a.y - a.height), Math.abs(a.y - t.y - t.height)) < 24) break
      }
      await shot(`${name}-1-actions`)
      await questions().last().dblclick(); await column().locator('.question-editor textarea').waitFor(); await sleep(350)
      await shot(`${name}-2-edit`)
      await press('Escape', column().locator('.question-editor textarea'))
      await setPrompt('这一页的例子能再算一遍吗'); await press('ArrowUp'); await page.mouse.move(5, 5); await sleep(300)
      await shot(`${name}-3-history`)
      await press('ArrowDown'); await prompt().fill('')
      await ask('那特征值是负数时呢？', { slow: true }); await sleep(900)
      await column().locator('.send-button.stop').hover(); await page.locator('.glass-tooltip:not([hidden])').waitFor().catch(() => {}); await sleep(300)
      await shot(`${name}-4-generating`)
      await prompt().click(); await page.keyboard.press('Escape'); await idle()
    }
  }
} catch (error) {
  check(`中途出错：${error.message}`, false)
  await page?.screenshot({ path: join(shots, 'failure.png') }).catch(() => {})
} finally {
  for (const job of live) job.finish?.()
  const failed = results.filter(item => !item.ok)
  mkdirSync(shots, { recursive: true })
  writeFileSync(join(shots, 'assistant-keys-ui-check.json'), JSON.stringify({ passed: !failed.length, results, notes, errors, blocked }, null, 2))
  console.log(`\n${results.length - failed.length}/${results.length} 项通过；页面错误 ${errors.length} 条；拦下的外部请求 ${blocked.length} 个`)
  if (errors.length) console.log(errors.slice(0, 10).join('\n'))
  await browser?.close().catch(() => {}); await vite?.close().catch(() => {})
  model.closeAllConnections(); await new Promise(done => model.close(done))
  process.exitCode = failed.length ? 1 : 0
}

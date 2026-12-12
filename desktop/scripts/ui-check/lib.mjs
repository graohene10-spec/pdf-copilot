// 界面检查共用的部分（scripts/ui-check.mjs 统一跑的那些脚本都可以用）：
// - 端口、输出目录：入口用环境变量给（UI_CHECK_PORT / UI_CHECK_MODEL_PORT / UI_CHECK_MODEL_PORT2 / UI_CHECK_OUT），单独跑时用脚本自己的默认值；
// - Vite 选项：原生加载配置、依赖缓存放 artifacts（都不往 node_modules 里写），工作区里 node_modules 是链接时也放行它；
// - 本机假模型（OpenAI 兼容的 /chat/completions 流，慢慢吐字）、一次性浏览器页、现造的测试书；
// - 老检查常用的几步：展开文档库、把应用接到本机假模型、换界面风格、边过边记的检查清单。
// 规矩：页面只放行本机 Vite 和假模型，其余请求一律 abort；不用任何真实账号、真实 key。
import { createServer as createViteServer } from 'vite'
import { createServer } from 'node:http'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ROOT = resolve(import.meta.dirname, '../..')
export const sleep = ms => new Promise(done => setTimeout(done, ms))

// ---- 端口、输出目录 --------------------------------------------------------------------------
/** Vite 的端口：入口给的 UI_CHECK_PORT，没有就用脚本自己的默认值。 */
export const vitePort = fallback => Number(process.env.UI_CHECK_PORT || fallback)
/** 本机假模型的端口：入口给的 UI_CHECK_MODEL_PORT（第二个假服务用 UI_CHECK_MODEL_PORT2），没有就用默认值；默认 0 表示让系统挑一个空端口。 */
export const modelPort = (fallback = 0, which = 1) => Number(process.env[which === 2 ? 'UI_CHECK_MODEL_PORT2' : 'UI_CHECK_MODEL_PORT'] || fallback)
/** 输出目录：入口给的 UI_CHECK_OUT，没有就用默认值（相对 desktop 目录）。会先建好。 */
export function outDir(fallback = 'artifacts') { const dir = resolve(ROOT, process.env.UI_CHECK_OUT || fallback); mkdirSync(dir, { recursive: true }); return dir }
export function checkPort(port) {
  if (!(port > 0 && port < 65536)) throw new Error(`端口不对：${port}`)
  return port
}

/** 给 Vite 的 createServer 补上共同的选项：configLoader: 'native'（默认的加载方式会往 node_modules/.vite-temp 写临时文件）、
 *  cacheDir 放 artifacts/vite/<name>（原来就放在 node_modules 外面的保留）、server.fs.allow 放行 node_modules 的真实位置（工作区里它是指向主检出的链接）。 */
export function viteOptions(name, options = {}) {
  const modules = join(ROOT, 'node_modules')
  const cache = options.cacheDir && !resolve(ROOT, options.cacheDir).split(/[\\/]/).includes('node_modules') ? options.cacheDir : join(ROOT, 'artifacts', 'vite', name)
  const server = options.server || {}
  const allow = [ROOT, ...(existsSync(modules) ? [realpathSync(modules)] : [])]
  return { ...options, configLoader: 'native', cacheDir: cache, server: { ...server, fs: { ...(server.fs || {}), ...(server.fs?.strict === false ? {} : { allow: [...(server.fs?.allow || []), ...allow] }) } } }
}

// ---- 老检查常用的几步 ----------------------------------------------------------------------------
/** 打开应用时文档库是收着的（0.9.4 起先只看到底板）：点顶栏的「文档库」把它展开，等列表出来。已经展开就不动。 */
export async function showLibrary(page) {
  await page.locator('.app-shell').waitFor()
  const toggle = page.locator('.breadcrumb-toggle')
  await toggle.waitFor()
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
  await page.locator('.library-view').waitFor()
}
/** 把阅读助手接到本机假模型（直接写设置，同 assistant-keys-ui-check 的做法；设置面板里已经没有「服务商」下拉了）。 */
export async function useLocalModel(page, base, { provider = 'deepseek', model = 'local-model', effort = 'high', protocol = 'chat', key = 'synthetic-local-key' } = {}) {
  await page.evaluate(async ({ base, provider, model, effort, protocol, key }) => {
    const settings = await import('/src/ai/settings.mjs')
    await settings.saveAiSettings({ ...settings.loadAiSettings(), provider, baseUrl: base, protocol, model, effort, rememberKey: false }, key)
  }, { base, provider, model, effort, protocol, key })
}
/** 换界面风格 / 主题（直接写设置）。默认风格已经是「铅笔草稿」，量玻璃的老检查要先换回 glass。 */
export async function setAppearance(page, patch) {
  await page.evaluate(async patch => {
    const { useSettings } = await import('/src/settings/index.ts'); const s = useSettings(); await s.load()
    const value = JSON.parse(JSON.stringify(s.preferences.value)); Object.assign(value.appearance, patch); await s.save(value)
  }, patch)
  await sleep(600)
}
/** 边过边记的检查清单：和普通数组一样 push，每过一项同时追加到 <输出目录>/progress.jsonl。
 *  一处不过就停的老检查用它，入口就能报「过了几项、停在哪」，不用等脚本跑完才知道。 */
export function passed(dir = outDir()) {
  const file = join(dir, 'progress.jsonl'); writeFileSync(file, '')
  return new (class extends Array { push(...items) { for (const item of items) appendFileSync(file, JSON.stringify(item) + '\n'); return super.push(...items) } })()
}

// 工作树里没有 public/vendor（打包时才从 pdfjs-dist 拷过去）：开发服务器直接从 node_modules/pdfjs-dist 供给，只读。
const vendor = { name: 'pdfjs-vendor', configureServer(server) {
  server.middlewares.use('/vendor/pdfjs/', (req, res, next) => {
    const rel = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, 'node_modules/pdfjs-dist', rel)
    if (rel.includes('..') || !/^(cmaps|standard_fonts|wasm|iccs)$/.test(rel.split('/')[1]) || !existsSync(file)) return next()
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'); res.end(readFileSync(file))
  })
} }

export async function startVite(port) {
  checkPort(port)
  const server = await createViteServer({ root: ROOT, configLoader: 'native', cacheDir: join(ROOT, 'artifacts', 'release-173', `vite-${port}`), logLevel: 'error', plugins: [vendor],
    optimizeDeps: { entries: ['index.html'] }, server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false, fs: { strict: false } } })
  await server.listen()
  return { server, origin: `http://127.0.0.1:${port}` }
}

// ---- 假模型 ----------------------------------------------------------------------------------
const ANSWERS = [
  [/几何意义/, '特征向量是矩阵作用下**方向不变**的那些向量，特征值是它们被拉长或压短的倍数。\n\n- 特征值大于 1：沿这个方向拉长\n- 介于 0 和 1：压短\n- 等于 1：这个方向上的向量原样不动'],
  [/二维/, '取 $A=\\begin{pmatrix}2&0\\\\0&\\tfrac12\\end{pmatrix}$：$x$ 轴方向的向量被拉长成 2 倍，$y$ 轴方向的被压成一半。所以 $(1,0)$ 和 $(0,1)$ 都是特征向量，对应的特征值是 $2$ 和 $\\tfrac12$。'],
]
const SLOW = '特征值是负数，说明矩阵在这个方向上不只是伸缩，还把向量**翻了个面**：方向反过来，长度乘上 $|\\lambda|$。比如 $\\lambda=-1$ 就是关于原点的反射，二维里沿某条直线翻折时，垂直于这条直线的方向就是特征值为 $-1$ 的特征向量。再往下看行列式：它等于所有特征值的乘积，所以奇数个负特征值会让行列式变成负数，也就是整个变换改变了定向。'.repeat(6)
/** mode：fast 一次答完；slow 主对话（和 AI 翻译）每 180ms 吐两个字、不收尾，直到页面断开或 finishAll()。 */
export async function startModel(port) {
  checkPort(port)
  const state = { mode: 'fast', aborted: 0, lastModel: '', live: new Set(), requests: 0 }
  const server = createServer(async (request, response) => {
    response.setHeader('access-control-allow-origin', '*')
    response.setHeader('access-control-allow-headers', 'authorization,content-type')
    response.setHeader('access-control-allow-methods', 'POST,OPTIONS')
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return }
    let body = ''; for await (const chunk of request) body += chunk
    let payload = {}
    try { payload = JSON.parse(body || '{}') } catch {}
    state.requests++
    const last = [...(payload.messages || [])].reverse().find(item => item.role === 'user')
    const text = typeof last?.content === 'string' ? last.content : (last?.content || []).map(part => part.text || '').join('')
    const main = text.includes('[用户当前阅读的文档]') || (state.mode === 'slow' && text.includes('学术翻译引擎'))
    if (main) state.lastModel = payload.model
    if (!payload.stream) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: '好' }, finish_reason: 'stop' }] })); return }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    const send = content => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`)
    const end = () => response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
    if (!main || state.mode === 'fast') { send(main ? (ANSWERS.find(([pattern]) => pattern.test(text))?.[1] || '好的。这一段讲的是特征值与特征向量的定义和几何意义。') : '好'); end(); return }
    const chars = [...SLOW], job = { done: false }
    let at = 0
    state.live.add(job)
    const timer = setInterval(() => { if (at < chars.length) send(chars.slice(at, at += 2).join('')) }, 180)
    const close = () => { job.done = true; clearInterval(timer); state.live.delete(job) }
    job.finish = () => { if (job.done) return; close(); end() }
    response.on('close', () => { if (!job.done) { close(); state.aborted++ } })
  })
  await new Promise(done => server.listen(port, '127.0.0.1', done))
  return {
    state, origin: `http://127.0.0.1:${port}`,
    finishAll() { for (const job of [...state.live]) job.finish?.() },
    close: () => { for (const job of [...state.live]) job.finish?.(); server.closeAllConnections(); return new Promise(done => server.close(done)) },
  }
}

// ---- 浏览器页 --------------------------------------------------------------------------------
/** 一次性配置里开一页：只放行 allowed 里的源。错误按当前场景记（tag() 返回场景名）；未处理的 Promise 拒绝另挂监听记下来。 */
export async function newSession(browser, { allowed, width = 1600, height = 1000, colorScheme = 'light', tag = () => '' }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme, permissions: ['clipboard-read', 'clipboard-write'] })
  await context.addInitScript(() => {
    try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {}
    window.addEventListener('unhandledrejection', event => { const r = event.reason; console.error(`[unhandledrejection] ${r?.stack || r?.message || String(r)}`) })
  })
  const page = await context.newPage(); page.setDefaultTimeout(30000)
  const errors = [], noise = [], blocked = []
  page.on('pageerror', error => errors.push({ scenario: tag(), kind: 'pageerror', text: String(error?.stack || error).slice(0, 600) }))
  page.on('console', message => {
    if (message.type() !== 'error') return
    const text = message.text()
    // 自己 abort 掉的外部请求在控制台留的「Failed to load resource」：单独记，不算产品报错。
    if (/net::ERR_FAILED|Failed to load resource/.test(text)) noise.push({ scenario: tag(), text: text.slice(0, 300), url: message.location()?.url })
    else errors.push({ scenario: tag(), kind: text.startsWith('[unhandledrejection]') ? 'unhandledrejection' : 'console', text: text.slice(0, 600) })
  })
  await page.route(/^(https?|wss?):\/\//, route => { const url = route.request().url(); if (allowed.some(origin => url.startsWith(origin))) return route.continue(); blocked.push({ scenario: tag(), url }); return route.abort() })
  return { context, page, errors, noise, blocked }
}

// ---- 现造的 PDF：中文用不嵌入的 STSong-Light（UniGB-UCS2-H），pdf.js 用系统字体画，文字层照常取得到 ----
// boxes：每页的大小 [宽, 高]，缺省 500×700。outline 的每条是 [标题, 页, 落点高度?]，落点高度缺省是页顶。
export function writePdf(pageList, { outline, boxes = [] } = {}) {
  const objects = []
  const add = value => { objects.push(value); return objects.length }
  add(''); add('')
  const font = add('<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 /W [1 95 500] >>] >>')
  const hex = text => '<' + [...text].map(c => c.codePointAt(0).toString(16).padStart(4, '0')).join('') + '>'
  const pages = []
  for (const [index, drawing] of pageList.entries()) {
    const ops = drawing.map(op => op.text !== undefined ? `BT /F1 ${op.size} Tf ${op.x} ${op.y} Td ${hex(op.text)} Tj ET` : op.raw).join('\n')
    const content = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`)
    const [width, height] = boxes[index] || [500, 700]
    pages.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`))
  }
  let extra = ''
  if (outline) {
    const top = objects.length + 1, first = top + 1
    add(`<< /Type /Outlines /First ${first} 0 R /Last ${first + outline.length - 1} 0 R /Count ${outline.length} >>`)
    outline.forEach(([title, page, y], i) => add(`<< /Title ${hex('﻿' + title)} /Parent ${top} 0 R${i ? ` /Prev ${first + i - 1} 0 R` : ''}${i < outline.length - 1 ? ` /Next ${first + i + 1} 0 R` : ''} /Dest [${pages[page - 1]} 0 R /XYZ 0 ${y ?? (boxes[page - 1] || [500, 700])[1]} null] >>`))
    extra = ` /Outlines ${top} 0 R`
  }
  objects[0] = `<< /Type /Catalog /Pages 2 0 R${extra} >>`
  objects[1] = `<< /Type /Pages /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  let body = '%PDF-1.7\n'
  const offsets = []
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(body)); body += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body)
}
const BODY = ['这一页是正文，用来撑起页面，让标题的字号显得大一些。', '群论里常说的运算满足结合律，有单位元，也有逆元。', '下面几行只是凑数的文字，读起来没有什么意思。', '再写一行正文，保证这一页的大多数字都是正文字号。']
export const bodyLines = (n, from, page) => Array.from({ length: n }, (_, i) => ({ text: BODY[(i + page) % BODY.length], size: 11, x: 60, y: from - i * 18 }))
// 章 22 号字、在页顶；节 15 号字、在页中间；正文 11 号字，页脚印页码。第 6 页有一条定理，第 20 页引用它（书内链接 1 处）。
// 第 15 页上下两节；第 23 页章名和第一节同页（当前章节要按页内位置分清）。
export const HEADS = { 2: [['第 1 章 群的定义', 22]], 5: [['1.1 运算与单位元', 15]], 8: [['1.2 子群', 15]], 12: [['第 2 章 同态', 22]], 15: [['2.1 核与像', 15], ['2.2 同构定理', 15]], 23: [['第 3 章 群作用', 22], ['3.1 轨道', 15]], 31: [['3.2 稳定子', 15]], 36: [['第 4 章 西罗定理', 22]] }
export const TOC_EXPECTED = Object.entries(HEADS).flatMap(([page, list]) => list.map(([title]) => ({ title, page: Number(page) })))
/** 没有书签、40 页、认得出 10 条目录的小书。 */
export function tocBook(pages = 40) {
  const list = []
  for (let n = 1; n <= pages; n++) {
    const ops = []
    if (n === 1) ops.push({ text: '目录识别示例', size: 26, x: 150, y: 520 }, { text: '一本没有书签的小书', size: 13, x: 190, y: 480 })
    else {
      let y = 620
      const heads = HEADS[n] || []
      for (const [title, size] of heads.filter(([, size]) => size > 20)) { ops.push({ text: title, size, x: 60, y }); y -= 50 }
      ops.push(...bodyLines(8, y, n)); y -= 8 * 18 + 20
      for (const [index, [title, size]] of heads.filter(([, size]) => size < 20).entries()) {
        if (index) { ops.push(...bodyLines(5, y, n + index)); y -= 5 * 18 + 20 }
        ops.push({ text: title, size, x: 60, y }); y -= 32
      }
      if (n === 6) { ops.push({ text: '定理 1.1（单位元唯一）设 G 是群，则 G 的单位元只有一个。', size: 11, x: 60, y }); y -= 18 }
      if (n === 20) { ops.push({ text: '由定理 1.1 可知，同态把单位元送到单位元。', size: 11, x: 60, y }); y -= 18 }
      ops.push(...bodyLines(Math.max(0, Math.floor((y - 80) / 18)), y, n + 1))
    }
    ops.push({ text: String(n), size: 10, x: 245, y: 40 })
    list.push(ops)
  }
  return writePdf(list)
}
/** 封面比正文页矮的 60 页书（没画过的页先按第 1 页的尺寸估着排）：缩略图栏冷跳用。每页印着大号页码。 */
export function coverBook(pages = 60) {
  return writePdf(Array.from({ length: pages }, (_, i) => i ? [...bodyLines(30, 640, i + 1), { text: `第 ${i + 1} 页`, size: 40, x: 170, y: 360 }, { text: String(i + 1), size: 10, x: 245, y: 40 }] : [{ text: '封面小一号', size: 24, x: 150, y: 300 }]), { boxes: [[500, 560]] })
}

// ---- Markdown 书内链接示例（同 md-links-ui-check.mjs） ---------------------------------------------------
const filler = n => Array.from({ length: n }, (_, i) => `这是用来拉开距离的第 ${i + 1} 段正文。它只是让文档长一些，好让跳转真的是一次远跳，而不是在同一屏里挪一下。`).join('\n\n')
export const MD_SAMPLE = `# 书内链接示例

这份文档用来检查 Markdown 里的书内链接。下面的定理 2.3 是全文的核心，引理 1 在第一节里证明。

## 1 数列的极限

**定义 1.1** 设 $\\{a_n\\}$ 是一个数列。若对任意 $\\varepsilon>0$ 都存在 $N$，使 $n>N$ 时 $|a_n-a|<\\varepsilon$，就说数列收敛到 $a$。

**引理 1**（极限唯一）收敛数列的极限只有一个。

由定义 1.1 立即得到引理 1。

${filler(10)}

## 2 函数的极限

**定理 2.3**（夹逼定理）设在 $a$ 附近 $f\\le g\\le h$，且 $f$、$h$ 在 $a$ 处的极限都是 $L$，则

$$
\\lim_{x\\to a} g(x) = L \\tag{2.4}
$$

由式 (2.4) 可知 $g$ 的极限存在；把 $f$、$h$ 代入 (2.4) 也成立。

**Theorem 2.5.** Every bounded monotone sequence converges. By Theorem 2.3 and Definition 1.1, the limit is unique.

图 2.1 夹逼定理的示意图

如图 2.1 所示，几个常见的极限都可以用定理 2.3 求出。

${filler(10)}

## 3 小结

本文的核心是定理 2.3，它的结论写成式 (2.4)；Theorem 2.5 讲单调有界数列，引理 1 保证极限唯一。

## 4 附录

${filler(8)}
`

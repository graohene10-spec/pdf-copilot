// 没有书签的 PDF 认出目录：浏览器预览里的检查。自己起一个 Vite（依赖缓存放系统临时目录，不写 node_modules），
// 用无痕的 Edge 打开应用，除了这个 Vite 的请求一律拦掉，不调用任何模型。PDF 是脚本现造的（手写 PDF 对象），
// 自带书签的那份用 public/samples/sample.pdf（浏览器预览第一次打开时自动放进文档库）。
//
// 用法（在 desktop 目录下）：
//   node scripts/pdf-toc-ui-check.mjs [port=1580] [out=artifacts/pdf-toc-ui] [shots=<截图目录>]
//   node scripts/pdf-toc-ui-check.mjs [port=1581] book=<一本没有书签的 PDF> [go=标题1|标题2|…] [shots=<截图目录>]
//   node scripts/pdf-toc-ui-check.mjs only=cold   只跑「冷跳一次就准」那几项。
//   port   只用 1580–1599。
//   out    report.json、各风格的目录栏截图放这里。
//   shots  给人看的截图（中文文件名）放这里，默认同 out。
//   book   拿一本真书实测：识别用了多久、认出多少条，再点 go 里的几条（默认挑前后几章）看落点，每条截一张。
//          书只读：经文件选择框交给浏览器，存进浏览器里的文档库，不复制到别处。
// 有一项不过就以非 0 退出。
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
const port = Number(args.port || process.env.UI_CHECK_PORT || (args.book ? 1581 : 1580))
if (!process.env.UI_CHECK_PORT && !(port >= 1580 && port <= 1599)) { console.error('port 只用 1580–1599'); process.exit(2) } // 统一入口给了端口就照它的
const out = resolve(root, args.out || process.env.UI_CHECK_OUT || 'artifacts/pdf-toc-ui'), shots = resolve(root, args.shots || out)
mkdirSync(out, { recursive: true }); mkdirSync(shots, { recursive: true })
const sleep = ms => new Promise(done => setTimeout(done, ms))
const results = [], errors = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))}`) }

// ---- 现造的 PDF：中文用不嵌入的 STSong-Light（UniGB-UCS2-H），pdf.js 用系统字体画，文字层照常取得到 ----
// boxes：每页的大小 [宽, 高]，缺省 500×700。outline 的每条是 [标题, 页, 落点高度?]，落点高度缺省是页顶。
function writePdf(pageList, { outline, boxes = [] } = {}) {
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
const bodyLines = (n, from, page) => Array.from({ length: n }, (_, i) => ({ text: BODY[(i + page) % BODY.length], size: 11, x: 60, y: from - i * 18 }))
// 章 22 号字、在页顶；节 15 号字、在页中间；正文 11 号字，页脚印页码。第 6 页有一条定理，第 20 页引用它（书内链接 1 处）。
// 第 15 页上下两节；第 23 页章名和第一节同页（当前章节要按页内位置分清）。
const HEADS = { 2: [['第 1 章 群的定义', 22]], 5: [['1.1 运算与单位元', 15]], 8: [['1.2 子群', 15]], 12: [['第 2 章 同态', 22]], 15: [['2.1 核与像', 15], ['2.2 同构定理', 15]], 23: [['第 3 章 群作用', 22], ['3.1 轨道', 15]], 31: [['3.2 稳定子', 15]], 36: [['第 4 章 西罗定理', 22]] }
const EXPECTED = Object.entries(HEADS).flatMap(([page, list]) => list.map(([title, size]) => ({ title, page: Number(page), depth: size > 20 ? 0 : 1 })))
function tocBook(pages = 40) {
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
const plainBook = (pages = 4) => writePdf(Array.from({ length: pages }, (_, i) => [...bodyLines(28, 640, i), { text: String(i + 1), size: 10, x: 245, y: 40 }]))
const scanBook = (pages = 3) => writePdf(Array.from({ length: pages }, () => Array.from({ length: 24 }, (_, i) => ({ raw: `0.35 g 60 ${620 - i * 22} ${300 + (i * 37) % 80} 9 re f` }))))
// 封面比正文页矮（很多扫描书这样）：没画过的页先按第 1 页的尺寸估着排。自带书签，落点是各节标题上面一点（XYZ 的高度）。
// 最后一页上下两条，都在文末那一屏、都滚不到落点：点了也要亮它。
const COVER_HEADS = [[6, '冷跳甲节', 430], [14, '冷跳乙节', 300], [22, '冷跳丙节', 520], [30, '冷跳丁节', 380], [38, '冷跳戊节', 260], [40, '文末上一节', 330], [40, '文末下一节', 200]]
const coverTop = y => y + 22
function coverBook(pages = 40) {
  const list = Array.from({ length: pages }, (_, i) => {
    const n = i + 1, heads = COVER_HEADS.filter(([page]) => page === n)
    if (n === 1) return [{ text: '封面小一号', size: 24, x: 150, y: 300 }]
    return [...bodyLines(30, 640, n).filter(op => heads.every(head => Math.abs(op.y - head[2]) > 30)), ...heads.map(head => ({ text: head[1], size: 18, x: 60, y: head[2] })), { text: String(n), size: 10, x: 245, y: 40 }]
  })
  return writePdf(list, { boxes: [[500, 560]], outline: COVER_HEADS.map(([page, title, y]) => [title, page, coverTop(y)]) })
}
const scanWithBookmarks = () => writePdf(Array.from({ length: 3 }, () => Array.from({ length: 24 }, (_, i) => ({ raw: `0.35 g 60 ${620 - i * 22} ${300 + (i * 37) % 80} 9 re f` }))), { outline: [['扫描版第一章', 1], ['扫描版第二章', 2]] })
const BUILT_IN = 'PDF 阅读示例.pdf', SCAN_BM = '带书签的扫描版.pdf', TOC = '目录识别示例.pdf', PLAIN = '没有标题的讲义.pdf', SCAN = '扫描版讲义.pdf', LOOK = '按钮样子.pdf', COVER = '封面小一号.pdf', STUDY = '拿来总结的小书.pdf'

// ---- Vite + 浏览器 ----
// 工作区没有 public/vendor（打包时才从 pdfjs-dist 拷过去）：CMap、标准字体、解码器在这里临时从 node_modules/pdfjs-dist 供给，不落盘。
const vendor = { name: 'pdfjs-vendor', configureServer(server) {
  server.middlewares.use('/vendor/pdfjs/', (req, res, next) => {
    const rel = decodeURIComponent(req.url.split('?')[0]), file = join(root, 'node_modules/pdfjs-dist', rel)
    if (!/^(cmaps|standard_fonts|wasm|iccs)$/.test(rel.split('/')[1]) || rel.includes('..') || !existsSync(file)) return next()
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'); res.end(readFileSync(file))
  })
} }
const { createServer } = await import('vite')
const server = await createServer({ root, configLoader: 'native', cacheDir: resolve(tmpdir(), `kaizhi-pdf-toc-vite-${port}`), logLevel: 'error', plugins: [vendor],
  server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${port}`
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} })
const page = await context.newPage()
page.setDefaultTimeout(30000)
page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text().slice(0, 300)}`) })
await page.route(/^(https?|wss?):\/\//, route => route.request().url().startsWith(origin) ? route.continue() : route.abort())
const cdp = await context.newCDPSession(page)
const throttle = rate => cdp.send('Emulation.setCPUThrottlingRate', { rate })

const reader = '.pdf-reader:visible'
const panel = () => page.locator(`${reader} .document-outline`)
const entries = () => page.locator(`${reader} .document-outline > button:not(.outline-detect)`)
const detectButton = () => page.getByRole('button', { name: '识别目录', exact: true })
const refButton = () => page.locator(`${reader} .ref-button`)
// 截图前把鼠标挪到窗口左边沿：目录项的悬停底色会被看成当前章节。
async function shot(name, { rest = true } = {}) {
  if (rest) { await page.mouse.move(2, 450); await sleep(250) }
  await page.screenshot({ path: join(shots, `${name}.png`), caret: 'hide' })
}
const settled = () => page.waitForFunction(() => !document.querySelector('.view-enter-active,.view-leave-active,.pane-enter-active,.pane-leave-active,.dialog-enter-active,.history-pop-enter-active,.history-pop-leave-active'), null, { timeout: 8000 }).catch(() => {})

async function appearance(patch) {
  await page.evaluate(async patch => {
    const { useSettings } = await import('/src/settings/index.ts')
    const settings = useSettings(); await settings.load()
    const value = JSON.parse(JSON.stringify(settings.preferences.value))
    Object.assign(value.appearance, patch); value.appearance.manifold.show = false
    await settings.save(value)
  }, patch)
  await sleep(700); await settled()
}
async function toLibrary() {
  for (let i = 0; i < 5 && !(await page.locator('.document-card').count()); i++) {
    const back = page.getByRole('button', { name: '返回文档库' })
    if (await back.count()) await back.first().click().catch(() => {})
    else await page.locator('.tab-library').first().click().catch(() => {})
    await sleep(700)
  }
  await page.locator('.document-card').first().waitFor(); await settled()
}
async function openDoc(name) {
  await toLibrary()
  await page.getByRole('button', { name: `打开 ${name}`, exact: true }).click()
  await page.locator(`${reader} .page-ready`).first().waitFor({ timeout: 60000 })
  await sleep(500); await settled()
}
async function openOutline() {
  if (!(await panel().count())) await page.locator(`${reader} .reader-tools button`, { hasText: '目录' }).first().click()
  await panel().waitFor(); await settled()
}
async function closeTab(name) {
  await page.getByRole('button', { name: `关闭 ${name} 标签`, exact: true }).click()
  await sleep(600); await settled()
}
async function refMenu(label) {
  await refButton().click()
  await page.locator('.ref-menu button').filter({ hasText: new RegExp(`^${label}$`) }).click()
}
const refPhase = () => refButton().evaluate(button => ['none', 'indexing', 'done', 'textless'].find(phase => button.classList.contains(phase)))
const waitIndexed = (timeout = 60000) => page.waitForFunction(() => { const button = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('.ref-button'); return button && !button.classList.contains('indexing') }, null, { timeout })
const panelText = () => panel().evaluate(aside => aside.innerText.trim().replace(/\n+/g, '\n'))
const listed = () => entries().evaluateAll(buttons => buttons.map(button => ({ title: button.querySelector('.outline-title')?.textContent, page: Number(button.querySelector('.outline-page')?.textContent) || null, current: button.classList.contains('current') })))
/** 目录栏里出现过的进度句子、工具条按钮出现过的百分比：识别很快，用 MutationObserver 记下来。 */
const watchProgress = () => page.evaluate(() => {
  const seen = window.__tocSeen = { panel: [], ring: [] }
  const look = () => {
    const box = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)
    const text = box?.querySelector('.document-outline .outline-progress')?.textContent
    if (text && seen.panel.at(-1) !== text) seen.panel.push(text)
    const ring = box?.querySelector('.ref-button.indexing .ref-percent')?.textContent
    if (ring && seen.ring.at(-1) !== ring) seen.ring.push(ring)
  }
  window.__tocObserver?.disconnect()
  window.__tocObserver = new MutationObserver(look)
  window.__tocObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] })
})
const progressSeen = () => page.evaluate(() => window.__tocSeen)
/** 点目录项跳过去之后：页码框、标题那一行离阅读区上沿多远（落点留 56px）、亮没亮、「跳转前」书签多了没有。 */
async function landing(pageNo, title) {
  return page.evaluate(({ pageNo, title }) => {
    const box = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)
    const scroll = box.querySelector('.pdf-scroll').getBoundingClientRect(), slot = box.querySelector(`.page-slot[data-page="${pageNo}"]`)
    const squash = s => s.replace(/\s+/g, '')
    const spans = [...(slot?.querySelectorAll('.textLayer span') || [])].filter(span => span.firstChild?.nodeType === Node.TEXT_NODE)
    const head = spans.find(span => squash(span.textContent) && squash(title).startsWith(squash(span.textContent).slice(0, 6)))
    const rect = head?.getBoundingClientRect()
    const mark = slot?.querySelector('.citation-highlight.landing')?.getBoundingClientRect()
    // 落点那一带（上沿往下 24–160px）的字：真书上核对标题是不是在这里。章的标题块常是「CHAPTER 4」一行加章名一行，落点在第一行。
    const near = spans.map(span => ({ span, r: span.getBoundingClientRect() })).filter(({ r }) => r.top - scroll.top > 24 && r.top - scroll.top < 160).sort((a, b) => Math.round(a.r.top / 8) - Math.round(b.r.top / 8) || a.r.left - b.r.left).map(({ span }) => span.textContent).join(' ')
    return { input: box.querySelector('[aria-label="页码"]').value, headTop: rect ? Math.round(rect.top - scroll.top) : null, mark: mark && rect ? { top: Math.round(mark.top - scroll.top), covers: mark.top <= rect.top + 2 && mark.bottom >= rect.bottom - 2 } : null,
      // 一个书签在书签栏和页边各画一份：按书签 id 数。
      hollow: new Set([...document.querySelectorAll('.bookmark.hollow[data-mark]')].map(node => node.dataset.mark)).size, current: box.querySelector('.document-outline > button.current .outline-title')?.textContent, near: near.slice(0, 160) }
  }, { pageNo, title })
}
/** 目录里亮着的那一条（当前章节）。 */
const currentTitle = () => page.evaluate(() => [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('.document-outline > button.current .outline-title')?.textContent ?? null)
/** 读者自己把书页滚一点（正数往下）。 */
async function nudge(dy) { await page.locator(`${reader} .pdf-scroll`).evaluate((scroll, dy) => scroll.scrollBy(0, dy), dy); await sleep(400) }
/** 书签的落点（XYZ 那一高度）离阅读区上沿多少像素；落点设定是 56px。 */
const spotGap = (pageNo, top, height = 700) => page.evaluate(({ pageNo, top, height }) => {
  const box = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)
  const scroll = box.querySelector('.pdf-scroll'), slot = box.querySelector(`.page-slot[data-page="${pageNo}"]`).getBoundingClientRect()
  return Math.round((slot.top + (height - top) / height * slot.height - scroll.getBoundingClientRect().top - scroll.clientTop) * 10) / 10
}, { pageNo, top, height })
/** 冷跳：点一条书签，等那一页画好，量落点。 */
async function coldJump(title) {
  const [pageNo, , y] = COVER_HEADS.find(([, name]) => name === title)
  await entries().filter({ hasText: title }).click()
  await page.locator(`${reader} .page-slot[data-page="${pageNo}"].page-ready`).waitFor()
  await sleep(900)
  return spotGap(pageNo, coverTop(y))
}
/** 从文档库重开（刷新页面：量过的页面尺寸都清掉，所有页又是「没画过」）。 */
async function reopen(name) {
  await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
  await openDoc(name); await openOutline()
}
async function addFiles(files) {
  await page.evaluate(async files => {
    const { importDroppedDocuments } = await import('/src/sdk/index.ts')
    for (const file of files) await importDroppedDocuments([new File([Uint8Array.from(atob(file.b64), c => c.charCodeAt(0))], file.name, { type: 'application/pdf', lastModified: 1 })])
  }, files.map(({ name, data }) => ({ name, b64: data.toString('base64') })))
}
const stored = name => page.evaluate(async name => {
  const { library } = await import('/src/sdk/index.ts')
  const doc = (await library.list()).find(item => item.name === name)
  const raw = doc && await library.getSetting('pdf.references.' + doc.id)
  return raw ? JSON.parse(raw) : null
}, name)

// ---- 冷跳一次就准：跳到没画过的远处页，落点和第二次跳一样（封面比正文页矮的书，没画过的页高度是估的） ----
async function coldChecks() {
  await reopen(COVER)
  const cold = await coldJump('冷跳丁节')
  const back = await coldJump('冷跳甲节')
  const warm = await coldJump('冷跳丁节')
  check('冷跳（连续、适应宽度）：第一次跳到没画过的第 30 页，落点在阅读区上沿下 56px，和第二次跳差不过 2px', Math.abs(cold - 56) <= 2 && Math.abs(cold - warm) <= 2, { cold, warm })
  check('冷跳（往回跳）：从第 30 页跳回没画过的第 6 页，落点在 56px', Math.abs(back - 56) <= 2, { back })
  await reopen(COVER)
  await page.locator(`${reader} button[aria-label="放大"]`).click(); await sleep(500)
  await page.locator(`${reader} button[aria-label="放大"]`).click(); await sleep(900)
  const zoomed = await coldJump('冷跳丙节')
  check('冷跳（放大两档）：第一次跳到没画过的第 22 页，落点在 56px', Math.abs(zoomed - 56) <= 2, { zoomed, zoom: await page.locator(`${reader} .reader-zoom`).innerText() })
  await page.locator(`${reader} [aria-label^="缩放比例，单击"]`).click().catch(() => {}); await sleep(700)
  const layout = async name => { await page.locator(`${reader} button[aria-label="页面视图"]`).click(); await page.getByRole('button', { name, exact: true }).click(); await sleep(900); await page.keyboard.press('Escape').catch(() => {}); await sleep(300) }
  await layout('双页')
  await reopen(COVER)
  const spread = await coldJump('冷跳戊节')
  check('冷跳（双页，目标在右页）：第一次跳到没画过的第 38 页，落点在 56px', Math.abs(spread - 56) <= 2, { spread })
  await layout('单页')
  // 跳过去马上自己往下滚 120px：页面画好、前后几页量好以后，不许再被拽回落点。
  await reopen(COVER)
  const [nearPage, , nearY] = COVER_HEADS.find(([, name]) => name === '冷跳乙节')
  const moved = await entries().filter({ hasText: '冷跳乙节' }).evaluate(async (button, nearPage) => {
    const scroll = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent).querySelector('.pdf-scroll'), before = scroll.scrollTop
    button.click()
    for (let i = 0; i < 120 && Math.abs(scroll.scrollTop - before) < 1; i++) await new Promise(done => requestAnimationFrame(done))
    const ready = !!scroll.querySelector(`.page-slot[data-page="${nearPage}"].page-ready`)
    scroll.scrollBy(0, 120)
    return { paintedBeforeScroll: ready }
  }, nearPage)
  await sleep(1500)
  const after = await spotGap(nearPage, coverTop(nearY))
  check('冷跳后马上自己滚 120px：页面画好以后位置不被拽回（落点停在 56 − 120 = −64px）', Math.abs(after + 64) <= 2, { ...moved, after })
  await closeTab(COVER)
}

try {
  await page.goto(origin)
  await page.locator('.app-shell').waitFor()
  await appearance({ style: 'sketch', theme: 'light' })

  if (args.only === 'cold') {
    await addFiles([{ name: COVER, data: coverBook() }])
    await coldChecks()
  } else if (args.book) {
    // ================= 真书实测 =================
    const name = args.book.split(/[\\/]/).pop()
    await page.evaluate(() => { const input = document.createElement('input'); input.type = 'file'; input.id = '__toc_book'; input.hidden = true; document.body.append(input) })
    await page.setInputFiles('#__toc_book', args.book)
    await page.evaluate(async () => { const { importDroppedDocuments } = await import('/src/sdk/index.ts'); await importDroppedDocuments([...document.querySelector('#__toc_book').files]) })
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await openDoc(name); await openOutline()
    const pages = await page.locator(`${reader} [aria-label="页码"]`).getAttribute('max')
    check('真书：没有自带书签，目录栏有「识别目录」', await detectButton().isVisible(), await panelText())
    await watchProgress()
    const started = Date.now()
    await detectButton().click()
    await page.locator(`${reader} .document-outline .outline-progress`).filter({ hasText: /正在识别 (2\d|3\d)%/ }).waitFor({ timeout: 120000 }).catch(() => {})
    await shot('识别中', { rest: false })
    await waitIndexed(600000)
    const seconds = (Date.now() - started) / 1000
    await sleep(300)
    const list = await listed()
    const seen = await progressSeen()
    check(`真书：识别完目录栏列出认出来的目录（${pages} 页，${seconds.toFixed(1)} 秒，${list.length} 条）`, list.length > 0, { seconds, count: list.length, progress: seen.panel.slice(0, 3).concat(seen.panel.slice(-2)) })
    await panel().evaluate(aside => { aside.scrollTop = 0 })
    await shot('认出来的目录-Rotman')
    const wanted = (args.go || '').split('|').filter(Boolean)
    const picks = wanted.length ? wanted.map(title => list.find(item => item.title.includes(title))).filter(Boolean)
      : [list[Math.floor(list.length * .2)], list[Math.floor(list.length * .45)], list[Math.floor(list.length * .7)], list.at(-4)].filter(Boolean)
    const jumps = []
    const fold = text => text.replace(/\s+/g, '').toLowerCase()
    for (const [i, item] of picks.entries()) {
      await entries().filter({ has: page.locator('.outline-title', { hasText: item.title }) }).first().click()
      await sleep(900)
      const at = await landing(item.page, item.title)
      jumps.push({ ...item, ...at })
      const words = item.title.split(/\s+/).slice(0, 3).map(fold)
      check(`真书：点「${item.title}」到第 ${item.page} 页，标题那一行在落点，当前章节亮的是它`, at.input === String(item.page) && words.every(word => fold(at.near).includes(word)) && at.current === item.title, at)
      await shot(`点目录项跳过去之后-Rotman-${i + 1}`)
      await nudge(2)
      check(`真书：稍微滚一下（只按页内位置算），当前章节还是「${item.title}」`, await currentTitle() === item.title, await currentTitle())
    }
    // 点一条、切到文档库再回来（没有滚动）：当前章节照旧。
    const again = picks[Math.min(1, picks.length - 1)]
    await entries().filter({ has: page.locator('.outline-title', { hasText: again.title }) }).first().click(); await sleep(900)
    await openDoc(name); await openOutline(); await sleep(300)
    check(`真书：点「${again.title}」后切到文档库再回来，当前章节还是它`, await currentTitle() === again.title, await currentTitle())
    // 总结的「范围」里列出认出来的章（只打开设置表格，不点「开始」）。
    const aiPane = () => page.locator('.ai-pane:not(.pane-leave-active)')
    await page.getByRole('button', { name: '阅读助手', exact: true }).click()
    await aiPane().getByRole('button', { name: '总结这份文档', exact: true }).click()
    await aiPane().locator('.sum-card').waitFor(); await sleep(600)
    const scope = aiPane().locator('.sum-line', { hasText: '范围' })
    if (await scope.getAttribute('aria-expanded') !== 'true') { await scope.click(); await sleep(600) }
    const chapters = await aiPane().locator('.sum-chapters .sum-chapter').evaluateAll(buttons => buttons.map(button => `${button.querySelector('span').textContent} ${button.querySelector('small')?.textContent || ''}`.trim()))
    check(`真书：总结的「范围」里列出认出来的章（${chapters.length} 条）`, chapters.length > 3, chapters)
    // 截图：表格从「范围」那一行起露出来，章节列表滚到中间几章。
    await aiPane().locator('.sum-card').evaluate(card => card.scrollIntoView({ block: 'start' }))
    await aiPane().locator('.sum-chapters').evaluate(list => { const rows = list.querySelectorAll('.sum-chapter'); list.scrollTop = rows[Math.min(rows.length - 1, 4)].offsetTop - list.offsetTop })
    await shot('总结-按章节选-Rotman')
    await aiPane().locator('.sum-cancel').click(); await sleep(400)
    writeFileSync(join(out, 'book-report.json'), JSON.stringify({ name, pages, seconds, count: list.length, list, jumps, chapters, progress: seen }, null, 1))
  } else {
    // ================= 现造的书 =================
    await addFiles([{ name: TOC, data: tocBook() }, { name: PLAIN, data: plainBook(40) }, { name: SCAN, data: scanBook() }, { name: LOOK, data: plainBook(2) }, { name: COVER, data: coverBook() }, { name: STUDY, data: tocBook() }, { name: SCAN_BM, data: scanWithBookmarks() }])
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)

    // ---- 1. 没有书签、没认过：「此文档没有目录。」+「识别目录」 ----
    await openDoc(TOC); await openOutline()
    await detectButton().waitFor()
    check('没认过：目录栏写「此文档没有目录。」，下面一颗「识别目录」', (await panelText()).startsWith('目录\n此文档没有目录。') && await detectButton().isVisible(), await panelText())
    check('没认过：工具条按钮是未识别', await refPhase() === 'none')
    await shot('空目录栏和按钮')

    // ---- 2. 点「识别目录」：进度出现（目录栏和工具条同一句话），停止后回到识别前的样子 ----
    await watchProgress()
    await throttle(12)
    await detectButton().click()
    await page.locator(`${reader} .document-outline .outline-progress`).waitFor()
    const midway = { panel: await page.locator(`${reader} .document-outline .outline-progress`).textContent(), phase: await refPhase() }
    await refButton().click()
    const menuLine = await page.locator('.ref-menu .ref-menu-status').textContent()
    await page.locator('.ref-menu button', { hasText: '停止' }).click()
    await throttle(1)
    await sleep(400)
    check('识别中：目录栏写进度，和书内链接菜单第一行同一句；工具条按钮在转', /^正在识别 \d+%$/.test(midway.panel) && /^正在识别 \d+%$/.test(menuLine) && midway.phase === 'indexing', { ...midway, menuLine })
    check('中途停止：目录栏回到「此文档没有目录。」+「识别目录」，工具条回到未识别', (await panelText()).startsWith('目录\n此文档没有目录。') && await detectButton().isVisible() && await refPhase() === 'none', await panelText())
    await watchProgress()
    await throttle(4)
    await detectButton().click()
    await waitIndexed(); await throttle(1); await sleep(300)
    const seen = await progressSeen()
    const list = await listed()
    check('识别时目录栏的进度一路跟着走（和工具条的百分比同步）', seen.panel.length >= 2 && seen.panel.every(text => /^正在识别 \d+%$/.test(text)) && seen.ring.length >= 2, seen)
    check('识别完：目录栏列出认出来的 10 条，层级、页码对', JSON.stringify(list.map(({ title, page }) => ({ title, page }))) === JSON.stringify(EXPECTED.map(({ title, page }) => ({ title, page }))), list)
    const depths = await entries().evaluateAll(buttons => buttons.map(button => [...button.classList].find(name => name.startsWith('depth-'))))
    check('识别完：章是第一层、节是第二层（和自带目录一样的缩进样式）', JSON.stringify(depths) === JSON.stringify(EXPECTED.map(item => `depth-${item.depth}`)), depths)
    check('识别完：没有「识别目录」，没有「自动生成」之类的字', !(await detectButton().count()) && !/自动|生成|识别/.test(await panelText()))
    check('识别完：工具条按钮是已识别（书内链接 1 处）', await refPhase() === 'done' && await refButton().getAttribute('aria-label') === '书内链接 1 处', await refButton().getAttribute('aria-label'))
    const record = await stored(TOC)
    check('本地记录：第 5 项写 0，第 6 项是认出来的 10 条', record?.length === 6 && record[4] === 0 && record[5].length === 10 && record[5].every(row => row.length === 4), record?.slice(4))
    await shot('认出来的目录-现造PDF')

    // ---- 3. 点目录项：跳到那一页标题那一行，亮一下，留「跳转前」，当前章节高亮 ----
    const hollow = (await landing(1, '')).hollow
    await entries().filter({ hasText: '第 3 章 群作用' }).click()
    await sleep(700)
    const chapter = await landing(23, '第 3 章 群作用')
    check('点「第 3 章 群作用」：到第 23 页，标题那一行停在阅读区上沿下面约 56px，亮一下', chapter.input === '23' && chapter.headTop !== null && Math.abs(chapter.headTop - 56) <= 14 && chapter.mark?.covers, chapter)
    check('点「第 3 章 群作用」：远跳留了一个「跳转前」书签；当前章节高亮跟到这一条', chapter.hollow === hollow + 1 && chapter.current === '第 3 章 群作用', { before: hollow, after: chapter.hollow, current: chapter.current })
    await shot('点目录项跳过去之后')
    // 当前章节按页内位置算：同页的几条，点哪条亮哪条；稍微滚一下（不再按「刚点的」算，只按位置）也还是它；滚过下一条的起点就跟过去。
    await entries().filter({ hasText: '3.1 轨道' }).click(); await sleep(700)
    const second = await landing(23, '3.1 轨道')
    await nudge(2)
    const nudged = await currentTitle()
    check('同页第二条：点「3.1 轨道」（和「第 3 章」同页），落点对，亮的是它；稍微滚一下还是它', second.input === '23' && second.current === '3.1 轨道' && Math.abs(second.headTop - 56) <= 14 && nudged === '3.1 轨道', { ...second, nudged })
    await shot('当前章节-同页第二条')
    await nudge(-40)
    const above = await currentTitle()
    await nudge(60)
    const below = await currentTitle()
    check('往上滚回「3.1 轨道」起点的上面，亮回「第 3 章 群作用」；再往下滚过它，又亮「3.1 轨道」', above === '第 3 章 群作用' && below === '3.1 轨道', { above, below })
    await entries().filter({ hasText: '第 3 章 群作用' }).click(); await sleep(700)
    await nudge(2)
    check('同页第一条：点「第 3 章 群作用」，稍微滚一下还是亮它（不是同页后面的「3.1 轨道」）', await currentTitle() === '第 3 章 群作用', await currentTitle())
    // 切到文档库再回来（没有滚动）：当前章节照旧。
    await entries().filter({ hasText: '3.1 轨道' }).click(); await sleep(700); await nudge(2)
    await openDoc(TOC); await openOutline(); await sleep(300)
    check('切到文档库再回来：当前章节还是「3.1 轨道」', await currentTitle() === '3.1 轨道', await currentTitle())
    for (const title of ['2.1 核与像', '2.2 同构定理']) {
      await entries().filter({ hasText: title }).click(); await sleep(700)
      const at = await landing(15, title)
      await nudge(2)
      const still = await currentTitle()
      check(`同页上下两节：点「${title}」，落点对，亮的是它；稍微滚一下还是它`, at.input === '15' && at.current === title && Math.abs(at.headTop - 56) <= 14 && still === title, { ...at, still })
    }
    await entries().filter({ hasText: '1.2 子群' }).click()
    await sleep(700)
    const section = await landing(8, '1.2 子群')
    check('点「1.2 子群」（在页中间）：到第 8 页，标题那一行在落点、亮一下', section.input === '8' && section.headTop !== null && Math.abs(section.headTop - 56) <= 14 && section.mark?.covers && section.current === '1.2 子群', section)

    // ---- 4. 重新识别中途停止：目录不动 ----
    await throttle(12)
    await refMenu('重新识别')
    await page.waitForFunction(() => [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('.ref-button.indexing'))
    const during = await listed()
    await refMenu('停止')
    await throttle(1); await sleep(300)
    check('重新识别时旧目录一直留着；中途停止后目录照旧、工具条回到已识别', during.length === 10 && (await listed()).length === 10 && await refPhase() === 'done' && !(await detectButton().count()))

    // ---- 5. 关掉、刷新（相当于重开应用）再打开：目录还在，不用再识别 ----
    await closeTab(TOC)
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await openDoc(TOC); await openOutline()
    await entries().first().waitFor()
    check('关掉再打开：目录直接就有，工具条是已识别', (await listed()).length === 10 && await refPhase() === 'done' && !(await detectButton().count()), await listed())

    // ---- 5b. 旧版本存下的记录（只有书内链接，没有第 6 项）：工具条已识别、目录栏放按钮；从工具条「重新识别」走完，目录出来、记录补上 ----
    await page.evaluate(async name => {
      const { library } = await import('/src/sdk/index.ts')
      const doc = (await library.list()).find(item => item.name === name), key = 'pdf.references.' + doc.id
      await library.setSetting(key, JSON.stringify(JSON.parse(await library.getSetting(key)).slice(0, 4)))
    }, TOC)
    await closeTab(TOC)
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await openDoc(TOC); await openOutline()
    await detectButton().waitFor()
    check('旧版本存下的记录（有链接、没有第 6 项）：工具条是已识别，目录栏照「没认过」放按钮', await refPhase() === 'done' && (await panelText()).startsWith('目录\n此文档没有目录。'), await panelText())
    await refMenu('重新识别'); await waitIndexed(); await sleep(300)
    const redone = await stored(TOC)
    check('从工具条「重新识别」走完：目录栏列出 10 条，书内链接 1 处，记录补上第 6 项', (await listed()).length === 10 && !(await detectButton().count()) &&
      await refButton().getAttribute('aria-label') === '书内链接 1 处' && redone?.length === 6 && redone[5].length === 10, redone?.slice(4))

    // ---- 6. 自带书签的书：目录照旧，不出现按钮，识别时不认目录 ----
    await page.evaluate(() => {
      window.__tocButtonSeen = false
      window.__tocButtonObserver = new MutationObserver(() => { if (document.querySelector('.outline-detect')) window.__tocButtonSeen = true })
      window.__tocButtonObserver.observe(document.body, { subtree: true, childList: true })
    })
    await openDoc(BUILT_IN); await openOutline()
    await entries().first().waitFor()
    const builtIn = await listed()
    check('自带书签的书：目录栏列出书签，不出现「识别目录」', builtIn.length > 0 && !(await detectButton().count()), builtIn)
    await refMenu('识别'); await waitIndexed(); await sleep(300)
    const after = await listed()
    const builtInRecord = await stored(BUILT_IN)
    const flashed = await page.evaluate(() => { window.__tocButtonObserver.disconnect(); return window.__tocButtonSeen })
    check('自带书签的书：识别书内链接后目录不变，记录里没有第 6 项，按钮一次也没闪过', JSON.stringify(after.map(item => item.title)) === JSON.stringify(builtIn.map(item => item.title)) && builtInRecord && builtInRecord.length <= 5 && !flashed, { record: builtInRecord?.length, flashed })
    await closeTab(BUILT_IN)

    // ---- 7. 有字但认不出：「没认出目录。」 ----
    await openDoc(PLAIN); await openOutline()
    await detectButton().click(); await waitIndexed(); await sleep(300)
    check('认过但没认出：目录栏写「没认出目录。」，没有按钮', (await panelText()) === '目录\n没认出目录。' && !(await detectButton().count()) && await refPhase() === 'done', await panelText())
    await shot('没认出')
    // 从工具条重新识别：「没认出目录。」下面也写进度；停止后回到「没认出目录。」。
    await throttle(20)
    await refMenu('重新识别')
    await page.locator(`${reader} .document-outline .outline-progress`).waitFor()
    const again = await panelText()
    await shot('选择-重新识别中-没认出', { rest: false })
    await refMenu('停止')
    await throttle(1); await sleep(300)
    check('没认出的书重新识别：「没认出目录。」下面写进度，停止后回到「没认出目录。」', /^目录\n没认出目录。\n正在识别 \d+%$/.test(again) && (await panelText()) === '目录\n没认出目录。', again)
    await closeTab(PLAIN)

    // ---- 8. 扫描版：「扫描版没有文字，认不出目录。」 ----
    await openDoc(SCAN); await openOutline()
    await detectButton().click(); await waitIndexed(); await sleep(300)
    check('扫描版：目录栏写「扫描版没有文字，认不出目录。」，工具条是没有文字层', (await panelText()) === '目录\n扫描版没有文字，认不出目录。' && !(await detectButton().count()) && await refPhase() === 'textless', await panelText())
    await shot('扫描版')
    // 以前识别过的扫描版：记录里只有第 5 项（1），没有第 6 项。目录栏直接写扫描版那句，不放按钮。
    await page.evaluate(async name => {
      const { library } = await import('/src/sdk/index.ts')
      const doc = (await library.list()).find(item => item.name === name), key = 'pdf.references.' + doc.id
      await library.setSetting(key, JSON.stringify(JSON.parse(await library.getSetting(key)).slice(0, 5)))
    }, SCAN)
    await closeTab(SCAN)
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await openDoc(SCAN); await openOutline()
    await page.waitForFunction(() => [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('.ref-button.textless'))
    await sleep(300)
    check('旧版本存下的扫描版记录（没有第 6 项）：工具条是没有文字层，目录栏直接写「扫描版没有文字，认不出目录。」，没有按钮', await refPhase() === 'textless' && (await panelText()) === '目录\n扫描版没有文字，认不出目录。' && !(await detectButton().count()), await panelText())
    await shot('旧扫描版记录')
    await closeTab(SCAN)

    // ---- 8a. 带书签的扫描版：记录是扫描版、没有目录项，打开时照旧列书签，不写扫描版那句、不放按钮 ----
    await openDoc(SCAN_BM); await openOutline()
    await refMenu('识别'); await waitIndexed(); await sleep(300)
    const scanRecord = await stored(SCAN_BM)
    await closeTab(SCAN_BM)
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await openDoc(SCAN_BM); await openOutline(); await entries().first().waitFor(); await sleep(400)
    check('带书签的扫描版：重开后目录栏照旧列书签，没有扫描版那句、没有按钮', JSON.stringify((await listed()).map(item => item.title)) === '["扫描版第一章","扫描版第二章"]' && (await panelText()) === '目录\n扫描版第一章\n1\n扫描版第二章\n2' && !(await detectButton().count()) && await refPhase() === 'textless', { record: scanRecord?.slice(4), panel: await panelText() })
    await closeTab(SCAN_BM)

    await coldChecks()

    // ---- 8c. 自带书签带页内位置：当前章节也按位置算；文末那一屏滚不到落点，点了也亮它 ----
    await openDoc(COVER); await openOutline()
    for (const title of ['文末下一节', '文末上一节']) {
      await entries().filter({ hasText: title }).click(); await sleep(900)
      check(`文末那一屏（滚不到落点）：点自带书签「${title}」，亮的是它`, await currentTitle() === title, await currentTitle())
    }
    // 给主人看两条规则不一致的地方：点「文末上一节」（滚不到落点），刚点完亮它；
    // 自己往上滚 2px，最后一页下沿还露着，按「滚到底亮露出来的最后一条」就换成「文末下一节」。
    const upper = await landing(40, '文末上一节')
    await shot('选择-文末一屏点上一节')
    await nudge(-2)
    const flipped = await currentTitle()
    console.log(`INFO  文末一屏点「文末上一节」：标题停在 ${upper.headTop}px，亮 ${upper.current}；往上滚 2px 后亮 ${flipped}`)
    await shot('选择-文末一屏点上一节-滚一下')
    // 自己滚到底（不是点目录）：最后一页的下沿露出来，露出来的最后一条亮。
    await page.locator(`${reader} .pdf-scroll`).evaluate(scroll => { scroll.scrollTop = scroll.scrollHeight })
    await sleep(600)
    check('自己滚到底：最后一屏里露出来的最后一条（文末下一节）亮', await currentTitle() === '文末下一节', await currentTitle())
    await shot('选择-滚到底亮最后露出的一条')
    await entries().filter({ hasText: '冷跳丁节' }).click(); await sleep(900)
    await nudge(2)
    const builtInHere = await currentTitle()
    await nudge(-40)
    const builtInAbove = await currentTitle()
    check('自带书签带页内位置：点「冷跳丁节」稍微滚一下还亮它；往上滚回它起点上面，亮回上一条「冷跳丙节」', builtInHere === '冷跳丁节' && builtInAbove === '冷跳丙节', { builtInHere, builtInAbove })
    await closeTab(COVER)

    // ---- 8d. 总结、学习的选章节：没识别过时照旧没有章节；表格开着时识别，章节直接出来（不用重开），页范围对 ----
    // 只打开设置表格，不点「开始」，不调用模型。
    await openDoc(STUDY); await openOutline()
    const aiPane = () => page.locator('.ai-pane:not(.pane-leave-active)')
    await page.getByRole('button', { name: '阅读助手', exact: true }).click()
    await aiPane().getByRole('button', { name: '总结这份文档', exact: true }).click()
    await aiPane().locator('.sum-card').waitFor()
    await aiPane().locator('.sum-line', { hasText: '范围' }).click(); await sleep(500)
    check('总结：没识别过目录的书，「范围」里照旧没有按章节选', !(await aiPane().locator('.sum-chapters').count()))
    await detectButton().click(); await waitIndexed(); await sleep(600)
    // 点了目录栏，表格里展开的那一行会收起：再展开「范围」看章节。
    const scopeLine = aiPane().locator('.sum-line', { hasText: '范围' })
    if (await scopeLine.getAttribute('aria-expanded') !== 'true') { await scopeLine.click(); await sleep(500) }
    const sumChapters = () => aiPane().locator('.sum-chapters .sum-chapter').evaluateAll(buttons => buttons.map(button => `${button.querySelector('span').textContent} ${button.querySelector('small')?.textContent || ''}`.trim()))
    const chapterRows = ['第 1 章 群的定义 2–11', '第 2 章 同态 12–22', '第 3 章 群作用 23–35', '第 4 章 西罗定理 36']
    const summaryList = await sumChapters()
    check('总结：表格开着时识别出目录，「范围」里直接列出各章和页范围（不用重开表格）', JSON.stringify(summaryList) === JSON.stringify(chapterRows), summaryList)
    await aiPane().getByRole('button', { name: '展开「第 3 章 群作用」的小节' }).evaluate(button => button.click()); await sleep(400)
    const summaryParts = await sumChapters()
    check('总结：展开第 3 章，列出它的两节和页码；章节列表看得见', summaryParts.includes('3.1 轨道 23–31') && summaryParts.includes('3.2 稳定子 31–36') && await aiPane().locator('.sum-chapters').isVisible(), summaryParts)
    await shot('总结-按章节选')
    await aiPane().locator('.sum-cancel').click(); await sleep(600)
    await aiPane().getByRole('button', { name: '学习这一段', exact: true }).click()
    await aiPane().locator('.learn-card').waitFor(); await sleep(400)
    const learnList = await aiPane().locator('.learn-chapters .learn-chapter').evaluateAll(buttons => buttons.map(button => `${button.querySelector('span').textContent} ${button.querySelector('small')?.textContent || ''}`.trim()))
    check('学习：「范围」里列出认出来的各章和页范围', JSON.stringify(learnList) === JSON.stringify(chapterRows), learnList)
    await shot('学习-按章节选')
    await aiPane().locator('.learn-cancel').click(); await sleep(400)
    await page.getByRole('button', { name: '关闭阅读助手', exact: true }).click().catch(() => {}); await sleep(600)
    await closeTab(STUDY)

    // ---- 9. 五种风格下的按钮样子（给自己核对）、深色、构成主义 ----
    for (const [style, theme] of [['sketch', 'light'], ['glass', 'light'], ['crystal', 'light'], ['warm', 'light'], ['constructivist', 'light'], ['sketch', 'dark'], ['constructivist', 'dark']]) {
      await appearance({ style, theme })
      await openDoc(LOOK); await openOutline()
      const box = await panel().boundingBox()
      await page.screenshot({ path: join(out, `button-${style}-${theme}.png`), clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 220) } })
      const look = await detectButton().evaluate(button => { const s = getComputedStyle(button); return { height: button.getBoundingClientRect().height, color: s.color, background: s.backgroundColor, font: s.fontSize } })
      check(`按钮在 ${style}/${theme} 下看得见`, look.height >= 26, look)
    }
    await appearance({ style: 'sketch', theme: 'dark' })
    await openDoc(TOC); await openOutline(); await sleep(400)
    await shot('深色')
    await appearance({ style: 'constructivist', theme: 'light' })
    await openDoc(TOC); await openOutline(); await sleep(400)
    // 构成主义的当前项斜切块：点一条，只滑一次（跳过去以后不再挪到别的条目）。
    const slides = await page.evaluate(async () => {
      const box = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent), slider = box.querySelector('.document-outline .cx-outslider')
      const target = [...box.querySelectorAll('.document-outline > button')].find(button => !button.classList.contains('current') && /2\.2|1\.2/.test(button.textContent))
      const seen = []
      const watch = new MutationObserver(() => { const value = slider.style.transform; if (seen.at(-1) !== value) seen.push(value) })
      watch.observe(slider, { attributes: true, attributeFilter: ['style'] })
      target.click()
      await new Promise(done => setTimeout(done, 1500))
      watch.disconnect()
      return { clicked: target.querySelector('.outline-title').textContent, seen, current: box.querySelector('.document-outline > button.current .outline-title')?.textContent }
    })
    check('构成主义：点目录里一条，斜切块只滑一次，停在点的那一条', slides.seen.length === 1 && slides.current === slides.clicked, slides)
    await shot('构成主义')
    await appearance({ style: 'sketch', theme: 'light' })
  }
} catch (error) {
  check('脚本跑完', false, error.message.split('\n').slice(0, 8).join(' | '))
  await page.screenshot({ path: join(out, 'failure.png') }).catch(() => {})
}
const unique = [...new Set(errors)]
check('页面没有报错', !unique.length, unique.slice(0, 10))
writeFileSync(join(out, args.book ? 'book-checks.json' : 'report.json'), JSON.stringify({ passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results, errors: unique }, null, 1))
console.log(results.every(r => r.ok) ? `✓ 全部通过（${results.length} 项）` : `✗ ${results.filter(r => !r.ok).length} 项没过`)
await browser.close()
await Promise.race([server.close(), sleep(3000)])
process.exit(results.every(r => r.ok) ? 0 : 1)

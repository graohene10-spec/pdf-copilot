// 构成主义检查共用的部分：浏览器预览（Vite 开发服务器 + 仓库里的浏览器 mock）、一次性浏览器配置、样例数据、
// 逐元素 computed style 快照与对照、截图逐像素对照。
// 规矩：所有非本机请求一律 abort；不调用任何 AI 模型；端口用 15xx。
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { samplePdf } from '../../../tests/fixtures/pdf.mjs'
import { NOTES, CONVERSATION } from './fixtures/live-data.mjs'
import { longNotes } from './fixtures/make-long-notes.mjs'

export const ROOT = resolve(import.meta.dirname, '../..')
export const ARTIFACTS = join(ROOT, 'artifacts', 'constructivist')
export const sleep = ms => new Promise(r => setTimeout(r, ms))

// 工作树里没有 public/vendor（npm run build 时才从 pdfjs-dist 拷过去）：开发服务器直接从 node_modules/pdfjs-dist 供解码器等目录。
const vendor = { name: 'pdfjs-vendor', configureServer(s) {
  s.middlewares.use('/vendor/pdfjs/', (req, res, next) => {
    const rel = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, 'node_modules/pdfjs-dist', rel)
    if (!existsSync(file) || !/^(cmaps|standard_fonts|wasm|iccs)$/.test(rel.split('/')[1])) return next()
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'); res.end(readFileSync(file))
  })
} }

export async function startVite(port) {
  // configLoader: 'native'：默认的加载方式会往 node_modules/.vite-temp 写临时文件，工作区里那是指向主检出的链接。
  const server = await createServer({ root: ROOT, configLoader: 'native', cacheDir: join(ARTIFACTS, `vite-${port}`), logLevel: 'error', plugins: [vendor],
    optimizeDeps: { entries: ['index.html'] },
    server: { host: '127.0.0.1', port, strictPort: true, watch: null, fs: { strict: false } } })
  await server.listen()
  return { server, origin: `http://127.0.0.1:${port}` }
}

const CHROME = join(process.env.LOCALAPPDATA || '', 'ms-playwright', 'chromium-1228', 'chrome-win64', 'chrome.exe')
export const GPU_ARGS = ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist']
/** Chromium 1228（现场版的检查和背景主程的显存测量都用它）；没有就用 Edge。 */
export const launch = (args = []) => chromium.launch(existsSync(CHROME) ? { headless: true, executablePath: CHROME, args } : { headless: true, channel: 'msedge', args })

/** 一次性的浏览器配置里开一页：只放行 allowed 里的源，其余一律 abort。 */
export async function newPage(browser, { origin, allowed = [origin], width = 1440, height = 900, scale = 1, colorScheme = 'light', reducedMotion = 'no-preference', forcedColors = 'none' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme, reducedMotion, forcedColors })
  const page = await context.newPage(); page.setDefaultTimeout(30000)
  const errors = [], blocked = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('console', m => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`) })
  await page.route(/^(https?|wss?):\/\//, route => { const url = route.request().url(); if (allowed.some(o => url.startsWith(o))) return route.continue(); blocked.push(url); return route.abort() })
  return { context, page, errors, blocked }
}

/** 测试书：合成的，不用主人的 PDF。先看 artifacts 里有没有，没有就用 fixtures 里的生成器现做。 */
export function book(name) {
  const dir = join(ARTIFACTS, 'books'); mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  if (existsSync(file)) return file
  if (name === 'long-notes.md') { writeFileSync(file, longNotes()); return file }
  const scratch = process.env.CX_BOOKS && join(process.env.CX_BOOKS, name)
  if (scratch && existsSync(scratch)) return scratch
  const gen = { 'refbook.pdf': ['make-books.mjs', '600'], 'dense800.pdf': ['make-dense.mjs', '800'], 'mixed-sizes.pdf': ['make-mixed-pdf.mjs'] }[name]
  if (!gen) throw new Error(`不认识的测试书 ${name}`)
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'fixtures', gen[0]), ROOT, dir, ...gen.slice(1)], { stdio: 'inherit' })
  if (run.status || !existsSync(file)) throw new Error(`生成 ${name} 失败`)
  return file
}

export const settled = page => page.waitForFunction(() => !document.documentElement.dataset.themeTransition && !document.documentElement.dataset.viewSwitch && !document.querySelector('.view-enter-active,.view-leave-active,.pane-enter-active,.pane-leave-active,.sidebar-enter-active,.sidebar-leave-active,.settings-pop-enter-active,.settings-pop-leave-active,.dialog-enter-active'), null, { timeout: 8000 }).catch(() => {})

/** 样例数据：和现场版 seed() 一样的三本 PDF、三份笔记、一段对话、三张卡片的进度。
 *  loops：构成主义的背景在哪几个画面之间轮换。默认只放「机器造机器」，画面是定的，老的检查（量机器的画布、显存、对比度）才量得准；
 *  要看轮换本身的检查（cx-loops-ui-check.mjs）自己另设。 */
export async function seed(page, { style = 'warm', theme = 'light', manifold = true, reader = false, extra = [], greeting = null, orderByName = false, order = null, loops = ['machine'] } = {}) {
  await page.locator('.app-shell').waitFor()
  const files = [
    { name: 'refbook.pdf', type: 'application/pdf', b64: readFileSync(book('refbook.pdf')).toString('base64'), lastModified: 1 },
    { name: '论文精读：Attention Is All You Need.pdf', type: 'application/pdf', b64: Buffer.from(samplePdf(3)).toString('base64'), lastModified: 1 },
    { name: '概率论讲义 · 第二版.pdf', type: 'application/pdf', b64: Buffer.from(samplePdf(6)).toString('base64'), lastModified: 1 },
    ...Object.entries(NOTES).map(([name, text]) => ({ name, type: 'text/markdown', b64: Buffer.from(text).toString('base64'), lastModified: 2 })),
    ...extra.map(({ name, type, data }) => ({ name, type, b64: Buffer.from(data).toString('base64'), lastModified: 3 })),
  ]
  // order：要的卡片顺序（最近加入的排前面）。按它倒着一份一份加，卡片就排成这个顺序。
  if (order) { const rank = name => { const i = order.indexOf(name); return i < 0 ? -1 : i }; files.sort((a, b) => rank(b.name) - rank(a.name)) }
  await page.evaluate(async ({ files, conversation, style, theme, manifold, reader, greeting, orderByName, loops }) => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const { useSettings } = await import('/src/settings/index.ts')
    const s = useSettings(); await s.load()
    const value = JSON.parse(JSON.stringify(s.preferences.value))
    Object.assign(value.appearance, { style, theme, libraryView: 'grid' }); value.appearance.manifold.show = manifold; value.appearance.manifold.reader = reader; if (loops) value.appearance.manifold.loops = loops
    if (greeting) value.assistant.greeting = { style: 'custom', custom: greeting } // 对照用：问候语固定，不随机
    await s.save(value)
    const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    // 一份一份加，加入时间各不相同，卡片顺序每次都一样
    for (const f of files) { await importDroppedDocuments([new File([bytes(f.b64)], f.name, { type: f.type, lastModified: f.lastModified })]); await new Promise(r => setTimeout(r, 20)) }
    const docs = await library.list(), byName = name => docs.find(d => d.name === name)
    const ref = byName('refbook.pdf')
    if (ref) await library.setSetting('ai.conversations.v1.' + ref.id, new Function('return ' + conversation)()(ref.id))
    for (const [name, progress] of [['概率论讲义 · 第二版.pdf', .62], ['线性代数复习提纲.md', .25], ['论文精读：Attention Is All You Need.pdf', 1]]) { const doc = byName(name); if (doc) await library.update(doc.id, { progress }) }
    // 对照用：卡片按文件名排定（时钟停住时加入时间都一样，按最近排的顺序就不定了）
    if (orderByName) await library.setSetting('library.order.v1', JSON.stringify([...docs].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map(d => d.id)))
  }, { files, conversation: CONVERSATION.toString(), style, theme, manifold, reader, greeting, orderByName, loops })
  await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(1200); await settled(page)
}

/** 改外观（直接写设置，同现场版 live-lib 的做法）。 */
export async function setAppearance(page, patch) {
  await page.evaluate(async patch => {
    const { useSettings } = await import('/src/settings/index.ts'); const s = useSettings()
    const value = JSON.parse(JSON.stringify(s.preferences.value))
    const { manifold, ...rest } = patch
    Object.assign(value.appearance, rest); if (manifold) Object.assign(value.appearance.manifold, manifold)
    await s.save(value)
  }, patch)
  await sleep(600); await settled(page)
}

export async function toLibrary(page) {
  for (let i = 0; i < 5 && !(await page.locator('.document-card').count()); i++) {
    const back = page.getByRole('button', { name: '返回文档库' })
    if (await back.count()) await back.first().click().catch(() => {})
    else await page.locator('.tab-library').first().click().catch(() => {})
    await sleep(700)
  }
  await page.locator('.document-card').first().waitFor()
  await settled(page); await sleep(600)
}

export async function openDoc(page, name, { outline = true, assistant = true } = {}) {
  await toLibrary(page)
  await page.getByRole('button', { name: `打开 ${name}`, exact: true }).click()
  if (name.endsWith('.pdf')) await page.locator('.page-ready').first().waitFor({ timeout: 60000 })
  else await page.locator('.markdown-paper').first().waitFor()
  await sleep(800)
  const button = page.locator('.reader-tools button', { hasText: '目录' }).first()
  if (outline && await button.count() && !(await page.locator('.document-outline').count())) await button.click()
  if (assistant && !(await page.locator('.ai-pane').count())) await page.getByRole('button', { name: '阅读助手', exact: true }).first().click()
  if (assistant) await page.locator('.ai-pane').waitFor()
  await sleep(1500); await settled(page)
}

export async function openSettings(page, tab) {
  await page.getByRole('button', { name: '打开设置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '设置', exact: true }); await dialog.waitFor()
  if (tab) await dialog.getByRole('button', { name: tab, exact: true }).click()
  await sleep(700); await settled(page)
  return dialog
}
export async function closeSettings(page, save = false) {
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  await dialog.locator(save ? '.settings-save' : '.settings-footer button:not(.settings-save):not(.text-action)').first().click()
  const discard = dialog.getByRole('button', { name: '放弃', exact: true })
  if (!save && await discard.count()) await discard.click()
  await dialog.waitFor({ state: 'detached' }); await sleep(600); await settled(page)
}

export const PROPS = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRadius', 'boxShadow',
  'fontFamily', 'fontSize', 'fontWeight', 'fontStretch', 'letterSpacing', 'lineHeight', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'marginLeft', 'marginTop', 'display', 'position', 'gridTemplateColumns', 'outlineColor', 'backdropFilter', 'clipPath', 'borderImageSource', 'zIndex', 'isolation', 'textTransform']
/** 逐元素 computed style：键是 DOM 路径（标签 + class + 在兄弟里的序号），值是 PROPS 和两个伪元素。 */
export const snapshot = (page, { skip = '' } = {}) => page.evaluate(({ PROPS, skip }) => {
  // 键里不算：过渡中的 class、构成主义脚本挂的 cx-* class；序号也不数背景层和构成主义的滑块（两边有无不同时，兄弟的序号不乱）
  const transient = c => /-(enter|leave)(-active|-from|-to)?$|^(on-screen|focus-visible|hover)$|^cx-/.test(c)
  const FOREIGN = '.cx-tabslider, .cx-outslider, #cx-strength, #cx-bg, .orb-host, .dl-host, .mch-host, .manifold-doodle, .machine-background'
  const SKIP = '.textLayer, canvas, svg, .mch-host, .manifold-doodle, .machine-background, .annotationLayer, .page-canvas, .ink-layer, .cx-burst, .glass-tooltip' + (skip ? ', ' + skip : '')
  const key = el => { const parts = []; for (let e = el; e && e !== document.body; e = e.parentElement) { const i = e.parentElement ? [...e.parentElement.children].filter(s => s === e || !s.matches(FOREIGN)).indexOf(e) : 0; const label = e.getAttribute('aria-label'); parts.push(`${e.tagName.toLowerCase()}${[...e.classList].filter(c => !transient(c)).sort().map(c => '.' + c).join('')}${label ? `[${label}]` : ''}:${label ? '' : i}`) } return parts.reverse().join('>') }
  const out = {}
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest(SKIP)) continue
    const cs = getComputedStyle(el)
    if (cs.display === 'none' && el.parentElement && getComputedStyle(el.parentElement).display === 'none') continue
    const v = {}
    for (const p of PROPS) v[p] = cs[p]
    for (const pseudo of ['::before', '::after']) { const s = getComputedStyle(el, pseudo); if (s.content && s.content !== 'none' && s.content !== 'normal') v[pseudo] = [s.content, s.backgroundColor, s.backgroundImage, s.display, s.borderTopColor, s.width, s.height].join(' | ') }
    out[key(el)] = v
  }
  return out
}, { PROPS, skip })

/** 两份快照的差别：{ changed: [{ key, props: { p: [a, b] } }], onlyA, onlyB } */
export function compare(a, b, { ignoreProps = [] } = {}) {
  const changed = [], onlyA = [], onlyB = []
  for (const k of Object.keys(a)) {
    if (!(k in b)) { onlyA.push(k); continue }
    const props = {}
    for (const p of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if (!ignoreProps.includes(p) && a[k][p] !== b[k][p]) props[p] = [a[k][p], b[k][p]]
    if (Object.keys(props).length) changed.push({ key: k, props })
  }
  for (const k of Object.keys(b)) if (!(k in a)) onlyB.push(k)
  return { changed, onlyA, onlyB }
}

/** 两张同尺寸截图逐像素比：差别的像素数和外框（在一张空白页里用 canvas 解码）。 */
export async function diffPng(browser, a, b, tolerance = 0) {
  const context = await browser.newContext(); const page = await context.newPage()
  await page.route(/^(https?|wss?):\/\//, r => r.abort())
  const result = await page.evaluate(async ({ a, b, tolerance }) => {
    const load = async s => { const img = new Image(); img.src = 'data:image/png;base64,' + s; await img.decode(); const c = new OffscreenCanvas(img.width, img.height); const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, img.width, img.height) }
    const A = await load(a), B = await load(b)
    if (A.width !== B.width || A.height !== B.height) return { sizeMismatch: [A.width, A.height, B.width, B.height] }
    let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1
    for (let i = 0; i < A.data.length; i += 4) {
      const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]))
      if (d > tolerance) { n++; const p = i / 4, x = p % A.width, y = (p - x) / A.width; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    }
    return { pixels: n, box: n ? [x0, y0, x1, y1] : null, total: A.width * A.height }
  }, { a: a.toString('base64'), b: b.toString('base64'), tolerance })
  await context.close()
  return result
}

/** PDF 缩放：双击缩放比例、填数字（只动看得见的那个阅读器）。 */
export async function setZoom(page, percent) {
  await page.locator('.reader-zoom .zoom-fit:visible').first().dblclick(); await sleep(300)
  const field = page.locator('.reader-zoom .zoom-edit input:visible').first(); await field.fill(String(Math.round(percent))); await field.press('Enter')
  await sleep(1500)
}
/** 缩到页约占阅读区一半宽（页外有地方放印张的版面），返回用的比例。 */
export async function zoomToHalf(page) {
  const [w, v, z] = await page.evaluate(() => {
    const vp = [...document.querySelectorAll('.pdf-viewport')].find(e => e.offsetParent), slot = vp.querySelector('.page-slot')
    return [slot.getBoundingClientRect().width, vp.getBoundingClientRect().width, parseFloat([...document.querySelectorAll('.reader-zoom .zoom-fit')].find(e => e.offsetParent).textContent)]
  })
  const percent = Math.max(25, Math.floor(z * v * .48 / w))
  await setZoom(page, percent)
  return percent
}

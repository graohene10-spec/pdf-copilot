// 构建产物对开发服务器：同一套操作，逐元素比 computed style。构成主义的样式表在构建产物里和按需加载的组件样式排在一起，
// 层叠顺序可能和开发服务器不同（计划 1.1 的风险）；这里用构建好的产物（vite preview）真跑一遍来兜住。
// 构建产物里没有 /src/ 可导入：设置只走界面，文档只用浏览器预览自带的两份样例。
//   node scripts/constructivist/build-compare.mjs <distDir> <outDir>
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { preview } from 'vite'
import { ROOT, startVite, launch, newPage, sleep, settled, toLibrary, openDoc, openSettings, closeSettings, snapshot, compare } from './lib.mjs'

const [distArg, outArg] = process.argv.slice(2)
const DIST = resolve(distArg), OUT = resolve(outArg); mkdirSync(OUT, { recursive: true })
const vendor = { name: 'pdfjs-vendor-preview', configurePreviewServer(s) {
  s.middlewares.use('/vendor/pdfjs/', (req, res, next) => {
    const rel = decodeURIComponent(req.url.split('?')[0]), file = join(ROOT, 'node_modules/pdfjs-dist', rel)
    if (!existsSync(file) || !/^(cmaps|standard_fonts|wasm|iccs)$/.test(rel.split('/')[1])) return next()
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream'); res.end(readFileSync(file))
  })
} }
const built = await preview({ root: ROOT, logLevel: 'error', plugins: [vendor], build: { outDir: DIST }, preview: { host: '127.0.0.1', port: 1591, strictPort: true } })
const builtOrigin = 'http://127.0.0.1:1591'
const { server, origin: devOrigin } = await startVite(1592)
const browser = await launch()
// 资源地址：构建产物带哈希（/assets/x-AbC123.svg），开发服务器是 /src/… —— 只比文件名
const normalize = snap => JSON.parse(JSON.stringify(snap).replace(/url\(\\"(?:https?:\/\/127\.0\.0\.1:\d+)?\/[^"\\]*?([\w.-]+?)(?:-[\w-]{8})?\.(svg|png|woff2?|ttf)(?:\?[^"\\]*)?\\"\)/g, 'url($1.$2)'))
const SKIP = '.clock-chip, .ai-welcome-lead'

async function run(origin, theme) {
  const s = await newPage(browser, { origin, width: 1440, height: 900, colorScheme: theme })
  const { page } = s
  await page.addInitScript(() => { try { localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
  await page.goto(origin); await page.locator('.app-shell').waitFor(); await sleep(1500)
  const dialog = await openSettings(page, '外观')
  await dialog.getByRole('radiogroup', { name: '界面风格' }).getByRole('radio', { name: '构成主义风格', exact: true }).click(); await sleep(600)
  await dialog.getByLabel('主题', { exact: true }).selectOption(theme); await sleep(400)
  await dialog.getByLabel('背景动画', { exact: true }).uncheck(); await sleep(300) // 背景每帧都在变，比样式时关掉
  await closeSettings(page, true)
  await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(1500)
  const shots = {}
  const take = async name => { await page.mouse.move(720, 898); await sleep(500); shots[name] = await snapshot(page, { skip: SKIP }); await page.screenshot({ path: join(OUT, `${theme}-${name}-${origin.endsWith('1591') ? 'build' : 'dev'}.png`) }) }
  await toLibrary(page); await take('library')
  await openDoc(page, '阅读工作台指南.md'); await take('markdown')
  await openDoc(page, 'PDF 阅读示例.pdf'); await take('pdf')
  await toLibrary(page); await openSettings(page, '外观'); await take('settings'); await closeSettings(page)
  const root = await page.evaluate(() => ({ style: document.documentElement.dataset.style, cx: document.documentElement.dataset.cx }))
  await s.context.close()
  return { shots, root, errors: s.errors, blocked: s.blocked.length }
}

const report = { screens: [] }
try {
  for (const theme of ['light', 'dark']) {
    const [dev, build] = [await run(devOrigin, theme), await run(builtOrigin, theme)]
    report[theme] = { dev: { root: dev.root, errors: dev.errors, blocked: dev.blocked }, build: { root: build.root, errors: build.errors, blocked: build.blocked } }
    for (const name of Object.keys(dev.shots)) {
      const d = compare(normalize(dev.shots[name]), normalize(build.shots[name]))
      // 两份样例在同一毫秒加入，卡片先后不定：封面构图按卡片序号轮换，可能对调
      const sampleTie = c => /\[打开 (阅读工作台指南\.md|PDF 阅读示例\.pdf)\].*cover-lines/.test(c.key)
      const changed = d.changed.filter(c => !sampleTie(c))
      report.screens.push({ name: `${theme}-${name}`, elements: [Object.keys(dev.shots[name]).length, Object.keys(build.shots[name]).length], changed: changed.length, sampleTie: d.changed.length - changed.length, onlyDev: d.onlyA, onlyBuild: d.onlyB, sample: changed.slice(0, 10) })
      console.log(`${theme}-${name}: ${Object.keys(build.shots[name]).length} 个元素；差别 ${changed.length}（样例顺序 ${d.changed.length - changed.length}），只在开发 ${d.onlyA.length}，只在构建 ${d.onlyB.length}`)
    }
  }
} finally { writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1)); await browser.close(); await server.close(); await new Promise(r => built.httpServer.close(r)) }

// 正式版对现场版：同样的样例、同样的画面，逐元素比 computed style（兜住样式表层叠顺序的问题），另存两边截图。
// 现场版（127.0.0.1:1949）只读：只发 GET，不改它的服务器；它自己在一次性的浏览器配置里导入样例。
//   node scripts/constructivist/live-compare.mjs <outDir> [--port 1541] [--themes light,dark] [--screens a,b] [--manual]
//   --manual：正式版还没接设置时用——风格设成暖色极简，再像原型的 cx-head.js 那样手动挂 data-cx（只验 CSS 合成）。
// 期望的差别（主人批过的改动、原型专用件）见 EXPECTED；其余每一处都列出来。
import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { startVite, launch, newPage, seed, openDoc, toLibrary, openSettings, closeSettings, snapshot, compare, sleep, settled } from './lib.mjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback }
const OUT = resolve(args[0]); mkdirSync(OUT, { recursive: true })
const LIVE = process.env.LIVE || 'http://127.0.0.1:1949'
const PORT = Number(opt('--port', 1541)), MANUAL = args.includes('--manual')
const THEMES = opt('--themes', 'light,dark').split(','), SCREENS = opt('--screens', 'library,menu,markdown,pdf,translate,clock,settings,manager').split(',')

// 现场版独有、正式版有意不同的地方（键或属性按正则匹配；命中的差别单列，不算失败）
export const EXPECTED = [
  { why: '原型的风格卡是复制「暖色极简」卡偷换的；正式版是真的第 5 张卡、5 列一排（第 9 题）', key: /\.style-grid|\.style-card|\.style-art|style-name/ },
  { why: '设置里背景动画几行：正式版显示「背景动画」「阅读时也显示」、不显示画面列表（第 2 题）；现场版三样都显示', key: /setting-check|scene-|\.scene-list/ },
  { why: '12fef14 比现场版的底子（99275f9）多了悬停预览小卡片', key: /page-peek|PagePeek/ },
  { why: '长笔记补节号（第 5 题）：节号改按渲染时写的节序号取，只是写法不同（counter → attr），显示的数字和宽度一样', key: />h2(\[[^\]]*\])?:\d+$/,
    when: props => Object.keys(props).every(p => p === '::before') && props['::before'][0].replace(/^[^|]*\|/, '') === props['::before'][1].replace(/^[^|]*\|/, '') },
  { why: '浏览器预览自带的两份样例（阅读工作台指南、PDF 阅读示例）在同一毫秒加入，现场版里两张卡的先后不定，封面构图按卡片序号轮换就对调了', key: /\[打开 (阅读工作台指南\.md|PDF 阅读示例\.pdf)\].*cover-lines/ },
]
const SKIP = '#cx-strength, #cx-bg, .orb-host, .dl-host, .mch-host, .clock-chip'

// 印张的图：现场版是 /cx/typo/<名>.svg，正式版被 Vite 内联成 data URI。两边都换成「svg:<内容的哈希>」再比。
const typoDir = resolve(import.meta.dirname, '../../src/assets/typo')
// Vite 内联时会压空白、把双引号换成单引号：两边都先这样规整再算哈希
const hash = text => createHash('sha1').update(text.replace(/\s+/g, '').replaceAll('"', "'")).digest('hex').slice(0, 10)
const typoByName = new Map(readdirSync(typoDir).map(n => [n, hash(readFileSync(join(typoDir, n), 'utf8'))]))
const svgOf = url => {
  const named = /\/cx\/typo\/([\w-]+\.svg)/.exec(url); if (named) return `svg:${typoByName.get(named[1]) || named[1]}`
  const data = /^data:image\/svg\+xml,(.*)$/s.exec(url); if (data) { try { return `svg:${hash(decodeURIComponent(data[1]))}` } catch { return url } }
  return url
}
const normalizeValue = v => typeof v === 'string' ? v.replace(/url\("([^"]*)"\)/g, (_, u) => `url(${svgOf(u)})`) : v
function normalize(snap) { const out = {}; for (const [k, props] of Object.entries(snap)) { if (/(^|>)script:/.test(k)) continue; out[k] = Object.fromEntries(Object.entries(props).map(([p, v]) => [p, normalizeValue(v)])) } return out }

const shotHide = page => page.addStyleTag({ content: '#cx-strength,#cx-bg{display:none!important}' }).catch(() => {})
async function livePage(browser, theme) {
  const p = await newPage(browser, { origin: LIVE, width: 1440, height: 900, colorScheme: theme })
  await p.page.addInitScript(() => { try { localStorage.setItem('cx.live.bg', 'machine') } catch {} })
  await p.page.goto(LIVE)
  await p.page.waitForFunction(() => localStorage.getItem('cx.live.seed.v1') === '1' && document.querySelector('.app-shell'), null, { timeout: 120000 })
  await p.page.waitForLoadState('load'); await p.page.locator('.app-shell').waitFor(); await sleep(1500)
  await p.page.evaluate(async theme => {
    const cx = await new Promise(r => { const t = () => window.__cx ? r(window.__cx) : requestAnimationFrame(t); t() })
    const { preferences, save, load } = cx.useSettings(); await load()
    const value = JSON.parse(JSON.stringify(preferences.value)); value.appearance.theme = theme; value.appearance.manifold.show = true; value.appearance.manifold.reader = false
    value.assistant.greeting = { style: 'custom', custom: '你好' } // 两边问候语一样，不随机
    await save(value)
  }, theme)
  await sleep(800); await settled(p.page)
  return p
}
async function prodPage(browser, origin, theme, liveOrder) {
  const p = await newPage(browser, { origin, width: 1440, height: 900, colorScheme: theme })
  if (MANUAL) await p.page.addInitScript(() => {
    // 初始化脚本跑的时候 <html> 可能还没建好：等它
    const start = () => {
      const root = document.documentElement; if (!root || root.__cxManual) return; root.__cxManual = true
      const sync = () => { if (root.dataset.style === 'warm') root.dataset.cx = 'constructivist'; else delete root.dataset.cx }
      new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['data-style'] }); sync()
    }
    if (document.documentElement) start(); else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); start() } }).observe(document, { childList: true })
  })
  // 现场版的 cx-head.js 首次运行时藏掉教程（原型专用）：正式版这边同样先藏掉，两边画面一样
  await p.page.addInitScript(() => { try { localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
  await p.page.goto(origin)
  await seed(p.page, { style: MANUAL ? 'warm' : 'constructivist', theme, manifold: true, order: liveOrder, greeting: '你好' })
  return p
}

async function both(fn, live, prod) { await Promise.all([fn(live.page, 'live'), fn(prod.page, 'prod')]) }
const STEPS = {
  library: async page => { await toLibrary(page) },
  menu: async page => { await toLibrary(page); await page.locator('.document-card').first().click({ button: 'right' }); await page.locator('.context-menu').waitFor(); await sleep(500) },
  markdown: async page => { await page.keyboard.press('Escape').catch(() => {}); await openDoc(page, '构成与网格：一份版式笔记.md') },
  pdf: async page => { await openDoc(page, 'refbook.pdf') },
  translate: async page => { await openDoc(page, 'refbook.pdf'); await page.getByRole('button', { name: '翻译', exact: true }).click(); await sleep(1200); await settled(page) },
  clock: async page => { if (await page.locator('.translate-pane, .translate-toggle.active').count()) await page.getByRole('button', { name: '翻译', exact: true }).click().catch(() => {}); await page.getByRole('button', { name: '计时与闹钟' }).click(); await sleep(900) },
  settings: async page => { await page.keyboard.press('Escape').catch(() => {}); await sleep(300); await toLibrary(page); await openSettings(page, '外观') },
  manager: async page => {
    const dialog = page.getByRole('dialog', { name: '设置', exact: true })
    if (!(await dialog.count())) await openSettings(page)
    await dialog.getByRole('button', { name: '记忆', exact: true }).click(); await sleep(600)
    await page.locator('.mem-head button', { hasText: '管理对话' }).click(); await page.locator('.cm-page').waitFor(); await sleep(1500)
  },
}

const report = { manual: MANUAL, live: LIVE, screens: [] }
const { server, origin } = await startVite(PORT)
const browser = await launch()
try {
  for (const theme of THEMES) {
    const live = await livePage(browser, theme)
    await toLibrary(live.page)
    const liveOrder = await live.page.$$eval('.document-card', cards => cards.map(c => c.getAttribute('aria-label').replace(/^打开 /, '')))
    const prod = await prodPage(browser, origin, theme, liveOrder)
    await shotHide(live.page)
    for (const screen of SCREENS) {
      await both(async page => { await STEPS[screen](page); await page.mouse.move(720, 898); await sleep(500) }, live, prod)
      const [a, b] = await Promise.all([snapshot(live.page, { skip: SKIP }), snapshot(prod.page, { skip: SKIP })])
      const name = `${theme}-${screen}`
      await live.page.screenshot({ path: join(OUT, `${name}-live.png`), animations: 'disabled', caret: 'hide' })
      await prod.page.screenshot({ path: join(OUT, `${name}-prod.png`), animations: 'disabled', caret: 'hide' })
      const d = compare(normalize(a), normalize(b))
      const expected = [], unexpected = []
      for (const c of d.changed) { const hit = EXPECTED.find(e => e.key.test(c.key) && (!e.screens || e.screens.includes(screen)) && (!e.when || e.when(c.props))); (hit ? expected : unexpected).push({ key: c.key, props: c.props, why: hit?.why }) }
      const onlyLive = d.onlyA.filter(k => !EXPECTED.some(e => e.key.test(k))), onlyProd = d.onlyB.filter(k => !EXPECTED.some(e => e.key.test(k)))
      report.screens.push({ name, elements: [Object.keys(a).length, Object.keys(b).length], unexpected, expected: expected.length, expectedWhy: [...new Set(expected.map(e => e.why))], onlyLive, onlyProd })
      console.log(`${name}: ${Object.keys(a).length}/${Object.keys(b).length} 个元素；意外差别 ${unexpected.length}，期望差别 ${expected.length}，只在现场版 ${onlyLive.length}，只在正式版 ${onlyProd.length}`)
      writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1))
    }
    report.errors = { ...(report.errors || {}), [theme]: { live: live.errors, prod: prod.errors, blockedLive: live.blocked.length, blockedProd: prod.blocked.length } }
    await live.context.close(); await prod.context.close()
  }
} finally { writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1)); await browser.close(); await server.close() }

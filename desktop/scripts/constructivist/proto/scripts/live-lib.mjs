// 现场版检查脚本共用的部分：在一个干净的浏览器上下文里（没有 init script、没有路由）打开现场页，
// 等它第一次自己导入样例、刷新，再回到文档库。
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { existsSync, realpathSync } from 'node:fs'

export const HERE = resolve(import.meta.dirname, '..')
export const ORIGIN = process.env.LIVE || 'http://127.0.0.1:1949'
const modules = realpathSync(process.env.KAIZHI_DESKTOP ? process.env.KAIZHI_DESKTOP + '/node_modules' : '<kaizhi>/desktop/node_modules') // 拷进仓库时把本机路径换成了占位
export const { chromium } = await import(pathToFileURL(join(modules, 'playwright/index.mjs')).href)

export async function launch() {
  const exe = join(process.env.LOCALAPPDATA, 'ms-playwright/chromium-1228/chrome-win64/chrome.exe')
  return chromium.launch(existsSync(exe) ? { headless: true, executablePath: exe } : { headless: true, channel: 'msedge' })
}

export const settled = page => page.waitForFunction(() => !document.documentElement.dataset.themeTransition && !document.documentElement.dataset.viewSwitch && !document.querySelector('.view-enter-active,.view-leave-active,.pane-enter-active,.pane-leave-active,.sidebar-enter-active,.sidebar-leave-active,.settings-pop-enter-active,.settings-pop-leave-active,.dialog-enter-active'), null, { timeout: 8000 }).catch(() => {})

// 打开并等样例导入完（第一次会自己刷新一次）。
export async function openLive(browser, { theme = 'light', width = 1440, height = 900, scale = 1, reducedMotion = 'no-preference', manifold = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme, reducedMotion })
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(ORIGIN)
  await page.waitForFunction(() => localStorage.getItem('cx.live.seed.v1') === '1' && document.querySelector('.app-shell'), null, { timeout: 90000 })
  await page.waitForLoadState('load')
  await page.locator('.app-shell').waitFor()
  await page.waitForTimeout(800)
  // 主题、背景动画按参数设好（用现场页挂出来的 __cx）
  await page.evaluate(async ({ theme, manifold }) => {
    const cx = await new Promise(r => { const t = () => window.__cx ? r(window.__cx) : requestAnimationFrame(t); t() })
    const { preferences, save, load } = cx.useSettings(); await load()
    const value = JSON.parse(JSON.stringify(preferences.value))
    value.appearance.theme = theme; value.appearance.manifold.show = manifold
    await save(value)
  }, { theme, manifold })
  await page.waitForTimeout(600)
  return { context, page, errors }
}

export async function toLibrary(page) {
  for (let i = 0; i < 5 && !(await page.locator('.document-card').count()); i++) {
    const back = page.getByRole('button', { name: '返回文档库' })
    if (await back.count()) await back.first().click().catch(() => {})
    else await page.locator('.tab-library').first().click().catch(() => {})
    await page.waitForTimeout(700)
  }
  await page.locator('.document-card').first().waitFor()
  await settled(page)
  await page.waitForTimeout(600)
}

export async function openPdf(page) {
  await toLibrary(page)
  await page.getByRole('button', { name: '打开 refbook.pdf', exact: true }).click()
  await page.locator('.page-ready').first().waitFor({ timeout: 60000 })
  await page.waitForTimeout(800)
  const outline = page.locator('.reader-tools button', { hasText: '目录' }).first()
  if (await outline.count() && !(await page.locator('.document-outline').count())) await outline.click()
  if (!(await page.locator('.ai-pane').count())) await page.getByRole('button', { name: '阅读助手', exact: true }).first().click()
  await page.locator('.ai-pane').waitFor()
  await page.waitForTimeout(1500)
  await settled(page)
}

export async function openMarkdown(page) {
  await toLibrary(page)
  await page.getByRole('button', { name: '打开 构成与网格：一份版式笔记.md', exact: true }).click()
  await page.locator('.markdown-paper').first().waitFor()
  await page.waitForTimeout(1200)
  await settled(page)
}

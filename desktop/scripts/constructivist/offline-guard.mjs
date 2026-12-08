// 预加载：让任何检查脚本里的 Playwright 浏览器只能访问本机。node --import ./scripts/constructivist/offline-guard.mjs scripts/xxx-check.mjs
// 有的老检查没有自己拦外网请求（比如应用在浏览器预览里也会去查更新）：这里在每个浏览器上下文上统一 abort 非本机请求，
// 退出时把拦下的个数写到 stderr（CX_GUARD_LOG 指定文件时也写进去）。
import { chromium } from 'playwright'
import { appendFileSync } from 'node:fs'

const local = url => /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//.test(url) || !/^(https?|wss?):/.test(url)
let blocked = 0
const seen = new Set()
async function guard(context) {
  await context.route(/^(https?|wss?):\/\//, route => { const url = route.request().url(); if (local(url)) return route.fallback(); blocked++; seen.add(new URL(url).host); return route.abort() })
  return context
}
function wrapBrowser(browser) {
  const newContext = browser.newContext.bind(browser)
  browser.newContext = async (...args) => guard(await newContext(...args))
  browser.newPage = async (...args) => { const context = await browser.newContext(...args); const page = await context.newPage(); page.close = (close => async (...a) => { await close(...a); await context.close() })(page.close.bind(page)); return page }
  return browser
}
const launch = chromium.launch.bind(chromium)
chromium.launch = async (...args) => wrapBrowser(await launch(...args))
const persistent = chromium.launchPersistentContext.bind(chromium)
chromium.launchPersistentContext = async (...args) => guard(await persistent(...args))
const connect = chromium.connectOverCDP.bind(chromium)
chromium.connectOverCDP = async () => { throw new Error('offline-guard：不连接已有浏览器 / 应用（只跑浏览器预览）') }
void connect
process.on('exit', () => {
  const line = `[offline-guard] blocked ${blocked} non-local request(s)${seen.size ? ': ' + [...seen].join(', ') : ''}`
  process.stderr.write(line + '\n')
  if (process.env.CX_GUARD_LOG) try { appendFileSync(process.env.CX_GUARD_LOG, line + '\n') } catch {}
})

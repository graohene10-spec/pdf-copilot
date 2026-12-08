// 第七轮：文档库背景循环在真实使用路径下挂没挂上。输出 shots/r7/。
// node scripts/live-bg.mjs <orbit|diagonal|machine> <light|dark> <fresh|show-off> <文件名>
//   fresh    ：全新浏览器配置，不用脚本改任何设置。在设置 → 外观里先点「铅笔草稿」保存，再点回「构成主义」保存，回到文档库截图。
//   show-off ：模拟以前几轮留下的设置——「背景动画」关着（manifold.show=false），然后重新载入。
//   主题：dark 时在设置里点「深色」（同样走界面）。背景：不是默认的两心相转时，点左下「背景」开关（会重新载入）。
// 接着查：打开一本文档 → 循环摘掉；「阅读时也显示」开 → 挂上、关 → 摘掉；回到文档库 → 又挂上；打开「管理对话」→ 暂停，关掉 → 接着走。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, toLibrary, settled, ORIGIN, HERE } from './live-lib.mjs'

const [bg = 'orbit', theme = 'light', mode = 'fresh', name = `bg-${bg}-${theme}-${mode}`] = process.argv.slice(2)
const OUT = join(HERE, 'shots', 'r7'); mkdirSync(OUT, { recursive: true })
const browser = await launch()
const context = await browser.newContext({ viewport: { width: 2560, height: 1300 }, colorScheme: 'light' })
const page = await context.newPage(); page.setDefaultTimeout(30000)
const errors = []; page.on('pageerror', e => errors.push(String(e)))
await page.goto(ORIGIN)
await page.waitForFunction(() => localStorage.getItem('cx.live.seed.v1') === '1' && document.querySelector('.app-shell'), null, { timeout: 90000 })
await page.waitForLoadState('load'); await page.locator('.app-shell').waitFor(); await page.waitForTimeout(1500); await settled(page)

const openAppearance = async () => {
  await page.getByRole('button', { name: '设置', exact: true }).first().click()
  await page.locator('.style-grid').waitFor(); await settled(page); await page.waitForTimeout(400)
}
const saveSettings = async () => { await page.locator('.settings-footer .settings-save').click(); await page.locator('.style-grid').waitFor({ state: 'detached' }); await settled(page); await page.waitForTimeout(800) }

if (mode === 'fresh') {
  await openAppearance(); await page.locator('.style-grid .style-sketch').click(); await page.waitForTimeout(500); await saveSettings()
  await openAppearance(); await page.locator('.style-grid .style-constructivist').click(); await page.waitForTimeout(500); await saveSettings()
} else {
  await page.evaluate(async () => {
    const { preferences, save, load } = window.__cx.useSettings(); await load()
    const value = JSON.parse(JSON.stringify(preferences.value)); value.appearance.manifold.show = false; value.appearance.manifold.reader = false
    await save(value)
  })
  await page.reload(); await page.locator('.app-shell').waitFor(); await page.waitForTimeout(1500); await settled(page)
}
if (theme === 'dark') { await openAppearance(); await page.getByLabel('主题', { exact: true }).selectOption('dark'); await page.waitForTimeout(400); await saveSettings() }
if (bg !== 'orbit') {
  await Promise.all([page.waitForEvent('load'), page.locator('#cx-bg button', { hasText: { diagonal: '斜轴透镜', machine: '机器造机器' }[bg] || bg }).click()])
  await page.locator('.app-shell').waitFor(); await page.waitForTimeout(1500); await settled(page)
}
await toLibrary(page); await page.waitForTimeout(2500)

const check = () => page.evaluate(() => {
  const shell = document.querySelector('.app-shell'), host = shell?.querySelector(':scope > .orb-host, :scope > .dl-host, :scope > .mch-host')
  const old = document.querySelector('.app-shell > .manifold-doodle:not(.preview)')
  const anims = host ? host.getAnimations({ subtree: true }) : []
  const prefs = window.__cx.useSettings().effectiveAppearance.value
  return {
    style: document.documentElement.dataset.style, cx: document.documentElement.dataset.cx, theme: document.documentElement.dataset.theme,
    manifoldShow: prefs.manifold.show, reader: prefs.manifold.reader,
    bgScript: document.querySelector('script[data-cx-bg]')?.dataset.cxBg || null,
    host: host ? host.className : null, hostFirst: !!host && shell.firstElementChild === host,
    oldBackground: old ? getComputedStyle(old).display : 'absent', shellTexture: shell ? getComputedStyle(shell, '::before').display : null,
    running: anims.filter(a => a.playState === 'running').length, paused: anims.filter(a => a.playState === 'paused').length,
    paintedHost: host ? host.getBoundingClientRect().width > 0 && getComputedStyle(host).display !== 'none' : false,
  }
})
const library = await check()
await page.evaluate(() => { for (const id of ['cx-strength', 'cx-bg']) document.getElementById(id)?.style.setProperty('display', 'none') })
await page.mouse.move(1280, 8); await page.waitForTimeout(600)
await page.screenshot({ path: join(OUT, `${name}.png`) })
await page.evaluate(() => { for (const id of ['cx-strength', 'cx-bg']) document.getElementById(id)?.style.removeProperty('display') })

// 打开文档 → 摘掉；回文档库 → 挂上
await page.getByRole('button', { name: '打开 refbook.pdf', exact: true }).click(); await page.locator('.page-ready').first().waitFor({ timeout: 60000 }); await page.waitForTimeout(1200)
const reading = await check()
// 「阅读时也显示」打开 → 阅读时也在；关掉 → 摘掉（直接改设置，界面上这一项要先开「背景动画」才能勾）
const setReader = on => page.evaluate(async on => { const { preferences, save } = window.__cx.useSettings(); const v = JSON.parse(JSON.stringify(preferences.value)); v.appearance.manifold.reader = on; await save(v) }, on)
await setReader(true); await page.waitForTimeout(800); const readerOn = await check()
await setReader(false); await page.waitForTimeout(800); const readerOff = await check()
await toLibrary(page); await page.waitForTimeout(1200)
const back = await check()
// 管理对话盖住 → 暂停；关掉 → 接着走
// （文档库里进管理对话的路：设置 → 记忆 → 管理对话）
await page.getByRole('button', { name: '设置', exact: true }).first().click(); await page.locator('.settings-tabs').waitFor(); await settled(page)
await page.locator('.settings-tabs button', { hasText: '记忆' }).click(); await page.waitForTimeout(600)
await page.locator('.mem-head button', { hasText: '管理对话' }).click(); await page.locator('.cm-page').waitFor(); await page.waitForTimeout(1500)
const covered = await check()
await page.locator('.cm-tools .cm-tool', { hasText: '返回' }).click(); await page.locator('.cm-page').waitFor({ state: 'detached' }); await page.waitForTimeout(800)
const uncovered = await check()
const result = { library, reading: { host: reading.host }, readerOn: { host: readerOn.host, running: readerOn.running }, readerOff: { host: readerOff.host }, back: { host: back.host, running: back.running }, covered: { host: covered.host, running: covered.running, paused: covered.paused }, uncovered: { running: uncovered.running, paused: uncovered.paused }, errors }
writeFileSync(join(OUT, `${name}.json`), JSON.stringify(result, null, 2))
console.log(name, JSON.stringify(result))
await context.close(); await browser.close()

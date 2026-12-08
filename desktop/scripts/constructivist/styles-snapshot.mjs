// 其他四种风格前后不变：液态玻璃 / 新液态玻璃 / 暖色极简 / 铅笔草稿 × 浅色 / 深色，在文档库、Markdown + 助手、PDF + 助手、
// 设置（外观）四个画面上，存逐元素 computed style 和截图。改动前后各跑一次，再用 --compare 对照。
//   node scripts/constructivist/styles-snapshot.mjs <outDir> [port=1531]
//   node scripts/constructivist/styles-snapshot.mjs --compare <dirA> <dirB> [report.json]
// 背景动画关着（它每帧都在变）；截图时动画停住、光标藏起、时钟遮住。
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startVite, launch, newPage, seed, openDoc, toLibrary, openSettings, closeSettings, snapshot, compare, diffPng, sleep, settled } from './lib.mjs'

const STYLES = ['glass', 'crystal', 'warm', 'sketch'], THEMES = ['light', 'dark']
const SCREENS = ['library', 'markdown', 'pdf', 'settings']

async function shoot(page, file) {
  await page.mouse.move(720, 898); await sleep(300)
  return page.screenshot({ path: file, animations: 'disabled', caret: 'hide', mask: [page.locator('.clock-chip'), page.locator('.ai-welcome')] })
}

async function capture(out, port) {
  mkdirSync(out, { recursive: true })
  const { server, origin } = await startVite(port)
  const browser = await launch()
  const summary = { blocked: 0, errors: [] }
  try {
    for (const style of STYLES) for (const theme of THEMES) {
      const { context, page, errors, blocked } = await newPage(browser, { origin, width: 1440, height: 900, colorScheme: theme })
      // 时钟停在同一刻（只停 Date，计时器照走）；不弹教程
      await page.clock.setFixedTime(new Date('2026-12-08T10:00:00'))
      await page.addInitScript(() => { try { localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
      await page.goto(origin)
      await seed(page, { style, theme, manifold: false, greeting: '你好', orderByName: true })
      const save = async screen => { const name = `${style}-${theme}-${screen}`; await page.mouse.move(720, 898); await sleep(400); writeFileSync(join(out, `${name}.json`), JSON.stringify(await snapshot(page))); await shoot(page, join(out, `${name}.png`)); console.log(name) }
      await toLibrary(page); await save('library')
      await openDoc(page, '构成与网格：一份版式笔记.md'); await save('markdown')
      await openDoc(page, 'refbook.pdf'); await save('pdf')
      await toLibrary(page); await openSettings(page, '外观'); await save('settings'); await closeSettings(page)
      summary.blocked += blocked.length; summary.errors.push(...errors.map(e => `${style}-${theme}: ${e}`))
      await context.close()
    }
  } finally { await browser.close(); await server.close() }
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1))
  console.log('blocked', summary.blocked, 'errors', summary.errors.length)
}

async function report(a, b, file) {
  const browser = await launch()
  const rows = []
  for (const style of STYLES) for (const theme of THEMES) for (const screen of SCREENS) {
    const name = `${style}-${theme}-${screen}`
    if (!existsSync(join(a, `${name}.json`)) || !existsSync(join(b, `${name}.json`))) { rows.push({ name, missing: true }); continue }
    const d = compare(JSON.parse(readFileSync(join(a, `${name}.json`), 'utf8')), JSON.parse(readFileSync(join(b, `${name}.json`), 'utf8')))
    const px = await diffPng(browser, readFileSync(join(a, `${name}.png`)), readFileSync(join(b, `${name}.png`)), 48) // 字的抗锯齿有亚像素抖动：差 48 以内不算
    rows.push({ name, changed: d.changed.length, onlyA: d.onlyA.length, onlyB: d.onlyB.length, pixels: px.pixels, box: px.box, sample: d.changed.slice(0, 8), onlyBSample: d.onlyB.slice(0, 6), onlyASample: d.onlyA.slice(0, 6) })
    console.log(name, 'changed', d.changed.length, 'onlyA', d.onlyA.length, 'onlyB', d.onlyB.length, 'pixels', px.pixels, px.box ? JSON.stringify(px.box) : '')
  }
  await browser.close()
  if (file) writeFileSync(file, JSON.stringify(rows, null, 1))
  return rows
}

const args = process.argv.slice(2)
if (args[0] === '--compare') await report(resolve(args[1]), resolve(args[2]), args[3] && resolve(args[3]))
else await capture(resolve(args[0]), Number(args[1] || 1531))

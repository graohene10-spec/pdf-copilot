// 滚动要多花多少（第六轮写的，第七轮改成比「原」和「印张」）。
// node scripts/live-scroll.mjs <pdf|md> <out.json> [reps=3] [configs=0,tx]   结果写到 shots/r7/（SHOTS 可改）
//   pdf：dense800.pdf（800 页），关掉目录和助手、缩小到页边有构图；md：240 节的长笔记。
//   每一轮在同一页面里用开关交替切换（0 = 原；tx = 印张），先回到顶部、等页面画好，
//   再在 4 倍 CPU 降速下用滚轮往下滚 6 秒（每 50ms 一格 100px）。
//   记：rAF 帧间隔（p50 / p95 / 超过 50ms 的帧）、长动画帧（LoAF > 50ms）、追踪里的 Paint（主线程）和 RasterTask（光栅线程）总时长，
//   以及滚动期间生成了几张页边版（__txPaints：只跟着应用渲染新页走，不跟着帧走）、每轮开始和结束时可见页有没有版面。
//   ZOOM=100：PDF 另用固定缩放测（页小，滚得过十几页）。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, openLive, toLibrary, settled, HERE } from './live-lib.mjs'

const [kind = 'pdf', outName = `scroll-${kind}.json`, repsArg = '3', configsArg = '0,tx'] = process.argv.slice(2)
const REPS = +repsArg, CONFIGS = configsArg.split(','), THROTTLE = 4, RUN_MS = 6000
const BOOK = kind === 'pdf'
  ? { name: 'dense800.pdf', mime: 'application/pdf', file: join(HERE, '..', 'tC', 'books', 'dense800.pdf') }
  : { name: 'long-notes.md', mime: 'text/markdown', file: join(HERE, 'books', 'long-notes.md') }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const stats = v => { if (!v.length) return { n: 0 }; const s = [...v].sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))]; return { n: s.length, p50: +q(.5).toFixed(1), p95: +q(.95).toFixed(1), max: +s.at(-1).toFixed(1) } }

const browser = await launch()
const { context, page } = await openLive(browser, { width: 2560, height: 1300, manifold: false })
await page.addInitScript(() => {
  window.__loaf = []
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.duration > 50) window.__loaf.push(e.duration) }).observe({ type: 'long-animation-frame', buffered: true }) } catch {}
})
await page.reload(); await page.locator('.app-shell').waitFor(); await page.waitForTimeout(1200)
await page.evaluate(() => document.getElementById('cx-strength')?.style.setProperty('display', 'none'))
await toLibrary(page)
const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '加入文档', exact: true }).first().click()
await (await chooser).setFiles([{ name: BOOK.name, mimeType: BOOK.mime, buffer: readFileSync(BOOK.file) }])
const scrollSel = kind === 'pdf' ? '.pdf-scroll' : '.markdown-scroll'
if (kind === 'pdf') await page.locator('.page-slot.page-ready').first().waitFor({ timeout: 120000 })
else await page.locator('.markdown-paper').first().waitFor({ timeout: 60000 })
await page.waitForTimeout(1500); await settled(page)
// 关掉目录、助手；PDF 缩小到页边有构图（页面约占一半宽）
if (await page.locator('aside.document-outline').count()) await page.locator('.reader-tools .quiet-button', { hasText: '目录' }).first().click()
if (await page.locator('.ai-pane').count()) await page.getByRole('button', { name: '阅读助手', exact: true }).first().click()
await page.waitForTimeout(800)
if (kind === 'pdf') for (let i = 0; i < 8; i++) {
  const w = await page.evaluate(() => document.querySelector('.page-slot')?.getBoundingClientRect().width || 0)
  const v = await page.evaluate(() => document.querySelector('.pdf-viewport').getBoundingClientRect().width)
  if (w < v * .5) break
  await page.getByRole('button', { name: '缩小', exact: true }).click(); await page.waitForTimeout(500)
}
if (kind === 'pdf' && process.env.ZOOM) { // 另测一个固定缩放（ZOOM=100：页小，6 秒滚过十几页，能量到滚动中挂版面的开销）
  await page.locator('.reader-zoom .zoom-fit').dblclick(); await page.waitForTimeout(300)
  const field = page.locator('.reader-zoom .zoom-edit input').first(); await field.fill(process.env.ZOOM); await field.press('Enter')
}
await page.waitForTimeout(1500)
const layout = await page.evaluate(sel => { const vp = document.querySelector('.markdown-viewport, .pdf-viewport').getBoundingClientRect(); const p = document.querySelector('.markdown-paper, .page-slot').getBoundingClientRect(); const s = document.querySelector(sel); return { ml: Math.round(p.left - vp.left), mr: Math.round(vp.right - p.right), height: s.scrollHeight, zoom: document.querySelector('.zoom-fit, .reader-zoom')?.textContent?.trim() } }, scrollSel)
console.log(kind, 'layout', JSON.stringify(layout))

const cdp = await context.newCDPSession(page)
const box = await page.locator(scrollSel).boundingBox()
const cx = box.x + box.width / 2, cy = box.y + box.height / 2
await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy })

async function trace(fn) {
  const events = []
  const onData = e => events.push(...e.value)
  cdp.on('Tracing.dataCollected', onData)
  await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,cc,disabled-by-default-cc.debug', transferMode: 'ReportEvents' })
  const result = await fn()
  const done = new Promise(r => cdp.once('Tracing.tracingComplete', r))
  await cdp.send('Tracing.end'); await done
  cdp.off('Tracing.dataCollected', onData)
  const sum = name => events.filter(e => e.name === name && e.ph === 'X').reduce((a, e) => a + (e.dur || 0), 0) / 1000
  const by = {}; for (const e of events) if (e.ph === 'X' && e.dur) by[e.name] = (by[e.name] || 0) + e.dur / 1000
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n, v]) => `${n}:${Math.round(v)}`).join(' ')
  return { ...result, paintMs: +sum('Paint').toFixed(1), rasterMs: +(sum('RasterTask') + sum('TileManager::RasterTask')).toFixed(1), top }
}

// 每一轮开始和结束时记下：当前档、可见的页有没有显示版面（看算出来的 border-image-source）、一共挂了几张；第一轮另存截图
const shotBase = outName.replace(/\.json$/, '')
async function state(shot) {
  if (shot) await page.screenshot({ path: join(HERE, 'shots', process.env.SHOTS || 'r7', `${shotBase}-${shot}.png`) })
  return page.evaluate(() => {
    const vp = document.querySelector('.pdf-viewport')?.getBoundingClientRect()
    const visible = vp ? [...document.querySelectorAll('.page-slot')].filter(s => { const r = s.getBoundingClientRect(); return r.bottom > vp.top && r.top < vp.bottom }) : []
    return { cxr: document.documentElement.dataset.cxr, visible: visible.map(s => s.dataset.page + (getComputedStyle(s).borderImageSource.includes('data:image') ? '+' : '-')).join(' '), attached: document.querySelectorAll('.page-slot[style*="--tx-leaf-l"]').length }
  })
}
const runs = []
for (let rep = 0; rep < REPS; rep++) {
  const order = rep % 2 ? [...CONFIGS].reverse() : CONFIGS
  for (const cxr of order) {
    // 用开关本身切换（印张档会给已经渲染的页挂上页边版），再回到顶部
    await page.evaluate(({ cxr, sel }) => { document.querySelector(`#cx-strength button[data-value="${cxr}"]`).click(); document.querySelector(sel).scrollTop = 0 }, { cxr, sel: scrollSel })
    await page.waitForTimeout(2500)
    const start = await state(rep === 0 && `${cxr}-start`)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })
    const result = await trace(async () => {
      await page.evaluate(() => { window.__loaf.length = 0; window.__m0 = window.__txPaints || 0; window.__f = []; window.__on = true; const loop = t => { if (!window.__on) return; window.__f.push(t); requestAnimationFrame(loop) }; requestAnimationFrame(loop) })
      const until = Date.now() + RUN_MS
      while (Date.now() < until) { const t = Date.now(); await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: 100 }); const rest = 50 - (Date.now() - t); if (rest > 0) await sleep(rest) }
      const r = await page.evaluate(sel => { window.__on = false; const f = window.__f; const d = f.slice(1).map((t, i) => t - f[i]); return { d, loaf: window.__loaf.slice(), measures: (window.__txPaints || 0) - window.__m0, distance: document.querySelector(sel).scrollTop } }, scrollSel)
      const frames = stats(r.d)
      return { frames, over50: r.d.filter(x => x > 50).length, loaf: r.loaf.length, loafMs: Math.round(r.loaf.reduce((a, b) => a + b, 0)), measuresDuringScroll: r.measures, distance: Math.round(r.distance) }
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await page.waitForTimeout(1500)
    const end = await state(rep === 0 && `${cxr}-end`)
    runs.push({ rep, cxr, ...result, start, end })
    console.log(kind, 'rep', rep, 'cxr', cxr, JSON.stringify(result))
  }
}
for (const r of runs) r.meanMs = +(RUN_MS / r.frames.n).toFixed(2)
const median = v => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
const summary = Object.fromEntries(CONFIGS.map(c => { const r = runs.filter(x => x.cxr === c); return [c, { meanMs: median(r.map(x => x.meanMs)), p50: median(r.map(x => x.frames.p50)), p95: median(r.map(x => x.frames.p95)), over50: median(r.map(x => x.over50)), loaf: median(r.map(x => x.loaf)), paintMs: median(r.map(x => x.paintMs)), rasterMs: median(r.map(x => x.rasterMs)), measuresDuringScroll: Math.max(...r.map(x => x.measuresDuringScroll)) }] }))
console.log(kind, 'MEDIAN', JSON.stringify(summary))
writeFileSync(join(HERE, 'shots', process.env.SHOTS || 'r7', outName), JSON.stringify({ kind, throttle: THROTTLE, runMs: RUN_MS, layout, summary, runs }, null, 2))
await context.close(); await browser.close()

// 印张的滚动开销：照现场版的 live-scroll.mjs，在正式版里同一页交替切换「暖色极简」（没有印张）和「构成主义」（印张），
// 4 倍 CPU 降速下用滚轮往下滚 6 秒（每 50ms 一格 100px），记 rAF 帧间隔（p50 / p95 / 超过 50ms 的帧）、长动画帧，
// 追踪里主线程的 Paint 和光栅线程的 RasterTask 总时长，以及滚动中新挂了几张页边版。
//   node scripts/constructivist/scroll.mjs <pdf|md> <out.json> [reps=3]      ZOOM=100：PDF 另用 100% 缩放测
//   pdf：dense800.pdf（800 页），关掉目录和助手，缩小到页约占半屏宽；md：240 节的长笔记（有节号的版本）。
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { startVite, launch, newPage, seed, setAppearance, openDoc, book, sleep, settled, setZoom, zoomToHalf } from './lib.mjs'

const [kind = 'pdf', outArg = `scroll-${kind}.json`, repsArg = '3'] = process.argv.slice(2)
const REPS = +repsArg, CONFIGS = ['warm', 'constructivist'], THROTTLE = 4, RUN_MS = 6000
const BOOK = kind === 'pdf' ? { name: 'dense800.pdf', type: 'application/pdf' } : { name: 'long-notes.md', type: 'text/markdown' }
const stats = v => { if (!v.length) return { n: 0 }; const s = [...v].sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))]; return { n: s.length, p50: +q(.5).toFixed(1), p95: +q(.95).toFixed(1), max: +s.at(-1).toFixed(1) } }
const median = v => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

const { server, origin } = await startVite(kind === 'pdf' ? 1581 : 1582)
const browser = await launch()
const out = { kind, zoom: process.env.ZOOM || 'half', throttle: THROTTLE, runMs: RUN_MS, runs: [] }
try {
  const { context, page, errors, blocked } = await newPage(browser, { origin, width: 2560, height: 1300 })
  await page.addInitScript(() => {
    try { localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {}
    window.__loaf = []
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.duration > 50) window.__loaf.push(e.duration) }).observe({ type: 'long-animation-frame', buffered: true }) } catch {}
  })
  await page.goto(origin)
  await seed(page, { style: 'constructivist', manifold: false, extra: [{ name: BOOK.name, type: BOOK.type, data: readFileSync(book(BOOK.name)) }] })
  await openDoc(page, BOOK.name, { outline: false, assistant: false })
  const scrollSel = kind === 'pdf' ? '.pdf-scroll' : '.markdown-scroll'
  if (kind === 'pdf') {
    out.zoomPercent = process.env.ZOOM ? (await setZoom(page, +process.env.ZOOM), +process.env.ZOOM) : await zoomToHalf(page)
  }
  await sleep(1500)
  out.layout = await page.evaluate(sel => { const vp = document.querySelector('.markdown-viewport, .pdf-viewport').getBoundingClientRect(); const p = document.querySelector('.markdown-paper, .page-slot').getBoundingClientRect(); return { marginLeft: Math.round(p.left - vp.left), marginRight: Math.round(vp.right - p.right), height: document.querySelector(sel).scrollHeight, heavy: !!document.querySelector('.markdown-paper.heavy') } }, scrollSel)
  // 滚动中新挂的页边版：页的 style 里 --tx-leaf-l 变了的次数
  await page.evaluate(() => { window.__leaves = 0; new MutationObserver(rs => { for (const r of rs) { const now = r.target.style.getPropertyValue('--tx-leaf-l'); if (now && !(r.oldValue || '').includes(now.slice(-60))) window.__leaves++ } }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true }) })
  const cdp = await context.newCDPSession(page)
  const box = await page.locator(scrollSel).boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy })
  async function trace(fn) {
    const events = []; const onData = e => events.push(...e.value)
    cdp.on('Tracing.dataCollected', onData)
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,cc,disabled-by-default-cc.debug', transferMode: 'ReportEvents' })
    const result = await fn()
    const done = new Promise(r => cdp.once('Tracing.tracingComplete', r)); await cdp.send('Tracing.end'); await done; cdp.off('Tracing.dataCollected', onData)
    const sum = name => events.filter(e => e.name === name && e.ph === 'X').reduce((a, e) => a + (e.dur || 0), 0) / 1000
    return { ...result, paintMs: +sum('Paint').toFixed(1), rasterMs: +(sum('RasterTask') + sum('TileManager::RasterTask')).toFixed(1) }
  }
  for (let rep = 0; rep < REPS; rep++) for (const style of rep % 2 ? [...CONFIGS].reverse() : CONFIGS) {
    await setAppearance(page, { style }); await sleep(800)
    await page.evaluate(sel => { document.querySelector(sel).scrollTop = 0 }, scrollSel); await sleep(2500)
    const start = await page.evaluate(() => ({ cx: document.documentElement.dataset.cx || null, attached: document.querySelectorAll('.page-slot[style*="--tx-leaf-l"]').length }))
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })
    const result = await trace(async () => {
      await page.evaluate(() => { window.__loaf.length = 0; window.__l0 = window.__leaves; window.__f = []; window.__on = true; const loop = t => { if (!window.__on) return; window.__f.push(t); requestAnimationFrame(loop) }; requestAnimationFrame(loop) })
      const until = Date.now() + RUN_MS
      while (Date.now() < until) { const t = Date.now(); await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: 100 }); const rest = 50 - (Date.now() - t); if (rest > 0) await sleep(rest) }
      const r = await page.evaluate(sel => { window.__on = false; const f = window.__f; return { d: f.slice(1).map((t, i) => t - f[i]), loaf: window.__loaf.slice(), leaves: window.__leaves - window.__l0, distance: document.querySelector(sel).scrollTop } }, scrollSel)
      return { frames: stats(r.d), over50: r.d.filter(x => x > 50).length, loaf: r.loaf.length, leavesDuringScroll: r.leaves, distance: Math.round(r.distance), meanMs: +(RUN_MS / Math.max(1, r.d.length + 1)).toFixed(2) }
    })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await sleep(1500)
    const end = await page.evaluate(() => { const vp = document.querySelector('.pdf-viewport, .markdown-viewport').getBoundingClientRect(); const vis = [...document.querySelectorAll('.page-slot')].filter(s => { const r = s.getBoundingClientRect(); return r.bottom > vp.top && r.top < vp.bottom }); return { visible: vis.map(s => s.dataset.page + (getComputedStyle(s).borderImageSource.includes('data:image') ? '+' : '-')).join(' '), numbers: [...document.querySelectorAll('.markdown-paper h2')].filter(h => { const r = h.getBoundingClientRect(); return r.bottom > vp.top && r.top < vp.bottom }).map(h => getComputedStyle(h, '::before').content).join(' ') } })
    out.runs.push({ rep, style, ...result, start, end })
    console.log(kind, rep, style, JSON.stringify(result), JSON.stringify(end))
  }
  out.summary = Object.fromEntries(CONFIGS.map(c => { const r = out.runs.filter(x => x.style === c); return [c, { meanMs: median(r.map(x => x.meanMs)), p50: median(r.map(x => x.frames.p50)), p95: median(r.map(x => x.frames.p95)), over50: median(r.map(x => x.over50)), loaf: median(r.map(x => x.loaf)), paintMs: median(r.map(x => x.paintMs)), rasterMs: median(r.map(x => x.rasterMs)), leavesDuringScroll: Math.max(...r.map(x => x.leavesDuringScroll)) }] }))
  out.errors = errors; out.blocked = blocked.length
  console.log(kind, 'MEDIAN', JSON.stringify(out.summary))
} finally { writeFileSync(resolve(outArg), JSON.stringify(out, null, 1)); await browser.close(); await server.close() }

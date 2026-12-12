// node scripts/perf-reader.mjs base=<dist> new=<dist> out=<dir> [only=rail,pdf,search,links,md] [runs=3] [profile=rail]
// 只开本机生产构建。每个样本使用全新的浏览器上下文，计时从文档卡片或具体操作开始。
// profile 在普通对照之外另跑一次基准版，不把采样开销混进中位数。
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdirSync, readFileSync, realpathSync, writeFileSync, existsSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { deflateSync } from 'node:zlib'
import { diffPng } from './constructivist/lib.mjs'

const SLIDES = 200, PAGES = 360, SECTIONS = 160
const viewport = { width: 1440, height: 900 }

// 不共享图片对象，避免 pdf.js 把 200 页当成同一张背景图。用色带组成每页不同的位图。
function bitmap(n) {
  const w = 768, h = 432, rgb = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3, band = ((x >> 4) + (y >> 4) + n) % 16
      rgb[i] = 48 + band * 12
      rgb[i + 1] = 80 + (y >> 2)
      rgb[i + 2] = 220 - band * 8
    }
  }
  return stream(deflateSync(rgb, { level: 2 }), `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`)
}

function stream(bytes, attrs = '') {
  return Buffer.concat([Buffer.from(`<< ${attrs} /Length ${bytes.length} >>\nstream\n`), bytes, Buffer.from('\nendstream')])
}

function slide(n) {
  const bars = Array.from({ length: 36 }, (_, i) => `${48 + 8 * i} 90 5 ${50 + (i * 43 + n * 17) % 210} re f`)
  return `0.96 0.97 1 rg 0 0 960 540 re f
0.08 0.16 0.32 rg BT /F 30 Tf 48 464 Td (Signal analysis / slide ${n}) Tj ET
q 544 0 0 306 376 90 cm /Photo Do Q
0.12 0.48 0.58 rg ${bars.join('\n')}
0.82 0.25 0.1 RG 3 w 48 100 m 125 400 230 55 336 370 c S`
}

function chapter(n) {
  const lines = [
    `Theorem ${n}.1. The step size bounds the distance between two consecutive points.`,
    `By Theorem ${n}.1 we can compare the error to the resolution of the quartz clock.`,
    ...Array.from({ length: 36 }, (_, i) =>
      `In series ${n}, sample ${i + 1}, the average of the last eight readings lies inside the interval.`),
  ]
  return `BT /F 18 Tf 52 774 Td (Experiment ${n}) Tj /F 11 Tf 0 -40 Td 18 TL\n${lines.map(s => `(${s}) Tj T*`).join('\n')}\nET`
}

function pdf(slides) {
  const objects = [null, null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const pages = [], count = slides ? SLIDES : PAGES
  for (let n = 1; n <= count; n++) {
    const image = slides ? `/XObject << /Photo ${objects.push(bitmap(n))} 0 R >>` : ''
    const content = objects.push(stream(Buffer.from(slides ? slide(n) : chapter(n))))
    pages.push(objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${slides ? '960 540' : '595 842'}] /Resources << /Font << /F 3 0 R >> ${image} >> /Contents ${content} 0 R >>`))
  }
  const chapters = pages.filter((_, i) => i % 4 === 0)
  const tree = objects.length + 1, first = tree + 1, last = tree + chapters.length
  objects.push(`<< /Type /Outlines /Count ${chapters.length} /First ${first} 0 R /Last ${last} 0 R >>`)
  chapters.forEach((page, i) => {
    const id = first + i
    const prev = id > first ? `/Prev ${id - 1} 0 R` : '', next = id < last ? `/Next ${id + 1} 0 R` : ''
    objects.push(`<< /Title (Section ${i + 1}) /Parent ${tree} 0 R ${prev} ${next} /Dest [${page} 0 R /Fit] >>`)
  })
  objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${tree} 0 R >>`
  objects[1] = `<< /Type /Pages /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] /Count ${count} >>`
  const chunks = [Buffer.from('%PDF-1.7\n')], offsets = []
  let pos = chunks[0].length
  objects.forEach((obj, i) => {
    offsets.push(String(pos).padStart(10, '0') + ' 00000 n \n')
    const bytes = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(obj), Buffer.from('\nendobj\n')])
    chunks.push(bytes)
    pos += bytes.length
  })
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`))
  return Buffer.concat(chunks)
}

function markdown() {
  const parts = ['# 序列与估计']
  for (let n = 1; n <= SECTIONS; n++) {
    parts.push(`## 实验 ${n}`, `依次记录每次测量值 $x_{${n}}$，用前 $n$ 个样本估计均值。比较相邻两组数据的偏差，观察平滑后的曲线。`,
      `$$\\mu_{${n}} = \\frac{1}{${n}}\\sum_{i=1}^{${n}} x_i, \\qquad s^2 = \\frac{1}{${n}}\\sum_i (x_i - \\mu_{${n}})^2$$`,
      `\`\`\`javascript\nfunction estimate${n}(xs) {\n  const sum = xs.reduce((a, b) => a + b, 0)\n  return sum / xs.length\n}\n\`\`\``)
  }
  return Buffer.from(parts.join('\n\n'))
}

// 同一时刻只跑一个样本，关掉上下文后才换构建。静态文件不跨根目录，不缓存。
async function serve() {
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' }
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const url = req.url.split('?')[0]
    if (url === '/seed') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Seed</title>')
    if (url === '/fixture') return res.end(server.fixture)
    const path = url === '/' ? '/index.html' : url
    if (!/^\/(?:[\w.-]+\/)*[\w.-]+\.\w+$/.test(path) || path.includes('..')) return res.writeHead(404).end()
    const file = join(server.root, path)
    if (!existsSync(file) || relative(server.root, realpathSync(file)) !== relative(server.root, file)) return res.writeHead(404).end()
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
    res.end(readFileSync(file))
  })
  // 1720 在 Fetch 的禁用端口清单里。
  for (let port = 1721; port <= 1739; port++) {
    try {
      server.listen(port, '127.0.0.1')
      await once(server, 'listening')
      server.origin = `http://127.0.0.1:${port}`
      return server
    } catch (error) { if (error.code !== 'EADDRINUSE') throw error }
  }
  throw new Error('1721-1739 无可用端口')
}

// 按 sdk/browser.ts 的格式，在空白同源页写入这一次的测试书。正式构建没有 /src 模块。
async function seed(name) {
  localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true }))
  const data = new Uint8Array(await (await fetch('/fixture')).arrayBuffer())
  const kind = name.endsWith('.pdf') ? 'pdf' : 'markdown'
  const doc = { id: 'perf', name, kind, path: name, size: data.length, modifiedAt: 1, addedAt: 1, lastOpenedAt: 0, progress: 0, page: 1, pageCount: 0, tags: [], starred: false }
  await new Promise((resolve, reject) => {
    const db = indexedDB.open('phydog-browser-prototype', 1)
    db.onupgradeneeded = () => {
      db.result.createObjectStore('documents', { keyPath: 'doc.id' }).put({ doc, data, text: kind === 'markdown' ? new TextDecoder().decode(data) : '' })
      const settings = db.result.createObjectStore('settings')
      settings.put(true, 'samples-seeded')
      settings.put(JSON.stringify({ appearance: { theme: 'light', style: 'warm', manifold: { show: false } } }), 'app.preferences.v1')
    }
    db.onsuccess = () => { db.result.close(); resolve() }
    db.onerror = () => reject(db.error)
  })
}

// 所有时间都用页内时钟，逐帧判断，避免把 Playwright 往返和固定等待算成绘制时间。
function installMeter() {
  const $ = selector => document.querySelector(selector)
  const now = () => performance.now()
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  const marks = [], longTasks = []
  const observer = new PerformanceObserver(list => {
    for (const { startTime, duration } of list.getEntries()) longTasks.push({ startTime, duration })
  })
  observer.observe({ type: 'longtask' })
  const mark = name => marks.push({ name, time: now() })
  async function until(label, test) {
    const start = now()
    do {
      await frame()
      if (test()) { mark(label); return }
      if (now() - start > 30000) throw new Error(`等待 ${label} 超时 ${$('.reader-overlay')?.textContent || ''}`)
    } while (true)
  }
  const sharp = n => $(`.page-slot[data-page="${n}"].page-ready:not(.pdf-preview) .pdf-canvas`)
  const prefetched = () => document.querySelectorAll('.page-slot.page-ready:not(.pdf-preview)').length === 5
  async function openPdf() {
    const start = now()
    $('.document-card').click()
    await until('pdf.first', () => sharp(1) && !$('.reader-overlay'))
    const ms = now() - start
    await until('pdf.warm', () => prefetched() && !document.documentElement.dataset.viewSwitch)
    return ms
  }
  async function jump(n) {
    const input = $('.reader-page-control input')
    input.value = String(n)
    const start = now()
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(new Event('change'))
    await until(`page.${n}`, () => sharp(n) && $('#page-surface')?.dataset.page === String(n))
    return now() - start
  }
  async function outline(open) {
    const previous = sharp(1), start = now()
    $('.reader-tools button[data-tip="文档目录"]').click()
    await until(open ? 'outline.open' : 'outline.close', () =>
      !!$('.document-outline .outline-title') === open && !$('.pane-enter-active,.pane-leave-active') &&
      sharp(1) && sharp(1) !== previous && !$('.pdf-scroll').getAnimations().length)
    return now() - start
  }
  window.meter = { $, now, frame, delay, until, sharp, prefetched, openPdf, jump, outline, mark, marks, longTasks }
}

async function prepareRail() {
  const { openPdf, outline, until, prefetched, now } = window.meter
  await openPdf()
  await outline(true)
  await until('rail.prepared', prefetched)
  document.activeElement.blur()
  window.addEventListener('keydown', e => {
    if (e.key === 'F5') window.meter.start = now()
  }, { capture: true, once: true })
}

async function rail() {
  const { $, now, frame, delay, until, jump, start, mark, prefetched } = window.meter
  await until('rail.mounted', () => $('.present-rail .rail-frame'))
  const panel = $('.present-rail')
  const frames = [...panel.querySelectorAll('.rail-frame')]
  const decoded = new WeakMap()
  function ready(frame) {
    const img = frame.querySelector(':scope > img')
    if (!img?.naturalWidth || !img.complete) return false
    if (!decoded.has(img)) {
      decoded.set(img, false)
      img.decode().then(() => decoded.set(img, true))
    }
    return decoded.get(img)
  }
  // 等比例幻灯片，滚动落点固定后只检查真正露出了图像区域的几张，不算上下预取。
  function visible() {
    const box = panel.getBoundingClientRect()
    const items = frames.filter(f => {
      const r = f.getBoundingClientRect()
      return r.top < box.bottom && r.bottom > box.top
    })
    if (!items.length) throw new Error('没有可见缩略图')
    return items
  }
  let height = panel.clientHeight, top = visible()
  await until('rail.first', () => top.filter(ready).length > 0)
  const firstMs = now() - start
  await until('rail.visible', () => {
    // 全屏和顶栏收起后，底部可能又露出了一张。
    if (height !== panel.clientHeight) { height = panel.clientHeight; top = visible() }
    return top.filter(ready).length === top.length
  })
  const visibleMs = now() - start
  // 模拟拖动滑块，末次落点起算，包含现有的停滚等待。
  const end = panel.scrollHeight - panel.clientHeight
  for (let i = 1; i < 8; i++) { panel.scrollTop = end * i / 8; await frame() }
  const dropped = now()
  panel.scrollTop = end
  const bottom = visible()
  await until('rail.end', () => bottom.filter(ready).length === bottom.length)
  const endMs = now() - dropped

  // 冷跳都保留同样宽的栏。每对先等预取空闲再跳，下一次在上一处的小图绘制中跳。
  const idle = [], busy = []
  const drawing = n => Math.abs(Number(panel.dataset.drawing) - n) < 14
  // 有些小图在两帧之间就画完了，不能只在 rAF 里等 data-drawing。
  function duringDraw(n) {
    if (drawing(n)) return
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { observer.disconnect(); reject(new Error(`第 ${n} 页附近没有开始画缩略图`)) }, 10000)
      const observer = new MutationObserver(() => {
        if (!drawing(n)) return
        observer.disconnect()
        clearTimeout(timer)
        resolve()
      })
      observer.observe(panel, { attributes: true, attributeFilter: ['data-drawing'] })
    })
  }
  for (const n of [20, 76, 132]) {
    await delay(250)
    let lastDraw = now()
    await until('rail.idle', () => {
      if (panel.dataset.drawing) lastDraw = now()
      return now() - lastDraw > 200 && prefetched()
    })
    idle.push(await jump(n))
    await duringDraw(n)
    mark('rail.busy')
    busy.push(await jump(n + 28))
    const current = visible()
    await until('rail.catchup', () => current.filter(ready).length === current.length)
  }
  const middle = a => [...a].sort((a, b) => a - b)[1]
  const idleMs = middle(idle), busyMs = middle(busy)
  // 逐屏走完，每一屏都等到解码，不能只拖过空白框再量内存。
  mark('rail.sweep')
  const sweep = now()
  for (let y = 0; ; y += panel.clientHeight) {
    panel.scrollTop = Math.min(y, end)
    const items = visible()
    await until('rail.screen', () => items.filter(ready).length === items.length)
    if (y >= end) break
  }
  await until('rail.done', () => prefetched() && !panel.dataset.drawing)
  const images = [...panel.querySelectorAll('.rail-frame > img')]
  return {
    metrics: { firstMs, visibleMs, endMs, idleMs, busyMs, penaltyMs: busyMs - idleMs, sweepMs: now() - sweep, images: images.length,
      imageMiB: images.reduce((sum, img) => sum + img.naturalWidth * img.naturalHeight * 4, 0) / 1048576 },
    details: { idle, busy, top: top.length, bottom: bottom.length },
  }
}

async function reading() {
  const { $, now, frame, until, delay, sharp, prefetched, openPdf, jump, outline, mark } = window.meter
  const firstMs = await openPdf()
  const openMs = await outline(true)
  await until('pdf.narrow', prefetched)
  const closeMs = await outline(false)
  await until('pdf.wide', prefetched)
  const view = $('.pdf-scroll'), slots = [...view.querySelectorAll('.page-slot')].slice(0, 51)
  const rect = view.getBoundingClientRect()
  const boxes = slots.map(slot => {
    const r = slot.getBoundingClientRect()
    return { slot, top: r.top - rect.top + view.scrollTop, bottom: r.bottom - rect.top + view.scrollTop }
  })
  // 固定速度 100 ms/页。每帧只读预先量好的位置和当前页状态。上一帧有任一可见白页时计一次间隔。
  const height = view.clientHeight, from = view.scrollTop
  let blankMs = 0, maxFrameMs = 0, wasBlank = false, frames = 0
  const start = await frame()
  let last = start
  mark('pdf.scroll')
  while (true) {
    const t = await frame()
    maxFrameMs = Math.max(maxFrameMs, t - last)
    if (wasBlank) blankMs += t - last
    last = t
    frames++
    const part = Math.min(1, (t - start) / 5000)
    const top = Math.round(from + (boxes[50].top - from) * part)
    view.scrollTop = top
    wasBlank = boxes.some(b => b.top < top + height && b.bottom > top && !b.slot.querySelector('.pdf-canvas'))
    if (part === 1 && !wasBlank && sharp(51)) break
    if (t - start > 20000) throw new Error('滚动未停在第 51 页')
  }
  await until('pdf.rest', () => prefetched() && $('#page-surface')?.dataset.page === '51')
  await delay(450)
  const old = sharp(51), zoom = now()
  $('.reader-zoom button[aria-label="放大"]').click()
  await until('pdf.zoom', () => sharp(51) && sharp(51) !== old)
  const zoomMs = now() - zoom
  // 单次远跳通常只差一帧就从 25 ms 变成 31 ms。每次打开测一组互不重叠的冷跳，
  // 逐次保留原值，按组内平均耗时做跨样本比较。预取时间不计入，截图仍停在 311 页。
  const jumps = []
  for (const page of [271, 111, 281, 121, 291, 131, 301, 141, 311]) {
    await until('pdf.jumpReady', prefetched)
    jumps.push({ page, ms: await jump(page) })
  }
  const jumpAvgMs = jumps.reduce((sum, j) => sum + j.ms, 0) / jumps.length
  return { metrics: { firstMs, openMs, closeMs, maxFrameMs, blankMs, zoomMs, jumpAvgMs }, details: { frames, scrollMs: last - start, jumps } }
}

async function scan({ scenario, pages }) {
  const { $, now, until, openPdf } = window.meter
  await openPdf()
  const search = scenario === 'search'
  const phases = {}
  if (!search) {
    $('.ref-button').click()
    await until('links.menu', () => $('.ref-menu button'))
    // 识别完成和空闲时铺下划线可能落在同一帧。分别记 DOM 提交，仍以读者能看到的帧计总时间。
    const button = $('.ref-button'), layer = $('#page-surface .link-layer')
    const observer = new MutationObserver(() => {
      if (!button.classList.contains('done')) return
      phases.indexMs ??= now() - start
      if (!layer.querySelector('.ref-link')) return
      phases.underlineMs = now() - start
      observer.disconnect()
    })
    observer.observe(button, { attributes: true, attributeFilter: ['class'] })
    observer.observe(layer, { childList: true })
  }
  let last = now(), maxFrameMs = 0
  const start = last
  if (search) {
    const input = $('.reader-search input')
    input.value = 'quartz'
    input.dispatchEvent(new Event('input'))
  } else $('.ref-menu button').click()
  await until(`${scenario}.done`, () => {
    const t = now()
    maxFrameMs = Math.max(maxFrameMs, t - last)
    last = t
    if (search) return $('.reader-search[aria-busy="false"]') && $('.reader-search-count')?.textContent.trim() === `1 / ${pages}` && $('.document-search-current')
    return phases.underlineMs !== undefined && $('#page-surface .ref-link')
  })
  const totalMs = now() - start
  if (!search) {
    const label = $('.ref-button').getAttribute('aria-label')
    if (label !== `书内链接 ${pages} 处`) throw new Error(`合成书应有 ${pages} 处书内链接，实际为「${label}」`)
  }
  return { metrics: { ...phases, totalMs, maxFrameMs } }
}

async function notes({ sections }) {
  const { $, now, until } = window.meter
  const start = now()
  $('.document-card').click()
  await until('md.first', () => $('.markdown-paper .katex') && $('.markdown-paper pre .hljs-keyword') && !$('.reader-overlay'))
  const firstMs = now() - start
  const article = $('.markdown-paper')
  await until('md.measured', () => article.lastElementChild.style.containIntrinsicBlockSize && article.querySelectorAll('pre').length === sections)
  await document.fonts.ready
  return { metrics: { firstMs, totalMs: now() - start } }
}

// 在页面里合并 DOM 和 CDP 查到的对象，按身份去重。保留来源和样式，能辨出 PDF.js 量字用的隐藏画布。
function canvasInventory() {
  const queried = new Set(this)
  const all = new Set([...document.querySelectorAll('canvas'), ...queried])
  return [...all].filter(c => c.width && c.height).map(c => ({
    width: c.width, height: c.height, connected: c.isConnected, inQuery: queried.has(c),
    page: c.isConnected && c.matches('.page-slot.page-ready:not(.pdf-preview) > .pdf-canvas') ? Number(c.parentElement.dataset.page) : null,
    parent: c.parentElement?.tagName, className: c.className, style: c.style.cssText,
  }))
}

// 堆、画布及图片像素估算分开报，不能当作进程总内存。游离画布也计入总数。
async function memory(cdp) {
  await cdp.send('HeapProfiler.collectGarbage')
  const { usedSize, backingStorageSize } = await cdp.send('Runtime.getHeapUsage')
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'HTMLCanvasElement.prototype' })
  const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId })
  const { result: { value: canvases } } = await cdp.send('Runtime.callFunctionOn', {
    objectId: objects.objectId, returnByValue: true, functionDeclaration: canvasInventory.toString(),
  })
  const pages = canvases.filter(c => c.page !== null)
  const other = canvases.filter(c => c.connected && c.page === null)
  const detached = canvases.filter(c => !c.connected)
  const mib = list => list.reduce((s, c) => s + c.width * c.height * 4, 0) / 1048576
  return {
    canvases,
    metrics: {
      canvases: canvases.length, canvasMiB: mib(canvases),
      pageCanvases: pages.length, pageMiB: mib(pages),
      otherCanvases: other.length, otherMiB: mib(other),
      detachedCanvases: detached.length, detachedMiB: mib(detached),
      heapMiB: usedSize / 1048576, backingMiB: backingStorageSize / 1048576,
    },
  }
}

function topFunctions({ nodes, samples, timeDeltas }) {
  const byId = new Map(nodes.map(node => [node.id, node.callFrame]))
  const groups = new Map()
  for (const [index, id] of samples.entries()) {
    const { functionName, url, lineNumber, columnNumber } = byId.get(id)
    if (functionName === '(idle)' || functionName === '(root)') continue
    const key = `${functionName}|${url}|${lineNumber}|${columnNumber}`
    if (!groups.has(key)) groups.set(key, { name: functionName || '(anonymous)', url, line: lineNumber + 1, column: columnNumber + 1, selfMs: 0 })
    groups.get(key).selfMs += timeDeltas[index] / 1000
  }
  return [...groups.values()].sort((a, b) => b.selfMs - a.selfMs).slice(0, 30)
}

const scenarios = { rail, pdf: reading, search: scan, links: scan, md: notes }
async function sample(browser, server, scenario, profile, shot) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: 'light', serviceWorkers: 'block' })
  try {
    await context.route(/^https?:/, route => new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort())
    await context.routeWebSocket(/.*/, socket => socket.close())
    const page = await context.newPage()
    page.on('pageerror', error => console.error('pageerror', error.message))
    page.on('response', response => { if (response.status() >= 400) console.log(response.status(), response.url()) })
    // 顶栏时钟读 Date.now()。只平移它的起点，保留真实的时间差。
    // Playwright Clock 还会接管 rAF、performance.now 和空闲回调，给缩略图引入 50 ms 的假等待。
    await page.addInitScript(() => {
      const now = Date.now
      const offset = new Date(2026, 0, 1, 10).getTime() - now()
      Date.now = () => now() + offset
    })
    await page.goto(`${server.origin}/seed`)
    await page.evaluate(seed, scenario === 'md' ? 'notes.md' : scenario === 'rail' ? 'slides.pdf' : 'book.pdf')
    await page.goto(server.origin, { waitUntil: 'networkidle' })
    await page.locator('.document-card').waitFor()
    await page.evaluate(() => document.fonts.ready.then(() => true))
    await page.evaluate(installMeter)
    const cdp = await context.newCDPSession(page)
    if (scenario === 'rail') await page.evaluate(prepareRail)
    if (profile) {
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.start')
      if (scenario === 'rail') await page.evaluate(() => {
        const { mark } = window.meter
        new MutationObserver(records => {
          for (const { target } of records) mark(`drawing.${target.dataset.drawing || 'end'}`)
        }).observe(document.querySelector('.pdf-reader'), { subtree: true, attributes: true, attributeFilter: ['data-drawing'] })
      })
    }
    await page.evaluate(() => { window.meter.since = performance.now() })
    if (scenario === 'rail') await page.keyboard.press('F5')
    const result = await page.evaluate(scenarios[scenario], { scenario, pages: PAGES, sections: SECTIONS })
    if (profile) result.top30 = topFunctions((await cdp.send('Profiler.stop')).profile)
    const trace = await page.evaluate(async () => {
      const { since, marks, longTasks, frame, now } = window.meter
      const end = now()
      await frame()
      return { since, end, marks: marks.filter(m => m.time >= since), longTasks: longTasks.filter(t => t.startTime >= since && t.startTime < end) }
    })
    // 每次遍历后都等到与截图相同的稳定时点再 GC。这段等待不计入 sweepMs。
    const measureMemory = scenario === 'rail' && !profile
    if (shot || measureMemory) {
      await page.waitForFunction(() => !document.querySelector('[data-scrolling],[data-drawing],.pane-enter-active,.pane-leave-active'))
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await page.waitForTimeout(1250)
    }
    if (measureMemory) {
      const { metrics, canvases } = await memory(cdp)
      Object.assign(result.metrics, metrics)
      result.details.canvases = canvases
    }
    if (shot) await page.screenshot({ path: shot, caret: 'hide' })
    return { ...result, ...trace }
  } finally { await context.close() }
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return { median, min: sorted[0], max: sorted.at(-1) }
}

function summarize(samples) {
  const summary = {}
  for (const key of Object.keys(samples.base[0].metrics)) {
    const group = side => stats(samples[side].map(r => r.metrics[key]))
    const base = group('base'), next = group('new')
    const changePct = base.median > 0 ? (next.median / base.median - 1) * 100 : null
    summary[key] = { base, new: next, changePct }
  }
  return summary
}

function print(report) {
  const range = s => `${s.min.toFixed(1)}..${s.max.toFixed(1)}`
  console.log(`\n${report.runs} pairs | Edge ${report.edge} | ${report.seconds.toFixed(1)}s | delta = new/base - 1`)
  console.log('metric                    base     new     delta     base min..max       new min..max')
  for (const [scene, { summary, pixels }] of Object.entries(report.scenes)) {
    for (const [key, { base, new: next, changePct }] of Object.entries(summary)) {
      const pct = changePct === null ? 'n/a' : `${changePct.toFixed(1)}%`
      console.log(`${scene}.${key}`.padEnd(23), base.median.toFixed(2).padStart(7), next.median.toFixed(2).padStart(7), pct.padStart(8), range(base).padStart(18), range(next).padStart(18))
    }
    console.log(`${scene} pixels ${pixels.different}/${pixels.total} = ${pixels.ratio}   base/base ${pixels.noise}`)
  }
}

async function main() {
  const options = Object.fromEntries(process.argv.slice(2).map(arg => arg.split('=')))
  const { base, new: next, out, only, profile } = options
  const runs = Number(options.runs || 3)
  const names = only ? only.split(',') : Object.keys(scenarios)
  if (!base || !next || !out || !Number.isInteger(runs) || runs < 2 || names.some(n => !Object.hasOwn(scenarios, n)) || (profile && !names.includes(profile))) {
    throw new Error('base=dist new=dist out=dir [only=rail,pdf,search,links,md] [runs=3] [profile=rail]')
  }
  const roots = { base: realpathSync(base), new: realpathSync(next) }
  mkdirSync(out, { recursive: true })
  const file = join(out, `reader-${names.join('-')}.json`)
  const started = performance.now()
  const book = names.some(name => ['pdf', 'search', 'links'].includes(name)) && pdf(false)
  const inputs = { rail: names.includes('rail') && pdf(true), pdf: book, search: book, links: book, md: names.includes('md') && markdown() }
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const deadline = setTimeout(() => {
    console.error('测速超过 9 分 40 秒，已完成的场景保存在 JSON 中')
    void browser.close()
  }, 580000 - (performance.now() - started))
  const report = { runs, viewport, edge: browser.version(), scenes: {} }
  const save = () => {
    report.seconds = (performance.now() - started) / 1000
    writeFileSync(file, JSON.stringify(report, null, 2))
  }
  try {
    const server = await serve()
    try {
      for (const scenario of names) {
        server.fixture = inputs[scenario]
        const samples = { base: [], new: [] }
        const shot = label => join(out, `${scenario}-${label}.png`)
        for (let i = 0; i < runs; i++) {
          // 每两对按 AB、BA 轮换，平衡预热和持续负载的影响。慢样本也全部保留。
          for (const side of i % 2 ? ['new', 'base'] : ['base', 'new']) {
            server.root = roots[side]
            const path = i === 0 ? shot(side) : i === 1 && side === 'base' ? shot('repeat') : undefined
            console.log(`${scenario} ${side} ${i + 1}/${runs}`)
            samples[side].push(await sample(browser, server, scenario, false, path))
          }
        }
        const original = readFileSync(shot('base'))
        const diff = await diffPng(browser, original, readFileSync(shot('new')))
        const repeat = await diffPng(browser, original, readFileSync(shot('repeat')))
        const pixels = { different: diff.pixels, total: diff.total, ratio: diff.pixels / diff.total, noise: repeat.pixels / repeat.total, box: diff.box }
        report.scenes[scenario] = { samples, summary: summarize(samples), pixels }
        save()
      }
      if (profile) {
        console.log(`Profiling ${profile} (base)`)
        server.root = roots.base
        server.fixture = inputs[profile]
        report.profile = { scenario: profile, ...await sample(browser, server, profile, true) }
        save()
      }
    } finally { server.close() }
  } finally { clearTimeout(deadline); await browser.close() }
  console.log(file)
  print(report)
}

await main()

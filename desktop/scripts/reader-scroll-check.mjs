// node scripts/reader-scroll-check.mjs [dist] [pdf,spread,md,ink] [off,racks]
// 生产构建、独立的浏览器书库。等高的测试 PDF 只测视口内的页，避免仪表本身遍历 800 页。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { preview } from 'vite'
import { MANIFOLD_IDS } from '../src/sketch/manifolds.ts'
import { book, launch, newPage, GPU_ARGS, sleep } from './constructivist/lib.mjs'

const [outDir = 'dist', cases = 'pdf,spread,md,ink', scenes = 'off,racks'] = process.argv.slice(2)
const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 1596, strictPort: true } })
const origin = 'http://127.0.0.1:1596'
async function seed({ kind, scene, known, zoom }) {
  const pdf = kind === 'pdf' || kind === 'spread'
  localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true }))
  const data = new Uint8Array(await (await fetch('/fixture')).arrayBuffer())
  const name = pdf ? 'dense800.pdf' : 'long-notes.md'
  const doc = { id: 'scroll', name, kind: pdf ? 'pdf' : 'markdown', path: name, size: data.length, modifiedAt: 1, addedAt: 1, lastOpenedAt: 0, progress: 0, page: 1, pageCount: 0, tags: [], starred: false }
  await new Promise((resolve, reject) => {
    const db = indexedDB.open('phydog-browser-prototype', 1)
    db.onupgradeneeded = () => {
      db.result.createObjectStore('documents', { keyPath: 'doc.id' }).put({ doc, data, text: pdf ? '' : new TextDecoder().decode(data) })
      const settings = db.result.createObjectStore('settings')
      settings.put(true, 'samples-seeded')
      settings.put(JSON.stringify({
        pdf: { initialZoom: zoom, pageLayout: kind === 'spread' ? 'spread' : 'single' },
        appearance: { theme: 'light', style: 'warm', manifold: { show: scene !== 'off', reader: true, shapes: [scene], known } },
      }), 'app.preferences.v1')
    }
    db.onsuccess = () => { db.result.close(); resolve() }
    db.onerror = () => reject(db.error)
  })
}

async function measure({ kind, speed }) {
  const slots = [...document.querySelectorAll('.page-slot')]
  const view = document.querySelector(slots.length ? '.pdf-scroll' : '.markdown-scroll')
  const cols = kind === 'spread' ? 2 : 1
  const pitch = slots.length ? slots[cols].offsetTop - slots[0].offsetTop : 1
  const start = slots.length ? slots[0].getBoundingClientRect().top - view.getBoundingClientRect().top : 0
  const h = slots[0]?.offsetHeight, viewport = view.clientHeight
  function visible() {
    const top = view.scrollTop - start
    const found = []
    if (slots.length) {
      for (let row = Math.max(0, Math.floor(top / pitch)); row * pitch < top + viewport; row++) {
        if (row * pitch + h > top) found.push(...slots.slice(row * cols, (row + 1) * cols))
      }
    }
    return found
  }
  const gaps = []
  let sampled = 0, painted = 0, blank = 0, frames = 0, maxVisible = 0
  const frame = () => new Promise(requestAnimationFrame)
  const began = await frame()
  let last = began
  for (;;) {
    const now = await frame()
    gaps.push(now - last)
    last = now
    const shown = visible()
    maxVisible = Math.max(maxVisible, shown.length)
    sampled += shown.length
    const filled = shown.filter(s => s.querySelector('.pdf-canvas')?.width > 0).length
    painted += filled
    if (shown.length && !filled) blank++
    frames++
    view.scrollTop = Math.min(3500, now - began) * speed / 1000
    if (now - began >= 3500) break
  }
  const distance = view.scrollTop
  let fullImage, interactive, end
  do {
    end = await frame()
    const shown = visible()
    if (shown.every(s => s.querySelector('.pdf-canvas')?.width > 0)) fullImage ??= Math.round(end - last)
    if (shown.every(s => s.matches('.page-ready:not(.pdf-preview)') && s.querySelector('.textLayer span'))) {
      interactive = Math.round(end - last)
      break
    }
  } while (end - last < 3000)
  gaps.sort((a, b) => a - b)
  return { distance, frames, p95: +gaps[Math.floor(gaps.length * .95)].toFixed(1), over50: gaps.filter(t => t > 50).length,
    ...(slots.length && { h, maxVisible, coverage: +(100 * painted / sampled).toFixed(1), blank, fullImage: fullImage ?? null, interactive: interactive ?? null }) }
}

let browser
try {
  browser = await launch([...GPU_ARGS, '--enable-features=SkiaGraphite'])
  for (const kind of cases.split(',')) for (const scene of scenes.split(',')) {
    const markdown = kind === 'md' || kind === 'ink'
    const { page, context, errors, blocked } = await newPage(browser, { origin, width: 2560, height: 1300, scale: 1.5 })
    await page.route(origin + '/seed', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
    await page.route(origin + '/fixture', route => route.fulfill({ body: readFileSync(book(markdown ? 'long-notes.md' : 'dense800.pdf')) }))
    await page.goto(origin + '/seed')
    const zoom = Number(process.env.ZOOM || 25)
    await page.evaluate(seed, { kind, scene, known: MANIFOLD_IDS, zoom })
    await page.goto(origin)
    if (scene !== 'off') await page.locator('.breadcrumb-toggle[aria-pressed="false"]').click()
    await page.locator('.document-card').first().click().catch(async error => {
      console.error(errors, blocked, await page.locator('body').innerText({ timeout: 2000 }).catch(() => 'unresponsive'))
      throw error
    })
    await page.locator(markdown ? '.markdown-paper h2' : '.page-ready').first().waitFor()
    await sleep(3200)
    if (kind === 'ink') {
      await page.locator('.ink-toggle').click()
      await page.locator('.markdown-paper .ink-layer').first().waitFor()
      await sleep(400)
    }
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    const taskTime = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value
    const worker = page.workers().find(w => w.url().includes('scene-worker'))
    if (scene === 'racks') assert.ok(worker, 'GB300 Worker 未启动')
    await worker?.evaluate(() => {
      self.samples = { gl: 0, plain: 0, start: performance.now() }
      for (const [proto, method, key] of [[WebGL2RenderingContext.prototype, 'drawArraysInstanced', 'gl'], [OffscreenCanvasRenderingContext2D.prototype, 'clearRect', 'plain']]) {
        const fn = proto[method]
        proto[method] = function (...args) { self.samples[key]++; return fn.apply(this, args) }
      }
    })
    const before = await taskTime()
    const stats = await page.evaluate(measure, { kind, speed: Number(process.env.SPEED || 3000) })
    if (markdown) stats.mainMs = Math.round(1000 * (await taskTime() - before))
    const background = await worker?.evaluate(() => ({ ...self.samples, ms: Math.round(performance.now() - self.samples.start), start: undefined }))
    console.log(JSON.stringify({ outDir, kind, scene, zoom: markdown ? 100 : zoom, ...stats, background, errors, blocked: blocked.length }))
    assert.ok(stats.distance > 0 && !errors.length && !blocked.length)
    if (background) assert.ok(background.gl + background.plain > 0)
    if (process.env.CHECK && !markdown) assert.ok(stats.interactive && stats.fullImage, '可见页仍未补齐')
    await context.close()
  }
} finally { await browser?.close(); await server.close() }

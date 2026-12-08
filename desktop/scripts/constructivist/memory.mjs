// 机器背景的显存：照背景主程的测法（engine/checks/memory.mjs）——Chromium 1228、开 GPU，每 0.6 秒要一次 memory-infra 转储，
// 取页面内容的 GPU 内存（cc 的图块，含留着复用的，加 2D 画布）。这里量的是正式版的文档库（浏览器预览）：
//   1. 构成主义 + 机器背景：跑满一整圈（九台机器 × 24 秒 × 1.5 = 324 秒）再多一点；
//   2. 同一页把「背景动画」关掉（机器摘掉）、等留着复用的图块过期，再量 30 秒，作为没有背景时的底数；
//   差 = 背景本身的开销。另记机器背景里画布的字节数（画布宽 × 高 × 4）。
//   node scripts/constructivist/memory.mjs <out.json> [W=2560] [H=1300] [秒=330]
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { startVite, launch, GPU_ARGS, newPage, seed, setAppearance, toLibrary, sleep } from './lib.mjs'

const [outArg, wArg = '2560', hArg = '1300', secArg = '330'] = process.argv.slice(2)
const W = +wArg, H = +hArg, SECONDS = +secArg
async function gpuMemory(browser) {
  const cdp = await browser.newBrowserCDPSession()
  const chunks = []; cdp.on('Tracing.dataCollected', e => chunks.push(...e.value))
  const done = new Promise(r => cdp.once('Tracing.tracingComplete', r))
  await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['disabled-by-default-memory-infra'], memoryDumpConfig: { triggers: [] } } })
  await cdp.send('Tracing.requestMemoryDump', { deterministic: true, levelOfDetail: 'detailed' })
  await cdp.send('Tracing.end'); await done; await cdp.detach()
  let tile = 0, canvas = 0
  for (const e of chunks) {
    const al = e.args?.dumps?.allocators; if (!al) continue
    for (const [k, x] of Object.entries(al)) {
      if (/^cc\/tile_memory\/[^/]+$/.test(k) && x.attrs?.size) tile += parseInt(x.attrs.size.value, 16)
      if (k === 'canvas' && x.attrs?.size) canvas += parseInt(x.attrs.size.value, 16)
    }
  }
  const f = v => +(v / 2 ** 20).toFixed(2)
  return { tile: f(tile), canvas: f(canvas), total: f(tile + canvas) }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] }
const stats = a => ({ n: a.length, median: q(a, .5), p90: q(a, .9), peak: Math.max(...a) })

const { server, origin } = await startVite(1571)
const browser = await launch(GPU_ARGS)
const result = { window: `${W}×${H}@1x`, seconds: SECONDS }
try {
  const { page, errors, blocked } = await newPage(browser, { origin, width: W, height: H, scale: 1 })
  await page.addInitScript(() => { try { localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
  await page.goto(origin)
  await seed(page, { style: 'constructivist', theme: 'light', manifold: true })
  await toLibrary(page); await page.mouse.move(W - 4, H - 4); await sleep(5000)
  const canvasBytes = () => page.evaluate(() => [...document.querySelectorAll('.machine-background canvas')].reduce((s, c) => s + c.width * c.height * 4, 0) / 2 ** 20)
  const withBg = [], own = []
  const until = Date.now() + SECONDS * 1000
  while (Date.now() < until) { withBg.push(await gpuMemory(browser)); own.push(await canvasBytes()); await sleep(600) }
  await setAppearance(page, { manifold: { show: false } }); await sleep(7000)
  const without = []
  for (const end = Date.now() + 30_000; Date.now() < end;) { without.push(await gpuMemory(browser)); await sleep(600) }
  const total = stats(withBg.map(s => s.total)), base = stats(without.map(s => s.total))
  Object.assign(result, {
    withBackground: total, withoutBackground: base,
    background: { median: +(total.median - base.median).toFixed(2), peak: +(total.peak - base.median).toFixed(2) },
    engineCanvases: { median: +q(own, .5).toFixed(2), peak: +Math.max(...own).toFixed(2) },
    errors, blocked: blocked.length,
  })
} finally { writeFileSync(resolve(outArg), JSON.stringify(result, null, 1)); await browser.close(); await server.close() }
console.log(JSON.stringify(result))

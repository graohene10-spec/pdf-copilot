// npm run ui-check -- graph-perf。应用玻璃底板上直接挂画布，计时不含造图、布局或首次加载。
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startEdgePreview } from './ui-check/edge-preview.mjs'
import { ROOT, newSession, outDir, setAppearance, vitePort } from './ui-check/lib.mjs'

const out = outDir('artifacts/graph-perf')
const { browser, origin, server } = await startEdgePreview(ROOT, vitePort(1589), join(out, 'vite'))
try {
  const { page, errors } = await newSession(browser, { allowed: [origin], width: 1280, height: 800 })
  await page.goto(origin)
  await page.locator('.app-shell').waitFor()
  await setAppearance(page, { style: 'glass' })
  await page.evaluate(async () => {
    const { layoutGraph } = await import('/src/graph/layout.ts')
    const { createGraphScene } = await import('/src/graph/scene.ts')
    const { nodeKinds } = await import('/src/graph/types.ts')
    // 每章十行，每行二十个，每个上层节点用到下层三个节点。最后一章另引前十二章。
    const nodes = Array.from({ length: 2600 }, (_, i) => ({
      id: String(i), slab: Math.floor(i / 200), order: i, kind: nodeKinds[i % nodeKinds.length],
    }))
    const edges = []
    for (let i = 0; i < nodes.length; i++) {
      if (i % 200 < 20) continue
      const row = i - i % 20 - 20
      for (const d of [-1, 0, 1]) {
        edges.push({ from: String(row + (i + d + 20) % 20), to: String(i), dag: true })
      }
    }
    for (let s = 0; s < 12; s++) edges.push({ from: String(200 * s + 190), to: String(2400 + s), dag: true })
    const layout = layoutGraph({ nodes, edges, options: { nodeGap: 60, levelGap: 60, slabGap: 16 } })
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:9999'
    document.body.append(canvas)
    const css = getComputedStyle(canvas)
    const color = name => css.getPropertyValue('--' + name).trim()
    const times = [], tasks = []
    let recording = false, pointerId, dots = 0, focus = 0, minX = Infinity, maxX = -Infinity
    const scene = createGraphScene(canvas, {
      hover() {}, activate() {}, settled() {},
      frame(project) {
        if (!recording) return
        // 只统计画面实际回调的帧，使用这一帧的 rAF 时间戳。
        times.push(document.timeline.currentTime)
        const { x } = project('2400')
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        if (times.length === 1) {
          for (const node of nodes) {
            if (!project(node.id)?.visible) continue
            if (node.slab === 12) focus++
            else dots++
          }
        }
      },
    })
    scene.resize(innerWidth, innerHeight, devicePixelRatio)
    scene.setTheme({ ink: color('ink'), muted: color('muted'), accent: color('accent'), paper: color('surface'), style: 'glass', dark: false })
    scene.setData(nodes, layout)
    scene.focusSlab(12)
    canvas.addEventListener('pointerdown', e => { pointerId = e.pointerId })
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    await frame()
    // 由 Playwright 真实按下，随后每帧在页内移动同一指针，避免跨进程往返影响采样。
    window.rotateGraph = async () => {
      const move = ms => canvas.dispatchEvent(new PointerEvent('pointermove', {
        pointerId, buttons: 1, clientX: 730 + 30 * Math.sin(ms / 300), clientY: 400 + 30 * Math.cos(ms / 240),
      }))
      move(0)
      await frame()
      const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()))
      observer.observe({ type: 'longtask' })
      const start = await frame()
      recording = true
      let now = start
      do {
        move(now - start)
        now = await frame()
      } while (now - start < 6000 && (times.length < 2 || times.at(-1) - times[0] < 5000))
      recording = false
      const end = performance.now()
      await frame()
      tasks.push(...observer.takeRecords())
      observer.disconnect()
      scene.dispose()
      if (times.length < 2 || times.at(-1) - times[0] < 5000) throw new Error('画面未连续转动五秒')
      const intervals = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b)
      const long = tasks.filter(e => e.startTime >= start && e.startTime <= end && e.duration > 50).map(e => e.duration)
      return {
        focus, dots, movement: maxX - minX, duration: times.at(-1) - times[0], frames: intervals.length,
        p95: +intervals[Math.ceil(intervals.length * .95) - 1].toFixed(3), max: intervals.at(-1), long,
      }
    }
  })
  await page.mouse.move(640, 400)
  await page.mouse.down()
  const metrics = await page.evaluate(() => window.rotateGraph())
  await page.mouse.up()
  const results = [
    { name: '聚焦章 200 节点和 2400 个背景点随拖动转动', ok: metrics.focus === 200 && metrics.dots === 2400 && metrics.movement > 10 },
    { name: '帧间隔 p95 ≤ 16.7 ms，无超过 50 ms 的长任务', ok: metrics.p95 <= 16.7 && !metrics.long.length && !errors.length },
  ]
  const passed = results.filter(r => r.ok).length
  const report = { passed, failed: results.length - passed, results, metrics, errors }
  console.log(report)
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  if (report.failed) process.exitCode = 1
} finally {
  await browser.close()
  await server.close()
}

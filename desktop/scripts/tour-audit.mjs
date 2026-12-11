// 使用教程的动画检查：自己起一个不监听改动的 Vite，用 Edge 打开应用，换好风格，打开「使用教程」，按课逐个点开放完，
// 检查每次点击 / 按下时光标是否落在目标上、目标是否存在、每个小节的拍数是否等于 steps、字幕有没有出画、
// 小节开场（含循环复位）时有没有上一节留下的菜单或弹层、左上角的小节标签对不对。有问题就以非 0 退出。
//
// 用法（在 desktop 目录下）：
//   node scripts/tour-audit.mjs port=1540 [style=glass|crystal|warm|sketch|constructivist] [dark=1] [loops=2]
//        [chapters=ask,links] [shots=1] [tag=run] [out=artifacts/tour-audit] [cache=<Vite 依赖缓存目录>] [w=1280 h=820]
//   port     必填，只用 1540–1559（别的端口上可能有别的服务）。
//   loops    每课连放几遍，默认 2：第二遍检查循环复位。
//   chapters 只检查这几课（课的编号），默认全部。
//   shots=1  每一拍字幕出来 0.5 秒后截一张图（文件名带风格、课、小节、拍号），另外每个小节开场、结束各一张；
//            打开教程时先拍一张整个教程窗口（…-dialog.png，左边的课程列表在里面）。
//   shots=2  在 shots=1 之外，每次点击那一刻再截一张（菜单开着、按钮按下的样子都拍得到）。
//   extra=ink:1:1500,view:5:2600  另外在「小节:第几拍:字幕出来后几毫秒」各截一张（要和 shots=1/2 一起用）。
//   cache    Vite 的依赖缓存放哪，默认系统临时目录下 kaizhi-tour-audit-vite-<port>；不放进 node_modules。
// 输出：out 目录下 tour-audit-<风格>[-dark]-<tag>.json（全部事件）、.txt（每个小节一行摘要），截图也在这里。
// 页面只放行本机这个 Vite 的请求，别的一律拦掉：教程里没有真实的 AI 请求，也不会碰任何账号。
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
const port = Number(args.port || process.env.UI_CHECK_PORT)
if (!process.env.UI_CHECK_PORT && !(port >= 1540 && port <= 1559)) { console.error('需要 port=1540…1559'); process.exit(2) } // 统一入口给了端口就照它的
const style = args.style || 'glass', dark = args.dark === '1', loops = Number(args.loops || 2), tag = args.tag || 'run', shots = args.shots === '1' || args.shots === '2', clickShots = args.shots === '2'
const extra = (args.extra || '').split(',').filter(Boolean).map(item => { const [part, beat, ms] = item.split(':'); return { part, beat: Number(beat), ms: Number(ms) } })
const only = args.chapters ? args.chapters.split(',') : null
const width = Number(args.w || 1280), height = Number(args.h || 820)
const out = resolve(root, args.out || process.env.UI_CHECK_OUT || 'artifacts/tour-audit')
const cacheDir = resolve(args.cache || resolve(tmpdir(), `kaizhi-tour-audit-vite-${port}`))
const name = `${style}${dark ? '-dark' : ''}`
await mkdir(out, { recursive: true })

// 配置照 vite.config.ts，用 Node 原生加载（不在 node_modules 里写临时打包文件）；不监听改动，别人改文件不会打断正在放的一课。
const { createServer } = await import('vite')
const server = await createServer({ root, configLoader: 'native', cacheDir, logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false } })
await server.listen()
const origin = `http://127.0.0.1:${port}`

const report = { style, dark, loops, tag, width, height, parts: {}, errors: [] }
const browser = await chromium.launch({ channel: args.channel || 'msedge', headless: true })
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: dark ? 'dark' : 'light' })
await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} })
const page = await context.newPage()
page.setDefaultTimeout(30000)
page.on('pageerror', error => report.errors.push(`pageerror: ${error.message}`))
page.on('console', message => { if (message.type() === 'error') report.errors.push(`console: ${message.text().slice(0, 300)}`) })
await page.route(/^https?:\/\//, route => route.request().url().startsWith(origin) ? route.continue() : route.abort())

let clip = null, seq = 0, now = null
const pending = new Set()
function shot(label, delay = 0) {
  const at = now
  if (!shots || !at) return
  const file = `tour-audit-${name}-${tag}-${at.chapter}-${at.part}-L${at.loop}-${String(++seq).padStart(3, '0')}-${label}.png`
  const job = (async () => {
    if (delay) await new Promise(done => setTimeout(done, delay))
    try { await page.screenshot({ path: resolve(out, file), clip }) } catch (error) { report.errors.push(`shot ${file}: ${error.message}`) }
  })()
  pending.add(job); job.finally(() => pending.delete(job))
}
const waiters = []
await page.exposeFunction('__audit', event => {
  const key = `${event.chapter}/${event.part}`
  const entry = report.parts[key] ||= { chapter: event.chapter, part: event.part, steps: event.steps, loops: [] }
  if (event.type === 'start') { now = { chapter: event.chapter, part: event.part, loop: event.loop }; entry.loops[event.loop - 1] = { events: [], beats: 0, clipped: {}, offcanvas: {}, leftovers: [] }; shot('start', 350) }
  const run = entry.loops[(event.loop || 1) - 1]
  if (!run) return
  if (event.type === 'say') { run.beats++; run.events.push({ t: 'say', beat: run.beats, text: event.text }); shot(`b${run.beats}`, 520); for (const item of extra) if (item.part === event.part && item.beat === run.beats) shot(`b${run.beats}-${item.ms}ms`, item.ms) }
  if (event.type === 'opening') { run.leftovers.push(...event.leftovers); run.label = event.label; run.titled = event.titled }
  if (event.type === 'scan') { for (const item of event.clipped) run.clipped[`${item.cls}|${item.text}`] = item; for (const item of event.offcanvas) run.offcanvas[item.cls] = item; if (event.caption) run.events.push({ t: 'caption', ...event.caption }) }
  if (event.type === 'click' || event.type === 'press' || event.type === 'release') { run.events.push({ t: event.type, ...event.info }); if (event.info.bad) shot(`${event.type}-bad`); else if (clickShots && event.type === 'click') shot(`b${run.beats}-click`) }
  if (event.type === 'move-missing') run.events.push({ t: 'missing', target: event.target })
  if (event.type === 'teleport') run.events.push({ t: 'teleport', ...event.info })
  if (event.type === 'end') { run.events.push({ t: 'end' }); shot('end') }
  for (const waiter of waiters.slice()) if (waiter.test(event)) { waiters.splice(waiters.indexOf(waiter), 1); waiter.done(event) }
})
const until = (test, ms) => new Promise((done, fail) => { const waiter = { test, done }; waiters.push(waiter); setTimeout(() => { const index = waiters.indexOf(waiter); if (index >= 0) { waiters.splice(index, 1); fail(new Error('timeout')) } }, ms) })

await page.goto(origin)
await page.getByRole('button', { name: '打开设置', exact: true }).waitFor()
await page.waitForTimeout(800)
// 用应用自己的设置换风格（和真的切换一样走 applyTheme）。
await page.evaluate(async ({ style, dark }) => {
  const url = part => performance.getEntriesByType('resource').map(item => item.name).find(name => name.includes(part)) || part
  const settings = await import(url('/src/settings/index.ts'))
  const api = settings.useSettings()
  await api.load()
  const value = JSON.parse(JSON.stringify(api.preferences.value))
  value.appearance.style = style
  value.appearance.theme = dark ? 'dark' : 'light'
  await api.save(value)
}, { style, dark })
await page.waitForTimeout(600)
// 画布平时不接指针；打开它才量得出鼠标下面是谁。
await page.addStyleTag({ content: '.tw-world,.tw-world *{pointer-events:auto!important}' })
// 包住每一个小节的脚本：stage 的方法、字幕都经过这里。
const chapters = await page.evaluate(async () => {
  const url = part => performance.getEntriesByType('resource').map(item => item.name).find(name => name.includes(part)) || part
  const mod = await import(url('/src/tour/lessons.ts'))
  const owner = new Map(), place = new Map(), loops = {}
  for (const chapter of mod.CHAPTERS) chapter.parts.forEach((part, index) => { owner.set(part.id, chapter); place.set(part.id, index) })
  // 弹出来的东西：小节开场时不该还在；出了画布要记下来。
  const POPUPS = '.tw-menu,.tw-card,.tw-trans,.tw-quick,.tw-hist,.tw-toast,.tw-clock-panel,.tw-picker,.tw-dialog,.tw-cm,.tw-cm-peek,.tw-draft,.tw-draft-ask,.tw-btw,.tw-cm-ghost,.tw-ghost,.tw-scene-bar,.tw-frame,.tw-dim,.tw-outline,.to-menu,.tw-viewer,.tk-peek,.tk-menu,.tk-confirm,.tp-bar'
  const world = () => document.querySelector('.tw-world')
  const view = () => document.querySelector('.tour-view')
  const tip = () => { const cursor = document.querySelector('.tour-cursor'); const box = cursor.getBoundingClientRect(); return { x: box.left + box.width / 16, y: box.top + box.height / 22, shown: getComputedStyle(cursor).opacity !== '0' } }
  const describe = node => { const names = []; for (let el = node; el && el !== world() && names.length < 4; el = el.parentElement) { const cls = [...(el.classList || [])].filter(name => /^(tw|tl|to|tk|tp)-/.test(name)).join('.'); if (cls) names.push(cls); else if (!names.length) names.push(el.tagName.toLowerCase()) } return names.join(' < ') }
  const hit = point => describe(document.elementFromPoint(point.x, point.y))
  const visible = el => { const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; const box = el.getBoundingClientRect(); return box.width > 0 && box.height > 0 }
  let last = null, ctx = { chapter: '', part: '', loop: 0 }
  const check = () => {
    const point = tip(), info = { hit: hit(point), target: last?.target ?? null, at: last?.at ?? null, shown: point.shown }
    if (typeof last?.target === 'string') {
      const node = world()?.querySelector(last.target)
      if (!node) info.bad = 'target gone'
      else {
        const box = node.getBoundingClientRect(), scale = world().getBoundingClientRect().width / 1280
        const inside = point.x >= box.left - 1 && point.x <= box.right + 1 && point.y >= box.top - 1 && point.y <= box.bottom + 1
        const outsideWanted = last.at && last.at.some(value => value < 0 || value > 1)
        info.inside = inside
        info.size = [Math.round(box.width / scale), Math.round(box.height / scale)]
        // 宽度为 0 的定位点（选区两端）只看是否贴着它。
        const marker = box.width < 1 || box.height < 1
        if (!inside && !outsideWanted && !(marker && Math.abs(point.x - box.left) < 3 * scale && Math.abs(point.y - (box.top + box.bottom) / 2) < box.height)) info.bad = `off by ${Math.round(Math.max(box.left - point.x, point.x - box.right, 0) / scale)},${Math.round(Math.max(box.top - point.y, point.y - box.bottom, 0) / scale)}`
        if (inside && !node.contains(document.elementFromPoint(point.x, point.y))) info.covered = describe(document.elementFromPoint(point.x, point.y))
      }
    }
    return info
  }
  const send = (type, extra = {}) => window.__audit({ type, chapter: ctx.chapter, part: ctx.part, loop: ctx.loop, ...extra })
  const scan = () => {
    const root = world(); if (!root) return
    const clipped = [], offcanvas = []
    const frame = root.getBoundingClientRect(), scale = frame.width / 1280
    for (const el of root.querySelectorAll('*')) {
      if (!(el instanceof HTMLElement) || !visible(el)) continue
      const box = el.getBoundingClientRect(), cs = getComputedStyle(el)
      if (el.matches(POPUPS) && !el.matches('.tw-cm,.tw-draft,.tw-dim') && (box.left < frame.left - 1 || box.right > frame.right + 1 || box.top < frame.top - 1 || box.bottom > frame.bottom + 1)) offcanvas.push({ cls: describe(el), box: [Math.round((box.left - frame.left) / scale), Math.round((box.top - frame.top) / scale), Math.round((box.right - frame.left) / scale), Math.round((box.bottom - frame.top) / scale)] })
      const clipX = cs.overflowX !== 'visible', clipY = cs.overflowY !== 'visible'
      if (!clipX && !clipY) continue
      if (el.clientWidth > 420 && el.clientHeight > 180) continue
      const text = el.textContent.replace(/\s+/g, ' ').trim()
      if (!text) continue
      if (clipX && el.scrollWidth > el.clientWidth + 1) clipped.push({ cls: describe(el), axis: 'x', text: text.slice(0, 50), over: el.scrollWidth - el.clientWidth, ellipsis: cs.textOverflow === 'ellipsis' })
      else if (clipY && el.scrollHeight > el.clientHeight + 3) clipped.push({ cls: describe(el), axis: 'y', text: text.slice(0, 50), over: el.scrollHeight - el.clientHeight })
    }
    let caption = null
    const cap = document.querySelector('.tour-caption'), box = view()?.getBoundingClientRect()
    if (cap && box) { const c = cap.getBoundingClientRect(); if (c.left < box.left + 4 || c.right > box.right - 4 || cap.scrollWidth > cap.clientWidth + 1) caption = { overflow: cap.textContent.trim(), width: Math.round(c.width), view: Math.round(box.width) } }
    send('scan', { clipped, offcanvas, caption })
  }
  // 小节开场：复位以后、画面揭开之前（揭开在 80 毫秒），上一节的弹层都该没了；左上角写的是这一节。
  const opening = () => {
    const root = world(), leftovers = root ? [...root.querySelectorAll(POPUPS)].filter(visible).map(describe) : []
    const label = document.querySelector('.tour-part b')?.textContent.trim()
    send('opening', { leftovers, label, titled: Boolean(document.querySelector('.tour-title')) })
  }
  const wrap = stage => {
    if (stage.__audited) return
    stage.__audited = true
    const { move, click, press, release, place } = stage
    stage.move = (target, options = {}) => {
      if (typeof target === 'string') { const node = world()?.querySelector(target); if (!node || getComputedStyle(node).display === 'none') send('move-missing', { target }) }
      return move(target, options).then(value => { last = { target: typeof target === 'string' ? target : { x: Math.round(target.x), y: Math.round(target.y) }, at: options.at || null }; return value })
    }
    stage.click = (kind = 'left') => { send('click', { info: { kind, ...check() } }); setTimeout(scan, 260); return click(kind) }
    stage.press = () => { send('press', { info: check() }); return press() }
    stage.release = () => { send('release', { info: { hit: hit(tip()) } }); return release() }
    stage.place = point => {
      const before = tip()
      const result = place(point)
      // place 只改坐标，下一帧才画：比较画布坐标。
      requestAnimationFrame(() => { const after = tip(); const distance = Math.hypot(after.x - before.x, after.y - before.y); if (before.shown && distance > 30) send('teleport', { info: { distance: Math.round(distance), to: point } }) })
      return result
    }
  }
  for (const lesson of mod.LESSONS) {
    const play = lesson.play, chapter = owner.get(lesson.id)
    if (!chapter) continue
    lesson.play = async (stage, scene, say) => {
      wrap(stage)
      const index = place.get(lesson.id)
      // 一课的第一个小节开场，就是这一课的又一遍。
      if (index === 0) loops[chapter.id] = (loops[chapter.id] || 0) + 1
      ctx = { chapter: chapter.id, part: lesson.id, loop: loops[chapter.id] || 1 }; last = null
      send('start', { steps: lesson.steps, index, count: chapter.parts.length })
      setTimeout(opening, 50)
      await play(stage, scene, caption => { say(caption); send('say', { text: typeof caption === 'string' ? caption : caption.text }); setTimeout(scan, 520) })
      scan()
      send('end')
    }
  }
  return mod.CHAPTERS.map(item => ({ id: item.id, title: item.title, parts: item.parts.map(part => ({ id: part.id, steps: part.steps })) }))
})

await page.getByRole('button', { name: '打开设置', exact: true }).click()
await page.getByRole('button', { name: '使用教程', exact: true }).click()
await page.locator('.tour.full .tour-view').waitFor()
await page.waitForTimeout(500)
const box = await page.locator('.tour.full .tour-view').boundingBox()
clip = { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
report.view = clip
// 截图时先拍一张整个教程窗口（左边的课程列表也在里面）。
if (shots) {
  const whole = await page.locator('.tour.full .tour-dialog').boundingBox()
  await page.screenshot({ path: resolve(out, `tour-audit-${name}-${tag}-dialog.png`), clip: { x: Math.round(whole.x), y: Math.round(whole.y), width: Math.round(whole.width), height: Math.round(whole.height) } }).catch(error => report.errors.push(`shot dialog: ${error.message}`))
}

for (const chapter of chapters) {
  if (only && !only.includes(chapter.id)) continue
  const first = chapter.parts[0].id, finale = chapter.parts.at(-1).id
  const started = until(event => event.type === 'start' && event.chapter === chapter.id && event.part === first && event.loop === 1, 30000)
  started.catch(() => {})
  try { await page.locator('.tour-list button').filter({ has: page.locator('b', { hasText: new RegExp(`^${chapter.title}$`) }) }).first().click({ timeout: 20000 }) } catch (error) { report.errors.push(`${chapter.id} 点课程列表：${error.message.split('\n').slice(0, 6).join(' | ')}`) }
  try {
    await started
    for (let loop = 1; loop <= loops; loop++) await until(event => event.type === 'end' && event.chapter === chapter.id && event.part === finale && event.loop === loop, 240000)
    // 再等下一遍的第一个小节开场：最后一个小节 → 第一个小节的复位也要查到。
    if (loops > 1) await until(event => event.type === 'opening' && event.chapter === chapter.id && event.part === first && event.loop === loops + 1, 5000).catch(() => {})
  } catch (error) { report.errors.push(`${chapter.id}: ${error.message}`) }
  await Promise.all([...pending])
}
await Promise.all([...pending])
await writeFile(resolve(out, `tour-audit-${name}-${tag}.json`), JSON.stringify(report, null, 1))

// 摘要：每个小节一行；有毛病的接在后面。
const lines = [], problems = []
for (const entry of Object.values(report.parts)) {
  const chapter = chapters.find(item => item.id === entry.chapter), index = chapter.parts.findIndex(item => item.id === entry.part)
  entry.loops.forEach((run, at) => {
    if (!run) return
    const bad = run.events.filter(item => item.bad), missing = run.events.filter(item => item.t === 'missing'), caps = run.events.filter(item => item.t === 'caption')
    const covered = run.events.filter(item => item.covered), jumps = run.events.filter(item => item.t === 'teleport')
    // 片头盖着的时候（点开一课的第一个小节）不显示小节标签；只有一个小节的课也不显示。
    const wantLabel = chapter.parts.length > 1 && !run.titled ? `${index + 1} / ${chapter.parts.length}` : undefined
    const issues = [], extra = at >= loops
    // 多放的那一遍只为查循环复位：只看开场，不数拍。
    if (!extra && run.beats !== entry.steps) issues.push(`拍数 ${run.beats}≠${entry.steps}`)
    if (bad.length) issues.push(`点偏 ${JSON.stringify(bad.map(item => ({ target: item.target, at: item.at, bad: item.bad, hit: item.hit })))}`)
    if (missing.length) issues.push(`缺目标 ${missing.map(item => item.target).join(' ')}`)
    if (caps.length) issues.push(`字幕出画 ${JSON.stringify(caps)}`)
    if (run.leftovers.length) issues.push(`开场残留 ${[...new Set(run.leftovers)].join(' ')}`)
    if (run.label !== wantLabel && !(run.label === undefined && wantLabel === undefined)) issues.push(`小节标签 ${run.label ?? '无'}≠${wantLabel ?? '无'}`)
    const line = `${entry.chapter}/${entry.part} L${at + 1}${extra ? '（复位）' : `: 拍 ${run.beats}/${entry.steps}`}${issues.length ? `  ✗ ${issues.join('；')}` : '  ✓'}`
    lines.push(line)
    if (issues.length) problems.push(line)
    const info = []
    if (covered.length) info.push(`被盖住 ${JSON.stringify(covered.map(item => ({ target: item.target, by: item.covered })))}`)
    if (jumps.length) info.push(`瞬移 ${JSON.stringify(jumps.map(item => item.distance))}`)
    const clipped = Object.values(run.clipped)
    if (clipped.length) info.push(`裁字 ${clipped.map(item => `${item.cls} [${item.axis}${item.ellipsis ? '…' : ''} +${item.over}] ${item.text}`).join(' / ')}`)
    const off = Object.values(run.offcanvas)
    if (off.length) info.push(`出画布 ${off.map(item => `${item.cls} ${item.box}`).join('; ')}`)
    for (const item of info) lines.push(`    · ${item}`)
  })
}
// 每一课都该放到：没有记录的课算问题。
for (const chapter of chapters) if (!(only && !only.includes(chapter.id))) for (const part of chapter.parts) if (!report.parts[`${chapter.id}/${part.id}`]) problems.push(`${chapter.id}/${part.id}: 没放到`)
const errors = [...new Set(report.errors)]
if (errors.length) { lines.push(`错误：\n  ${errors.join('\n  ')}`); problems.push(...errors) }
lines.push(problems.length ? `✗ ${name}：${problems.length} 处问题` : `✓ ${name}：全部通过`)
await writeFile(resolve(out, `tour-audit-${name}-${tag}.txt`), lines.join('\n'))
console.log(lines.join('\n'))
await browser.close()
await Promise.race([server.close(), new Promise(done => setTimeout(done, 3000))])
process.exit(problems.length ? 1 : 0)

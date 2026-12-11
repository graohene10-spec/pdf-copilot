// 放映时的页面缩略图栏（PresentRail）：浏览器预览（Vite + 仓库里的浏览器 mock）里的检查。合成的测试书，不用真书、不调任何模型，非本机请求一律 abort。
//   node scripts/present-rail-ui-check.mjs <输出目录> [section…]
// section：flow mixed shots（不写就全跑）。flow：进放映 → 叫出栏 → 当前页高亮 → 点第 N 页 → 翻页后高亮跟着走并滚到看得见 →
// 600 页只画视口附近 → End / Home、快速滚动 → Esc 收栏不退放映 → 退出放映后目录面板照旧；mixed：横向、旋转、扫描、大小不一的页；
// shots：两种窗口大小、深浅色、各风格的截图。结果写在 <输出目录>/report.json。端口 1640–1659（PRESENT_PORT，默认 1642）。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startVite, launch, newPage, seed, setAppearance, openDoc, sleep, settled } from './constructivist/lib.mjs'

const [outArg, ...only] = process.argv.slice(2)
if (!outArg) { console.error('用法：node scripts/present-rail-ui-check.mjs <输出目录> [flow mixed shots]'); process.exit(2) }
const OUT = resolve(outArg); mkdirSync(OUT, { recursive: true })
const SECTIONS = only.length ? only : ['flow', 'mixed', 'shots']
const results = [], numbers = {}, errorsAll = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`) }
const save = () => writeFileSync(join(OUT, 'report.json'), JSON.stringify({ passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, numbers, errors: errorsAll, results }, null, 1))
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.png`), caret: 'hide' })

/** 横竖、旋转、扫描、大小不一的 8 页：每页写着自己的编号和旋转，左上角一块红色标记方向。 */
function mixedPdf() {
  const objects = []
  const add = value => { objects.push(value); return objects.length }
  add(''); add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const scanBytes = []
  for (let y = 0; y < 260; y++) for (let x = 0; x < 200; x++) scanBytes.push(y % 14 < 5 && x > 16 && x < 184 && (x * 7 + y) % 23 > 4 ? 40 : 238)
  const scan = add(`<< /Type /XObject /Subtype /Image /Width 200 /Height 260 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${scanBytes.length * 2 + 1} >>\nstream\n${Buffer.from(scanBytes).toString('hex')}>\nendstream`)
  const specs = [[595, 842, 0], [842, 595, 0], [595, 842, 90], [300, 300, 0], [200, 842, 0], [612, 792, 180], [500, 650, 0, true], [842, 595, 270]]
  const pages = specs.map(([width, height, rotate, scanned], index) => {
    const label = `Page ${index + 1}${rotate ? ` / Rotate ${rotate}` : ''}${scanned ? ' / scan' : ''}`
    const size = Math.min(40, width / 8)
    const drawing = scanned ? `q ${width} 0 0 ${height} 0 0 cm /Im1 Do Q\nBT /F1 ${size} Tf 0 0 1 rg 30 ${height - 70} Td (${label}) Tj ET`
      : `0.9 0.95 1 rg 0 0 ${width} ${height} re f\n1 0 0 rg 20 ${height - 20 - Math.min(80, height / 6)} ${Math.min(80, width / 4)} ${Math.min(80, height / 6)} re f\nBT /F1 ${size} Tf 0 g 30 ${height / 2} Td (${label}) Tj ET\n0 0 0.6 RG 4 w 10 10 ${width - 20} ${height - 20} re S`
    const content = add(`<< /Length ${Buffer.byteLength(drawing)} >>\nstream\n${drawing}\nendstream`)
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}]${rotate ? ` /Rotate ${rotate}` : ''} /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im1 ${scan} 0 R >> >> /Contents ${content} 0 R >>`)
  })
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[1] = `<< /Type /Pages /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  let body = '%PDF-1.7\n'
  const offsets = []
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(body)); body += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return { data: Buffer.from(body), ratios: specs.map(([width, height, rotate]) => rotate % 180 ? height / width : width / height) }
}
const MIXED = mixedPdf()
const MIXED_NAME = '横竖旋转扫描混排.pdf'

/** 栏的状态：当前页（页码框里的数）、高亮的那一项、它在不在栏里看得见、画好了哪些页。 */
const railState = page => page.evaluate(() => {
  const rail = document.querySelector('.present-rail')
  const input = document.querySelector('.pdf-reader.presenting .reader-page-control input')
  if (!rail) return { rail: false, page: Number(input?.value) || null }
  const box = rail.getBoundingClientRect(), selected = rail.querySelectorAll('[aria-selected="true"]')
  const at = selected[0]?.querySelector('.rail-frame')?.getBoundingClientRect()
  const imgs = [...rail.querySelectorAll('.rail-frame > img')].map(img => Number(img.closest('[data-page]').dataset.page)).sort((a, b) => a - b)
  return { rail: true, page: Number(input?.value) || null, selected: selected.length === 1 ? Number(selected[0].dataset.page) : [...selected].map(e => e.dataset.page), visible: !!at && at.top >= box.top - 1 && at.bottom <= box.bottom + 1,
    imgs, drawing: rail.dataset.drawing || null, width: Math.round(box.width), left: Math.round(box.left), items: rail.querySelectorAll('[role="option"]').length, focus: rail.contains(document.activeElement) }
})
/** 等栏里画完：没有在画的页、画好的张数 1.2 秒不变。 */
async function railSettled(page, timeout = 25000) {
  const start = Date.now(); let last = '', stable = 0
  while (Date.now() - start < timeout) {
    const state = await railState(page)
    const key = JSON.stringify([state.imgs?.length, state.drawing])
    if (!state.drawing && key === last) { if (++stable >= 6) return state } else stable = 0
    last = key; await sleep(200)
  }
  return railState(page)
}
/** 记下栏画过的每一页（data-drawing 的每次变化）和长任务。 */
const instrument = page => page.evaluate(() => {
  if (window.__rail) return
  window.__rail = { drawn: [], long: [] }
  new MutationObserver(records => { for (const record of records) { const value = record.target.dataset?.drawing; if (value) window.__rail.drawn.push({ page: Number(value), t: performance.now() }) } }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-drawing'] })
  new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__rail.long.push({ t: entry.startTime, ms: Math.round(entry.duration) }) }).observe({ type: 'longtask' })
})
const drawnSince = (page, t) => page.evaluate(t => window.__rail.drawn.filter(entry => entry.t >= t).map(entry => entry.page), t)
const now = page => page.evaluate(() => performance.now())
const typePage = async (page, number) => {
  const input = page.locator('.pdf-reader:not([hidden]) .reader-page-control input:visible').first()
  await input.fill(String(number)); await input.press('Enter'); await sleep(900)
  await page.evaluate(() => document.activeElement?.blur())
}
const outlineInfo = page => page.evaluate(() => {
  const panel = document.querySelector('.document-outline:not(.present-rail)')
  const scroll = document.querySelector('.pdf-reader:not(.presenting) .pdf-scroll') || document.querySelector('.pdf-scroll')
  return { panel: !!panel, buttons: panel?.querySelectorAll('button').length || 0, scrollTop: panel ? Math.round(panel.scrollTop) : null, width: panel ? Math.round(panel.getBoundingClientRect().width) : null,
    inline: scroll ? ['left', 'top', 'width', 'height'].filter(name => scroll.style.getPropertyValue(name)) : null, rail: !!document.querySelector('.present-rail') }
})
/** 放映的页面放得下：当前页整页在阅读区里。 */
const pageFits = page => page.evaluate(() => {
  const viewport = document.querySelector('.pdf-reader.presenting .pdf-viewport')?.getBoundingClientRect()
  const number = document.querySelector('.pdf-reader.presenting .reader-page-control input')?.value
  const slot = document.querySelector(`.pdf-reader.presenting .page-slot[data-page="${number}"]`)?.getBoundingClientRect()
  return !!viewport && !!slot && slot.left >= viewport.left - 1 && slot.right <= viewport.right + 1 && slot.top >= viewport.top - 1 && slot.bottom <= viewport.bottom + 1
})
/** 从改页码框到那一页画好（page-ready）的毫秒数。 */
const jumpTime = (page, target) => page.evaluate(async target => {
  const input = document.querySelector('.pdf-reader.presenting .reader-page-control input')
  const start = performance.now()
  input.value = String(target); input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change'))
  for (;;) {
    await new Promise(resolve => requestAnimationFrame(resolve))
    const slot = document.querySelector(`.pdf-reader.presenting .page-slot[data-page="${target}"]`)
    if (slot?.classList.contains('page-ready') && !slot.classList.contains('pdf-preview')) return Math.round(performance.now() - start)
    if (performance.now() - start > 15000) return -1
  }
}, target)
const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]

const { server, origin } = await startVite(Number(process.env.PRESENT_PORT || process.env.UI_CHECK_PORT || 1642))
const browser = await launch()
async function session(options, seedOptions) {
  const s = await newPage(browser, { origin, ...options })
  await s.page.addInitScript(() => { try { localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
  await s.page.goto(origin)
  await seed(s.page, { style: 'warm', theme: 'light', manifold: false, extra: [{ name: MIXED_NAME, type: 'application/pdf', data: MIXED.data }], ...seedOptions })
  return s
}
/** 打开一本书，目录面板开着（openDoc 只看有没有 .document-outline，换书时补一下）。 */
async function openWithOutline(page, name) {
  await openDoc(page, name, { outline: true, assistant: false })
  if (!(await page.locator('.document-outline:visible').count())) { await page.locator('.reader-tools button:visible', { hasText: '目录' }).first().click(); await sleep(900) }
}
async function present(page, width, height) {
  // 焦点留在工具条的按钮上，按 F5 后工具条会因为焦点环一直钉着：先放开焦点。
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('F5'); await page.locator('.pdf-reader.presenting').first().waitFor(); await sleep(2200); await settled(page)
  await page.mouse.move(width * .6, height / 2); await sleep(700)
}
async function unpresent(page) {
  if (await page.locator('.pdf-reader.presenting').count()) { await page.keyboard.press('F5'); await sleep(1600); await settled(page) }
}

try {
  // ---------------------------------------------------------------- 流程：600 页的书
  if (SECTIONS.includes('flow')) {
    const width = 1280, height = 800
    const s = await session({ width, height }), { page } = s
    await openWithOutline(page, 'refbook.pdf')
    await typePage(page, 300)
    await page.evaluate(() => { const panel = document.querySelector('.document-outline'); panel.scrollTop = 420 })
    const before = await outlineInfo(page)
    check('放映前：目录面板开着、有目录项', before.panel && before.buttons > 20, before)
    await instrument(page)
    const t0 = await now(page)
    await present(page, width, height)
    let state = await railState(page)
    check('进放映：目录的位置换成缩略图栏，目录面板不在了', state.rail && !(await outlineInfo(page)).panel, state)
    check('缩略图栏在左边、和目录面板一样宽', state.width === before.width && state.left < 20, { width: state.width, outline: before.width, left: state.left })
    check('600 页一项不少', state.items === 600, state.items)
    check('当前页高亮正确，并且在栏里看得见', state.selected === state.page && state.visible, { page: state.page, selected: state.selected, visible: state.visible })
    state = await railSettled(page)
    const first = state.imgs
    numbers.firstOpen = { page: state.page, drawn: first.length, range: [first[0], first.at(-1)], drawOrder: (await drawnSince(page, t0)).slice(0, 12) }
    check('600 页：只画了视口附近的小图', first.length > 3 && first.length <= 30 && first.every(n => Math.abs(n - state.page) <= 15), numbers.firstOpen)
    const order = (await drawnSince(page, t0)).slice(0, 3)
    check('先画当前页附近的', order.length && Math.abs(order[0] - state.page) <= 2, order)
    check('当前页的小图画出来了', first.includes(state.page))

    // 点一项
    const target = state.page + 2
    await page.locator(`.present-rail [role="option"][data-page="${target}"]`).click()
    await sleep(1200)
    state = await railState(page)
    check(`点第 ${target} 页的小图：放映跳过去，高亮跟着走`, state.page === target && state.selected === target && state.visible, state)
    check('点过以后焦点在栏里', state.focus)
    check('页面整页放在阅读区里', await pageFits(page))

    // 焦点在栏里按 ↓ ↑：放映照常翻页，高亮跟着走并滚到看得见
    for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowDown'); await sleep(500) }
    await sleep(700)
    state = await railState(page)
    check('焦点在栏里按 4 下 ↓：往后翻 4 页，高亮跟着走并在栏里看得见', state.page === target + 4 && state.selected === target + 4 && state.visible, state)
    await page.keyboard.press('ArrowUp'); await sleep(1100)
    state = await railState(page)
    check('再按 ↑：回一页', state.page === target + 3 && state.selected === target + 3 && state.visible, state)
    await page.keyboard.press('ArrowRight'); await sleep(1100)
    state = await railState(page)
    check('→ 照样翻页（不抢放映的翻页键）', state.page === target + 4 && state.selected === target + 4, state)

    // End / Home：平滑滚动经过每一页，最考验排队
    const heap0 = await page.evaluate(() => performance.memory?.usedJSHeapSize || 0)
    const t1 = await now(page)
    await page.keyboard.press('End'); await sleep(2500)
    state = await railSettled(page)
    const afterEnd = await drawnSince(page, t1)
    check('End：到最后一页，高亮在最后一项并看得见', state.page === 600 && state.selected === 600 && state.visible, { page: state.page, selected: state.selected, visible: state.visible })
    check('End 途中只画了最后一屏附近的', afterEnd.length <= 30 && afterEnd.every(n => n >= 570), afterEnd)
    const t2 = await now(page)
    await page.keyboard.press('Home'); await sleep(2500)
    state = await railSettled(page)
    const afterHome = await drawnSince(page, t2)
    check('Home：回到第 1 页，高亮在第 1 项并看得见', state.page === 1 && state.selected === 1 && state.visible, { page: state.page, selected: state.selected })
    check('Home 途中只画了开头附近的', afterHome.length <= 30 && afterHome.every(n => n <= 30), afterHome)

    // 快速滚动缩略图栏：滚轮连拨，记长任务和帧间隔
    const rail = await page.locator('.present-rail').boundingBox()
    await page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2)
    const t3 = await now(page)
    await page.evaluate(() => { window.__frames = []; let last = performance.now(); const tick = t => { window.__frames.push(t - last); last = t; if (window.__frames.length < 600) requestAnimationFrame(tick) }; requestAnimationFrame(tick) })
    for (let i = 0; i < 60; i++) { await page.mouse.wheel(0, 900); await sleep(16) }
    const scrollEnd = await now(page)
    const during = await drawnSince(page, t3)
    state = await railSettled(page)
    const fling = await page.evaluate(({ t3, scrollEnd }) => ({ long: window.__rail.long.filter(entry => entry.t >= t3 && entry.t <= scrollEnd + 200).map(entry => entry.ms), maxFrame: Math.round(Math.max(...window.__frames.slice(1, 120))), frames: window.__frames.length }), { t3, scrollEnd })
    const scrolled = await page.evaluate(() => { const r = document.querySelector('.present-rail'); const box = r.getBoundingClientRect(); return [...r.querySelectorAll('[role="option"]')].filter(e => { const b = e.getBoundingClientRect(); return b.bottom > box.top && b.top < box.bottom }).map(e => Number(e.dataset.page)) })
    numbers.fling = { ...fling, drawnWhileScrolling: during.length, visibleAfter: [scrolled[0], scrolled.at(-1)], drawnAfter: state.imgs.filter(n => n >= scrolled[0] - 12 && n <= scrolled.at(-1) + 12).length }
    check('快速滚动缩略图栏：滚的途中不开画（停下来再画）', during.length <= 1, numbers.fling)
    check('快速滚动：没有超过 100ms 的长任务', fling.long.every(ms => ms < 100), fling.long)
    check('停下来后看得见的那几页画出来了', scrolled.every(n => state.imgs.includes(n)), { visible: scrolled, imgs: state.imgs.filter(n => n >= scrolled[0] - 3 && n <= scrolled.at(-1) + 3) })
    check('放映没跟着栏滚（还在第 1 页）', state.page === 1, state.page)
    const heap1 = await page.evaluate(() => performance.memory?.usedJSHeapSize || 0)
    numbers.memory = { heapBeforeMB: +(heap0 / 1048576).toFixed(1), heapAfterMB: +(heap1 / 1048576).toFixed(1), thumbnailsKept: state.imgs.length, drawnTotal: (await drawnSince(page, 0)).length }
    check('画过的小图数量有上限（≤ 240）', state.imgs.length <= 240, numbers.memory)

    // 阅读器画页时栏不抢：远跳到某页、等它画好的时间，栏开着和关着比
    const open = [], closed = []
    for (const [index, number] of [120, 360, 480, 240, 540].entries()) { open.push(await jumpTime(page, number)); await railSettled(page, 8000); if (index === 0) await sleep(300) }
    await page.locator('.present-rail').focus(); await page.keyboard.press('Escape'); await sleep(900)
    state = await railState(page)
    check('焦点在栏里按 Esc：收起栏，不退出放映', !state.rail && (await page.locator('.pdf-reader.presenting').count()) === 1, state)
    for (const number of [130, 370, 490, 250, 550]) { closed.push(await jumpTime(page, number)); await sleep(1200) }
    numbers.jump = { railOpen: open, railClosed: closed, medianOpen: median(open), medianClosed: median(closed) }
    check('远跳后那一页画好的时间：栏开着不比关着慢多少（中位数差 < 150ms）', median(open) > 0 && median(closed) > 0 && median(open) - median(closed) < 150, numbers.jump)

    await page.keyboard.press('Control+Shift+KeyO'); await sleep(1200)
    state = await railState(page)
    check('放映中按目录快捷键：缩略图栏又出来，高亮在当前页', state.rail && state.selected === state.page && state.visible, state)
    await railSettled(page)
    await page.keyboard.press('F5'); await sleep(1800); await settled(page)
    const after = await outlineInfo(page)
    check('退出放映：目录面板回来，缩略图栏不在了', after.panel && after.buttons === before.buttons && !after.rail, after)
    check('退出放映：目录面板宽度照旧', after.width === before.width, { before: before.width, after: after.width })
    check('退出放映：阅读区没有留下冻结时写的位置', after.inline?.length === 0, after.inline)

    // 目录开着进出放映：目录面板回到原来滚到的地方
    await page.evaluate(() => { document.querySelector('.document-outline').scrollTop = 420 })
    const kept = (await outlineInfo(page)).scrollTop
    await present(page, width, height); await page.keyboard.press('F5'); await sleep(1800); await settled(page)
    const back = await outlineInfo(page)
    check('目录开着进出放映：目录面板回到原来滚到的地方', back.panel && Math.abs(back.scrollTop - kept) <= 1, { kept, back: back.scrollTop })
    check('进出放映后阅读区没有留下冻结时写的位置', back.inline?.length === 0, back.inline)
    // 放映中才打开目录：退出时目录面板定位到当前章节
    await page.locator('.reader-tools button', { hasText: '目录' }).first().click(); await sleep(900)
    await present(page, width, height)
    check('目录关着进放映：没有缩略图栏', !(await railState(page)).rail)
    await page.keyboard.press('Control+Shift+KeyO'); await sleep(1200)
    check('放映中打开：缩略图栏出来', (await railState(page)).rail)
    await page.keyboard.press('F5'); await sleep(1800); await settled(page)
    const centred = await page.evaluate(() => { const panel = document.querySelector('.document-outline'); const current = panel?.querySelector('button.current'); if (!panel || !current) return null; const a = panel.getBoundingClientRect(), b = current.getBoundingClientRect(); return b.top >= a.top && b.bottom <= a.bottom })
    check('放映中才打开的目录，退出放映后定位到当前章节', centred === true, centred)
    errorsAll.push(...s.errors)
    check('流程：没有页面错误', !s.errors.length, s.errors.slice(0, 5))
    await s.context.close(); save()
  }

  // ---------------------------------------------------------------- 横竖、旋转、扫描、大小不一（1.5 倍屏）
  if (SECTIONS.includes('mixed')) {
    const width = 1280, height = 800
    const s = await session({ width, height, scale: 1.5 }), { page } = s
    await openWithOutline(page, MIXED_NAME)
    await present(page, width, height)
    await railSettled(page)
    // 8 页在 800 高的栏里放不下，最后一页正好在「上下各一屏」的边上：滚到底再回来，8 页都该画好、留着。
    await page.evaluate(() => { const rail = document.querySelector('.present-rail'); rail.scrollTop = rail.scrollHeight })
    await sleep(400); await railSettled(page)
    await page.evaluate(() => { document.querySelector('.present-rail').scrollTop = 0 })
    await sleep(400)
    const state = await railSettled(page)
    check('混排书：8 页都画出来了（扫描页也是）', state.imgs.length === 8, state.imgs)
    const frames = await page.evaluate(() => [...document.querySelectorAll('.present-rail .rail-frame')].map(frame => { const box = frame.getBoundingClientRect(), img = frame.querySelector('img'); return { ratio: box.width / box.height, width: box.width, height: box.height, natural: img ? [img.naturalWidth, img.naturalHeight] : null } }))
    numbers.mixed = frames.map((frame, index) => ({ page: index + 1, expected: +MIXED.ratios[index].toFixed(3), shown: +frame.ratio.toFixed(3), css: [Math.round(frame.width), Math.round(frame.height)], bitmap: frame.natural }))
    check('混排书：每页的框和页面（含旋转）同比例', frames.every((frame, index) => Math.abs(frame.ratio / MIXED.ratios[index] - 1) < .03), numbers.mixed)
    check('混排书：位图按 1.5 倍屏画到框的大小', frames.every(frame => frame.natural && Math.abs(frame.natural[0] - frame.width * 1.5) <= 2), numbers.mixed.map(f => [f.css[0], f.bitmap?.[0]]))
    check('混排书：高瘦页不拉出一长条（最高 280）', frames.every(frame => frame.height <= 281), frames.map(f => Math.round(f.height)))
    check('混排书：缩略图宽约 150–200 CSS 像素', frames.some(frame => frame.width >= 150 && frame.width <= 200), frames.map(f => Math.round(f.width)))
    await shot(page, 'mixed-1280x800@1.5x-warm-light')
    errorsAll.push(...s.errors)
    check('混排书：没有页面错误', !s.errors.length, s.errors.slice(0, 5))
    await s.context.close(); save()
  }

  // ---------------------------------------------------------------- 截图
  if (SECTIONS.includes('shots')) {
    // 1000×700：窗口不到 1100 宽，目录面板（和栏）收窄到 172px。
    for (const [width, height] of [[2576, 1378], [1280, 800], [1000, 700]]) {
      const s = await session({ width, height }), { page } = s
      const looks = width === 1000 ? [['warm', 'light']] : [['warm', 'light'], ['warm', 'dark'], ['constructivist', 'light'], ['constructivist', 'dark']]
      if (width === 2576) looks.push(['glass', 'light'], ['crystal', 'light'], ['sketch', 'light'])
      for (const [style, theme] of looks) {
        await setAppearance(page, { style, theme })
        const tag = `${width}x${height}-${style}-${theme}`
        await openWithOutline(page, 'refbook.pdf')
        await typePage(page, 300)
        await present(page, width, height)
        await railSettled(page)
        const state = await railState(page)
        check(`截图 ${tag}：栏开着，当前页高亮且看得见`, state.rail && state.selected === state.page && state.visible, { page: state.page, selected: state.selected })
        await shot(page, `rail-${tag}`)
        if (['warm', 'constructivist'].includes(style)) {
          await page.evaluate(() => { const rail = document.querySelector('.present-rail'); rail.scrollTop += rail.clientHeight * 3 })
          await sleep(400); await railSettled(page)
          await shot(page, `rail-scrolled-${tag}`)
          await page.keyboard.press('F5'); await sleep(1500); await settled(page)
          await openWithOutline(page, MIXED_NAME)
          // 这本书上次读到哪页会记着：先回第 1 页再进放映（放映的缩放按进放映那一刻的当前页算，从横页进会整本按横页放）。
          await typePage(page, 1)
          await present(page, width, height); await railSettled(page)
          // 翻到第 2 页（横页）再拍：放映的是横页，栏里高亮的也是横页的小图。
          await page.keyboard.press('ArrowRight'); await sleep(800); await railSettled(page)
          const landscape = await railState(page)
          check(`截图 ${tag}：混排书翻到横页，高亮跟着`, landscape.page === 2 && landscape.selected === 2, { page: landscape.page, selected: landscape.selected })
          await shot(page, `rail-mixed-${tag}`)
        }
        await unpresent(page)
      }
      errorsAll.push(...s.errors)
      check(`截图 ${width}x${height}：没有页面错误`, !s.errors.length, s.errors.slice(0, 5))
      await s.context.close(); save()
    }
  }
} finally {
  save()
  await browser.close(); await server.close()
}
console.log(`\n${results.filter(r => r.ok).length} 过，${results.filter(r => !r.ok).length} 败`)
if (results.some(r => !r.ok)) process.exitCode = 1

// 「预览小窗钉住后跟着书页走」的界面检查：自己起一个不监听改动的 Vite，用 Edge 无痕打开应用，加入合成的 PDF 和 Markdown，
// 逐条量：钉住后小窗在书页的滚动层里、滚动时和它锚的那一页同步、缩放前后相对那一页的比例不变、切换按钮、拖动、
// 翻到很远再回来、放映进出、切文档再切回、目录栏和助手栏开合、没钉住的悬停预览照旧；Markdown 同样的几项；快速解释的卡片照旧。
// 有问题就以非 0 退出。
//
// 用法（在 desktop 目录下）：
//   node scripts/peek-follow-ui-check.mjs [port=1683] [shots=<截图目录>] [cache=<Vite 依赖缓存目录>] [size=1280x800] [only=pdf,md,explain]
//   port   只用 1680–1699。
//   shots  截图和结果（peek-follow-ui-check.json）放哪，默认 artifacts/peek-follow-ui-check。
//   cache  Vite 的依赖缓存，默认系统临时目录下 kaizhi-peek-follow-vite-<port>；不放进 node_modules。
//   dpr    屏幕缩放比例，默认 1（按 125%、150% 的屏幕量就给 1.25、1.5）。
//   only=gallery style=<glass|crystal|warm|sketch|constructivist> dark=<0|1>  不检查，只按这种风格、明暗截一套给人看的图。
// 页面只放行本机这个 Vite 的请求，别的一律拦掉：不碰任何 AI 服务和账号。
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { followPdf, FOLLOW_MD, FOLLOW_MD_LONG } from './peek-follow/fixtures.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
const port = Number(args.port || process.env.UI_CHECK_PORT || 1683)
if (!process.env.UI_CHECK_PORT && !(port >= 1680 && port <= 1699)) { console.error('需要 port=1680…1699'); process.exit(2) } // 统一入口给了端口就照它的
const shots = resolve(root, args.shots || process.env.UI_CHECK_OUT || 'artifacts/peek-follow-ui-check')
const cacheDir = resolve(args.cache || resolve(tmpdir(), `kaizhi-peek-follow-vite-${port}`))
const [width, height] = (args.size || '1280x800').split('x').map(Number)
const only = args.only ? args.only.split(',') : ['pdf', 'md', 'explain']
const dpr = Number(args.dpr || 1)
await mkdir(shots, { recursive: true })

const PDF = '跟着书页走.pdf', MD = '跟着正文走.md', MD_LONG = '跟着正文走（长文）.md'
const report = { passed: false, size: `${width}x${height}`, dpr, checks: [], numbers: {} }
const errors = []
const check = (name, detail) => { report.checks.push(detail === undefined ? name : `${name}：${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); console.log('✓', name, detail === undefined ? '' : (typeof detail === 'string' ? detail : JSON.stringify(detail))) }
const round = value => Math.round(value * 100) / 100
const near = (a, b, tolerance, what) => assert.ok(Math.abs(a - b) <= tolerance, `${what}：${round(a)} 和 ${round(b)} 差 ${round(Math.abs(a - b))}，应不超过 ${tolerance}`)

const { createServer } = await import('vite')
const server = await createServer({ root, configLoader: 'native', cacheDir, logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } } })
await server.listen()
const origin = `http://127.0.0.1:${port}`
const browser = await chromium.launch({ channel: 'msedge', headless: true })
report.browser = browser.version()
let page
const shot = async name => { await page.waitForTimeout(250); await page.screenshot({ path: resolve(shots, `${name}.png`) }) }
const wait = ms => page.waitForTimeout(ms)

async function open(context) {
  page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => { errors.push(`pageerror: ${error.message}`); console.log('页面报错', error.stack) })
  page.on('console', message => { if (message.type() === 'error' && !/net::ERR_FAILED|Failed to load resource/.test(message.text())) errors.push(`console: ${message.text().slice(0, 300)}`) })
  await page.route(/^https?:\/\//, route => route.request().url().startsWith(origin) ? route.continue() : route.abort())
  await page.goto(origin)
  await page.getByRole('button', { name: '打开设置', exact: true }).waitFor()
  await wait(500)
}
async function appearance(style, dark) {
  await page.evaluate(async ({ style, dark }) => {
    const url = part => performance.getEntriesByType('resource').map(item => item.name).find(name => name.includes(part)) || part
    const settings = await import(url('/src/settings/index.ts'))
    const api = settings.useSettings()
    await api.load()
    const value = JSON.parse(JSON.stringify(api.preferences.value))
    if (style) value.appearance.style = style
    value.appearance.theme = dark ? 'dark' : 'light'
    await api.save(value)
  }, { style, dark })
  await wait(700)
}
async function addDocument(name, mimeType, buffer) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '加入文档', exact: true }).click()
  await (await chooser).setFiles([{ name, mimeType, buffer }])
  if (mimeType === 'application/pdf') await page.locator('.reader-pane:visible .page-slot.page-ready').first().waitFor({ timeout: 60000 })
  else await page.locator('.reader-pane:visible .markdown-paper h1').waitFor()
  await wait(600)
}

// ---- 量位置：都在页面里一次读完（读之前不等下一帧），滚动之后立刻量得到的就是浏览器排版的结果，不是脚本追出来的 ----
/** 当前这个 PDF 阅读器：滚动层、每张小窗（屏幕上的框、父元素、锚的那一页的框、相对那一页的比例）。scrollBy：量之前先滚这么多。 */
const pdfState = (scrollBy = 0, scrollLeftBy = 0) => page.evaluate(({ scrollBy, scrollLeftBy }) => {
  const pane = [...document.querySelectorAll('.reader-pane')].find(element => element.offsetParent && element.querySelector('.pdf-scroll'))
  const layer = pane.querySelector('.pdf-scroll')
  if (scrollBy) layer.scrollTop += scrollBy
  if (scrollLeftBy) layer.scrollLeft += scrollLeftBy
  const box = element => { const rect = element.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }
  const slot = number => layer.querySelector(`.page-slot[data-page="${number}"]`)
  const peeks = [...document.querySelectorAll('.page-peek')].map(peek => {
    const rect = box(peek), style = getComputedStyle(peek)
    return { ...rect, title: peek.querySelector('.peek-title').textContent.trim(), pinned: peek.classList.contains('pinned'), docked: peek.classList.contains('docked'), away: peek.classList.contains('away'),
      inLayer: peek.parentElement === layer, parent: peek.parentElement.className || peek.parentElement.tagName, position: style.position, zIndex: style.zIndex, transform: style.transform, layoutWidth: peek.offsetWidth,
      scroll: peek.querySelector('.peek-scroll').scrollTop, canvases: peek.querySelectorAll('canvas').length,
      follow: ({ '固定在屏幕': '跟着书页走', '跟随书页': '停在屏幕上', '跟随正文': '停在屏幕上' })[peek.querySelector('.peek-follow')?.getAttribute('aria-label')] || null, tip: peek.querySelector('.peek-follow')?.dataset.tip || null }
  })
  const view = box(layer)
  return { view, scrollTop: layer.scrollTop, scrollLeft: layer.scrollLeft, scrollWidth: layer.scrollWidth, scrollHeight: layer.scrollHeight, clientWidth: layer.clientWidth, peeks, slots: Object.fromEntries([1, 2, 3, 12].map(number => [number, slot(number) ? box(slot(number)) : null])), hscroll: !!pane.querySelector('.pdf-hscroll') && getComputedStyle(pane.querySelector('.pdf-hscroll')).display !== 'none' }
}, { scrollBy, scrollLeftBy })
/** 小窗左上角相对那一页的比例。 */
const relTo = (peek, slot) => ({ x: (peek.left - slot.left) / slot.width, y: (peek.top - slot.top) / slot.height })
/** 小窗离它按比例该在的位置差多少像素。 */
const offBy = (peek, slot, rel) => Math.max(Math.abs(peek.left - (slot.left + rel.x * slot.width)), Math.abs(peek.top - (slot.top + rel.y * slot.height)))
async function hoverLink(locator) {
  await page.mouse.move(5, 5)
  await wait(350)
  await locator.hover()
  const card = page.locator('.page-peek:not(.pinned)')
  await card.waitFor()
  await card.locator('canvas, .md-peek-paper').first().waitFor()
  await wait(500)
}
async function pin() { await page.locator('.page-peek:not(.pinned) .peek-button').click(); await page.mouse.move(5, 5); await wait(200) }
const pdfLink = (pageNumber, index = 0) => page.locator(`.reader-pane:visible .page-slot[data-page="${pageNumber}"] button.pdf-link`).nth(index)
async function setZoom(percent) {
  await page.locator('.reader-pane:visible .reader-zoom .zoom-fit').first().dblclick(); await wait(300)
  const field = page.locator('.reader-pane:visible .reader-zoom .zoom-edit input').first(); await field.fill(String(Math.round(percent))); await field.press('Enter')
  await wait(1500)
}

/** 不经 AI，直接往记录里放一张钉在第 1 页上、跟着书页走的快速解释卡片（rel：在那一页的什么位置），重新载入后打开这份 PDF，它自己回到书页上。 */
async function seedCard(rel) {
  await page.evaluate(async ({ name, rel }) => {
    const url = part => performance.getEntriesByType('resource').map(item => item.name).find(item => item.includes(part)) || part
    const { library } = await import(url('/src/sdk/index.ts'))
    const doc = (await library.list()).find(item => item.name === name)
    await library.setSetting('explain.cards.v1', JSON.stringify({ [doc.id]: [{ id: 'check-card', term: '群', text: '带一个满足结合律、有单位元、每个元素都有逆元的运算的集合。这张卡片是检查脚本放的，用来量它跟着书页走时的位置。', page: 1, follow: 'page', rel }] }))
  }, { name: PDF, rel })
  await page.reload()
  await page.getByRole('button', { name: '打开设置', exact: true }).waitFor()
  await wait(800)
  await page.getByRole('button', { name: /全部文档/ }).click(); await wait(800)
  await page.getByRole('button', { name: `打开 ${PDF}`, exact: true }).click()
  await page.locator('.reader-pane:visible .page-slot.page-ready').first().waitFor({ timeout: 60000 })
  await page.locator('.explain-card.in-page').waitFor()
  await wait(1200)
}

try {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, colorScheme: 'light' })
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} })
  await open(context)
  await appearance('warm', false)

  if (only.includes('pdf')) {
    await addDocument(PDF, 'application/pdf', followPdf(30))
    await pdfLink(1).waitFor()
    await wait(800)

    // ---- 没钉住的悬停预览：还在工作区那一层、fixed、挂在链接下面；移开就收 ----
    await hoverLink(pdfLink(1))
    let state = await pdfState()
    let peek = state.peeks[0]
    const linkBox = await pdfLink(1).boundingBox()
    assert.equal(state.peeks.length, 1)
    assert.equal(peek.position, 'fixed'); assert.equal(peek.inLayer, false); assert.equal(peek.docked, false)
    assert.equal(peek.follow, null, '没钉住时不该有切换按钮')
    near(peek.left, linkBox.x, 1, '悬停预览左沿对着链接左端'); near(peek.top, linkBox.y + linkBox.height + 6, 1, '悬停预览在链接下面 6px')
    report.numbers.hover = { left: round(peek.left), top: round(peek.top), width: peek.width, parent: peek.parent, zIndex: peek.zIndex }
    await page.mouse.move(5, 5)
    await page.locator('.page-peek').waitFor({ state: 'detached' })
    check('没钉住的悬停预览：fixed、在工作区那一层、左沿对着链接、在链接下面 6px，移开就收', report.numbers.hover)

    // ---- 钉住：进了书页的滚动层，屏幕上的位置不跳 ----
    await hoverLink(pdfLink(1))
    const before = (await pdfState()).peeks[0]
    await pin()
    state = await pdfState(); peek = state.peeks[0]
    assert.equal(peek.inLayer, true, `钉住后父元素应该是书页滚动层，现在是 ${peek.parent}`)
    assert.equal(peek.position, 'absolute'); assert.equal(peek.docked, true)
    near(peek.left, before.left, 1, '钉住那一下横向不跳'); near(peek.top, before.top, 1, '钉住那一下纵向不跳')
    assert.equal(peek.follow, '跟着书页走'); assert.equal(peek.tip, '固定在屏幕')
    assert.ok(peek.canvases >= 1, '画好的书页还在')
    const rel = relTo(peek, state.slots[1])
    report.numbers.pin = { jump: [round(peek.left - before.left), round(peek.top - before.top)], rel: [round(rel.x * 1000) / 1000, round(rel.y * 1000) / 1000], zIndex: peek.zIndex, scrollWidthGrew: state.scrollWidth - state.clientWidth }
    check('钉住：父元素是 .pdf-scroll、absolute，屏幕位置不跳，标题栏出现「跟着书页走」按钮', report.numbers.pin)
    await shot('pdf-钉住-滚动前')

    // ---- 滚动：每次滚完立刻量，小窗和它锚的那一页挪得一样多；连滚多次不累积 ----
    const moves = []
    let last = state
    for (const step of [37, 120, 263, -90, 411, -57, 300]) {
      const now = await pdfState(step)
      const moved = now.peeks[0].top - last.peeks[0].top, slotMoved = now.slots[1].top - last.slots[1].top
      near(moved, -(now.scrollTop - last.scrollTop), 1, `滚 ${step}px 后小窗在屏幕上挪的距离`)
      near(moved, slotMoved, 1, `滚 ${step}px 后小窗和那一页的位移`)
      moves.push({ step, peek: round(moved), slot: round(slotMoved) })
      last = now
    }
    near(offBy(last.peeks[0], last.slots[1], rel), 0, 1, '滚了 7 次以后相对那一页的位置')
    report.numbers.scroll = { moves, driftAfter7: round(offBy(last.peeks[0], last.slots[1], rel)) }
    check('滚动同步：7 次滚动每次小窗的位移都等于那一页的位移，不累积误差', report.numbers.scroll)
    await shot('pdf-钉住-滚动后')
    await pdfState(-last.scrollTop)

    // ---- 缩放：小窗左上角相对那一页的比例不变，宽度按页宽比例变 ----
    const zooms = []
    const baseSlot = state.slots[1].width
    // 最后一档要放大到页比阅读区宽（能左右滚）：大窗口里 300% 还不够宽，用 400%。
    const wide = width > 1800 ? 400 : 300
    for (const percent of [200, 80, wide]) {
      await setZoom(percent)
      const now = await pdfState(), card = now.peeks[0], ratio = now.slots[1].width / baseSlot
      near(offBy(card, now.slots[1], rel), 0, 1, `缩放到 ${percent}% 后相对那一页的位置`)
      near(card.width, 420 * ratio, 1, `缩放到 ${percent}% 后小窗的宽度`)
      zooms.push({ percent, pageWidth: round(now.slots[1].width), peekWidth: round(card.width), expected: round(420 * ratio), off: round(offBy(card, now.slots[1], rel)) })
      if (percent === 200) await shot('pdf-放大到200')
      if (percent === wide) {
        // 放大后左右滚：也是一起走。
        const side = await pdfState(0, 140)
        near(side.peeks[0].left - now.peeks[0].left, side.slots[1].left - now.slots[1].left, 1, '左右滚动时小窗和那一页的位移')
        assert.ok(Math.abs(side.scrollLeft - now.scrollLeft) > 20, `放大到 ${wide}% 应该能左右滚`)
        zooms.at(-1).sideways = { scrolled: side.scrollLeft - now.scrollLeft, peek: round(side.peeks[0].left - now.peeks[0].left), slot: round(side.slots[1].left - now.slots[1].left) }
        await pdfState(0, -140)
      }
    }
    await setZoom(120)
    report.numbers.zoom = zooms
    check('缩放：比例不变（≤1px），宽度按页宽比例变；放大后左右滚也同步', zooms)

    // ---- 切换按钮：切到屏幕 → 不随滚动；切回书页 → 又跟着走；切换那一下位置不跳，里面滚到的位置、画好的页都在 ----
    await page.locator('.page-peek .peek-scroll').evaluate(element => { element.scrollTop = 77 })
    await wait(200)
    const docked = (await pdfState()).peeks[0]
    await page.locator('.page-peek .peek-follow').click(); await page.mouse.move(5, 5); await wait(200)
    let onScreen = (await pdfState()).peeks[0]
    assert.equal(onScreen.position, 'fixed'); assert.equal(onScreen.inLayer, false); assert.equal(onScreen.follow, '停在屏幕上'); assert.equal(onScreen.tip, '跟随书页')
    near(onScreen.left, docked.left, 1, '切到屏幕那一下横向不跳'); near(onScreen.top, docked.top, 1, '切到屏幕那一下纵向不跳')
    near(onScreen.scroll, 77, 1, '切到屏幕后里面滚到的位置'); assert.equal(onScreen.canvases, docked.canvases)
    near(onScreen.width, 420, .5, '停在屏幕上时是原来的宽度')
    const stay = await pdfState(180)
    near(stay.peeks[0].top, onScreen.top, .01, '停在屏幕上时滚动不动'); assert.ok(Math.abs(stay.slots[1].top - (await pdfState(-180)).slots[1].top) > 100)
    await shot('pdf-停在屏幕上')
    await page.locator('.page-peek .peek-follow').click(); await page.mouse.move(5, 5); await wait(200)
    const again = await pdfState(), back = again.peeks[0]
    assert.equal(back.inLayer, true); assert.equal(back.position, 'absolute'); assert.equal(back.follow, '跟着书页走')
    near(back.left, onScreen.left, 1, '切回书页那一下横向不跳'); near(back.top, onScreen.top, 1, '切回书页那一下纵向不跳')
    near(back.scroll, 77, 1, '切回书页后里面滚到的位置')
    const follows = await pdfState(150)
    near(follows.peeks[0].top - back.top, follows.slots[1].top - again.slots[1].top, 1, '切回书页后又跟着走')
    await pdfState(-150)
    report.numbers.toggle = { toScreen: [round(onScreen.left - docked.left), round(onScreen.top - docked.top)], toPage: [round(back.left - onScreen.left), round(back.top - onScreen.top)], innerScroll: [docked.scroll, onScreen.scroll, back.scroll], screenWidth: onScreen.width }
    check('切换：到屏幕后 fixed、滚动不动；回书页后又跟着走；两次切换位置都不跳，里面滚到的位置和画好的页都在', report.numbers.toggle)

    // ---- 拖动：跟着书页走时照样能拖，松手后记成相对那一页的新位置；拖到页外的空白处也跟着那一页 ----
    const drag = async (dx, dy) => {
      const head = await page.locator('.page-peek.pinned .peek-head').first().boundingBox()
      await page.mouse.move(head.x + 60, head.y + 15); await page.mouse.down(); await page.mouse.move(head.x + 60 + dx, head.y + 15 + dy, { steps: 8 }); await page.mouse.up()
      await page.mouse.move(5, 5); await wait(150)
    }
    const from = (await pdfState()).peeks[0]
    await drag(-130, 90)
    let dropped = await pdfState()
    near(dropped.peeks[0].left - from.left, -130, 1, '拖动的横向距离'); near(dropped.peeks[0].top - from.top, 90, 1, '拖动的纵向距离')
    let rel2 = relTo(dropped.peeks[0], dropped.slots[1])
    const afterScroll = await pdfState(210)
    near(offBy(afterScroll.peeks[0], afterScroll.slots[1], rel2), 0, 1, '拖动后滚动，仍在新位置')
    await pdfState(-210)
    await setZoom(170)
    const afterZoom = await pdfState()
    near(offBy(afterZoom.peeks[0], afterZoom.slots[1], rel2), 0, 1, '拖动后缩放，仍在新位置')
    await setZoom(120)
    // 拖到页的右边外面（页边的空白处）。空白处放不下整个小窗时，靠到滚动范围的右边上为止：不把阅读区撑出左右滚动。
    const here = await pdfState(), slotRight = here.slots[1].left + here.slots[1].width, rightLimit = here.view.left - here.scrollLeft + here.scrollWidth
    await drag(slotRight + 12 - here.peeks[0].left, 40)
    dropped = await pdfState()
    assert.ok(dropped.peeks[0].left >= Math.min(slotRight, rightLimit - dropped.peeks[0].width) - 1.5, '小窗应该在页的右边外面（空白处放不下整个时靠到滚动范围的右边上）')
    assert.ok(dropped.scrollWidth <= here.scrollWidth + 1, `拖到页边不该撑出左右滚动：${here.scrollWidth} → ${dropped.scrollWidth}`)
    rel2 = relTo(dropped.peeks[0], dropped.slots[1])
    await shot('pdf-拖到页边')
    const marginScroll = await pdfState(160)
    near(offBy(marginScroll.peeks[0], marginScroll.slots[1], rel2), 0, 1, '在页边的小窗滚动后仍跟着那一页')
    await pdfState(-160)
    report.numbers.drag = { moved: [round(dropped.peeks[0].left - here.peeks[0].left), round(dropped.peeks[0].top - here.peeks[0].top)], relAtMargin: [round(rel2.x * 1000) / 1000, round(rel2.y * 1000) / 1000], afterScroll: round(offBy(marginScroll.peeks[0], marginScroll.slots[1], rel2)), hscroll: dropped.hscroll, scrollWidthGrew: dropped.scrollWidth - dropped.clientWidth }
    check('拖动：按指针走，松手后相对那一页；滚动、缩放后仍对；拖到页边外也跟着那一页', report.numbers.drag)
    // 拖回页里，后面的检查接着用。
    await drag(-(dropped.peeks[0].left - dropped.slots[1].left) + 60, 0)
    const home = await pdfState()
    const rel3 = relTo(home.peeks[0], home.slots[1])

    // ---- 翻到很远再回来：页的外壳一直在，小窗还在原处，画好的页还在 ----
    const goTo = async number => { const field = page.locator('.reader-pane:visible .reader-page-control input'); await field.fill(String(number)); await field.press('Enter'); await wait(1200) }
    await goTo(27)
    const far = await pdfState()
    assert.equal(far.peeks[0].inLayer, true)
    assert.ok(far.peeks[0].top + far.peeks[0].height < far.view.top, '翻到第 27 页时小窗应该跟着第 1 页滚出去了')
    await goTo(1)
    const returned = await pdfState()
    near(offBy(returned.peeks[0], returned.slots[1], rel3), 0, 1, '翻到很远再回来后的位置')
    assert.equal(returned.peeks[0].canvases, home.peeks[0].canvases)
    report.numbers.farAndBack = { off: round(offBy(returned.peeks[0], returned.slots[1], rel3)), canvases: returned.peeks[0].canvases }
    check('翻到第 27 页再回第 1 页：小窗还在原处，里面画好的页还在', report.numbers.farAndBack)

    // ---- 同时钉两张：第二张锚在它自己的链接所在的那一页（第 2 页），各记各的 ----
    // 链接滚到阅读区中间：下面放得下，小窗挂在链接下面（落在第 2 页里）。
    await pdfLink(2).evaluate(element => element.scrollIntoView({ block: 'center' })); await wait(500)
    await hoverLink(pdfLink(2))
    await pin()
    let two = await pdfState()
    assert.equal(two.peeks.length, 2); assert.ok(two.peeks.every(item => item.inLayer && item.docked))
    const relB = relTo(two.peeks[1], two.slots[2])
    assert.ok(relB.y > 0 && relB.y < 1, '第二张应该在第 2 页的范围里')
    await shot('pdf-钉两张')
    const both = async what => { const now = await pdfState(); near(offBy(now.peeks[0], now.slots[1], rel3), 0, 1, `${what}后第一张的位置`); near(offBy(now.peeks[1], now.slots[2], relB), 0, 1, `${what}后第二张的位置`); return { first: round(offBy(now.peeks[0], now.slots[1], rel3)), second: round(offBy(now.peeks[1], now.slots[2], relB)), state: now } }
    await pdfState(-230)
    report.numbers.two = { afterScroll: (({ first, second }) => ({ first, second }))(await both('滚动')) }
    check('同时钉两张：都在滚动层里，第二张锚在第 2 页；滚动后各在各的位置', report.numbers.two)

    // ---- 各记各的：第二张改成停在屏幕上，第一张照旧跟着书页走；滚动时一张不动、一张跟着 ----
    const nameB = two.peeks[1].title
    assert.notEqual(nameB, two.peeks[0].title)
    const pick = state => ({ a: state.peeks.find(item => item.title !== nameB), b: state.peeks.find(item => item.title === nameB) })
    // 用键盘按：换了层以后焦点还在这个按钮上（再按一次就能切回来）。
    await page.locator('.page-peek').filter({ has: page.locator('.peek-title', { hasText: nameB }) }).locator('.peek-follow').evaluate(button => button.focus({ preventScroll: true }))
    await page.keyboard.press('Enter'); await wait(300)
    const focusKept = () => page.evaluate(name => !!document.activeElement?.classList.contains('peek-follow') && document.activeElement.closest('.page-peek').querySelector('.peek-title').textContent.trim() === name, nameB)
    assert.ok(await focusKept(), '用键盘切到屏幕上以后，焦点应该还在切换按钮上')
    const mixed = pick(await pdfState())
    assert.ok(mixed.a.inLayer && mixed.a.follow === '跟着书页走' && !mixed.b.inLayer && mixed.b.position === 'fixed' && mixed.b.follow === '停在屏幕上', JSON.stringify([mixed.a.parent, mixed.a.follow, mixed.b.parent, mixed.b.follow]))
    const mixedScrolled = pick(await pdfState(90))
    near(mixedScrolled.b.top - mixed.b.top, 0, .5, '停在屏幕上的那张滚动时不该动')
    near(mixedScrolled.a.top - mixed.a.top, -90, 1, '跟着书页走的那张滚动时跟着')
    await pdfState(-90)
    await page.keyboard.press('Enter'); await wait(300)
    assert.ok(await focusKept(), '用键盘切回书页以后，焦点应该还在切换按钮上')
    const mixedBack = await both('一张停在屏幕上再改回来')
    assert.ok(mixedBack.state.peeks.every(item => item.inLayer && item.follow === '跟着书页走'))
    report.numbers.mixed = { onScreenMoved: round(mixedScrolled.b.top - mixed.b.top), onPageMoved: round(mixedScrolled.a.top - mixed.a.top), back: { first: mixedBack.first, second: mixedBack.second }, focusKept: true }
    check('各记各的：一张改成停在屏幕上、另一张照旧跟着书页走，滚动时一张不动一张跟着；用键盘切换后焦点还在按钮上；改回来后两张都在原处', report.numbers.mixed)

    // ---- 放映：藏起来，而且不留在滚动层里（藏着也会撑大滚动范围）；退出后回到原处 ----
    await page.locator('.page-peek .peek-scroll').first().evaluate(element => { element.scrollTop = 55 })
    await wait(200)
    await page.keyboard.press('F5'); await wait(1800)
    const showing = await pdfState()
    assert.ok(await page.locator('.pdf-reader.presenting').count(), '应该进了放映')
    assert.ok(showing.peeks.every(item => item.away && !item.inLayer), JSON.stringify(showing.peeks.map(item => [item.away, item.parent])))
    assert.equal(await page.locator('.page-peek:visible').count(), 0)
    await page.keyboard.press('F5'); await wait(2200)
    assert.equal(await page.locator('.pdf-reader.presenting').count(), 0)
    const shown = await both('退出放映')
    assert.ok(shown.state.peeks.every(item => item.inLayer && !item.away))
    near(shown.state.peeks[0].scroll, 55, 1, '退出放映后里面滚到的位置')
    report.numbers.present = { hidden: showing.peeks.map(item => item.parent), back: { first: shown.first, second: shown.second }, innerScroll: shown.state.peeks[0].scroll }
    check('放映：两张都藏起来、挪出滚动层；退出后回到原处，里面滚到的位置还在', report.numbers.present)

    // ---- 切到文档库再切回来：跟着书页走的状态、位置、里面滚到的位置原样回来 ----
    await page.getByRole('button', { name: '文档库', exact: true }).click(); await wait(900)
    assert.equal(await page.locator('.page-peek').count(), 0, '阅读器收起时小窗也收起')
    await page.getByRole('tab', { name: PDF, exact: true }).click()
    await page.locator('.page-peek.pinned canvas').first().waitFor(); await wait(1500)
    const restored = await both('切走再切回来')
    assert.ok(restored.state.peeks.every(item => item.inLayer && item.docked && item.follow === '跟着书页走'))
    near(restored.state.peeks[0].scroll, 55, 1, '切回来后里面滚到的位置')
    report.numbers.switchDoc = { first: restored.first, second: restored.second, innerScroll: restored.state.peeks[0].scroll }
    check('切到文档库再切回来：两张都还跟着书页走，位置、里面滚到的位置原样', report.numbers.switchDoc)

    // ---- 栏目开合、窗口大小、适合宽度、双页：书页挪了、变大变小了，小窗跟着 ----
    const layout = {}
    const settleLayout = async what => { await wait(1600); const now = await both(what); layout[what] = { first: now.first, second: now.second, pageWidth: round(now.state.slots[1].width), peekWidth: round(now.state.peeks[0].width) }; return now }
    const outline = page.locator('.reader-pane:visible .reader-tools button', { hasText: '目录' }).first()
    /** 每张小窗里每张画布：横向多少像素、有没有画上字（竖着取一条，数深色的点）。 */
    const canvasInfo = () => page.evaluate(() => [...document.querySelectorAll('.page-peek')].map(peek => [...peek.querySelectorAll('.peek-page > canvas')].map(canvas => {
      const strip = canvas.getContext('2d').getImageData(Math.floor(canvas.width * .25), 0, 1, canvas.height).data
      let ink = 0
      for (let index = 0; index < strip.length; index += 4) if (strip[index] < 128) ink++
      return { width: canvas.width, ink }
    })))
    const plain = await canvasInfo()
    await outline.click(); await settleLayout('打开目录栏')
    await outline.click(); await settleLayout('收起目录栏')
    // 适合宽度：栏目开合时页宽跟着变，小窗的大小也跟着变。
    const fitted = await (async () => { await page.locator('.reader-pane:visible .reader-zoom .zoom-fit').first().click(); return settleLayout('改成适合宽度') })()
    // 放大后停一会儿，里面的书页按放大后的大小重画（画布的像素跟着变多），不是把原来的画面拉大。
    const grown = fitted.state.peeks[0].width / 420
    await page.waitForFunction(({ width, grown }) => { const canvas = document.querySelector('.page-peek .peek-page > canvas'); return canvas && Math.abs(canvas.width - width * grown) <= 3 }, { width: plain[0][0].width, grown }, { timeout: 8000 }).catch(() => {})
    await wait(600)
    const sharp = await canvasInfo()
    for (const [index, peek] of sharp.entries()) for (const [sheet, canvas] of peek.entries()) {
      near(canvas.width, plain[index][sheet].width * grown, 3, `放大到 ${round(grown)} 倍后第 ${index + 1} 张小窗第 ${sheet + 1} 张画布的像素宽`)
      assert.ok(canvas.ink > 0, '重画后的画布上有字')
    }
    await shot('pdf-适合宽度-重画清楚')
    report.numbers.sharp = { scale: round(grown), before: plain.map(peek => peek.map(canvas => canvas.width)), after: sharp.map(peek => peek.map(canvas => canvas.width)) }
    await outline.click(); await settleLayout('适合宽度下打开目录栏')
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await page.locator('.ai-pane').waitFor()
    const withPanes = await settleLayout('适合宽度下再打开助手栏')
    near(withPanes.state.peeks[0].width, 420 * withPanes.state.slots[1].width / home.slots[1].width, 1.5, '适合宽度下页变窄后小窗的宽度')
    await shot('pdf-目录和助手都开着')
    // 拖动助手栏的宽度：拖的时候整摞页跟着手实时缩放、松手才真正重排，小窗也要跟着。拖的途中只记录差多少，松手后要 ≤1px。
    const grip = await page.locator('.panel-resizer').first().boundingBox(), gx = grip.x + grip.width / 2, gy = grip.y + grip.height / 2
    const heldOff = async () => { await wait(120); const now = await pdfState(); return round(Math.max(offBy(now.peeks[0], now.slots[1], rel3), offBy(now.peeks[1], now.slots[2], relB))) }
    const whileDragging = []
    await page.mouse.move(gx, gy); await page.mouse.down()
    for (let step = 1; step <= 20; step++) { await page.mouse.move(gx - step * 4, gy); whileDragging.push(await heldOff()) }
    await page.mouse.up()
    const widened = await settleLayout('拖宽助手栏后松手')
    assert.ok(widened.state.slots[1].width < withPanes.state.slots[1].width - 20, '拖动应该让书页变窄了')
    // 拖出去又拖回原来的宽度再松手：书页的大小前后没变，小窗也得回到原处。
    await page.mouse.move(gx - 80, gy); await page.mouse.down()
    for (let step = 1; step <= 10; step++) await page.mouse.move(gx - 80 - step * 5, gy)
    for (let step = 9; step >= 0; step--) await page.mouse.move(gx - 80 - step * 5, gy)
    await wait(200); await page.mouse.up()
    await settleLayout('拖出去又拖回原宽度后松手')
    await page.locator('.panel-resizer').first().dblclick(); await settleLayout('双击恢复助手栏宽度')
    report.numbers.dragPanel = { whileDragging: Math.max(...whileDragging) }
    await page.getByRole('button', { name: '切换侧栏', exact: true }).click(); await settleLayout('收起侧栏')
    await page.getByRole('button', { name: '切换侧栏', exact: true }).click(); await settleLayout('展开侧栏')
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await settleLayout('关掉助手栏')
    await outline.click(); await settleLayout('适合宽度下收起目录栏')
    await page.setViewportSize({ width: width - 240, height: height - 120 }); await settleLayout('窗口缩小')
    await page.setViewportSize({ width, height }); await settleLayout('窗口还原')
    const viewMenu = async name => { await page.locator('.reader-pane:visible button[aria-label="页面视图"]').click(); await page.locator('.page-view-menu').getByRole('button', { name }).click(); await page.keyboard.press('Escape') }
    await viewMenu('双页'); await settleLayout('双页')
    await shot('pdf-双页')
    await viewMenu('单页'); await settleLayout('回到单页')
    // 缩到比钉住时还小（100%）：画布回到原来的像素，不白占着。
    await setZoom(100); await wait(1200)
    const shrunk = await canvasInfo()
    assert.deepEqual(shrunk.map(peek => peek.map(canvas => canvas.width)), plain.map(peek => peek.map(canvas => canvas.width)), '缩回去后画布回到原来的像素')
    assert.ok(shrunk.every(peek => peek.every(canvas => canvas.ink > 0)))
    report.numbers.sharp.shrunk = shrunk.map(peek => peek.map(canvas => canvas.width))
    check('放大后停一会儿，小窗里的书页按放大后的大小重画（像素跟着变多、有字）；缩回去后回到原来的像素', report.numbers.sharp)
    report.numbers.layout = layout
    check('目录栏、助手栏、侧栏开合，拖动助手栏的宽度，窗口缩放，适合宽度，双页 / 单页：每一步之后两张小窗离该在的位置都 ≤1px', { ...layout, '（只记录）拖动途中最多差': report.numbers.dragPanel.whileDragging })
    while (await page.locator('.page-peek.pinned').count()) await page.locator('.page-peek.pinned .peek-button').last().click()

    // ---- 同一本书左右各开一份：各管各的小窗，各进各的滚动层 ----
    await page.locator('.file-tab', { hasText: PDF }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: '在右侧再开一份' }).click()
    await page.waitForFunction(() => [...document.querySelectorAll('.pdf-scroll')].filter(element => element.offsetParent && element.querySelector('.page-slot[data-page="1"] button.pdf-link')).length === 2, null, { timeout: 60000 })
    await wait(1500)
    /** 左右两份（按屏幕上的左右排）：各自滚动层里的小窗、第 1 页的位置。scroll：量之前把第几份滚多少。 */
    const splitState = (scroll = -1, by = 0) => page.evaluate(({ scroll, by }) => {
      const layers = [...document.querySelectorAll('.pdf-scroll')].filter(element => element.offsetParent).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
      if (scroll >= 0) layers[scroll].scrollTop += by
      return layers.map(layer => ({ left: layer.getBoundingClientRect().left, width: layer.getBoundingClientRect().width, scrollTop: layer.scrollTop, slotTop: layer.querySelector('.page-slot[data-page="1"]').getBoundingClientRect().top,
        peeks: [...layer.querySelectorAll(':scope > .page-peek')].map(peek => ({ left: peek.getBoundingClientRect().left, top: peek.getBoundingClientRect().top, title: peek.querySelector('.peek-title').textContent.trim() })) }))
    }, { scroll, by })
    const paneLinks = await page.evaluate(() => [...document.querySelectorAll('.pdf-scroll')].filter(element => element.offsetParent).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map(layer => [...layer.querySelectorAll('.page-slot[data-page="1"] button.pdf-link')].map(link => { const rect = link.getBoundingClientRect(); return { x: rect.left + Math.min(40, rect.width / 2), y: rect.top + rect.height / 2 } })))
    const hoverAt = async point => { await page.mouse.move(5, 5); await wait(350); await page.mouse.move(point.x, point.y, { steps: 3 }); const card = page.locator('.page-peek:not(.pinned)'); await card.waitFor(); await card.locator('canvas').first().waitFor(); await wait(500) }
    await hoverAt(paneLinks[0][0]); await pin()
    await hoverAt(paneLinks[1][1]); await pin()
    let split = await splitState()
    assert.deepEqual(split.map(pane => pane.peeks.map(peek => peek.title)), [['第 3 页'], ['第 4 页']], '左边那份钉的小窗在左边的滚动层里，右边那份的在右边的滚动层里')
    await shot('pdf-左右各开一份')
    const splitLeft = await splitState(0, 120)
    near(splitLeft[0].peeks[0].top - split[0].peeks[0].top, -120, 1, '分屏：滚左边那份，左边的小窗跟着'); near(splitLeft[1].peeks[0].top - split[1].peeks[0].top, 0, .01, '分屏：滚左边那份，右边的小窗不动')
    const splitRight = await splitState(1, 80)
    near(splitRight[1].peeks[0].top - splitLeft[1].peeks[0].top, -80, 1, '分屏：滚右边那份，右边的小窗跟着'); near(splitRight[0].peeks[0].top - splitLeft[0].peeks[0].top, 0, .01, '分屏：滚右边那份，左边的小窗不动')
    report.numbers.split = { panes: split.map(pane => round(pane.width)), scrollLeftPane: [round(splitLeft[0].peeks[0].top - split[0].peeks[0].top), round(splitLeft[1].peeks[0].top - split[1].peeks[0].top)], scrollRightPane: [round(splitRight[0].peeks[0].top - splitLeft[0].peeks[0].top), round(splitRight[1].peeks[0].top - splitLeft[1].peeks[0].top)] }
    check('同一本书左右各开一份：各自钉的小窗在各自的滚动层里，滚哪一份只有那一份的小窗跟着动', report.numbers.split)
    while (await page.locator('.page-peek.pinned').count()) await page.locator('.page-peek.pinned .peek-button').last().click()
    await page.getByRole('button', { name: `关闭 ${PDF}（2） 标签`, exact: true }).click(); await wait(900)
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.pdf-scroll')].filter(element => element.offsetParent).length), 1)
  }

  if (only.includes('md')) {
    // ================= Markdown：钉住的小窗在正文的滚动层里，锚在链接所在的那一块上 =================
    await addDocument(MD, 'text/markdown', Buffer.from(FOLLOW_MD))
    const numbers = report.numbers.md = {}
    /** 每张小窗（按标题认）、它锚的那一块（anchors：标题 → [那一块开头的字, 链接的字]）、正文一个字现在多大。 */
    const mdState = (anchors = {}, scrollBy = 0) => page.evaluate(({ anchors, scrollBy }) => {
      const pane = [...document.querySelectorAll('.reader-pane')].find(element => element.offsetParent && element.querySelector('.markdown-scroll'))
      const layer = pane.querySelector('.markdown-scroll'), paper = layer.querySelector('.markdown-paper')
      if (scrollBy) layer.scrollTop += scrollBy
      const box = element => { const rect = element.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }
      const style = getComputedStyle(paper), em = parseFloat(style.fontSize) * (Number(paper.style.zoom) || 1)
      const peeks = Object.fromEntries([...document.querySelectorAll('.page-peek')].map(peek => {
        const computed = getComputedStyle(peek), title = peek.querySelector('.peek-title').textContent.trim(), spot = anchors[title]
        const link = spot && [...paper.querySelectorAll('.md-ref-link, a')].find(item => item.textContent.trim() === spot[1] && item.closest('[data-source-line]')?.textContent.trim().startsWith(spot[0]))
        const block = link?.closest('[data-source-line]')
        return [title, { ...box(peek), pinned: peek.classList.contains('pinned'), docked: peek.classList.contains('docked'), away: peek.classList.contains('away'), inLayer: peek.parentElement === layer, parent: peek.parentElement.className || peek.parentElement.tagName,
          position: computed.position, zIndex: computed.zIndex, layoutWidth: peek.offsetWidth, scroll: peek.querySelector('.peek-scroll').scrollTop, font: parseFloat(getComputedStyle(peek.querySelector('.md-peek-paper') || peek).fontSize),
          follow: ({ '固定在屏幕': '跟着书页走', '跟随书页': '停在屏幕上', '跟随正文': '停在屏幕上' })[peek.querySelector('.peek-follow')?.getAttribute('aria-label')] || null, tip: peek.querySelector('.peek-follow')?.dataset.tip || null, block: block ? { ...box(block), tag: block.tagName } : null }]
      }))
      return { view: box(layer), paper: box(paper), heavy: paper.classList.contains('heavy'), scrollTop: layer.scrollTop, scrollLeft: layer.scrollLeft, scrollHeight: layer.scrollHeight, clientHeight: layer.clientHeight, em, zoom: Number(paper.style.zoom) || 1, fontSize: parseFloat(style.fontSize), peeks }
    }, { anchors, scrollBy })
    /** 小窗离那一块左上角几个字远；按这个距离它该在哪、差多少像素。 */
    const emRel = (peek, em) => ({ x: (peek.left - peek.block.left) / em, y: (peek.top - peek.block.top) / em })
    const emOff = (peek, em, rel) => Math.max(Math.abs(peek.left - (peek.block.left + rel.x * em)), Math.abs(peek.top - (peek.block.top + rel.y * em)))
    const mdReader = page.locator('.reader-pane:visible .markdown-reader').first()
    const mdBlock = start => page.locator('.reader-pane:visible .markdown-paper [data-source-line]', { hasText: start }).last()
    const mdSettle = async () => { let last = -2; for (let i = 0; i < 40; i++) { const now = (await mdState()).scrollTop; if (Math.abs(now - last) < .5) break; last = now; await wait(120) } }
    const mdHover = async locator => { await locator.scrollIntoViewIfNeeded(); await wait(350); await page.mouse.move(5, 5); await locator.hover(); const card = page.locator('.page-peek:not(.pinned)'); await card.waitFor(); await card.locator('.md-peek-paper').waitFor(); await wait(400) }

    // ---- 没钉住的悬停预览照旧：在工作区那一层、fixed，没有切换按钮 ----
    const summary = mdBlock('本文的核心是定理 2.3')
    await summary.evaluate(element => element.scrollIntoView({ block: 'center' })); await mdSettle()
    await mdHover(summary.locator('a', { hasText: '第 1 节' }))
    let md = await mdState()
    const hoverCard = md.peeks['1 数列的极限']
    assert.equal(hoverCard.position, 'fixed'); assert.equal(hoverCard.inLayer, false); assert.equal(hoverCard.parent, 'peek-layer'); assert.equal(hoverCard.follow, null); assert.equal(hoverCard.docked, false)
    await page.mouse.move(5, 5); await page.locator('.page-peek').waitFor({ state: 'detached' })
    check('Markdown：没钉住的悬停预览照旧（工作区那一层、fixed、没有切换按钮，移开就收）', { parent: hoverCard.parent, position: hoverCard.position })

    // ---- 识别书内链接，钉住一张：进正文的滚动层，位置不跳 ----
    await mdReader.locator('.ref-button').click(); await page.locator('.ref-menu').getByRole('button', { name: '识别' }).click()
    await page.locator('.markdown-paper .md-ref-link').first().waitFor(); await wait(400)
    await summary.evaluate(element => element.scrollIntoView({ block: 'center' })); await mdSettle()
    const A = { '定理 2.3': ['本文的核心是定理 2.3', '定理 2.3'] }
    await mdHover(summary.locator('.md-ref-link', { hasText: '定理 2.3' }))
    const mdBefore = (await mdState(A)).peeks['定理 2.3']
    await pin()
    md = await mdState(A)
    let first = md.peeks['定理 2.3']
    assert.equal(first.inLayer, true, `钉住后应在正文的滚动层里，实际在 ${first.parent}`); assert.equal(first.position, 'absolute'); assert.equal(first.zIndex, '3'); assert.equal(first.block.tag, 'P')
    assert.equal(first.follow, '跟着书页走'); assert.equal(first.tip, '固定在屏幕')
    near(first.left, mdBefore.left, 1, 'Markdown 钉住那一下横向'); near(first.top, mdBefore.top, 1, 'Markdown 钉住那一下纵向')
    const baseEm = md.em
    let rel = emRel(first, md.em)
    numbers.pin = { jump: [round(first.left - mdBefore.left), round(first.top - mdBefore.top)], em: md.em, rel: [round(rel.x), round(rel.y)], heavy: md.heavy }
    await shot('md-钉住-跟着正文')
    check('Markdown：钉住后在正文的滚动层里（position: absolute，z-index 3），锚在链接所在的那一段上，位置不跳', numbers.pin)

    // ---- 滚动：和那一段同步 ----
    const mdMoves = []
    let previous = md
    for (const step of [40, 187, -95, 260, -330]) {
      const next = await mdState(A, step), peek = next.peeks['定理 2.3'], before = previous.peeks['定理 2.3']
      near(peek.top - before.top, peek.block.top - before.block.top, 1, `Markdown 滚 ${step}px 后小窗和那一段的位移`)
      near(peek.top - before.top, -(next.scrollTop - previous.scrollTop), 1, `Markdown 滚 ${step}px 后小窗的位移`)
      near(emOff(peek, next.em, rel), 0, 1, `Markdown 滚 ${step}px 后离那一段的距离`)
      mdMoves.push([round(next.scrollTop - previous.scrollTop), round(peek.top - before.top)]); previous = next
    }
    numbers.scroll = { moves: mdMoves, off: round(emOff(previous.peeks['定理 2.3'], previous.em, rel)) }
    await mdState(A, md.scrollTop - previous.scrollTop)
    await shot('md-滚动后')
    check('Markdown：滚动时小窗和它锚的那一段一起动（每一步都 ≤1px，来回不累积）', numbers.scroll)

    // ---- 整篇缩放、改字号：还在那一段旁边（离它几个字远不变），小窗按字的大小同比例缩放 ----
    const sized = {}
    const mdSized = async what => { await wait(900); const now = await mdState(A), peek = now.peeks['定理 2.3']; near(emOff(peek, now.em, rel), 0, 1, `Markdown ${what}后离那一段的距离`); near(peek.width, 420 * now.em / baseEm, 1.5, `Markdown ${what}后小窗的宽度`); sized[what] = { em: round(now.em), off: round(emOff(peek, now.em, rel)), width: round(peek.width), expected: round(420 * now.em / baseEm), innerFont: peek.font }; return now }
    await mdReader.getByRole('button', { name: '放大', exact: true }).click(); await mdReader.getByRole('button', { name: '放大', exact: true }).click()
    const zoomed = await mdSized('整篇放大两档')
    assert.ok(zoomed.zoom > 1.05, `缩放应已放大：${zoomed.zoom}`)
    await shot('md-整篇放大')
    await mdReader.getByRole('button', { name: '缩小', exact: true }).click(); await mdReader.getByRole('button', { name: '缩小', exact: true }).click(); await mdReader.getByRole('button', { name: '缩小', exact: true }).click()
    await mdSized('整篇缩小到比原来小一档')
    await mdReader.getByRole('button', { name: '放大', exact: true }).click()
    await mdSized('整篇缩放回到 100%')
    const mdFont = async size => { await page.evaluate(async size => { const url = part => performance.getEntriesByType('resource').map(item => item.name).find(name => name.includes(part)) || part; const api = (await import(url('/src/settings/index.ts'))).useSettings(); await api.load(); const value = JSON.parse(JSON.stringify(api.preferences.value)); value.markdown.fontSize = size; await api.save(value) }, size); await wait(500) }
    const fontBefore = md.fontSize
    await mdFont(22)
    const bigger = await mdSized('字号改成 22')
    assert.equal(bigger.fontSize, 22)
    await shot('md-字号22')
    await mdFont(14); await mdSized('字号改成 14')
    await mdFont(fontBefore); await mdSized('字号改回原样')
    numbers.sized = sized
    check('Markdown：整篇缩放、改字号后小窗还在那一段旁边（≤1px），宽度按字的大小同比例变（≤1.5px）', sized)

    // ---- 切换：停在屏幕上 / 跟着书页走，切的那一下不跳；里面滚到的位置不丢 ----
    await page.locator('.page-peek.pinned .peek-scroll').evaluate(element => { element.scrollTop = 40 }); await wait(150)
    const mdToggle = async () => { await page.locator('.page-peek.pinned .peek-follow').first().click(); await page.mouse.move(5, 5); await wait(250) }
    const mdFollowing = (await mdState(A)).peeks['定理 2.3']
    await mdToggle()
    const mdScreen = (await mdState(A)).peeks['定理 2.3']
    assert.equal(mdScreen.position, 'fixed'); assert.equal(mdScreen.inLayer, false); assert.equal(mdScreen.follow, '停在屏幕上'); assert.equal(mdScreen.tip, '跟随正文')
    near(mdScreen.left, mdFollowing.left, 1, 'Markdown 切到屏幕那一下横向'); near(mdScreen.top, mdFollowing.top, 1, 'Markdown 切到屏幕那一下纵向')
    const mdStay = (await mdState(A, 150)).peeks['定理 2.3']
    near(mdStay.top, mdScreen.top, .01, 'Markdown 停在屏幕上时滚动不动'); near(mdStay.block.top - mdScreen.block.top, -150, 1, 'Markdown 那一段滚走了')
    await shot('md-停在屏幕上')
    await mdToggle()
    const mdAgain = await mdState(A)
    first = mdAgain.peeks['定理 2.3']
    assert.equal(first.inLayer, true); assert.equal(first.follow, '跟着书页走')
    near(first.left, mdStay.left, 1, 'Markdown 切回书页那一下横向'); near(first.top, mdStay.top, 1, 'Markdown 切回书页那一下纵向')
    near(first.scroll, 40, 1, 'Markdown 切换后里面滚到的位置')
    rel = emRel(first, mdAgain.em)
    const mdFollowAgain = await mdState(A, -150), mdMoved = mdFollowAgain.peeks['定理 2.3']
    near(mdMoved.top - first.top, 150, 1, 'Markdown 切回书页后又跟着滚'); near(emOff(mdMoved, mdFollowAgain.em, rel), 0, 1, 'Markdown 切回书页后离那一段的距离')
    numbers.toggle = { toScreen: [round(mdScreen.left - mdFollowing.left), round(mdScreen.top - mdFollowing.top)], stays: round(mdStay.top - mdScreen.top), toPage: [round(first.left - mdStay.left), round(first.top - mdStay.top)], follows: round(mdMoved.top - first.top), innerScroll: first.scroll }
    check('Markdown：切到「停在屏幕上」和切回来都不跳，停在屏幕上时滚动不动，切回来又跟着滚，里面滚到的位置还在', numbers.toggle)

    // ---- 拖动：按指针走，松手记成离那一段多远；之后滚动、缩放仍然对 ----
    const mdDrag = async (dx, dy) => { const head = await page.locator('.page-peek.pinned .peek-head').first().boundingBox(); await page.mouse.move(head.x + 60, head.y + 10); await page.mouse.down(); await page.mouse.move(head.x + 60 + dx, head.y + 10 + dy, { steps: 8 }); await page.mouse.up(); await page.mouse.move(5, 5); await wait(200) }
    const beforeDrag = (await mdState(A)).peeks['定理 2.3']
    await mdDrag(-130, 85)
    const afterDrag = await mdState(A), dragged = afterDrag.peeks['定理 2.3']
    near(dragged.left - beforeDrag.left, -130, 1, 'Markdown 拖动的横向距离'); near(dragged.top - beforeDrag.top, 85, 1, 'Markdown 拖动的纵向距离')
    assert.equal(dragged.inLayer, true)
    rel = emRel(dragged, afterDrag.em)
    const dragScroll = await mdState(A, 120), dragScrollOff = emOff(dragScroll.peeks['定理 2.3'], dragScroll.em, rel)
    near(dragScrollOff, 0, 1, 'Markdown 拖动后滚动仍在新位置')
    await mdState(A, -120)
    await mdReader.getByRole('button', { name: '放大', exact: true }).click(); await wait(900)
    const dragZoom = await mdState(A), dragZoomOff = emOff(dragZoom.peeks['定理 2.3'], dragZoom.em, rel)
    near(dragZoomOff, 0, 1, 'Markdown 拖动后缩放仍在新位置')
    await mdReader.getByRole('button', { name: '缩小', exact: true }).click(); await wait(900)
    // 拖到正文纸面右边的空白处：还跟着那一段。
    const paperNow = await mdState(A), toMargin = paperNow.paper.left + paperNow.paper.width - 60 - paperNow.peeks['定理 2.3'].left
    await mdDrag(toMargin, -30)
    const atMargin = await mdState(A), marginPeek = atMargin.peeks['定理 2.3']
    assert.ok(marginPeek.left + marginPeek.width > atMargin.paper.left + atMargin.paper.width + 100, '小窗应有一截在纸面右边的空白处')
    rel = emRel(marginPeek, atMargin.em)
    const marginScroll = await mdState(A, 140)
    near(emOff(marginScroll.peeks['定理 2.3'], marginScroll.em, rel), 0, 1, 'Markdown 拖到纸外后滚动仍跟着')
    await shot('md-拖到纸面外')
    await mdState(A, -140)
    numbers.drag = { moved: [round(dragged.left - beforeDrag.left), round(dragged.top - beforeDrag.top)], afterScroll: round(dragScrollOff), afterZoom: round(dragZoomOff), outside: round(marginPeek.left + marginPeek.width - atMargin.paper.left - atMargin.paper.width), marginScroll: round(emOff(marginScroll.peeks['定理 2.3'], marginScroll.em, rel)) }
    await mdDrag(-toMargin + 40, 60)
    md = await mdState(A)
    rel = emRel(md.peeks['定理 2.3'], md.em)
    check('Markdown：拖动按指针走，记成离那一段多远，之后滚动、缩放都对；拖到纸面外也还跟着', numbers.drag)

    // ---- 再钉一张（链接在列表项里）：各记各的锚 ----
    const item = mdBlock('列表里也有引用')
    await mdHover(item.locator('.md-ref-link', { hasText: '定义 1.1' }))
    await pin()
    const B = { ...A, '定义 1.1': ['列表里也有引用', '定义 1.1'] }
    md = await mdState(B)
    const second = md.peeks['定义 1.1']
    assert.equal(second.inLayer, true); assert.ok(['LI', 'P'].includes(second.block.tag), second.block.tag)
    const rel2 = emRel(second, md.em)
    const two = async what => { const now = await mdState(B); const offs = { first: round(emOff(now.peeks['定理 2.3'], now.em, rel)), second: round(emOff(now.peeks['定义 1.1'], now.em, rel2)) }; near(offs.first, 0, 1, `Markdown ${what}后第一张的位置`); near(offs.second, 0, 1, `Markdown ${what}后第二张的位置`); return { now, ...offs } }
    await mdState(B, 90)
    const twoScrolled = await two('滚动')
    await shot('md-两张钉住')
    numbers.two = { anchor: second.block.tag, first: twoScrolled.first, second: twoScrolled.second }
    check('Markdown：再钉一张（链接在列表项里），两张各自锚在自己的那一块上', numbers.two)

    // ---- 滚到很远再回来 ----
    const homeTop = twoScrolled.now.scrollTop
    await page.evaluate(() => { const layer = [...document.querySelectorAll('.markdown-scroll')].find(element => element.offsetParent); layer.scrollTop = layer.scrollHeight }); await wait(700)
    const farState = await mdState(B)
    assert.ok(farState.peeks['定理 2.3'].top + farState.peeks['定理 2.3'].height < farState.view.top || farState.scrollTop - homeTop < farState.clientHeight, '滚到底时小窗跟着那一段出了视野')
    await page.evaluate(top => { const layer = [...document.querySelectorAll('.markdown-scroll')].find(element => element.offsetParent); layer.scrollTop = 0; layer.scrollTop = top }, homeTop); await wait(700)
    const farBack = await two('滚到底再回来')
    numbers.far = { scrolled: round(farState.scrollTop - homeTop), first: farBack.first, second: farBack.second }
    check('Markdown：滚到文末（小窗跟着出了视野）再回来，两张都在原处', numbers.far)

    // ---- 查看源码：藏起来、挪出滚动层；切回来回到那一块旁边 ----
    const innerOf = title => page.evaluate(title => [...document.querySelectorAll('.page-peek')].find(peek => peek.querySelector('.peek-title').textContent.trim() === title).querySelector('.peek-scroll').scrollTop, title)
    await page.evaluate(() => { for (const peek of document.querySelectorAll('.page-peek')) if (peek.querySelector('.peek-title').textContent.trim() === '定理 2.3') peek.querySelector('.peek-scroll').scrollTop = 36 }); await wait(300)
    assert.equal(await innerOf('定理 2.3'), 36)
    await mdReader.getByRole('button', { name: '查看源码', exact: true }).click(); await page.locator('.markdown-paper pre').waitFor(); await wait(400)
    const rawState = await mdState()
    assert.ok(Object.values(rawState.peeks).every(peek => peek.away && !peek.inLayer), '查看源码时两张都藏起来、不留在滚动层里')
    await mdReader.getByRole('button', { name: '阅读视图', exact: true }).click(); await page.locator('.markdown-paper .md-ref-link').first().waitFor()
    await page.locator('.page-peek.pinned:not(.away) .md-peek-paper').first().waitFor(); await wait(900)
    const rawBack = await two('查看源码再切回来')
    assert.ok(Object.values(rawBack.now.peeks).every(peek => peek.inLayer && !peek.away && peek.follow === '跟着书页走'))
    numbers.raw = { hidden: Object.values(rawState.peeks).map(peek => peek.parent), first: rawBack.first, second: rawBack.second, innerScroll: await innerOf('定理 2.3') }
    near(numbers.raw.innerScroll, 36, 1, 'Markdown 查看源码再切回来后里面滚到的位置')
    check('Markdown：查看源码时藏起来、挪出滚动层；切回阅读视图回到各自那一块旁边', numbers.raw)

    // ---- 切到文档库再切回来 ----
    await page.getByRole('button', { name: '文档库', exact: true }).click(); await wait(900)
    assert.equal(await page.locator('.page-peek').count(), 0, '阅读器收起时小窗也收起')
    await page.getByRole('tab', { name: MD, exact: true }).click()
    await page.locator('.page-peek.pinned .md-peek-paper').first().waitFor(); await wait(1200)
    const mdRestored = await two('切走再切回来')
    assert.ok(Object.values(mdRestored.now.peeks).every(peek => peek.inLayer && peek.follow === '跟着书页走'))
    numbers.switchDoc = { first: mdRestored.first, second: mdRestored.second, innerScroll: await innerOf('定理 2.3') }
    near(numbers.switchDoc.innerScroll, 36, 1, 'Markdown 切走再切回来后里面滚到的位置')
    check('Markdown：切到文档库再切回来，两张都还跟着书页走、在原处', numbers.switchDoc)

    // ---- 目录栏、助手栏开合，窗口变窄（正文重新换行，那一块挪了地方） ----
    const mdLayout = {}
    const mdOutline = mdReader.locator('.reader-tools button', { hasText: '目录' }).first()
    const mdStep = async what => { await wait(1400); const now = await two(what); mdLayout[what] = { first: now.first, second: now.second, paperWidth: round(now.now.paper.width) } }
    await mdOutline.click(); await mdStep('打开目录栏')
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await page.locator('.ai-pane').waitFor(); await mdStep('再打开助手栏')
    await shot('md-目录和助手都开着')
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await mdStep('关掉助手栏')
    await mdOutline.click(); await mdStep('收起目录栏')
    await page.setViewportSize({ width: width - 300, height: height - 100 }); await mdStep('窗口缩小')
    await page.setViewportSize({ width, height }); await mdStep('窗口还原')
    numbers.layout = mdLayout
    check('Markdown：目录栏、助手栏开合、窗口缩放（正文重新换行）之后两张都还在各自那一块旁边（≤1px）', mdLayout)
    while (await page.locator('.page-peek.pinned').count()) await page.locator('.page-peek.pinned .peek-button').last().click()

    // ---- 长文（块多，屏外按组跳过排版、滚到眼前才按真高度排）：小窗照样跟着那一段 ----
    await addDocument(MD_LONG, 'text/markdown', Buffer.from(FOLLOW_MD_LONG))
    const longReader = page.locator('.reader-pane:visible .markdown-reader').first()
    await longReader.locator('.ref-button').click(); await page.locator('.ref-menu').getByRole('button', { name: '识别' }).click()
    await page.locator('.reader-pane:visible .markdown-paper .md-ref-link').first().waitFor(); await wait(400)
    const longSummary = mdBlock('本文的核心是定理 2.3')
    await longSummary.evaluate(element => element.scrollIntoView({ block: 'center' })); await mdSettle(); await wait(600)
    await mdHover(longSummary.locator('.md-ref-link', { hasText: '定理 2.3' })); await pin()
    let long = await mdState(A)
    assert.equal(long.heavy, true, '这份应该按长文排版'); assert.equal(long.peeks['定理 2.3'].inLayer, true)
    const longRel = emRel(long.peeks['定理 2.3'], long.em), longHome = long.scrollTop
    const longOffs = {}
    for (const step of [150, -260, 110]) { const next = await mdState(A, step); near(emOff(next.peeks['定理 2.3'], next.em, longRel), 0, 1, `长文滚 ${step}px 后离那一段的距离`); longOffs[`滚 ${step}`] = round(emOff(next.peeks['定理 2.3'], next.em, longRel)) }
    for (const [what, to] of [['滚到文末', 1e7], ['滚到开头', 0]]) {
      await page.evaluate(to => { const layer = [...document.querySelectorAll('.markdown-scroll')].find(element => element.offsetParent); layer.scrollTop = to }, to); await wait(900)
      const there = await mdState(A)
      near(emOff(there.peeks['定理 2.3'], there.em, longRel), 0, 1, `长文${what}后离那一段的距离`); longOffs[what] = round(emOff(there.peeks['定理 2.3'], there.em, longRel))
    }
    await longSummary.evaluate(element => element.scrollIntoView({ block: 'center' })); await mdSettle(); await wait(900)
    long = await mdState(A)
    near(emOff(long.peeks['定理 2.3'], long.em, longRel), 0, 1, '长文回到那一段后的位置'); longOffs['回到那一段'] = round(emOff(long.peeks['定理 2.3'], long.em, longRel))
    assert.ok(long.peeks['定理 2.3'].top > long.view.top && long.peeks['定理 2.3'].top < long.view.top + long.view.height, '回到那一段后小窗在眼前')
    numbers.heavy = longOffs
    check('Markdown 长文（按组跳过屏外排版）：滚动、滚到文末、滚到开头、再回来，小窗都在那一段旁边（≤1px）', longOffs)
    await page.locator('.page-peek.pinned .peek-button').last().click()
  }

  if (only.includes('explain')) {
    // ---- 快速解释的卡片（ExplainCard）钉住跟着书页走：行为照旧。卡片不经 AI，直接往记录里放一张钉在第 1 页上的，重新载入后它自己回到书页上 ----
    if (!only.includes('pdf')) await addDocument(PDF, 'application/pdf', followPdf(30))
    await seedCard({ x: .3, y: .2 })
    const cardState = (scrollBy = 0) => page.evaluate(scrollBy => {
      const layer = [...document.querySelectorAll('.pdf-scroll')].find(element => element.offsetParent)
      if (scrollBy) layer.scrollTop += scrollBy
      const box = element => { const rect = element.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }
      const card = document.querySelector('.explain-card'), style = getComputedStyle(card), button = card.querySelector('.ec-head .ec-tool:not(.ec-pin)')
      return { card: { ...box(card), inLayer: card.parentElement === layer, position: style.position, zIndex: style.zIndex, layoutWidth: card.offsetWidth, follow: ({ '固定在屏幕': '跟着书页走', '跟随书页': '停在屏幕上', '跟随正文': '停在屏幕上' })[button?.getAttribute('aria-label')], tip: button?.dataset.tip, icon: button?.querySelector('svg')?.outerHTML.length }, slot: box(layer.querySelector('.page-slot[data-page="1"]')), scrollTop: layer.scrollTop }
    }, scrollBy)
    const numbers = report.numbers.explain = {}
    let now = await cardState()
    assert.equal(now.card.inLayer, true); assert.equal(now.card.position, 'absolute'); assert.equal(now.card.zIndex, '3')
    assert.equal(now.card.follow, '跟着书页走'); assert.equal(now.card.tip, '固定在屏幕')
    const cardRel = { x: .3, y: .2 }
    near(offBy(now.card, now.slot, cardRel), 0, 1, '放回来的卡片在第 1 页的 (0.3, 0.2) 处')
    numbers.restored = round(offBy(now.card, now.slot, cardRel))
    const cardMoves = []
    for (const step of [60, 233, -110]) { const next = await cardState(step); near(next.card.top - now.card.top, next.slot.top - now.slot.top, 1, `卡片：滚 ${step}px 后和那一页的位移`); cardMoves.push([step, round(next.card.top - now.card.top)]); now = next }
    numbers.scroll = cardMoves
    await cardState(-now.scrollTop)
    const cardWidth = now.card.layoutWidth, slotBefore = now.slot.width
    for (const percent of [200, 90]) {
      await setZoom(percent)
      now = await cardState()
      near(offBy(now.card, now.slot, cardRel), 0, 1, `卡片：缩放到 ${percent}% 后的位置`)
      near(now.card.width, cardWidth * now.slot.width / slotBefore, 1.5, `卡片：缩放到 ${percent}% 后的宽度`)
      numbers[`zoom${percent}`] = { off: round(offBy(now.card, now.slot, cardRel)), width: round(now.card.width), expected: round(cardWidth * now.slot.width / slotBefore) }
    }
    // 切到屏幕上、再切回来：位置都不跳。
    const toggleCard = async () => { await page.locator('.explain-card .ec-head .ec-tool:not(.ec-pin)').click(); await page.mouse.move(5, 5); await wait(250) }
    const beforeToggle = await cardState()
    await toggleCard()
    const cardOnScreen = await cardState()
    assert.equal(cardOnScreen.card.position, 'fixed'); assert.equal(cardOnScreen.card.inLayer, false); assert.equal(cardOnScreen.card.follow, '停在屏幕上'); assert.equal(cardOnScreen.card.tip, '跟随书页')
    near(cardOnScreen.card.left, beforeToggle.card.left, 1, '卡片：切到屏幕那一下横向'); near(cardOnScreen.card.top, beforeToggle.card.top, 1, '卡片：切到屏幕那一下纵向')
    const cardStay = await cardState(140)
    near(cardStay.card.top, cardOnScreen.card.top, .01, '卡片：停在屏幕上时滚动不动')
    await cardState(-140)
    await toggleCard()
    const cardBack = await cardState()
    assert.equal(cardBack.card.inLayer, true)
    near(cardBack.card.left, cardOnScreen.card.left, 1, '卡片：切回书页那一下横向'); near(cardBack.card.top, cardOnScreen.card.top, 1, '卡片：切回书页那一下纵向')
    numbers.toggle = { toScreen: [round(cardOnScreen.card.left - beforeToggle.card.left), round(cardOnScreen.card.top - beforeToggle.card.top)], toPage: [round(cardBack.card.left - cardOnScreen.card.left), round(cardBack.card.top - cardOnScreen.card.top)] }
    // 拖动：按指针走，之后滚动仍在新位置。
    const cardHead = await page.locator('.explain-card .ec-head').boundingBox()
    await page.mouse.move(cardHead.x + 40, cardHead.y + 8); await page.mouse.down(); await page.mouse.move(cardHead.x + 40 + 95, cardHead.y + 8 + 70, { steps: 6 }); await page.mouse.up(); await page.mouse.move(5, 5); await wait(200)
    const cardDragged = await cardState()
    near(cardDragged.card.left - cardBack.card.left, 95, 1, '卡片：拖动的横向距离'); near(cardDragged.card.top - cardBack.card.top, 70, 1, '卡片：拖动的纵向距离')
    const draggedRel = relTo(cardDragged.card, cardDragged.slot)
    const cardAfter = await cardState(170)
    near(offBy(cardAfter.card, cardAfter.slot, draggedRel), 0, 1, '卡片：拖动后滚动仍在新位置')
    await cardState(-170)
    numbers.drag = { moved: [round(cardDragged.card.left - cardBack.card.left), round(cardDragged.card.top - cardBack.card.top)], afterScroll: round(offBy(cardAfter.card, cardAfter.slot, draggedRel)) }
    check('快速解释的卡片：放回书页、滚动同步、缩放、切换按钮（文字和图标）、拖动都照旧', numbers)
    // 只记录、不判对错：栏目开合（书页带着一段弹性缩放的动画换大小）之后卡片离该在的位置差多少。这是卡片原有的行为，这次没有改它。
    const cardLayout = {}
    const cardOff = async what => { await wait(1600); const state = await cardState(); cardLayout[what] = round(offBy(state.card, state.slot, draggedRel)) }
    await page.locator('.reader-pane:visible .reader-zoom .zoom-fit').first().click(); await cardOff('改成适合宽度')
    await shot('记录-快速解释的卡片-打开目录栏之前')
    const cardOutline = page.locator('.reader-pane:visible .reader-tools button', { hasText: '目录' }).first()
    await cardOutline.click(); await cardOff('适合宽度下打开目录栏')
    await shot('记录-快速解释的卡片-打开目录栏之后')
    await cardOutline.click(); await cardOff('适合宽度下收起目录栏')
    await setZoom(90); await cardOff('回到 90%')
    report.numbers.explainLayout = cardLayout
    console.log('·（只记录）快速解释的卡片在栏目开合后离该在的位置（px）', JSON.stringify(cardLayout))

    // ---- 和预览小窗同屏：两者的切换按钮一样 ----
    await hoverLink(pdfLink(1)); await pin()
    const pair = await page.evaluate(() => { const read = button => ({ label: button.getAttribute('aria-label'), tip: button.dataset.tip, icon: button.querySelector('svg').innerHTML }); return { card: read(document.querySelector('.explain-card .ec-head .ec-tool:not(.ec-pin)')), peek: read(document.querySelector('.page-peek .peek-follow')), layers: [document.querySelector('.explain-card').parentElement.className, document.querySelector('.page-peek').parentElement.className] } })
    assert.deepEqual(pair.card, pair.peek, '两种卡片的切换按钮：读屏文字、提示、图标应该一样')
    assert.deepEqual(pair.layers, ['pdf-scroll', 'pdf-scroll'])
    await page.locator('.page-peek .peek-follow').hover(); await wait(900)
    const tipText = await page.locator('.glass-tooltip').textContent()
    assert.ok(tipText.includes('固定在屏幕'), tipText)
    await shot('pdf-卡片和小窗同屏-按钮提示')
    await page.mouse.move(5, 5)
    check('快速解释的卡片和预览小窗同屏：都在书页的滚动层里，切换按钮的读屏文字、提示、图标一样；悬停提示出来', { label: pair.peek.label, tip: tipText.trim() })
    await page.locator('.page-peek.pinned .peek-button').click()
  }

  if (only.includes('gallery')) {
    // ================= 给人看的截图（不判对错）：一种风格、一种明暗、一种窗口大小跑一遍，文件名带着这三样 =================
    const style = args.style || 'warm', dark = args.dark === '1', tag = `${style}-${dark ? '深色' : '浅色'}-${width}x${height}`
    const snap = name => shot(`${tag}-${name}`)
    const layerScroll = (selector, by) => page.evaluate(({ selector, by }) => { [...document.querySelectorAll(selector)].find(element => element.offsetParent).scrollTop += by }, { selector, by })
    await addDocument(PDF, 'application/pdf', followPdf(30))
    await seedCard({ x: .62, y: .03 })
    await appearance(style, dark)
    await wait(800)
    // 页宽取阅读区的一半多一点：两边留出页边（构成主义的页边装饰在那儿），小窗拖得出去。
    const base = Math.round(await page.evaluate(() => [...document.querySelectorAll('.pdf-scroll')].find(element => element.offsetParent).clientWidth) * .55 / 600 * 100)
    await setZoom(base)
    await hoverLink(pdfLink(1)); await pin()
    await snap('01-钉住后跟着书页-和快速解释的卡片同屏')
    await layerScroll('.pdf-scroll', 170); await wait(300)
    await snap('02-滚动后-一起走-被工具栏遮住')
    await layerScroll('.pdf-scroll', -170)
    await page.locator('.page-peek .peek-follow').hover(); await wait(900)
    await snap('03-标题栏按钮的提示')
    await page.mouse.move(5, 5)
    await setZoom(base * 2); await layerScroll('.pdf-scroll', 120); await wait(1500)
    await snap('04-放大到两倍')
    await setZoom(base)
    await page.locator('.page-peek.pinned .peek-follow').click(); await page.mouse.move(5, 5); await wait(300)
    await layerScroll('.pdf-scroll', 260); await wait(300)
    await snap('05-改成停在屏幕上-书页滚走它不动')
    await layerScroll('.pdf-scroll', -260)
    await page.locator('.page-peek.pinned .peek-follow').click(); await page.mouse.move(5, 5); await wait(300)
    // 拖到这一页右边的空白处（页边）。
    const edge = await page.evaluate(() => { const slot = [...document.querySelectorAll('.pdf-scroll')].find(element => element.offsetParent).querySelector('.page-slot[data-page="1"]').getBoundingClientRect(), head = document.querySelector('.page-peek.pinned .peek-head').getBoundingClientRect(); return { fromX: head.left + 60, fromY: head.top + 10, toX: slot.right - 120 + 60, toY: head.top + 10 + 150 } })
    await page.mouse.move(edge.fromX, edge.fromY); await page.mouse.down(); await page.mouse.move(edge.toX, edge.toY, { steps: 8 }); await page.mouse.up(); await page.mouse.move(5, 5); await wait(300)
    await snap('06-拖到页边')
    await hoverLink(pdfLink(1, 1)); await pin()
    await snap('07-两张钉住')
    // 第二张拖到这一页左边的空白处、靠上（构成主义的页边装饰在那儿）：小窗压在装饰上面。
    const left = await page.evaluate(() => { const slot = [...document.querySelectorAll('.pdf-scroll')].find(element => element.offsetParent).querySelector('.page-slot[data-page="1"]').getBoundingClientRect(), head = [...document.querySelectorAll('.page-peek.pinned .peek-head')].at(-1).getBoundingClientRect(); return { fromX: head.left + 60, fromY: head.top + 10, toX: slot.left - 300 + 60, toY: slot.top + 70 } })
    await page.mouse.move(left.fromX, left.fromY); await page.mouse.down(); await page.mouse.move(left.toX, left.toY, { steps: 8 }); await page.mouse.up(); await page.mouse.move(5, 5); await wait(300)
    await snap('07b-第二张拖到左边页边-压在页边装饰上')
    await page.locator('.reader-pane:visible .reader-tools button', { hasText: '目录' }).first().click(); await wait(400)
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await page.locator('.ai-pane').waitFor(); await wait(1600)
    await snap('08-目录和助手开着-被它们遮住')
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await wait(600)
    await page.locator('.reader-pane:visible .reader-tools button', { hasText: '目录' }).first().click(); await wait(1200)
    // Markdown
    await addDocument(MD, 'text/markdown', Buffer.from(FOLLOW_MD))
    await page.locator('.reader-pane:visible .markdown-reader .ref-button').first().click(); await page.locator('.ref-menu').getByRole('button', { name: '识别' }).click()
    await page.locator('.reader-pane:visible .markdown-paper .md-ref-link').first().waitFor(); await wait(400)
    const para = page.locator('.reader-pane:visible .markdown-paper [data-source-line]', { hasText: '本文的核心是定理 2.3' }).last()
    await para.evaluate(element => element.scrollIntoView({ block: 'center' })); await wait(900)
    await page.mouse.move(5, 5); await para.locator('.md-ref-link', { hasText: '定理 2.3' }).hover(); await page.locator('.page-peek:not(.pinned) .md-peek-paper').waitFor(); await wait(400); await pin()
    await snap('09-Markdown-钉住后跟着正文')
    await layerScroll('.markdown-scroll', 210); await wait(300)
    await snap('10-Markdown-滚动后')
    await layerScroll('.markdown-scroll', -210)
    for (let i = 0; i < 2; i++) await page.locator('.reader-pane:visible .markdown-reader').getByRole('button', { name: '放大', exact: true }).click()
    await wait(900)
    await snap('11-Markdown-整篇放大')
    for (let i = 0; i < 2; i++) await page.locator('.reader-pane:visible .markdown-reader').getByRole('button', { name: '缩小', exact: true }).click()
    await wait(900)
    // 拖到纸面左边的空白处（构成主义的节号、网点在那儿）。
    const out = await page.evaluate(() => { const paper = [...document.querySelectorAll('.markdown-scroll')].find(element => element.offsetParent).querySelector('.markdown-paper').getBoundingClientRect(), head = document.querySelector('.page-peek.pinned .peek-head').getBoundingClientRect(); return { fromX: head.left + 60, fromY: head.top + 10, toX: paper.left - 300 + 60, toY: head.top + 10 - 40 } })
    await page.mouse.move(out.fromX, out.fromY); await page.mouse.down(); await page.mouse.move(Math.max(out.toX, 300), out.toY, { steps: 8 }); await page.mouse.up(); await page.mouse.move(5, 5); await wait(300)
    await snap('12-Markdown-拖到纸面外')
    console.log('截图在', shots, '前缀', tag)
  }

  assert.deepEqual(errors, [])
  report.passed = true
} catch (error) {
  report.error = error.message
  console.error('✗', error.message)
  if (page) await page.screenshot({ path: resolve(shots, '失败.png') }).catch(() => {})
  process.exitCode = 1
} finally {
  report.errors = errors
  await writeFile(resolve(shots, 'peek-follow-ui-check.json'), JSON.stringify(report, null, 2))
  await browser.close(); await server.close()
}
console.log(report.passed ? `全部通过（${report.checks.length} 项）` : '没通过')

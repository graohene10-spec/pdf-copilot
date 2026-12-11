// Markdown 书内链接的界面检查：自己起一个不监听改动的 Vite，用 Edge 无痕打开应用，加入一份示例 Markdown，
// 依次检查「书内链接」按钮的三种状态、识别后的下划线、悬停预览卡片（第一块就是目标）、钉住 / 拖动 / 再钉一张、
// 点引用跳过去并留下「跳转前」书签、Alt + ← 回去、作者写的 #标题 链接不识别也有卡片、重新打开仍是已识别、
// 查看源码时没有链接、文档内搜索和选中文字照常；最后看一眼 PDF 的预览卡片照常。有问题就以非 0 退出。
//
// 用法（在 desktop 目录下）：
//   node scripts/md-links-ui-check.mjs [port=1563] [shots=<截图目录>] [cache=<Vite 依赖缓存目录>]
//   port   只用 1560–1579，或 1680–1699。
//   shots  截图放哪，默认 artifacts/md-links-ui-check。
//   cache  Vite 的依赖缓存，默认系统临时目录下 kaizhi-md-links-vite-<port>；不放进 node_modules。
//   size   窗口大小，默认 1280x820；按主人平时的大窗口看就给 2576x1378。
// 页面只放行本机这个 Vite 的请求，别的一律拦掉：不碰任何 AI 服务和账号。
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
const port = Number(args.port || process.env.UI_CHECK_PORT || 1563)
if (!process.env.UI_CHECK_PORT && !(port >= 1560 && port <= 1579) && !(port >= 1680 && port <= 1699)) { console.error('需要 port=1560…1579 或 1680…1699'); process.exit(2) } // 统一入口给了端口就照它的
const shots = resolve(root, args.shots || process.env.UI_CHECK_OUT || 'artifacts/md-links-ui-check')
const cacheDir = resolve(args.cache || resolve(tmpdir(), `kaizhi-md-links-vite-${port}`))
const [width, height] = (args.size || '1280x820').split('x').map(Number)
await mkdir(shots, { recursive: true })

const filler = n => Array.from({ length: n }, (_, i) => `这是用来拉开距离的第 ${i + 1} 段正文。它只是让文档长一些，好让跳转真的是一次远跳，而不是在同一屏里挪一下。`).join('\n\n')
const NAME = '书内链接示例.md'
const SAMPLE = `# 书内链接示例

这份文档用来检查 Markdown 里的书内链接。下面的定理 2.3 是全文的核心，引理 1 在第一节里证明。

## 1 数列的极限

**定义 1.1** 设 $\\{a_n\\}$ 是一个数列。若对任意 $\\varepsilon>0$ 都存在 $N$，使 $n>N$ 时 $|a_n-a|<\\varepsilon$，就说数列收敛到 $a$。

**引理 1**（极限唯一）收敛数列的极限只有一个。

由定义 1.1 立即得到引理 1。

${filler(10)}

## 2 函数的极限

**定理 2.3**（夹逼定理）设在 $a$ 附近 $f\\le g\\le h$，且 $f$、$h$ 在 $a$ 处的极限都是 $L$，则

$$
\\lim_{x\\to a} g(x) = L \\tag{2.4}
$$

由式 (2.4) 可知 $g$ 的极限存在；把 $f$、$h$ 代入 (2.4) 也成立。

**Theorem 2.5.** Every bounded monotone sequence converges. By Theorem 2.3 and Definition 1.1, the limit is unique.

图 2.1 夹逼定理的示意图

表 1 几个常见的极限

| 函数 | 极限 |
| --- | --- |
| $\\sin x / x$ | 1 |
| $(1+1/n)^n$ | e |

如图 2.1 所示，表 1 列出了几个常见的极限。

\`\`\`python
# 代码里的定理 2.3 不认
print("定理 2.3")
\`\`\`

行内代码 \`定理 2.3\` 也不认。

${filler(10)}

## 3 小结

本文的核心是定理 2.3，它的结论写成式 (2.4)；Theorem 2.5 讲单调有界数列。回头看[第 1 节](#1-数列的极限)，或者[函数的极限](#2-函数的极限)。

## 4 附录

${filler(8)}
`
const PLAIN = '# 没有编号的文档\n\n这里只有普通的段落，没有定理，也没有编号。\n'
// 长文：块多到分组排版（屏外的组跳过排版），每节一条定理、引上一节的定理。用来看分组时的卡片、跳转和识别要多久。
const SECTIONS = 120
const LONG = `# 长文\n\n${Array.from({ length: SECTIONS }, (_, i) => `## ${i + 1} 第 ${i + 1} 节\n\n**定理 ${i + 1}.1** 这是第 ${i + 1} 节的定理。\n\n${filler(24)}\n\n${i ? `回到定理 ${i}.1 再看一遍。` : '第一节没有可回看的定理。'}`).join('\n\n')}\n`

const report = { passed: false, checks: [], links: [], choices: {} }
const errors = []
const check = (name, detail) => { report.checks.push(detail === undefined ? name : `${name}：${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); console.log('✓', name, detail === undefined ? '' : (typeof detail === 'string' ? detail : JSON.stringify(detail))) }

const { createServer } = await import('vite')
const server = await createServer({ root, configLoader: 'native', cacheDir, logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } } })
await server.listen()
const origin = `http://127.0.0.1:${port}`
const browser = await chromium.launch({ channel: 'msedge', headless: true })
let page
const shot = async name => { await page.waitForTimeout(250); await page.screenshot({ path: resolve(shots, `${name}.png`) }) }

async function open(context) {
  page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error' && !/net::ERR_FAILED|Failed to load resource/.test(message.text())) errors.push(`console: ${message.text().slice(0, 300)}`) })
  await page.route(/^https?:\/\//, route => route.request().url().startsWith(origin) ? route.continue() : route.abort())
  await page.goto(origin)
  await page.getByRole('button', { name: '打开设置', exact: true }).waitFor()
  await page.waitForTimeout(500)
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
  await page.waitForTimeout(700)
}
async function addMarkdown(name, text) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '加入文档', exact: true }).click()
  await (await chooser).setFiles([{ name, mimeType: 'text/markdown', buffer: Buffer.from(text) }])
  await page.locator('.markdown-paper h1').waitFor()
  await page.waitForTimeout(400)
}
const reader = () => page.locator('.reader-pane:visible .markdown-reader').first()
const refButton = () => reader().locator('.ref-button')
async function menu() {
  await refButton().click()
  const panel = page.locator('.ref-menu')
  await panel.waitFor()
  const status = (await panel.locator('.ref-menu-status').textContent()).trim()
  const items = (await panel.locator('button').allTextContents()).map(text => text.trim())
  return { panel, status, items }
}
async function closeMenu() { await page.keyboard.press('Escape'); await page.locator('.ref-menu').waitFor({ state: 'detached' }) }
const linkTexts = () => page.evaluate(() => [...document.querySelectorAll('.markdown-paper .md-ref-link')].map(link => ({ text: link.textContent, label: link.refTarget?.label, first: link.hasAttribute('tabindex') })))
/** 滚到「如图 2.1 所示」那一段，关掉这份文档、刷新整个页面、再从文档库打开：返回关之前和重开后的滚动位置。 */
async function reopenAfterReload() {
  await page.locator('.markdown-paper p', { hasText: '如图 2.1 所示' }).evaluate(element => element.scrollIntoView({ block: 'start' }))
  await settle()
  await page.waitForTimeout(1500)
  const readAt = await scrollTop()
  await page.getByRole('button', { name: `关闭 ${NAME} 标签`, exact: true }).click()
  await page.waitForTimeout(800)
  await page.reload()
  await page.getByRole('button', { name: '打开设置', exact: true }).waitFor()
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /全部文档/ }).click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: `打开 ${NAME}`, exact: true }).click()
  await page.locator('.markdown-paper h1').waitFor()
  await page.waitForTimeout(400)
  await settle()
  return { readAt: Math.round(readAt), reopenedAt: Math.round(await scrollTop()) }
}
/** 当前阅读器工具栏里「书内链接」按钮右边到搜索框左边的距离。 */
const toolbarGap = () => page.evaluate(() => { const bar = [...document.querySelectorAll('.reader-pane:not([hidden]) .reader-tools')].find(item => item.offsetParent), host = bar?.querySelector('.ref-button-host'), search = bar?.querySelector('.reader-search'); return host && search ? Math.round(search.getBoundingClientRect().left - host.getBoundingClientRect().right) : null })
const scrollTop = () => page.evaluate(() => document.querySelector('.reader-pane:not([hidden]) .markdown-scroll')?.scrollTop ?? -1)
async function settle() {
  // 等滚动停下来（跳转是一帧帧滑过去的）。
  let last = -2
  for (let i = 0; i < 40; i++) { const now = await scrollTop(); if (Math.abs(now - last) < .5) break; last = now; await page.waitForTimeout(120) }
}
/** 指着一处链接，等卡片出来；返回卡片的标题和里面第一块的字。 */
async function hover(locator) {
  await locator.scrollIntoViewIfNeeded()
  // 滚动事件下一帧才到：先等它过去，不然会把刚开始的悬停计时当成「正文滚走了」取消掉（和 PDF 一样）。
  await page.waitForTimeout(300)
  await page.mouse.move(5, 5)
  await locator.hover()
  const card = page.locator('.page-peek:not(.pinned)')
  await card.waitFor()
  await page.waitForTimeout(250)
  return card.evaluate(peek => {
    const paper = peek.querySelector('.md-peek-paper')
    let first = paper?.firstElementChild
    while (first && first.children.length && !/^(P|H[1-6]|LI|TD|TH|DIV)$/.test(first.tagName)) first = first.firstElementChild
    return { title: peek.querySelector('.peek-title').textContent.trim(), first: (paper?.firstElementChild?.textContent || '').trim().slice(0, 40), ids: paper ? paper.querySelectorAll('[id]').length : -1, font: paper ? getComputedStyle(paper).fontSize : '', bg: getComputedStyle(peek).backgroundColor, color: paper ? getComputedStyle(paper).color : '', scroll: peek.querySelector('.peek-scroll').scrollTop }
  })
}

try {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: 'light' })
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} })
  await open(context)
  await appearance(null, false)
  await addMarkdown(NAME, SAMPLE)

  // ---- 识别之前：按钮是空心的「识别书内链接」，菜单第一行「未识别」，下面只有「识别」，没有 AI 那一项 ----
  assert.equal(await refButton().getAttribute('aria-label'), '识别书内链接')
  assert.equal(await page.locator('.markdown-paper .md-ref-link').count(), 0, '没点识别之前不该有下划线')
  // 按钮紧挨在搜索框左边。
  const order = await reader().locator('.reader-tools').evaluate(bar => { const host = bar.querySelector('.ref-button-host'); return { next: host?.nextElementSibling?.classList.contains('reader-search'), gap: host && Math.round(bar.querySelector('.reader-search').getBoundingClientRect().left - host.getBoundingClientRect().right) } })
  assert.equal(order.next, true)
  let state = await menu()
  assert.equal(state.status, '未识别')
  assert.deepEqual(state.items, ['识别'])
  await shot('按钮和菜单-未识别')
  await closeMenu()
  check('识别前：按钮在搜索框左边，菜单「未识别」，只有「识别」一项，没有下划线', `按钮和搜索框相隔 ${order.gap}px`)

  // ---- 作者写的 #标题 链接：不识别也有预览卡片，卡片第一块是那个标题 ----
  const searchBefore = await (async () => { await page.getByLabel('文档内搜索', { exact: true }).fill('定理 2.3'); await page.waitForFunction(() => document.querySelector('.reader-search')?.getAttribute('aria-busy') === 'false'); await page.waitForTimeout(300); const count = (await page.locator('.reader-search-count').textContent()).trim(); await page.getByRole('button', { name: '清除搜索', exact: true }).click(); return count })()
  let card = await hover(page.locator('.markdown-paper a', { hasText: '第 1 节' }))
  assert.equal(card.title, '1 数列的极限')
  assert.ok(card.first.startsWith('1 数列的极限'), card.first)
  assert.equal(card.ids, 0, '卡片里的副本不该带 id')
  await shot('文内链接卡片')
  check('作者写的 #标题 链接不识别也有卡片，卡片第一块就是那个标题，副本里没有 id', card)
  await page.mouse.move(5, 5)
  await page.locator('.page-peek').waitFor({ state: 'detached' })

  // ---- 没识别时关掉、刷新、再打开，读到的位置回来多准：后面识别过的同一步拿它对比 ----
  report.readingPosition = { before: await reopenAfterReload() }
  assert.equal(await page.locator('.markdown-paper .md-ref-link').count(), 0)
  check('没识别时刷新重开：读到的位置', report.readingPosition.before)

  // ---- 点「识别」：有下划线；菜单「已识别 N 处」，那一项变成「重新识别」 ----
  state = await menu()
  await state.panel.getByRole('button', { name: '识别' }).click()
  await page.locator('.markdown-paper .md-ref-link').first().waitFor()
  const links = await linkTexts()
  report.links = links
  const firsts = links.filter(link => link.first)
  const texts = firsts.map(link => link.text)
  for (const expected of ['定理 2.3', '定义 1.1', '引理 1', '(2.4)', 'Theorem 2.3', 'Definition 1.1', '图 2.1', '表 1']) assert.ok(texts.includes(expected), `应该认出「${expected}」：${texts.join('、')}`)
  assert.equal(await page.locator('.markdown-paper pre .md-ref-link, .markdown-paper code .md-ref-link').count(), 0, '代码里不该有下划线')
  assert.equal(await page.locator('.markdown-paper a .md-ref-link').count(), 0)
  state = await menu()
  assert.equal(state.status, `已识别 ${firsts.length} 处`)
  assert.deepEqual(state.items, ['重新识别'])
  assert.equal(await refButton().getAttribute('aria-label'), `书内链接 ${firsts.length} 处`)
  await shot('按钮和菜单-已识别')
  await closeMenu()
  const underline = await page.locator('.markdown-paper .md-ref-link').first().evaluate(link => getComputedStyle(link).boxShadow)
  check('识别后：菜单「已识别 N 处」、只有「重新识别」，认出的引用', `${firsts.length} 处：${texts.join('、')}；下划线 ${underline}`)
  check('代码块、行内代码、作者的链接里都没有下划线')
  // 下划线：滚到小结那一节，一屏里有好几处。
  await page.locator('.markdown-paper p', { hasText: '本文的核心是' }).evaluate(element => element.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(300)
  await shot('下划线')

  // ---- 悬停：卡片出来，第一块就是被引的定理 ----
  const summary = page.locator('.markdown-paper p', { hasText: '本文的核心是' })
  card = await hover(summary.locator('.md-ref-link', { hasText: '定理 2.3' }))
  assert.equal(card.title, '定理 2.3')
  assert.ok(card.first.startsWith('定理 2.3'), card.first)
  assert.equal(card.ids, 0)
  report.choices.card = card
  await shot('悬停卡片')
  check('悬停引用出卡片，标题是目标的标签，第一块就是目标', card)

  // ---- 点引用：滚到目标，第一行亮一下，留「跳转前」书签；Alt + ← 回去 ----
  await page.locator('.markdown-paper p', { hasText: '本文的核心是' }).evaluate(element => element.scrollIntoView({ block: 'center' }))
  await settle()
  const start = await scrollTop()
  const marksBefore = await page.locator('.bookmark-hit[data-tip^="跳转前"]').count()
  assert.equal(marksBefore, 0, '新文档还没有「跳转前」')
  await summary.locator('.md-ref-link', { hasText: '定理 2.3' }).click()
  await settle()
  await page.mouse.move(20, 400)
  await shot('跳转后')
  const landed = await page.evaluate(() => {
    const view = document.querySelector('.reader-pane:not([hidden]) .markdown-scroll'), target = [...document.querySelectorAll('.markdown-paper p')].find(p => p.textContent.startsWith('定理 2.3'))
    return { offset: Math.round(target.getBoundingClientRect().top - view.getBoundingClientRect().top), mark: !!document.querySelector('.markdown-paper .citation-highlight.landing') }
  })
  assert.ok(Math.abs(landed.offset - 56) < 4, JSON.stringify(landed))
  assert.ok(landed.mark, '落点要亮一下')
  await page.waitForTimeout(300)
  const marksAfter = await page.locator('.bookmark-hit[data-tip^="跳转前"]').count()
  assert.ok(marksAfter > 0, '远跳要留一个「跳转前」书签')
  // 目录：跳过去以后，当前这一节是「2 函数的极限」。看完收起来，不改变排版。
  const outlineButton = reader().locator('.reader-tools').getByRole('button', { name: /目录/ }).first()
  await outlineButton.click()
  await page.locator('.document-outline button[aria-current="location"]').waitFor()
  await page.waitForTimeout(300)
  const outlineCurrent = (await page.locator('.document-outline button[aria-current="location"]').textContent()).trim()
  assert.equal(outlineCurrent, '2 函数的极限')
  await shot('跳转后的目录')
  await outlineButton.click()
  await page.locator('.document-outline').waitFor({ state: 'detached' })
  await page.waitForTimeout(300)
  check('跳转后目录里亮的是目标所在的那一节', outlineCurrent)
  // 指着「跳转前」书签看它的提示（按位置移过去，不让 Playwright 替它滚动外面的容器）。
  // 右边滚动条旁的那一道刻度（书页上的那张小书签在出发的地方，已经滚出屏幕了）。
  const markBox = await page.locator('.bookmark:not(.on-page) .bookmark-hit[data-tip^="跳转前"]').first().boundingBox()
  await page.mouse.move(markBox.x + markBox.width / 2, markBox.y + markBox.height / 2)
  await page.waitForTimeout(700)
  await shot('跳转后和跳转前书签')
  await page.mouse.move(20, 400)
  await page.mouse.move(20, 400)
  await page.keyboard.press('Alt+ArrowLeft')
  await settle()
  const back = await scrollTop()
  assert.ok(Math.abs(back - start) < 30, JSON.stringify({ start, back }))
  check('点引用：目标停在视口上方 56px 处并亮一下，留下「跳转前」书签，Alt + ← 回到原处', { from: Math.round(start), landedOffset: landed.offset, back: Math.round(back) })
  // ---- 钉住、拖动、再钉第二张 ----
  await page.locator('.markdown-paper p', { hasText: '本文的核心是' }).evaluate(element => element.scrollIntoView({ block: 'center' }))
  await settle()
  await hover(summary.locator('.md-ref-link', { hasText: '定理 2.3' }))
  await page.locator('.page-peek:not(.pinned) .peek-button').click()
  await page.locator('.page-peek.pinned').waitFor()
  const head = await page.locator('.page-peek.pinned .peek-head').boundingBox()
  // 拖到右上角，别挡着小结那一段里的引用。
  const from = await page.locator('.page-peek.pinned').boundingBox(), dx = 760 - from.x, dy = 110 - from.y
  await page.mouse.move(head.x + 120, head.y + 15); await page.mouse.down(); await page.mouse.move(head.x + 120 + dx, head.y + 15 + dy, { steps: 8 }); await page.mouse.up()
  const moved = await page.locator('.page-peek.pinned').boundingBox()
  assert.ok(Math.abs(moved.x - 760) < 3 && Math.abs(moved.y - 110) < 3, JSON.stringify({ from, moved }))
  const second = await hover(summary.locator('.md-ref-link', { hasText: '(2.4)' }))
  assert.equal(second.title, '(2.4)')
  await page.locator('.page-peek:not(.pinned) .peek-button').click()
  await page.waitForTimeout(200)
  assert.equal(await page.locator('.page-peek.pinned').count(), 2)
  await page.mouse.move(5, 5)
  await shot('钉住两张')
  check('钉住一张、拖动它、再钉一张：同时两张', { moved: [Math.round(moved.x), Math.round(moved.y)], second: second.first })
  // 点钉住的卡片里的内容：跳过去。
  const beforeCardGo = await scrollTop()
  await page.locator('.page-peek.pinned .peek-scroll').nth(1).click()
  await settle()
  assert.notEqual(Math.round(await scrollTop()), Math.round(beforeCardGo))
  while (await page.locator('.page-peek.pinned').count()) await page.locator('.page-peek.pinned .peek-button').first().click()
  assert.equal(await page.locator('.page-peek').count(), 0)
  check('点卡片里的内容跳过去；关掉两张')

  // 键盘：Tab 到引用上按回车也跳。
  await summary.locator('.md-ref-link[tabindex]', { hasText: '(2.4)' }).focus()
  await page.keyboard.press('Enter')
  await settle()
  const formula = await page.evaluate(() => { const view = document.querySelector('.reader-pane:not([hidden]) .markdown-scroll'); return Math.round(document.querySelector('.markdown-paper .markdown-math').getBoundingClientRect().top - view.getBoundingClientRect().top) })
  assert.ok(Math.abs(formula - 56) < 6, String(formula))
  check('引用能用键盘聚焦，回车跳到公式', `公式停在视口上方 ${formula}px`)

  // ---- 搜索、选中文字照常 ----
  await page.getByLabel('文档内搜索', { exact: true }).fill('定理 2.3')
  await page.waitForFunction(() => document.querySelector('.reader-search')?.getAttribute('aria-busy') === 'false')
  await page.waitForTimeout(300)
  const searchAfter = (await page.locator('.reader-search-count').textContent()).trim()
  assert.equal(searchAfter, searchBefore)
  const hits = await page.evaluate(() => [...CSS.highlights.entries()].filter(([name]) => name.startsWith('kaizhi-md-search-') && !name.endsWith('-current')).flatMap(([, value]) => [...value].map(range => range.toString())))
  assert.ok(hits.length > 1 && hits.every(text => text === '定理 2.3'), JSON.stringify(hits))
  await page.getByLabel('文档内搜索', { exact: true }).press('Enter')
  await page.waitForTimeout(400)
  const current = await page.evaluate(() => { const range = [...CSS.highlights.entries()].find(([name]) => name.startsWith('kaizhi-md-search-') && name.endsWith('-current'))?.[1].values().next().value; const box = range?.getBoundingClientRect(); const view = document.querySelector('.reader-pane:not([hidden]) .markdown-scroll').getBoundingClientRect(); return { text: range?.toString(), inView: !!box && box.top >= view.top && box.bottom <= view.bottom } })
  assert.equal(current.text, '定理 2.3'); assert.ok(current.inView)
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  check('文档内搜索：识别前后结果一样，高亮的正好是那几个字，定位到眼前', `${searchBefore}；${hits.length} 处高亮`)
  // 从引用前面拖到后面选字：不跳，选中的字带着引用；右键菜单里有翻译、解释。
  const para = page.locator('.markdown-paper p', { hasText: '由定义 1.1 立即得到' })
  await para.scrollIntoViewIfNeeded()
  await settle()
  const box = await para.boundingBox(), stay = await scrollTop()
  await page.mouse.move(box.x + 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 260, box.y + box.height / 2, { steps: 10 }); await page.mouse.up()
  await page.waitForTimeout(300)
  const picked = await page.evaluate(() => window.getSelection().toString())
  assert.ok(picked.includes('定义 1.1'), picked)
  assert.equal(Math.round(await scrollTop()), Math.round(stay), '拖选不该跳')
  await page.mouse.click(box.x + 120, box.y + box.height / 2, { button: 'right' })
  await page.locator('.context-menu').waitFor()
  const menuItems = (await page.locator('.context-menu [role=menuitem], .context-menu button').allTextContents()).map(text => text.trim()).filter(Boolean)
  await shot('选中文字和右键菜单')
  assert.ok(menuItems.some(text => text.includes('翻译')) && menuItems.some(text => text.includes('解释')), JSON.stringify(menuItems))
  await page.keyboard.press('Escape')
  await page.mouse.click(5, 300)
  check('拖着选过引用：不跳，选中的字里带着引用，右键菜单照常有翻译、解释', `选中「${picked}」`)

  // ---- 标记：在引用上画一笔，画得上、不跳、不出卡片；撤销掉，不留到后面的截图里 ----
  await summary.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await settle()
  const strokes = () => page.locator('.markdown-paper .ink-layer path.ink-stroke:not(.ink-live)').count()
  const strokesBefore = await strokes(), inkStay = await scrollTop()
  await reader().locator('.reader-tools').getByRole('button', { name: '标记', exact: true }).click()
  await page.getByRole('toolbar', { name: '标记工具', exact: true }).waitFor()
  const cite = await summary.locator('.md-ref-link', { hasText: '定理 2.3' }).boundingBox()
  await page.mouse.move(cite.x - 30, cite.y + cite.height / 2); await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(cite.x - 30 + i * 18, cite.y + cite.height / 2 + (i % 2 ? 6 : -6))
  await page.mouse.up()
  await page.waitForTimeout(500)
  const strokesAfter = await strokes()
  assert.equal(strokesAfter, strokesBefore + 1, '画在引用上的一笔要留下')
  assert.equal(Math.round(await scrollTop()), Math.round(inkStay), '画的时候不该跳')
  assert.equal(await page.locator('.page-peek:visible').count(), 0, '画的时候不该出卡片')
  await shot('标记画在引用上')
  await page.getByRole('toolbar', { name: '标记工具', exact: true }).getByRole('button', { name: '撤销' }).click()
  await page.waitForTimeout(300)
  assert.equal(await strokes(), strokesBefore)
  await page.getByRole('toolbar', { name: '标记工具', exact: true }).getByRole('button', { name: '退出标记' }).click()
  await page.getByRole('toolbar', { name: '标记工具', exact: true }).waitFor({ state: 'detached' })
  check('标记：在引用上画一笔画得上，不跳、不出卡片；撤销后没有了')

  // ---- 框选：框住带引用的一段，照常弹出框选后的提问（或打开助手），不跳；框里的字带着完整的引用 ----
  const frameStay = await scrollTop(), frame = await summary.boundingBox()
  const frameClient = await page.evaluate(() => document.querySelector('.reader-pane:not([hidden]) .markdown-scroll').clientHeight)
  await reader().locator('.crop-toggle').click()
  await page.waitForTimeout(200)
  await page.mouse.move(frame.x - 6, frame.y - 6); await page.mouse.down()
  await page.mouse.move(frame.x + frame.width + 6, frame.y + frame.height + 6, { steps: 10 }); await page.mouse.up()
  const after = page.locator('.capture-quick-overlay, .ai-pane').first()
  await after.waitFor()
  await page.waitForTimeout(400)
  const capturedBy = await after.evaluate(element => element.classList.contains('capture-quick-overlay') ? '框选快捷提问' : '阅读助手')
  assert.equal(Math.round(await scrollTop()), Math.round(frameStay), '框选不该跳')
  await shot('框选带引用的一段')
  const regionText = await page.evaluate(async box => {
    const url = part => performance.getEntriesByType('resource').map(item => item.name).find(name => name.includes(part)) || part
    const { regionText } = await import(url('/src/reader/markdown-capture.ts'))
    return regionText(document.querySelector('.reader-pane:not([hidden]) .markdown-paper'), { left: box.x - 6, top: box.y - 6, width: box.width + 12, height: box.height + 12 })
  }, frame)
  for (const expected of ['本文的核心是定理 2.3', '式 (2.4)', 'Theorem 2.5']) assert.ok(regionText.includes(expected), regionText)
  if (capturedBy === '框选快捷提问') await page.getByRole('button', { name: '取消框选提问', exact: true }).click()
  else await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  // 取消提问后框选的那块还留着（给阅读助手用，底下多出「已框选……」一条，正文窗口矮一截）：点它的 × 清掉，回到框选前的样子，免得影响后面量阅读位置。
  await page.getByRole('button', { name: '清除选区', exact: true }).click()
  await page.waitForFunction(before => document.querySelector('.reader-pane:not([hidden]) .markdown-scroll').clientHeight === before, frameClient)
  check('框选带引用的一段：照常弹出，不跳，框里的字带着完整的引用', { after: capturedBy, text: regionText.slice(0, 40) })

  // ---- 查看源码：按钮置灰，没有链接，也不出卡片（钉住的藏起来）；切回来链接又在，钉住的原样回来 ----
  await summary.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await settle()
  await hover(summary.locator('.md-ref-link', { hasText: '定理 2.3' }))
  await page.locator('.page-peek:not(.pinned) .peek-button').click()
  await page.mouse.move(5, 5)
  // 钉住的卡片现在默认跟着正文走（锚在链接所在的那一段上）：切回来时正文不一定滚在原处，位置按它离那一段多远来比。
  const beside = async () => { const peek = await page.locator('.page-peek.pinned').boundingBox(), block = await summary.boundingBox(); return { x: peek.x - block.x, y: peek.y - block.y } }
  const pinnedAt = await beside()
  await reader().getByRole('button', { name: '查看源码', exact: true }).click()
  await page.locator('.markdown-paper pre').waitFor()
  assert.equal(await refButton().isDisabled(), true)
  assert.equal(await page.locator('.md-ref-link').count(), 0)
  assert.equal(await page.locator('.page-peek.pinned.away').count(), 1, '查看源码时钉住的卡片藏起来')
  assert.equal(await page.locator('.page-peek:visible').count(), 0)
  await shot('查看源码')
  const sourceLine = page.locator('.markdown-paper pre').getByText('定理 2.3', { exact: false }).first()
  await sourceLine.hover().catch(() => {})
  await page.waitForTimeout(600)
  assert.equal(await page.locator('.page-peek:visible').count(), 0, '源码里指着也不出卡片')
  await reader().getByRole('button', { name: '阅读视图', exact: true }).click()
  await page.locator('.markdown-paper .md-ref-link').first().waitFor()
  assert.equal(await refButton().isDisabled(), false)
  await page.locator('.page-peek.pinned:not(.away) .md-peek-paper').waitFor()
  const restoredCard = await page.locator('.page-peek.pinned').evaluate(peek => ({ first: peek.querySelector('.md-peek-paper').firstElementChild?.textContent.trim().slice(0, 6) }))
  assert.equal(restoredCard.first, '定理 2.3')
  const restoredAt = await beside()
  assert.ok(Math.abs(restoredAt.x - pinnedAt.x) < 2 && Math.abs(restoredAt.y - pinnedAt.y) < 2, JSON.stringify({ pinnedAt, restoredAt }))
  check('查看源码时按钮置灰、没有链接、钉住的卡片藏起来；切回阅读视图链接自动铺回来，卡片原样回来')

  // ---- 切到文档库（阅读器收起来）：钉住的卡片一起收起；切回来原样挂回去 ----
  await page.getByRole('button', { name: '文档库', exact: true }).click()
  await page.waitForTimeout(800)
  assert.equal(await page.locator('.page-peek').count(), 0, '阅读器收起时卡片也收起')
  await page.getByRole('tab', { name: NAME, exact: true }).click()
  await page.locator('.page-peek.pinned .md-peek-paper').waitFor()
  const again = await beside()
  assert.ok(Math.abs(again.x - pinnedAt.x) < 2 && Math.abs(again.y - pinnedAt.y) < 2, JSON.stringify({ pinnedAt, again }))
  await page.locator('.page-peek.pinned .peek-button').click()
  check('切到文档库时钉住的卡片收起，切回来原样回来')

  // ---- 关掉、刷新整个页面再打开：仍是已识别，不用再点（识别标记是从设置里读回来的）；读到的位置和没识别时一样准 ----
  const count = firsts.length
  report.readingPosition.after = await reopenAfterReload()
  await page.locator('.markdown-paper .md-ref-link').first().waitFor()
  const { before: posBefore, after: posAfter } = report.readingPosition
  assert.ok(Math.abs((posAfter.reopenedAt - posAfter.readAt) - (posBefore.reopenedAt - posBefore.readAt)) <= 2, JSON.stringify(report.readingPosition))
  state = await menu()
  assert.equal(state.status, `已识别 ${count} 处`)
  await closeMenu()
  check('关掉、刷新页面再打开：直接有下划线，菜单仍是「已识别」；读到的位置和没识别时一样', { status: state.status, ...report.readingPosition })

  // ---- 认不出的文档：「没有认出书内链接」 ----
  await addMarkdown('没有编号.md', PLAIN)
  state = await menu()
  await state.panel.getByRole('button', { name: '识别' }).click()
  state = await menu()
  assert.equal(state.status, '没有认出书内链接')
  await shot('按钮和菜单-没有认出')
  await closeMenu()
  check('没有编号的文档识别后：「没有认出书内链接」')

  // ---- 长文（分组排版）：识别要多久，卡片跨组带上后面的块，跳转落点照样准 ----
  await addMarkdown('长文.md', LONG)
  assert.ok(await page.locator('.markdown-paper.heavy').count(), '长文应该是分组排版')
  state = await menu()
  const began = Date.now()
  await state.panel.getByRole('button', { name: '识别' }).click()
  await page.waitForFunction(count => document.querySelectorAll('.markdown-paper .md-ref-link').length >= count, SECTIONS - 1)
  const took = Date.now() - began
  const longCount = await page.locator('.markdown-paper .md-ref-link').count()
  assert.equal(longCount, SECTIONS - 1)
  const lastCite = page.locator('.markdown-paper p', { hasText: `回到定理 ${SECTIONS - 1}.1` })
  await lastCite.evaluate(element => element.scrollIntoView({ block: 'center' }))
  await settle()
  card = await hover(lastCite.locator('.md-ref-link'))
  const following = await page.locator('.page-peek .md-peek-paper').evaluate(paper => paper.querySelectorAll('p').length)
  assert.ok(card.first.startsWith(`定理 ${SECTIONS - 1}.1`), card.first)
  assert.ok(following > 8, `卡片里应该跨组带上后面的块：${following}`)
  await lastCite.locator('.md-ref-link').click()
  await settle()
  const longLanded = await page.evaluate(label => { const view = document.querySelector('.reader-pane:not([hidden]) .markdown-scroll'), target = [...document.querySelectorAll('.markdown-paper p')].find(p => p.textContent.startsWith(label)); return Math.round(target.getBoundingClientRect().top - view.getBoundingClientRect().top) }, `定理 ${SECTIONS - 1}.1`)
  assert.ok(Math.abs(longLanded - 56) < 6, String(longLanded))
  report.longDocument = { sections: SECTIONS, characters: LONG.length, links: longCount, recognizeMs: took, cardBlocks: following, landed: longLanded }
  check('长文（分组排版）：识别、卡片跨组、跳转落点', report.longDocument)

  // ---- 深色 ----
  await page.getByRole('tab', { name: NAME, exact: true }).click()
  await page.locator('.markdown-paper .md-ref-link').first().waitFor()
  await appearance(null, true)
  card = await hover(summary.locator('.md-ref-link', { hasText: '定理 2.3' }))
  report.choices.dark = card
  await shot('深色')
  await page.mouse.move(5, 5)
  check('深色：卡片用应用的底色', card.bg)

  // ---- 构成主义浅色、深色 ----
  for (const dark of [false, true]) {
    await appearance('constructivist', dark)
    await page.locator('.markdown-paper p', { hasText: '本文的核心是' }).evaluate(element => element.scrollIntoView({ block: 'center' }))
    card = await hover(summary.locator('.md-ref-link', { hasText: '定理 2.3' }))
    const extra = await page.locator('.page-peek').evaluate(peek => { const paper = peek.querySelector('.md-peek-paper'), h = paper.querySelector('h2'); return { overflowX: paper.scrollWidth - paper.clientWidth, before: getComputedStyle(paper, '::before').content, h2: h ? getComputedStyle(h, '::before').content : null } })
    assert.ok(extra.overflowX <= 1, JSON.stringify(extra))
    assert.ok(extra.before === 'none' || extra.before === 'normal', JSON.stringify(extra))
    await shot(dark ? '构成主义深色' : '构成主义浅色')
    await page.mouse.move(5, 5)
    if (!dark) report.constructivistGap = { markdown: await toolbarGap() }
    check(`构成主义${dark ? '深色' : '浅色'}：卡片里没有纸的装饰、不横向溢出`, { bg: card.bg, ...extra })
  }
  await appearance('sketch', false)

  // ---- PDF 的预览卡片照常 ----
  await page.getByRole('button', { name: /全部文档/ }).click()
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: '打开 PDF 阅读示例.pdf', exact: true }).click()
  const pdfLink = page.locator('button.pdf-link').first()
  await pdfLink.waitFor()
  await page.waitForTimeout(800)
  await pdfLink.hover()
  await page.locator('.page-peek canvas').first().waitFor()
  await page.waitForTimeout(800)
  const pdfCard = await page.locator('.page-peek').evaluate(peek => ({ title: peek.querySelector('.peek-title').textContent.trim(), bg: getComputedStyle(peek.querySelector('.peek-scroll')).backgroundColor, pages: peek.querySelectorAll('.peek-page').length }))
  assert.equal(pdfCard.bg, 'rgb(255, 255, 255)')
  await page.locator('.page-peek .peek-button').click()
  const pdfHead = await page.locator('.page-peek.pinned .peek-head').boundingBox()
  await page.mouse.move(pdfHead.x + 100, pdfHead.y + 15); await page.mouse.down(); await page.mouse.move(pdfHead.x + 220, pdfHead.y - 120, { steps: 6 }); await page.mouse.up()
  const pdfMoved = await page.locator('.page-peek.pinned').boundingBox()
  assert.ok(Math.abs(pdfMoved.x - pdfHead.x - 120) < 3)
  await page.mouse.move(5, 5)
  await shot('PDF卡片照常')
  check('PDF：悬停原书链接出卡片（白纸底、画好的书页），钉住、拖动照常', pdfCard)
  await page.locator('.page-peek.pinned .peek-button').click()
  // 构成主义下 PDF 的工具栏：「书内链接」按钮和搜索框之间隔多远，和 Markdown 对一下。
  await appearance('constructivist', false)
  report.constructivistGap.pdf = await toolbarGap()
  await shot('PDF构成主义工具栏')
  await appearance('sketch', false)
  report.sketchGap = { markdown: order.gap, pdf: await toolbarGap() }
  assert.equal(report.sketchGap.markdown, report.sketchGap.pdf, JSON.stringify(report.sketchGap))
  // 构成主义在按钮和搜索框之间画一道装饰线，占掉工具栏剩下的空：两边都有，长短看工具栏还剩多少地方。
  assert.ok(report.constructivistGap.markdown > 20 && report.constructivistGap.pdf > 20, JSON.stringify(report.constructivistGap))
  check('按钮到搜索框的距离：手绘风格下 Markdown 和 PDF 一样；构成主义下两边中间都是那道装饰线', { sketch: report.sketchGap, constructivist: report.constructivistGap })

  assert.deepEqual(errors, [])
  report.passed = true
} catch (error) {
  report.error = error.message
  console.error('✗', error.message)
  if (page) await page.screenshot({ path: resolve(shots, '失败.png') }).catch(() => {})
  process.exitCode = 1
} finally {
  report.errors = errors
  await writeFile(resolve(shots, 'md-links-ui-check.json'), JSON.stringify(report, null, 2))
  await browser.close(); await server.close()
}
console.log(report.passed ? `全部通过（${report.checks.length} 项）` : '没通过')

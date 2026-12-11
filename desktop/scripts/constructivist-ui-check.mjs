// 构成主义：浏览器预览（仓库里的浏览器 mock）里的检查。一次性的浏览器配置，非本机请求一律 abort，不调用任何 AI 模型。
//   node scripts/constructivist-ui-check.mjs [outDir=artifacts/constructivist/ui] [section…]
// section：settings background reduced pdf markdown motion peek mermaid layout forced contrast（不写就全跑）
// 结果写在 <outDir>/report.json，截图在 <outDir>/*.png。和现场版的逐元素对照、四种旧风格前后对照、滚动开销、显存各有单独的脚本
// （scripts/constructivist/live-compare.mjs、styles-snapshot.mjs、scroll.mjs、memory.mjs）。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startVite, launch, newPage, seed, setAppearance, openDoc, toLibrary, openSettings, closeSettings, sleep, settled, book, setZoom, zoomToHalf } from './constructivist/lib.mjs'
import { leafUris, leafPlacement, LEAF_MIN } from '../src/reader/print-leaves.ts'
import { linkPdf } from './constructivist/fixtures/link-pdf.mjs'

const [outArg, ...only] = process.argv.slice(2)
const OUT = resolve(outArg || 'artifacts/constructivist/ui'); mkdirSync(OUT, { recursive: true })
const SECTIONS = only.length ? only : ['settings', 'background', 'reduced', 'pdf', 'markdown', 'motion', 'peek', 'mermaid', 'layout', 'forced', 'contrast']
const results = [], errorsAll = []
let blockedAll = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`) }
const save = () => writeFileSync(join(OUT, 'report.json'), JSON.stringify({ passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, blocked: blockedAll, errors: errorsAll, results }, null, 1))
const shot = (page, name, options = {}) => page.screenshot({ path: join(OUT, `${name}.png`), caret: 'hide', ...options })
const root = page => page.evaluate(() => ({ style: document.documentElement.dataset.style, cx: document.documentElement.dataset.cx ?? null, theme: document.documentElement.dataset.theme }))
/** 背景的状态：挂没挂、在不在外壳里、画布、在跑 / 停着的动画。seed() 默认只勾「机器造机器」，所以除了「全新设置」那一条，下面量的都是机器。 */
const machine = page => page.evaluate(() => {
  const host = document.querySelector('.app-shell > .machine-background')
  const anims = host ? host.getAnimations({ subtree: true }) : []
  return { mounted: !!host, canvases: host ? host.querySelectorAll('canvas').length : 0, running: anims.filter(a => a.playState === 'running').length, paused: anims.filter(a => a.playState === 'paused').length,
    still: !!host?.querySelector('.mch-still'), old: !!document.querySelector('.app-shell > .manifold-doodle:not(.preview)') }
})

const { server, origin } = await startVite(Number(process.env.CX_PORT || process.env.UI_CHECK_PORT || 1561))
const browser = await launch()
async function session(options = {}, seedOptions = {}) {
  const s = await newPage(browser, { origin, ...options })
  await s.page.addInitScript(() => { try { if (!localStorage.getItem('tour.v1')) localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
  await s.page.goto(origin)
  if (seedOptions !== false) await seed(s.page, { style: 'constructivist', manifold: true, ...seedOptions })
  return s
}
async function done(s) { errorsAll.push(...s.errors); blockedAll += s.blocked.length; await s.context.close() }

try {
  // ---------------------------------------------------------------- 设置
  if (SECTIONS.includes('settings')) {
    const s = await session({ width: 1440, height: 900 }, { style: 'glass', theme: 'light' }), { page } = s
    let dialog = await openSettings(page, '外观')
    const group = dialog.getByRole('radiogroup', { name: '界面风格', exact: true })
    const labels = await group.getByRole('radio').evaluateAll(cards => cards.map(c => c.getAttribute('aria-label')))
    check('设置：第 5 张卡是构成主义，排在最后', labels.length === 5 && labels.at(-1) === '构成主义风格', labels)
    const grid = await dialog.locator('.style-grid').evaluate(e => ({ columns: getComputedStyle(e).gridTemplateColumns.split(' ').length, rows: new Set([...e.children].map(c => Math.round(c.getBoundingClientRect().top))).size, hint: e.lastElementChild.querySelector('small').textContent }))
    check('设置：5 张一排，提示语「网格、色块与粗黑体」', grid.columns === 5 && grid.rows === 1 && grid.hint === '网格、色块与粗黑体', grid)
    const thumb = () => dialog.locator('.style-constructivist .style-art').evaluate(e => ({ bg: getComputedStyle(e).backgroundColor, circle: getComputedStyle(e, '::after').backgroundColor, bar: getComputedStyle(e, '::before').backgroundColor }))
    const glassThumb = await thumb()
    check('设置：当前是液态玻璃时，构成主义的缩略图也照样画（新闻纸、朱红圆、墨黑斜杠）', glassThumb.bg === 'rgb(239, 235, 227)' && glassThumb.circle === 'rgb(195, 48, 27)' && glassThumb.bar === 'rgb(22, 20, 18)', glassThumb)
    await group.getByRole('radio', { name: '构成主义风格', exact: true }).click(); await sleep(900)
    const rows = { show: await dialog.getByLabel('背景动画', { exact: true }).count(), reader: await dialog.getByLabel('阅读时也显示背景动画', { exact: true }).count(), scenes: await dialog.locator('.scene-list:not(.loops)').count(), loops: await dialog.locator('.scene-list.loops').count() }
    check('设置：构成主义下有「背景动画」「阅读时也显示」和自己的「轮换的画面」，没有流形的画面列表', rows.show === 1 && rows.reader === 1 && rows.scenes === 0 && rows.loops === 1, rows)
    await shot(page, 'settings-light')
    await closeSettings(page, true)
    check('设置：选中保存后根上 data-style=warm、data-cx=constructivist', JSON.stringify(await root(page)).includes('"style":"warm","cx":"constructivist"'), await root(page))
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(1500)
    check('设置：重新载入后仍是构成主义', (await root(page)).cx === 'constructivist', await root(page))
    for (const [label, style] of [['暖色极简', 'warm'], ['构成主义', 'warm'], ['铅笔草稿', 'sketch'], ['液态玻璃', 'glass'], ['构成主义', 'warm']]) {
      dialog = await openSettings(page, '外观'); await dialog.getByRole('radiogroup', { name: '界面风格' }).getByRole('radio', { name: `${label}风格`, exact: true }).click(); await sleep(700); await closeSettings(page, true)
      const r = await root(page)
      check(`设置：换到${label}，data-style=${style}、data-cx ${label === '构成主义' ? '挂上' : '摘掉'}`, r.style === style && (label === '构成主义' ? r.cx === 'constructivist' : r.cx === null), r)
    }
    dialog = await openSettings(page, '外观'); await dialog.getByLabel('主题', { exact: true }).selectOption('dark'); await sleep(900)
    const darkThumb = await thumb()
    check('设置：深色下构成主义缩略图是深色的样子', darkThumb.bg === 'rgb(23, 22, 20)' && darkThumb.circle === 'rgb(232, 85, 61)', darkThumb)
    await shot(page, 'settings-dark'); await closeSettings(page)
    await done(s); save()
  }

  // ---------------------------------------------------------------- 背景
  if (SECTIONS.includes('background')) {
    // 全新设置：在设置里先点铅笔草稿保存，再点构成主义保存（同现场版 live-bg.mjs 的 fresh）
    const s = await session({ width: 1440, height: 900 }, false), { page } = s
    for (const label of ['铅笔草稿', '构成主义']) { const d = await openSettings(page, '外观'); await d.getByRole('radiogroup', { name: '界面风格' }).getByRole('radio', { name: `${label}风格`, exact: true }).click(); await sleep(700); await closeSettings(page, true) }
    await sleep(2500)
    let m = await machine(page)
    // 全新设置下几个画面全勾着，放哪个是随机的（轮换本身在 cx-loops-ui-check.mjs 里查）；这里只看挂上了、在动
    check('背景（全新设置）：文档库挂上背景画面，旧背景不挂', m.mounted && m.running > 0 && !m.old, m)
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(2500)
    const collapsed = await page.locator('.document-card').count()
    m = await machine(page)
    check('背景：启动时文档库收起、先露出机器（第 3 题，同另外两种有背景的风格）', collapsed === 0 && m.mounted, { cards: collapsed, ...m })
    await seed(page, { style: 'constructivist', manifold: true })
    await toLibrary(page); await sleep(1500)
    check('背景：展开文档库时机器照旧', (await machine(page)).mounted)
    await openDoc(page, 'refbook.pdf', { outline: false, assistant: false })
    m = await machine(page); check('背景：打开文档就摘掉', !m.mounted, m)
    await setAppearance(page, { manifold: { reader: true } }); await sleep(1500)
    m = await machine(page); check('背景：开「阅读时也显示」，阅读时也挂上', m.mounted && m.running > 0, m)
    await setAppearance(page, { manifold: { reader: false } }); await sleep(800)
    m = await machine(page); check('背景：关掉「阅读时也显示」又摘掉', !m.mounted, m)
    await toLibrary(page); await sleep(2000)
    m = await machine(page); check('背景：回到文档库又挂上', m.mounted && m.running > 0, m)
    // 换深浅色：机器跟着重新着色（引擎只听 data-theme / data-style / data-cx 之后，同一块画布要当场重画）
    const sample = () => page.evaluate(() => { const c = window.__cxProbe; if (!c?.isConnected) return null; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 97) s += d[i]; return { sum: s, root: getComputedStyle(document.querySelector('.mch-root')).backgroundColor } })
    let recolour = null
    for (let attempt = 0; attempt < 3 && !recolour; attempt++) {
      await page.evaluate(() => { window.__cxProbe = [...document.querySelectorAll('.machine-background canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0] })
      const before = await sample()
      await page.evaluate(async () => { const { useSettings } = await import('/src/settings/index.ts'); const s = useSettings(); const v = JSON.parse(JSON.stringify(s.preferences.value)); v.appearance.theme = v.appearance.theme === 'dark' ? 'light' : 'dark'; await s.save(v) })
      await sleep(250)
      const after = await sample()
      if (before && after) recolour = { before, after }
      await setAppearance(page, { theme: 'light' }); await sleep(800)
    }
    check('背景：换深浅色时机器跟着重新着色（同一块画布当场重画）', recolour && recolour.after.sum !== recolour.before.sum && recolour.after.root !== recolour.before.root, recolour)
    const d = await openSettings(page, '记忆'); await page.locator('.mem-head button', { hasText: '管理对话' }).click(); await page.locator('.cm-page').waitFor(); await sleep(1500)
    m = await machine(page); check('背景：管理对话整页盖住时暂停（在跑的动画 0）', m.mounted && m.running === 0 && m.paused > 0, m)
    await page.locator('.cm-tools .cm-tool', { hasText: '返回' }).click(); await page.locator('.cm-page').waitFor({ state: 'detached' }); await sleep(1000)
    m = await machine(page); check('背景：关掉管理对话接着走', m.running > 0, m)
    if (await page.getByRole('dialog', { name: '设置', exact: true }).count()) await closeSettings(page)
    // 第 2 题 a：「背景动画」关着时不挂机器；截图给主人看
    let dialog = await openSettings(page, '外观'); await dialog.getByLabel('背景动画', { exact: true }).uncheck(); await sleep(1200)
    await shot(page, 'decision2-switch-off')
    await closeSettings(page, true); await sleep(800)
    m = await machine(page); check('背景（第 2 题 a）：关掉「背景动画」就不挂机器', !m.mounted, m)
    await done(s)
    // 老设置 manifold.show=false 换到构成主义：不挂
    const old = await session({ width: 1440, height: 900 }, { style: 'warm', manifold: false })
    dialog = await openSettings(old.page, '外观'); await dialog.getByRole('radiogroup', { name: '界面风格' }).getByRole('radio', { name: '构成主义风格', exact: true }).click(); await sleep(700); await closeSettings(old.page, true); await sleep(1500)
    m = await machine(old.page); check('背景：以前关过「背景动画」的老设置换到构成主义，不挂机器（要自己打开）', !m.mounted && !m.old, m)
    await done(old)
    // 主界面截图（文档库 + 机器背景）：2560 宽，浅色、深色
    for (const theme of ['light', 'dark']) {
      const b = await session({ width: 2560, height: 1300, colorScheme: theme }, { theme })
      await toLibrary(b.page); await b.page.mouse.move(1280, 1290); await sleep(9000)
      m = await machine(b.page)
      check(`背景（${theme}，2560 宽）：挂上并在走，控制台没有报错`, m.mounted && m.running > 0 && !b.errors.length, { ...m, errors: b.errors })
      await shot(b.page, `main-${theme}`)
      await done(b)
    }
    save()
  }

  // ---------------------------------------------------------------- 减少动态效果
  if (SECTIONS.includes('reduced')) {
    const s = await session({ width: 1440, height: 900, reducedMotion: 'reduce' }), { page } = s
    await toLibrary(page); await sleep(2500)
    let m = await machine(page)
    check('减少动态效果：机器静止一帧（不在走）', m.mounted && m.still && m.running === 0, m)
    await page.emulateMedia({ reducedMotion: 'no-preference' }); await sleep(2500)
    m = await machine(page); check('减少动态效果：运行中关掉，重新挂上并走起来', m.mounted && !m.still && m.running > 0, m)
    await page.emulateMedia({ reducedMotion: 'reduce' }); await sleep(2000)
    m = await machine(page); check('减少动态效果：运行中打开，又静止', m.mounted && m.still && m.running === 0, m)
    // 收藏迸发、滑块：减少动态效果时不放
    await page.locator('.document-card .card-star').first().click(); await sleep(150)
    check('减少动态效果：收藏不迸发', (await page.locator('.cx-burst').count()) === 0)
    await done(s); save()
  }

  // ---------------------------------------------------------------- 印张 · PDF
  if (SECTIONS.includes('pdf')) {
    const mixed = readFileSync(book('mixed-sizes.pdf'))
    for (const theme of ['light', 'dark']) {
      const s = await session({ width: 2560, height: 1300, colorScheme: theme }, { theme, manifold: false, extra: [{ name: 'mixed-sizes.pdf', type: 'application/pdf', data: mixed }] }), { page } = s
      await openDoc(page, 'refbook.pdf', { outline: false, assistant: false })
      // 页约占半屏宽：页外有地方放版面
      await zoomToHalf(page)
      await page.evaluate(() => { const c = document.querySelector('.pdf-scroll'); c.scrollTop = document.querySelector('.page-slot[data-page="37"]').offsetTop - 60 }); await sleep(2500)
      const slots = () => page.evaluate(() => { const vp = document.querySelector('.pdf-viewport').getBoundingClientRect(); return [...document.querySelectorAll('.page-slot')].filter(s => { const r = s.getBoundingClientRect(); return r.bottom > vp.top && r.top < vp.bottom }).map(s => ({ n: +s.dataset.page, justify: s.style.justifySelf, w: parseFloat(s.style.width), h: parseFloat(s.style.height), light: s.style.getPropertyValue('--tx-leaf-l'), dark: s.style.getPropertyValue('--tx-leaf-d'), source: getComputedStyle(s).borderImageSource.slice(0, 40) })) })
      const expectLeaf = v => { const p = leafPlacement(v.n, v.justify, v.w, v.h); if (!p) return !v.light; const [l, d] = leafUris(v.n, p.side, p.inner); return v.light === l && v.dark === d && v.source.startsWith('url("data:image/svg+xml') }
      let visible = await slots()
      check(`印张 PDF（${theme}）：可见的页都挂着按页码生成的版面`, visible.length > 0 && visible.every(expectLeaf), visible.map(v => `${v.n}:${v.light ? '+' : '-'}`).join(' '))
      if (theme === 'light') await shot(page, 'pdf-light'); else await shot(page, 'pdf-dark')
      // 双页：数字在外侧，不画内侧
      await page.getByRole('button', { name: '页面视图', exact: true }).click(); await page.locator('.page-view-menu button', { hasText: '双页' }).click(); await sleep(2500)
      await page.keyboard.press('Escape').catch(() => {})
      visible = await slots()
      const spread = visible.filter(v => v.justify === 'start' || v.justify === 'end')
      check(`印张 PDF（${theme}）：双页时数字在外侧、不画内侧`, spread.length >= 2 && spread.every(expectLeaf) && spread.every(v => leafPlacement(v.n, v.justify, v.w, v.h)?.inner === false && leafPlacement(v.n, v.justify, v.w, v.h)?.side === (v.justify === 'end' ? 'l' : 'r')), spread.map(v => `${v.n}:${v.justify}`).join(' '))
      if (theme === 'light') await shot(page, 'pdf-spread-light')
      await page.getByRole('button', { name: '页面视图', exact: true }).click(); await page.locator('.page-view-menu button', { hasText: '单页' }).click(); await sleep(1500); await page.keyboard.press('Escape').catch(() => {})
      // 放映：不画（第 6 题）
      await page.getByRole('button', { name: '放映', exact: true }).click(); await sleep(2500)
      const present = await page.evaluate(() => [...document.querySelectorAll('.page-slot')].map(s => ({ n: s.dataset.page, vars: !!s.style.getPropertyValue('--tx-leaf-l'), source: getComputedStyle(s).borderImageSource })))
      check(`印张 PDF（${theme}）：放映时不画页边版（第 6 题）`, present.every(p => !p.vars && p.source === 'none'), present.slice(0, 4))
      await page.keyboard.press('Escape'); await sleep(1500)
      if (await page.locator('.pdf-scroll.presenting').count()) await page.getByRole('button', { name: '退出放映' }).click().catch(() => {})
      await sleep(1500); visible = await slots()
      check(`印张 PDF（${theme}）：退出放映后版面回来`, visible.length > 0 && visible.every(expectLeaf), visible.map(v => `${v.n}:${v.light ? '+' : '-'}`).join(' '))
      if (theme === 'light') {
        // 页大小不一：每页按自己的大小，太小的不画
        await openDoc(page, 'mixed-sizes.pdf', { outline: false, assistant: false })
        // 缩到 70%：A4、A5、Letter 够大（挂），300×300 的小页和 200 宽的窄页不够（不挂）。只看这本的页（另一本还开在后台的标签里）
        await setZoom(page, 70)
        await page.evaluate(() => { const stack = [...document.querySelectorAll('.page-stack')].find(s => s.children.length === 12); stack.closest('.pdf-scroll').scrollTop = 0 }); await sleep(2500)
        const all = await page.evaluate(() => [...[...document.querySelectorAll('.page-stack')].find(s => s.children.length === 12).querySelectorAll('.page-slot.page-ready, .page-slot[style*="--tx-leaf"]')].map(s => ({ n: +s.dataset.page, justify: s.style.justifySelf, w: parseFloat(s.style.width), h: parseFloat(s.style.height), light: s.style.getPropertyValue('--tx-leaf-l'), dark: s.style.getPropertyValue('--tx-leaf-d'), source: getComputedStyle(s).borderImageSource.slice(0, 40) })))
        const small = all.filter(v => !leafPlacement(v.n, v.justify, v.w, v.h))
        check('印张 PDF：页大小不一的 PDF 每页按自己的大小挂版面，太小的页不画', all.length >= 4 && all.every(expectLeaf) && small.length > 0 && small.length < all.length, { pages: all.map(v => `${v.n}:${Math.round(v.w)}x${Math.round(v.h)}${v.light ? '+' : '-'}`).join(' '), min: LEAF_MIN })
        await shot(page, 'pdf-mixed-light')
      }
      await done(s); save()
    }
  }

  // ---------------------------------------------------------------- 印张 · Markdown
  if (SECTIONS.includes('markdown')) {
    for (const theme of ['light', 'dark']) {
      const s = await session({ width: 2560, height: 1300, colorScheme: theme }, { theme, manifold: false, extra: [{ name: 'long-notes.md', type: 'text/markdown', data: readFileSync(book('long-notes.md')) }] }), { page } = s
      await openDoc(page, '构成与网格：一份版式笔记.md', { outline: false, assistant: false }); await sleep(800)
      const short = await page.evaluate(() => {
        const paper = document.querySelector('.markdown-paper'), hs = [...paper.querySelectorAll('h2')]
        const scroll = document.querySelector('.markdown-scroll')
        return { numbers: hs.map(h => getComputedStyle(h, '::before').content), arts: hs.map(h => getComputedStyle(h, '::after').backgroundImage.includes('data:image/svg+xml')), head: getComputedStyle(paper, '::before').backgroundImage.includes('data:image'), foot: getComputedStyle(paper, '::after').backgroundImage.includes('data:image'),
          hScroll: [scroll.scrollWidth - scroll.clientWidth, document.documentElement.scrollWidth - innerWidth, document.querySelector('.markdown-viewport')?.scrollWidth - document.querySelector('.markdown-viewport')?.clientWidth] }
      })
      check(`印张 Markdown（${theme}）：短笔记节号、纸头、纸尾、节旁配件都在`, short.numbers.length >= 2 && short.numbers.every((n, i) => n === `"${i + 1}"`) && short.arts.every(Boolean) && short.head && short.foot, short)
      check(`印张 Markdown（${theme}）：节号不撑出横向滚动条`, short.hScroll.every(v => !(v > 0)), short.hScroll)
      await shot(page, `markdown-${theme}`)
      await openDoc(page, 'long-notes.md', { outline: false, assistant: false }); await sleep(1000)
      const long = []
      for (const target of [1, 2, 3, 57, 123, 124, 125, 126, 127, 240]) {
        await page.evaluate(n => document.querySelector(`.markdown-paper h2[data-sec="${n}"]`).scrollIntoView({ block: 'center' }), target); await sleep(700)
        long.push(await page.evaluate(n => { const h = document.querySelector(`.markdown-paper h2[data-sec="${n}"]`), group = h.parentElement; return { n, number: getComputedStyle(h, '::before').content, art: h.dataset.secArt, image: getComputedStyle(h, '::after').backgroundImage, clip: getComputedStyle(group).overflowClipMargin, heavy: document.querySelector('.markdown-paper').classList.contains('heavy') } }, target))
      }
      // 同一种配件（节序号除以 5 的余数）配同一张图，五种各不相同
      const images = new Map()
      const rotate = long.every(x => { const key = x.art; if (!images.has(key)) images.set(key, x.image); return images.get(key) === x.image && x.art === String((x.n - 1) % 5) })
      const drawn = long.every(x => x.heavy && x.number === `"${x.n}"` && x.image.includes('data:image/svg+xml'))
      check(`印张 Markdown（${theme}）：长笔记（分组排版）节号按节序号、五种配件轮换（第 5 题 a）`, drawn && rotate && new Set([...images.values()]).size === 5 && long.every(x => x.clip.startsWith('800')), long.map(x => `${x.n}:${x.number}/${x.art}/${x.clip}`).join(' '))
      await page.evaluate(() => document.querySelector('.markdown-paper h2[data-sec="123"]').scrollIntoView({ block: 'start' })); await sleep(900)
      await shot(page, `markdown-long-${theme}`)
      await done(s); save()
    }
  }

  // ---------------------------------------------------------------- 交互动画 M4 / M5 / M8
  if (SECTIONS.includes('motion')) {
    const s = await session({ width: 1440, height: 900 }, { manifold: false }), { page } = s
    await openDoc(page, '构成与网格：一份版式笔记.md', { outline: false, assistant: false })
    await openDoc(page, 'refbook.pdf', { outline: true, assistant: false })
    const tab = () => page.evaluate(() => { const s = document.querySelector('.tab-strip > .cx-tabslider'); return s && { visible: s.classList.contains('visible'), instant: s.classList.contains('instant'), m: s.querySelector('.m').style.transform, anims: s.getAnimations({ subtree: true }).length } })
    const before = await tab()
    await page.locator('.tab-strip .file-tab', { hasText: '构成与网格' }).locator('button[role="tab"]').click(); await sleep(60)
    const moving = await tab(); await sleep(600)
    check('M5：当前标签的斜切块在标签之间滑过去', before?.visible && moving.m !== before.m && moving.anims > 0, { before, moving })
    await page.locator('.tab-strip .file-tab', { hasText: 'refbook' }).locator('button[role="tab"]').click(); await sleep(1500)
    const out = () => page.evaluate(() => { const s = document.querySelector('.document-outline > .cx-outslider'); return s && { visible: s.classList.contains('visible'), transform: s.style.transform, anims: s.getAnimations().length } })
    // 「当前章节」按页内位置算（PdfReader.vue currentOutline）：停在第 1 页最上面、还没读到第一个标题时没有当前项，斜切块不显示。
    // 先点第一条，让目录有一个当前项，再点另一条看它滑过去。
    await page.locator('.document-outline > button').first().click(); await sleep(1500)
    const o0 = await out()
    // 滑动只有 240ms：不在点完后某一刻去抓动画（机器忙时会错过），改成点之前挂上 transitionrun，数 transform 有没有滑过。
    await page.evaluate(() => { window.__cxSlid = 0; document.querySelector('.document-outline > .cx-outslider').addEventListener('transitionrun', event => { if (event.propertyName === 'transform') window.__cxSlid++ }) })
    await page.locator('.document-outline button').filter({ hasText: /^2\.3/ }).first().click(); await sleep(800)
    const o1 = { ...await out(), slid: await page.evaluate(() => window.__cxSlid) }
    check('M4：点目录里的另一项，当前项的斜切块滑过去', o0?.visible && o1.transform !== o0.transform && o1.slid > 0, { o0, o1 })
    const o2 = await out()
    await page.locator('.pdf-scroll').hover(); for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 900); await sleep(60) }
    let o3
    for (let i = 0; i < 40; i++) { o3 = await out(); if (o3.transform !== o2.transform) break; await sleep(25) }
    check('M4：滚动带出来的变化直接就位（不播动画）', o3.transform !== o2.transform && o3.anims === 0, { o2, o3 })
    await toLibrary(page)
    const star = page.locator('.document-card:not(:has(.card-star.is-starred)) .card-star').first()
    await star.click()
    let burst = 0; for (let i = 0; i < 30 && !burst; i++) { burst = await page.locator('.cx-burst > i').count(); if (!burst) await sleep(20) }
    check('M8：收藏成功时星星周围迸出 8 块', burst === 8, burst)
    await sleep(600); check('M8：迸发 480ms 后收掉', (await page.locator('.cx-burst').count()) === 0)
    await setAppearance(page, { style: 'warm' }); await openDoc(page, 'refbook.pdf', { outline: true, assistant: false })
    const gone = await page.evaluate(() => ({ tab: document.querySelectorAll('.cx-tabslider').length, out: document.querySelectorAll('.cx-outslider').length, sliding: document.querySelectorAll('.cx-sliding, .cx-has-slider').length, leaves: document.querySelectorAll('.page-slot[style*="--tx-leaf"]').length }))
    check('换回暖色极简：滑块、页边版都摘掉', Object.values(gone).every(v => v === 0), gone)
    await done(s); save()
  }

  // ---------------------------------------------------------------- 悬停预览小卡片
  if (SECTIONS.includes('peek')) {
    for (const theme of ['light', 'dark']) {
      const s = await session({ width: 1440, height: 900, colorScheme: theme }, { theme, manifold: false, extra: [{ name: '原书链接.pdf', type: 'application/pdf', data: linkPdf() }] }), { page } = s
      await openDoc(page, '原书链接.pdf', { outline: false, assistant: false })
      await page.waitForFunction(() => document.querySelector('.page-slot[data-page="1"].page-ready button.pdf-link'), null, { timeout: 30000 }); await sleep(1000)
      const link = page.locator('.page-slot[data-page="1"] button.pdf-link').first()
      const at = await link.boundingBox()
      await page.mouse.move(at.x + 6, at.y + at.height / 2)
      await page.waitForSelector('.page-peek', { timeout: 8000 }).catch(() => {}); await sleep(1500)
      const card = await page.evaluate(() => { const p = document.querySelector('.page-peek'); if (!p) return null; const cs = getComputedStyle(p); return { radius: cs.borderRadius, border: cs.borderTopColor, bg: cs.backgroundColor, font: cs.fontFamily.slice(0, 30) } })
      check(`悬停预览小卡片（${theme}）：在构成主义下出来，方角`, card && card.radius === '0px', card)
      await shot(page, `peek-${theme}`, { clip: { x: Math.max(0, at.x - 80), y: Math.max(0, at.y - 120), width: 620, height: 460 } })
      await done(s); save()
    }
  }

  // ---------------------------------------------------------------- Mermaid 图示（第 8 题）
  if (SECTIONS.includes('mermaid')) {
    for (const theme of ['light', 'dark']) {
      const s = await session({ width: 1440, height: 900, scale: 2, colorScheme: theme }, { theme, manifold: false }), { page } = s
      await page.evaluate(async () => {
        const { library } = await import('/src/sdk/index.ts'); const doc = (await library.list()).find(d => d.name === '概率论讲义 · 第二版.pdf'); const t = Date.now() - 600_000
        await library.setSetting('ai.conversations.v1.' + doc.id, JSON.stringify({ activeId: 'cx-m', list: [{ id: 'cx-m', title: '条件概率的关系', createdAt: t, updatedAt: t, messages: [
          { id: 'q', role: 'user', content: '这几个概念之间是什么关系？画个图。', sources: [] },
          { id: 'a', role: 'assistant', sources: [], startedAt: t, firstTokenAt: t + 800, finishedAt: t + 5000, content: '可以这样串起来：\n\n```mermaid\nflowchart LR\n  A[样本空间] --> B[事件]\n  B --> C{条件概率}\n  C -->|乘法公式| D[联合概率]\n  C -->|全概率公式| E[边缘概率]\n  E --> F[贝叶斯公式]\n```\n\n先有样本空间，再谈事件和它们的概率。' }] }] }))
      })
      await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(1500) // 对话在启动时读进来
      await openDoc(page, '概率论讲义 · 第二版.pdf', { outline: false, assistant: true })
      await page.waitForSelector('.ai-pane figure[data-diagram].rendered svg', { timeout: 30000 }).catch(() => {}); await sleep(1200)
      const fig = await page.evaluate(() => { const svg = document.querySelector('.ai-pane figure[data-diagram].rendered svg'); if (!svg) return null; const node = svg.querySelector('.node rect, .node polygon'), edge = svg.querySelector('.flowchart-link, path.edge'), label = svg.querySelector('.nodeLabel, text'); return { font: getComputedStyle(label).fontFamily, fill: node && getComputedStyle(node).fill, stroke: node && getComputedStyle(node).stroke, edge: edge && getComputedStyle(edge).stroke } })
      const want = theme === 'dark' ? { stroke: 'rgb(232, 85, 61)', edge: 'rgb(238, 233, 223)' } : { stroke: 'rgb(195, 48, 27)', edge: 'rgb(22, 20, 18)' }
      check(`Mermaid（${theme}）：墨黑朱红、Bahnschrift（第 8 题）`, fig && /Bahnschrift/.test(fig.font) && fig.stroke === want.stroke && fig.edge === want.edge, fig)
      await page.evaluate(() => document.querySelector('.ai-pane figure[data-diagram]')?.scrollIntoView({ block: 'center' })); await sleep(500)
      const pane = await page.locator('.ai-pane').first().boundingBox().catch(() => null)
      await shot(page, `mermaid-${theme}`, pane ? { clip: { x: pane.x, y: pane.y, width: pane.width, height: pane.height } } : {})
      await done(s); save()
    }
  }

  // ---------------------------------------------------------------- 窄窗口（1000×680 桌面最小、820 宽浏览器预览）
  if (SECTIONS.includes('layout')) {
    for (const [w, h] of [[1000, 680], [820, 700]]) {
      const s = await session({ width: w, height: h }, { manifold: false }), { page } = s
      await toLibrary(page); await sleep(800)
      const geo = await page.evaluate(() => {
        const title = document.querySelector('.library-heading h1').getBoundingClientRect(), tools = document.querySelector('.library-tools').getBoundingClientRect()
        const field = getComputedStyle(document.querySelector('.library-tools'), '::before')
        const fieldLeft = tools.left + parseFloat(field.left) // 斜场的左端（斜切从这里开始）
        return { title: [title.left, title.top, title.right, title.bottom].map(Math.round), tools: [tools.left, tools.top, tools.right, tools.bottom].map(Math.round), fieldLeft: Math.round(fieldLeft), wrapped: tools.top >= title.bottom - 2, hScroll: document.documentElement.scrollWidth - innerWidth }
      })
      const clear = geo.wrapped || geo.fieldLeft >= geo.title[2]
      check(`窄窗口 ${w}×${h}：标题栏的斜场跟着工具走，不盖住标题${w <= 850 ? '（工具折到第二行）' : ''}`, clear && (w > 850 || geo.wrapped) && geo.hScroll <= 0, geo)
      await shot(page, `layout-${w}`)
      await done(s); save()
    }
  }

  // ---------------------------------------------------------------- 高对比度（Windows 对比主题）
  if (SECTIONS.includes('forced')) {
    const s = await session({ width: 1440, height: 900, forcedColors: 'active' }, {}), { page } = s
    await toLibrary(page); await sleep(2000)
    const lib = await page.evaluate(() => {
      const ind = document.querySelector('.workspace-nav > .liquid-indicator'), imp = document.querySelector('.import-button'), tools = document.querySelector('.library-tools')
      return { indicator: ind && { bg: getComputedStyle(ind).backgroundColor, opacity: getComputedStyle(ind).opacity }, importBorder: getComputedStyle(imp).borderTopStyle + ' ' + getComputedStyle(imp).borderTopColor, field: getComputedStyle(tools, '::before').display, wedge: getComputedStyle(imp, '::after').display, forced: matchMedia('(forced-colors: active)').matches }
    })
    check('高对比度：AE 斜切件补系统色边框、斜场和旗尖收起、侧栏选中块用 Highlight（看得见）', lib.forced && lib.importBorder.startsWith('solid') && lib.field === 'none' && lib.wedge === 'none' && lib.indicator && lib.indicator.opacity === '0.35' && !/rgba\(.*, 0\)$/.test(lib.indicator.bg), lib)
    const m = await machine(page)
    await shot(page, 'forced-library')
    await openDoc(page, 'refbook.pdf', { outline: true, assistant: false }); await sleep(1500)
    const pdf = await page.evaluate(() => { const s = document.querySelector('.page-slot.page-ready'); return { leaf: getComputedStyle(s).borderImageSource.slice(0, 30), tab: getComputedStyle(document.querySelector('.tab-strip > .file-tab.selected')).borderTopStyle, slider: getComputedStyle(document.querySelector('.tab-strip > .cx-tabslider') || document.body).display } })
    check('高对比度：标签滑块收起、当前标签补边框；记下背景和页边版的样子', pdf.tab === 'solid' && pdf.slider === 'none', { background: m, pdf })
    await shot(page, 'forced-pdf')
    await done(s); save()
  }

  // ---------------------------------------------------------------- 对比度：文档库里直接压在机器背景上的字（取最深的一帧）
  if (SECTIONS.includes('contrast')) {
    const minutes = Number(process.env.CX_CONTRAST_MINUTES || 5.5)
    for (const theme of ['light', 'dark']) {
      const s = await session({ width: 1440, height: 900, colorScheme: theme }, { theme }), { page } = s
      await toLibrary(page); await page.mouse.move(1430, 890); await sleep(2000)
      // 令牌本身（第五轮浅色提亮之后）：字色压在纸、桌面、色块上
      const tokens = await page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim()
        const rgb = c => { const e = document.createElement('i'); e.style.color = c; document.body.append(e); const out = getComputedStyle(e).color.match(/[\d.]+/g).slice(0, 3).map(Number); e.remove(); return out }
        const lum = ([r, g, b]) => { const f = x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b) }
        const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))]; return +((Math.max(x, y) + .05) / (Math.min(x, y) + .05)).toFixed(2) }
        const pairs = [['正文 --ink / 纸 --surface', '--ink', '--surface'], ['正文 --ink / 桌面 --canvas', '--ink', '--canvas'], ['次要字 --secondary / 纸', '--secondary', '--surface'], ['淡字 --muted / 纸', '--muted', '--surface'], ['淡字 --muted / 桌面', '--muted', '--canvas'],
          ['选中块上的字 --cx-block-ink / --cx-block', '--cx-block-ink', '--cx-block'], ['主按钮字 / 朱红 --cx-red', document.documentElement.dataset.theme === 'dark' ? '#171614' : '#ffffff', '--cx-red'], ['朱红字 / 纸', '--cx-red', '--surface']]
        return pairs.map(([name, a, b]) => ({ name, ratio: ratio(a.startsWith('--') ? v(a) : a, b.startsWith('--') ? v(b) : b) }))
      })
      check(`对比度（${theme}）：令牌的字色对纸、桌面、色块都 ≥ 4.5`, tokens.every(t => t.ratio >= 4.5), tokens.map(t => `${t.name} ${t.ratio}`).join('；'))
      const SELECTORS = ['.library-heading h1', '.library-summary > div', '.summary-note']
      const worst = {}
      const until = Date.now() + minutes * 60_000
      let samples = 0
      while (Date.now() < until) {
        // 字设成透明拍一张，量字框里背景的每个像素和字色的对比度，取最低的 2%（抗锯齿边缘不算）
        // 只量字本身占的那几行（文字节点的行框），不含元素的边框、徽标等自己画的东西
        const boxes = await page.evaluate(sels => sels.flatMap(sel => [...document.querySelectorAll(sel)].flatMap((e, i) => {
          const out = [], walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
          for (let n; (n = walker.nextNode());) { if (!n.textContent.trim() || n.parentElement.closest('.heading-count')) continue; const range = document.createRange(); range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width > 2 && r.height > 2) out.push({ key: `${sel}#${i}「${n.textContent.trim().slice(0, 8)}」`, color: getComputedStyle(n.parentElement).color, box: [r.left, r.top, r.width, r.height] }) }
          return out
        })), SELECTORS)
        await page.addStyleTag({ content: `${SELECTORS.join(',')}, ${SELECTORS.map(x => x + ' *').join(',')} { color: transparent !important; } .library-summary svg { visibility: hidden }` }).then(tag => tag.evaluate(t => t.id = 'cx-hide'))
        await sleep(120)
        const png = await page.screenshot()
        await page.evaluate(() => document.getElementById('cx-hide')?.remove())
        const ratios = await page.evaluate(async ({ png, boxes }) => {
          const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode()
          const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0)
          const lum = ([r, g2, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(g2) + .0722 * f(b) }
          return boxes.map(({ key, color, box }) => {
            const rgb = color.match(/[\d.]+/g).slice(0, 3).map(Number), L1 = lum(rgb)
            const [x, y, w, h] = box.map(Math.round); if (w < 2 || h < 2) return { key, ratio: null }
            const data = g.getImageData(x, y, w, h).data, rs = []
            for (let i = 0; i < data.length; i += 4) { const L2 = lum([data[i], data[i + 1], data[i + 2]]); rs.push((Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05)) }
            rs.sort((a, b) => a - b)
            return { key, ratio: +rs[Math.floor(rs.length * .02)].toFixed(2), median: +rs[Math.floor(rs.length * .5)].toFixed(2), min: +rs[0].toFixed(2) }
          })
        }, { png: png.toString('base64'), boxes })
        for (const r of ratios) if (r.ratio != null && (!worst[r.key] || r.ratio < worst[r.key].ratio)) worst[r.key] = { ...r, at: samples }
        samples++
        await sleep(8000)
      }
      const lowest = Math.min(...Object.values(worst).map(w => w.ratio))
      check(`对比度（${theme}）：文档库标题、统计行、说明压在机器背景上，最深的一帧也 ≥ 4.5`, lowest >= 4.5, { samples, lowest, worst })
      await done(s); save()
    }
  }
} catch (error) {
  check('检查脚本本身出错', false, String(error?.stack || error).slice(0, 1500))
} finally {
  save(); await browser.close(); await server.close()
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} passed; blocked ${blockedAll}; errors ${errorsAll.length}`)
  if (errorsAll.length) console.log(errorsAll.slice(0, 10).join('\n'))
  process.exitCode = failed || errorsAll.length ? 1 : 0
}

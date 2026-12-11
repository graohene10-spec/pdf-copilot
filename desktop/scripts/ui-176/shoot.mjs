// 界面系统拍图：照主人的用法（2576×1378、构成主义、列表视图、分组、二三十份文档、书签、几个标签页）把各个界面拍一遍，
// 每张图同时量一遍常见的毛病（字被硬切、对比度不够、构成主义里冒出圆角、深色里冒出一块浅色、整页横向溢出），写进 findings-<section>.json。
// 浏览器预览（Vite + 浏览器 mock）+ 本机假模型；页面只放行本机请求。背景画面固定成一个（seed 的 loops），同一界面几张图背景一致。
//   node scripts/ui-176/shoot.mjs <outDir> <section> [port=1655] [modelPort=1656] [combos]
//   section：library pdf md ai second loops（second 是次要界面：设置、翻译栏、总结 / 学习、对话管理、放映、教程、对话框；
//            loops 是构成主义的四个背景画面各自衬在文档库后面）
//   combos：main（2576×1378 五套风格 × 深浅 + 1280×800 构成主义深浅，默认）、second（2576×1378 构成主义深浅，second / loops 默认）、或 style:theme:WxH,…
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { STYLES, startVite, startModel, configureAi, launch, GPU_ARGS, session, setAppearance, toLibrary, openDoc, openSettings, closeSettings, sleep, settled } from '../opt-174/lib.mjs'
import { seedOwnerLibrary } from '../constructivist/owner-library.mjs'
import { book } from '../constructivist/lib.mjs'
import { followPdf, FOLLOW_MD } from '../peek-follow/fixtures.mjs'
import { writePdf, tocBook } from '../release-173/lib.mjs'

const [outArg, section = 'library', portArg, modelArg, comboArg] = process.argv.slice(2)
const OUT = resolve(outArg || 'artifacts/ui-176'); mkdirSync(OUT, { recursive: true })
const port = Number(portArg || 1655), modelPort = Number(modelArg || 1656)
const tone = theme => theme === 'light' ? '浅色' : '深色'
const COMBOS = comboArg && comboArg !== 'main' && comboArg !== 'second'
  ? comboArg.split(',').map(text => { const [style, theme, size] = text.split(':'); const [width, height] = size.split('x').map(Number); return { style, theme, width, height } })
  : comboArg === 'second' || (!comboArg && (section === 'second' || section === 'loops'))
    ? [{ style: 'constructivist', theme: 'light', width: 2576, height: 1378 }, { style: 'constructivist', theme: 'dark', width: 2576, height: 1378 }]
    : [...STYLES.flatMap(style => ['light', 'dark'].map(theme => ({ style, theme, width: 2576, height: 1378 }))), { style: 'constructivist', theme: 'light', width: 1280, height: 800 }, { style: 'constructivist', theme: 'dark', width: 1280, height: 800 }]

// ---- 测试用的书 ------------------------------------------------------------------------------------------
const MD = '界面检查笔记.md', PDF_OUTLINE = '带书签的讲义.pdf', PDF_TOC = '目录识别示例.pdf', PDF_LINKS = '书内链接示例.pdf', MD_LINKS = '跟着正文走的示例.md'
const para = n => `这是第 ${n} 段正文，用来撑起篇幅，看排版、行距和段落之间的距离。正文里有行内公式 $e^{i\\pi}+1=0$ 和行内代码 \`map(f, xs)\`。`
const MD_TEXT = `# 界面检查笔记

${para(1)}

## 1 公式与代码

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3} \\tag{1.1}
$$

\`\`\`python
def eigen(a):
    """求特征值：一行很长的注释，看代码块横向放不下时是滚动还是折行、有没有被裁掉。"""
    return numpy.linalg.eig(a)
\`\`\`

${para(2)}

## 2 表格

| 名称 | 定义 | 例子 |
| --- | --- | --- |
| 群 | 有结合律、单位元、逆元的代数结构 | 整数加法 |
| 环 | 两种运算、分配律 | 整数 |
| 域 | 非零元都可逆的交换环 | 有理数 |

${para(3)}

## 3 流程图

\`\`\`mermaid
flowchart LR
  A[特征值与特征向量] --> B{能否对角化}
  B -->|能| C[对角化]
  B -->|不能| D[约当标准形]
\`\`\`

${Array.from({ length: 6 }, (_, i) => para(4 + i)).join('\n\n')}

## 4 小结

${para(10)}

## 5 附录

${Array.from({ length: 8 }, (_, i) => para(11 + i)).join('\n\n')}
`
const outlinePdf = () => writePdf(Array.from({ length: 12 }, (_, i) => [{ text: `第 ${i + 1} 页`, size: 28, x: 60, y: 620 }, ...Array.from({ length: 24 }, (_, r) => ({ text: '这一页是正文，用来撑起页面。群论里常说的运算满足结合律。', size: 11, x: 60, y: 560 - r * 18 })), { text: String(i + 1), size: 10, x: 245, y: 40 }]),
  { outline: [['前言', 1], ['第 1 章 群的定义', 2], ['第 2 章 同态与同构定理（标题很长，看目录里放不下时怎么办）', 5], ['第 3 章 群作用', 8], ['附录', 11]] })

// ---- 每张图都量一遍的毛病 ---------------------------------------------------------------------------------
/** 在页面里量：硬切的字、对比度、构成主义的圆角、深色里的浅色块、横向溢出。只看屏幕上看得见的界面，不看书页内容。 */
const audit = page => page.evaluate(() => {
  const theme = document.documentElement.dataset.theme, cx = document.documentElement.dataset.cx === 'constructivist'
  const CONTENT = '.page-slot, .markdown-paper, .markdown-stage canvas, .machine-background, .peek-scroll, .rail-frame, .answer-diagram svg, .cover-image, .ink-layer, .textLayer, .katex, .tour-stage'
  const visible = el => { if (!el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true })) return false; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth }
  const path = el => { const parts = []; for (let e = el; e && e !== document.body && parts.length < 4; e = e.parentElement) parts.unshift(e.tagName.toLowerCase() + [...e.classList].slice(0, 2).map(c => '.' + c).join('')); return parts.join(' > ') }
  const rgba = text => { const n = text.match(/[\d.]+/g)?.map(Number) || [0, 0, 0, 0]; return text.startsWith('rgba') || n.length > 3 ? n : [...n, 1] }
  const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b) }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05) }
  const out = { clipped: [], contrast: [], radius: [], light: [], overflowX: document.scrollingElement.scrollWidth > innerWidth + 1 }
  const all = [...document.querySelectorAll('body *')].filter(el => !el.closest(CONTENT))
  for (const el of all) {
    if (!visible(el)) continue
    const cs = getComputedStyle(el), r = el.getBoundingClientRect(), box = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]
    const ownText = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('').slice(0, 40)
    // 硬切：自己的字放不下、被裁掉，又没有省略号
    if (ownText && ['hidden', 'clip'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && !/^(INPUT|TEXTAREA)$/.test(el.tagName)) out.clipped.push({ at: path(el), text: ownText, box, over: el.scrollWidth - el.clientWidth })
    // 对比度：字的颜色和往上找到的第一块实底比（背景图、半透明玻璃算不准，跳过）
    if (ownText && cs.visibility !== 'hidden' && !el.closest('[disabled], [aria-disabled="true"]')) {
      let bg = null, uncertain = false
      for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== 'none' || s.backdropFilter !== 'none') { uncertain = true; break } const c = rgba(s.backgroundColor); if (c[3] > .9) { bg = c; break } if (c[3] > .05) { uncertain = true; break } }
      if (bg && !uncertain) {
        const fg = rgba(cs.color), size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700, alpha = fg[3] * Number(cs.opacity)
        const mixed = fg.slice(0, 3).map((v, i) => v * alpha + bg[i] * (1 - alpha))
        const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5, value = ratio(mixed, bg)
        // 量字自己占的那一块（不是整个元素的框），截图核对时才量得准
        const range = document.createRange(), nodes = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim())
        range.setStartBefore(nodes[0]); range.setEndAfter(nodes[nodes.length - 1]); const t = range.getBoundingClientRect()
        if (value < need) out.contrast.push({ at: path(el), text: ownText, box: [Math.round(t.left), Math.round(t.top), Math.round(t.width), Math.round(t.height)], ratio: +value.toFixed(2), need, size })
      }
    }
    // 构成主义：界面上不该有圆角（有底色或边框的块）
    if (cx && parseFloat(cs.borderTopLeftRadius) > 1.5 && !/^(svg|path|circle|SVG|CANVAS|IMG)$/i.test(el.tagName) && (rgba(cs.backgroundColor)[3] > .1 || parseFloat(cs.borderTopWidth) > 0)) out.radius.push({ at: path(el), box, radius: cs.borderTopLeftRadius })
    // 深色主题里冒出来的浅色块
    if (theme === 'dark') { const c = rgba(cs.backgroundColor); if (c[3] > .8 && lum(c) > .55 && r.width * r.height > 600) out.light.push({ at: path(el), box, color: cs.backgroundColor }) }
  }
  for (const key of ['clipped', 'contrast', 'radius', 'light']) out[key] = out[key].slice(0, 30)
  return out
})

/** 用截图核对对比度：DOM 里找到的「底色」常常不是眼睛看到的（选中项下面垫着一块滑块、伪元素画的色块、半透明的玻璃）。
 *  在截图上量字框里出现最多的颜色当底色，和字的颜色比；量出来够了的就不算。 */
async function verifyContrast(page, png, list) {
  return page.evaluate(async ({ b64, list }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode()
    const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0)
    const lum = ([r, gg, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(gg) + .0722 * f(b) }
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05) }
    return list.map(item => {
      const [x, y, w, h] = item.box; if (w < 2 || h < 2 || x < 0 || y < 0 || x + w > img.width || y + h > img.height) return item
      const data = g.getImageData(x, y, w, h).data, counts = new Map()
      for (let i = 0; i < data.length; i += 4) { const key = (data[i] >> 3) + ',' + (data[i + 1] >> 3) + ',' + (data[i + 2] >> 3); counts.set(key, (counts.get(key) || 0) + 1) }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(v => Number(v) * 8 + 4)
      // 字最暗 / 最亮的那些像素当字色（抗锯齿边不算）：和底色差得最远的 5% 像素
      const pixels = []; for (let i = 0; i < data.length; i += 4) pixels.push([data[i], data[i + 1], data[i + 2]])
      pixels.sort((a, b) => ratio(b, top) - ratio(a, top))
      const ink = pixels[Math.floor(pixels.length * .03)] || pixels[0]
      return { ...item, pixelRatio: +ratio(ink, top).toFixed(2), bg: `rgb(${top.join(',')})` }
    }).filter(item => item.pixelRatio === undefined || item.pixelRatio < item.need)
  }, { b64: png.toString('base64'), list })
}

// ---- 跑 --------------------------------------------------------------------------------------------------
const { server, origin } = await startVite(port)
const model = await startModel(modelPort)
const browser = await launch(GPU_ARGS)
// 每个 section 各写各的 findings-<section>.json：几组同时跑时不互相覆盖
const FINDINGS = join(OUT, `findings-${section}.json`)
const findings = existsSync(FINDINGS) ? JSON.parse(readFileSync(FINDINGS, 'utf8')) : {}
const missed = []
let current = null
async function shot(name, options = {}) {
  const { page, combo } = current
  const dir = join(OUT, section, name); mkdirSync(dir, { recursive: true })
  const file = `${combo.style}-${tone(combo.theme)}-${combo.width}x${combo.height}.png`
  await page.mouse.move(options.mouse?.[0] ?? 2, options.mouse?.[1] ?? combo.height - 2).catch(() => {})
  if (!options.keepMouse) await sleep(250)
  const png = await page.screenshot({ path: join(dir, file), clip: options.clip })
  const found = await audit(page).catch(error => ({ error: String(error).slice(0, 200) }))
  if (found.contrast?.length && !options.clip) found.contrast = await verifyContrast(page, png, found.contrast).catch(() => found.contrast)
  ;(findings[`${section}/${name}`] ||= {})[file] = found
  writeFileSync(FINDINGS, JSON.stringify(findings, null, 1))
}
async function state(name, run) {
  try { if (!(await run())) await shot(name) }
  catch (error) { missed.push({ state: name, combo: `${current.combo.style}-${current.combo.theme}-${current.combo.width}`, error: String(error?.message || error).split('\n')[0].slice(0, 200) }); console.log(`MISS ${name}: ${String(error?.message || error).split('\n')[0].slice(0, 160)}`) }
  finally { await page().keyboard.press('Escape').catch(() => {}); await sleep(200) }
}
const page = () => current.page
const library = () => toLibrary(page())
async function seedAll(p) {
  await seedOwnerLibrary(p)
  await p.evaluate(async files => {
    const { importDroppedDocuments } = await import('/src/sdk/index.ts')
    const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    for (const f of files) { await importDroppedDocuments([new File([bytes(f.b64)], f.name, { type: f.type, lastModified: 5 })]); await new Promise(r => setTimeout(r, 30)) }
  }, [
    { name: MD, type: 'text/markdown', b64: Buffer.from(MD_TEXT).toString('base64') },
    { name: PDF_OUTLINE, type: 'application/pdf', b64: outlinePdf().toString('base64') },
    { name: PDF_TOC, type: 'application/pdf', b64: tocBook().toString('base64') },
    { name: PDF_LINKS, type: 'application/pdf', b64: followPdf(30).toString('base64') },
    { name: MD_LINKS, type: 'text/markdown', b64: Buffer.from(FOLLOW_MD).toString('base64') },
  ])
  await p.reload(); await p.locator('.app-shell').waitFor(); await sleep(900)
}
const card = name => page().locator('.document-card', { has: page().locator(`h3[data-tip="${name}"]`) }).first()
async function openTabs() { for (const name of ['数学物理方法.pdf', '李代数入门笔记.md']) { await openDoc(page(), name, { outline: false, assistant: false }) } }
const reader = () => page().locator('.reader-pane:visible').first()
async function tool(label) { await reader().locator(`.reader-tools button[aria-label="${label}"], .reader-tools button[data-tip="${label}"]`).first().click() }
async function ask(text, answer) {
  if (answer) model.state.answer = answer
  const pane = page().locator('.ai-pane:not(.embedded)').first(), box = pane.locator(':scope > .ai-columns > .ai-main textarea[aria-label="向 AI 提问"]').first()
  const before = await pane.locator('.ai-message.assistant').count()
  await box.fill(text); await box.press('Enter')
  await pane.locator('.ai-message.assistant').nth(before).locator('.answer-meta').waitFor({ timeout: 30000 }); await sleep(600)
}
async function ensureAssistant() { if (!(await page().locator('.ai-pane').count())) { await page().getByRole('button', { name: '阅读助手', exact: true }).first().click(); await page().locator('.ai-pane').waitFor() } await sleep(700) }
async function closeAssistant() { const close = page().locator('.ai-pane:not(.embedded)').getByRole('button', { name: '关闭阅读助手', exact: true }); if (await close.count()) { await close.first().click(); await sleep(700) } }

const SECTIONS = {
  // ---------------------------------------------------------------- 文档库
  async library() {
    await library()
    await state('列表', async () => { await setAppearance(page(), { libraryView: 'list' }); await page().evaluate(() => document.querySelector('.library-view')?.scrollTo(0, 0)) })
    await state('列表-滚到中间', async () => { await page().evaluate(() => { const v = document.querySelector('.library-view'); v.scrollTo(0, (v.scrollHeight - v.clientHeight) / 2) }); await sleep(400) })
    await state('卡片', async () => { await page().evaluate(() => document.querySelector('.library-view')?.scrollTo(0, 0)); await setAppearance(page(), { libraryView: 'grid' }) })
    await state('卡片-悬停', async () => { const c = card('经典力学习题选.pdf'); await c.hover(); await sleep(500); await shot('卡片-悬停', { keepMouse: true, mouse: await c.boundingBox().then(b => [b.x + b.width / 2, b.y + b.height / 2]) }); return true })
    await setAppearance(page(), { libraryView: 'list' })
    await state('列表-悬停', async () => { const c = card('经典力学习题选.pdf'); const b = await c.boundingBox(); await page().mouse.move(b.x + b.width / 2, b.y + b.height / 2); await sleep(500); await shot('列表-悬停', { keepMouse: true, mouse: [b.x + b.width / 2, b.y + b.height / 2] }); return true })
    await state('分组-只看一组', async () => { await page().locator('.app-sidebar [data-group-id]').first().click(); await sleep(800) })
    await state('分类-最近阅读', async () => { await page().locator('.app-sidebar button', { hasText: '最近阅读' }).first().click(); await sleep(800) })
    await state('分类-我的收藏', async () => { await page().locator('.app-sidebar button', { hasText: '我的收藏' }).first().click(); await sleep(800) })
    await state('分类-学习进度', async () => { await page().locator('.app-sidebar button', { hasText: '学习进度' }).first().click(); await sleep(1000) })
    await page().locator('.app-sidebar button', { hasText: '全部文档' }).first().click(); await sleep(600)
    await state('搜索-有结果', async () => { await page().locator('.library-search input').fill('原子'); await sleep(900) })
    await state('搜索-没结果', async () => { await page().locator('.library-search input').fill('zzqqxx 找不到'); await sleep(900) })
    await page().locator('.library-search input').fill(''); await sleep(600)
    await state('多选', async () => { await card('线性表与链表.pdf').click({ modifiers: ['Control'] }); await card('树与二叉树.pdf').click({ modifiers: ['Control'] }); await card('群与同态.pdf').click({ modifiers: ['Control'] }); await sleep(600); await shot('多选'); await page().getByRole('button', { name: '取消选择', exact: true }).click().catch(() => {}); return true })
    await state('右键菜单', async () => { await card('群与同态.pdf').click({ button: 'right' }); await page().locator('.context-menu').waitFor(); await sleep(400); await shot('右键菜单', { keepMouse: true, mouse: await card('群与同态.pdf').boundingBox().then(b => [b.x + 40, b.y + 20]) }); return true })
    await state('改名', async () => { await card('群与同态.pdf').focus(); await page().keyboard.press('F2'); await page().locator('.card-rename').waitFor(); await sleep(400); await shot('改名'); await page().keyboard.press('Escape'); return true })
    await state('拖动中', async () => {
      const b = await card('数学物理方法.pdf').boundingBox()
      await page().mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page().mouse.down(); await page().mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 30, { steps: 4 }); await page().mouse.move(b.x + b.width / 2, b.y + b.height * 2.2, { steps: 8 }); await sleep(400)
      await shot('拖动中', { keepMouse: true, mouse: [b.x + b.width / 2, b.y + b.height * 2.2] }); await page().keyboard.press('Escape'); await page().mouse.up(); return true
    })
    // 空文档库：另开一页，不灌文档
    const empty = await session(browser, origin, { width: current.combo.width, height: current.combo.height, colorScheme: current.combo.theme })
    try {
      await empty.page.evaluate(async ({ style, theme }) => { const { useSettings } = await import('/src/settings/index.ts'); const s = useSettings(); await s.load(); const v = JSON.parse(JSON.stringify(s.preferences.value)); Object.assign(v.appearance, { style, theme, libraryView: 'list' }); v.appearance.manifold.loops = ['machine']; await s.save(v) }, current.combo)
      await empty.page.reload(); await empty.page.locator('.app-shell').waitFor(); await sleep(1500); await settled(empty.page)
      const saved = current.page; current.page = empty.page; await shot('空文档库'); current.page = saved
    } finally { await empty.context.close() }
  },
  // ---------------------------------------------------------------- PDF 阅读
  async pdf() {
    await openTabs()
    await openDoc(page(), PDF_OUTLINE, { outline: true, assistant: false })
    await state('自带目录', async () => {})
    await state('页面视图菜单', async () => { await tool('页面视图'); await page().locator('.page-view-menu').waitFor() })
    await state('双页', async () => { await tool('页面视图'); await page().locator('.page-view-menu').getByText('双页', { exact: false }).first().click(); await sleep(1500); await page().keyboard.press('Escape'); await sleep(300); await shot('双页'); await tool('页面视图'); await page().locator('.page-view-menu').getByText('单页', { exact: false }).first().click(); await sleep(1200); return true })
    for (const percent of [50, 200]) await state(`缩放-${percent}`, async () => { await page().locator('.reader-zoom .zoom-fit:visible').first().dblclick(); await sleep(300); const f = page().locator('.reader-zoom .zoom-edit input:visible').first(); await f.fill(String(percent)); await f.press('Enter'); await sleep(1600) })
    await state('缩放-输入框', async () => { await page().locator('.reader-zoom .zoom-fit:visible').first().dblclick(); await sleep(400); await shot('缩放-输入框'); await page().keyboard.press('Escape'); return true })
    await state('适合宽度', async () => { await page().locator('.reader-zoom .zoom-fit:visible').first().click(); await sleep(1500) })
    await state('书签', async () => { await page().keyboard.press('Control+d').catch(() => {}); await sleep(600); await page().locator('.reader-pane:visible .bookmark-rail, .reader-pane:visible [class*="bookmark"]').first().waitFor({ timeout: 3000 }).catch(() => {}) })
    await state('搜索', async () => { const s = reader().locator('.reader-search input').first(); await s.click(); await s.fill('群论'); await s.press('Enter'); await sleep(1500) })
    await reader().locator('.reader-search input').first().fill('').catch(() => {}); await page().keyboard.press('Escape')
    await state('框选模式', async () => { await tool('框选公式或图表，发给阅读助手'); await sleep(500) })
    await state('框选后', async () => {
      await tool('框选公式或图表，发给阅读助手'); await sleep(400)
      const slot = await reader().locator('.page-slot.page-ready').first().boundingBox()
      await page().mouse.move(slot.x + slot.width * .15, slot.y + slot.height * .2); await page().mouse.down(); await page().mouse.move(slot.x + slot.width * .7, slot.y + slot.height * .4, { steps: 8 }); await page().mouse.up()
      await page().getByRole('dialog', { name: '框选快捷提问', exact: true }).waitFor(); await sleep(900); await shot('框选后', { keepMouse: true, mouse: [slot.x + slot.width * .7, slot.y + slot.height * .4] })
      await page().keyboard.press('Escape'); await sleep(500); await shot('框选取消后底下那条'); await page().locator('.selection-context button[aria-label="清除选区"]').click().catch(() => {}); return true
    })
    await state('划词右键菜单', async () => {
      const line = reader().locator('.page-slot.page-ready .textLayer span').nth(8), b = await line.boundingBox()
      await page().mouse.move(b.x + 2, b.y + b.height / 2); await page().mouse.down(); await page().mouse.move(b.x + Math.min(160, b.width), b.y + b.height / 2, { steps: 6 }); await page().mouse.up(); await sleep(400)
      await page().mouse.click(b.x + 40, b.y + b.height / 2, { button: 'right' }); await page().locator('.context-menu').waitFor(); await sleep(400); await shot('划词右键菜单', { keepMouse: true, mouse: [b.x + 40, b.y + b.height / 2] }); return true
    })
    await state('快速解释卡片', async () => {
      await configureAi(page(), model.origin, 'deepseek-flash'); model.state.answer = '特征值是矩阵作用下方向不变的向量被拉伸的倍数。'
      const line = reader().locator('.page-slot.page-ready .textLayer span').nth(10), b = await line.boundingBox()
      await page().mouse.move(b.x + 2, b.y + b.height / 2); await page().mouse.down(); await page().mouse.move(b.x + Math.min(160, b.width), b.y + b.height / 2, { steps: 6 }); await page().mouse.up(); await sleep(300)
      await page().mouse.click(b.x + 40, b.y + b.height / 2, { button: 'middle' }); await page().locator('.explain-card').first().waitFor({ timeout: 15000 }); await sleep(2500)
    })
    await page().locator('.explain-card .ec-tool[aria-label="关闭"], .explain-card button[aria-label="关闭"]').first().click().catch(() => {})
    await openDoc(page(), PDF_TOC, { outline: true, assistant: false })
    await state('没有目录', async () => {})
    await state('识别目录后', async () => { await reader().locator('.document-outline').getByText('识别目录').first().click(); await sleep(6000) })
    await openDoc(page(), PDF_LINKS, { outline: false, assistant: false })
    await state('书内链接菜单', async () => { await reader().locator('.ref-button').first().click(); await page().locator('.ref-menu').waitFor(); await sleep(400) })
    await state('预览小窗-悬停', async () => {
      const link = reader().locator('.page-slot[data-page="1"] .link-layer button[aria-label="跳转文档内部链接"]').first(), b = await link.boundingBox()
      await page().mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page().locator('.page-peek').first().waitFor({ timeout: 8000 }); await sleep(1800)
      await shot('预览小窗-悬停', { keepMouse: true, mouse: [b.x + b.width / 2, b.y + b.height / 2] })
      await page().locator('.page-peek .peek-button[aria-label="钉住"]').first().click(); await sleep(1200); await shot('预览小窗-钉住'); await page().locator('.page-peek .peek-button[aria-label="关闭"]').first().click().catch(() => {}); return true
    })
  },
  // ---------------------------------------------------------------- Markdown 阅读
  async md() {
    await openTabs()
    await openDoc(page(), MD, { outline: true, assistant: false })
    await state('开头', async () => { await page().evaluate(() => document.querySelector('.reader-pane:not([hidden]) .markdown-scroll')?.scrollTo(0, 0)) })
    for (const [name, selector] of [['公式和代码块', 'pre'], ['表格', 'table'], ['流程图', '.answer-diagram, svg[id^="mermaid"], .mermaid'], ['小结和附录', 'h2:nth-of-type(4)']])
      await state(name, async () => { await page().evaluate(sel => { const el = document.querySelector(`.reader-pane:not([hidden]) .markdown-paper ${sel}`); el?.scrollIntoView({ block: 'center' }) }, selector); await sleep(1200) })
    await state('源码', async () => { await reader().locator('.reader-tools button[aria-label="查看源码"]').first().click(); await sleep(900); await shot('源码'); await reader().locator('.reader-tools button[aria-label="阅读视图"]').first().click(); return true })
    await state('搜索', async () => { const s = reader().locator('.reader-search input').first(); await s.click(); await s.fill('正文'); await s.press('Enter'); await sleep(1200) })
    await reader().locator('.reader-search input').first().fill('').catch(() => {})
    await state('框选后', async () => {
      // 先把那一段滚到屏幕中间：小窗口里它可能在屏幕外，拖到窗口外松手就框不成
      await reader().locator('.markdown-paper p').nth(3).evaluate(el => el.scrollIntoView({ block: 'center' })); await sleep(500)
      await reader().locator('.reader-tools button', { hasText: '框选' }).first().click(); const p = await reader().locator('.markdown-paper p').nth(3).boundingBox()
      await page().mouse.move(p.x - 4, p.y - 4); await page().mouse.down(); await page().mouse.move(p.x + p.width * .8, p.y + p.height + 4, { steps: 8 }); await page().mouse.up()
      await page().getByRole('dialog', { name: '框选快捷提问', exact: true }).waitFor(); await sleep(900); await shot('框选后', { keepMouse: true, mouse: [p.x + p.width * .8, p.y + p.height] })
      await page().keyboard.press('Escape'); await sleep(500); await shot('框选取消后底下那条'); await page().locator('.selection-context button[aria-label="清除选区"]').click().catch(() => {}); return true
    })
    await state('标记工具', async () => { await reader().locator('.reader-tools button', { hasText: '标记' }).first().click(); await page().locator('.ink-palette').waitFor(); await sleep(500); await shot('标记工具'); await page().keyboard.press('Escape'); return true })
    await openDoc(page(), MD_LINKS, { outline: false, assistant: false })
    await state('书内链接-识别后', async () => { await reader().locator('.ref-button').first().click(); await page().locator('.ref-menu').waitFor(); await page().locator('.ref-menu button').first().click(); await sleep(2500); await page().keyboard.press('Escape') })
    await state('预览小窗-悬停', async () => {
      const link = reader().locator('.md-ref-link, .markdown-paper a[href^="#"]').first(); await link.scrollIntoViewIfNeeded(); const b = await link.boundingBox()
      await page().mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page().locator('.page-peek').first().waitFor({ timeout: 8000 }); await sleep(1500)
      await shot('预览小窗-悬停', { keepMouse: true, mouse: [b.x + b.width / 2, b.y + b.height / 2] })
      await page().locator('.page-peek .peek-button[aria-label="钉住"]').first().click(); await sleep(1000); await shot('预览小窗-钉住'); await page().locator('.page-peek .peek-button[aria-label="关闭"]').first().click().catch(() => {}); return true
    })
  },
  // ---------------------------------------------------------------- 阅读助手
  async ai() {
    await configureAi(page(), model.origin, 'deepseek-flash')
    await openTabs()
    await openDoc(page(), '群与同态.pdf', { outline: false, assistant: true })
    const pane = () => page().locator('.ai-pane:not(.embedded)').first(), col = () => pane().locator(':scope > .ai-columns > .ai-main')
    await state('刚打开', async () => {})
    await state('命令菜单', async () => { const box = col().locator('textarea[aria-label="向 AI 提问"]'); await box.click(); await box.fill('/'); await sleep(700); await shot('命令菜单'); await box.fill(''); return true })
    await state('模型菜单', async () => { await col().locator('.model-picker').click(); await sleep(700); await shot('模型菜单'); await col().locator('.model-picker').click(); return true })
    await state('正在回答', async () => {
      model.state.answer = '特征值是矩阵作用下方向不变的那些向量被拉长或压短的倍数。'.repeat(40)
      const box = col().locator('textarea[aria-label="向 AI 提问"]'); await box.fill('讲讲特征值'); await box.press('Enter'); await sleep(900)
    })
    await pane().locator('.ai-message.assistant .answer-meta').last().waitFor({ timeout: 30000 }).catch(() => {}); await sleep(500)
    await state('回答完', async () => { await ask('再举个二维的例子？', '取 $A=\\begin{pmatrix}2&0\\\\0&\\tfrac12\\end{pmatrix}$：$x$ 轴方向拉长 2 倍。\n\n- 第一条\n- 第二条\n\n```python\nprint("代码块")\n```') })
    for (const [name, sel] of [['回答下的按钮-复制', '.meta-button >> nth=0'], ['回答下的按钮-重试', '.meta-button[aria-label^="重试"]'], ['回答下的按钮-分支', '.meta-button >> nth=2']])
      await state(name, async () => { const b = col().locator('.ai-message.assistant').last().locator(sel.includes('>>') ? sel.split(' >> ')[0] : sel).nth(sel.includes('nth=') ? Number(sel.split('nth=')[1]) : 0); await b.hover(); await page().locator('.glass-tooltip.visible').waitFor({ timeout: 4000 }); await sleep(400); const bb = await b.boundingBox(); await shot(name, { keepMouse: true, mouse: [bb.x + bb.width / 2, bb.y + bb.height / 2] }); return true })
    await state('双击编辑', async () => { await col().locator('.ai-message.user .user-question').last().dblclick(); await sleep(700) })
    await page().keyboard.press('Escape')
    await state('出错的回答', async () => { await page().evaluate(async () => { const s = await import('/src/ai/settings.mjs'); await s.saveAiSettings({ ...s.loadAiSettings(), baseUrl: 'http://127.0.0.1:9' }, 'synthetic-local-key') }); const box = col().locator('textarea[aria-label="向 AI 提问"]'); await box.fill('这一次会出错'); await box.press('Enter'); await sleep(4000) })
    await configureAi(page(), model.origin, 'deepseek-v3.2-exp-thinking-long-context-preview-2026-12')
    await state('附属对话', async () => { await pane().getByRole('button', { name: '打开附属对话', exact: true }).click(); await page().locator('.ai-pane.embedded').waitFor(); await sleep(900) })
    await pane().getByRole('button', { name: '收起附属对话', exact: true }).click().catch(() => {}); await sleep(600)
    await state('图片附件', async () => {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGP8z8DAwMDAxMDAwAAACxMBA9WQh8MAAAAASUVORK5CYII=', 'base64')
      await col().locator('textarea[aria-label="向 AI 提问"]').evaluate((el, b64) => { const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([bytes], '截图.png', { type: 'image/png' })); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true })) }, png.toString('base64')); await sleep(900)
    })
    await state('很窄的栏+很长的模型名', async () => {
      const h = page().locator('.panel-resizer').first(), b = await h.boundingBox()
      await page().mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page().mouse.down(); await page().mouse.move(b.x + 500, b.y + b.height / 2, { steps: 10 }); await page().mouse.up(); await sleep(1200)
    })
    await page().locator('.panel-resizer').first().dblclick().catch(() => {}); await sleep(800)
  },
  // ---------------------------------------------------------------- 次要界面
  async second() {
    await configureAi(page(), model.origin, 'deepseek-flash')
    // 每一组之前重新载入一次：上一组没收干净的弹窗、栏目不带到下一组
    const fresh = async () => { await page().reload(); await page().locator('.app-shell').waitFor(); await sleep(900); await toLibrary(page()) }
    // 设置的每一页（每页拍完点「取消」关掉）
    for (const tab of ['外观', '阅读', '快捷键', 'AI', '记忆', '更新'])
      await state(`设置-${tab}`, async () => { await openSettings(page(), tab); await sleep(400); await shot(`设置-${tab}`); await closeSettings(page()).catch(() => {}); await sleep(300); return true })
    // 确认框：从文档库移除一份文档（拍完点「取消」）
    await fresh()
    await state('确认框-移除文档', async () => { await card('群与同态.pdf').click({ button: 'right' }); await page().locator('.context-menu').waitFor(); await page().locator('.context-menu button', { hasText: '从文档库移除' }).first().click(); await page().locator('.confirm-dialog').waitFor(); await sleep(500); await shot('确认框-移除文档'); await page().locator('.confirm-dialog').getByRole('button', { name: '取消', exact: true }).click(); await sleep(400); return true })
    // 翻译栏
    await fresh(); await openDoc(page(), PDF_TOC, { outline: true, assistant: false })
    await state('翻译栏', async () => { await page().getByRole('button', { name: '翻译', exact: true }).first().click(); await page().locator('.tp-header').first().waitFor(); await sleep(900) })
    // 放映（先点一下书页让焦点在阅读区）
    await fresh(); await openDoc(page(), PDF_TOC, { outline: false, assistant: false })
    await state('放映', async () => {
      const r = reader().locator('.pdf-scroll').first(), b = await r.boundingBox(); await page().mouse.click(b.x + b.width / 2, b.y + 200)
      await page().keyboard.press('F5'); await page().waitForFunction(() => !!document.querySelector('.pdf-reader.presenting'), null, { timeout: 8000 }); await sleep(1500); await shot('放映')
      await page().keyboard.press('Control+Shift+O'); await sleep(1200); await shot('放映-缩略图栏'); await page().keyboard.press('Control+Shift+O'); await sleep(400); return true })
    // 总结 / 学习的设置（提示条：总结设置第一次打开时那条）、学习进行中、对话管理
    await fresh(); await page().evaluate(() => { localStorage.removeItem('kaizhi.hints.tries.v1') })
    await openDoc(page(), PDF_TOC, { outline: false, assistant: true })
    const pane = () => page().locator('.ai-pane:not(.embedded)').first()
    await state('总结设置-含提示条', async () => { await pane().getByRole('button', { name: '总结这份文档', exact: true }).click(); await pane().locator('.sum-card').waitFor(); await page().locator('.gesture-hint').first().waitFor({ timeout: 4000 }).catch(() => {}); await sleep(900) })
    await pane().locator('.sum-card').getByRole('button', { name: '取消', exact: true }).first().click().catch(() => {}); await sleep(600)
    await state('学习设置', async () => { await pane().getByRole('button', { name: '学习这一段', exact: true }).click(); await pane().locator('.learn-card').waitFor(); await pane().locator('.learn-chapter').first().click().catch(() => {}); await sleep(700) })
    await state('学习进行中', async () => {
      model.state.answer = '我们先从定义说起：群是带一个运算的集合，运算满足结合律、有单位元、每个元素有逆元。\n\n**想一想**：整数在加法下是不是群？'
      await pane().locator('.learn-card .learn-start').first().click(); await pane().locator('.ai-message.assistant .answer-meta').last().waitFor({ timeout: 30000 }); await sleep(1200)
    })
    await state('对话管理', async () => { await pane().getByRole('button', { name: '对话管理', exact: true }).click(); await sleep(1500) })
    // 教程：列表和每一课（开始后约 4 秒的那一帧）
    await fresh()
    await state('教程-列表', async () => { await openSettings(page()); await page().locator('.tour-entry').click(); await page().locator('.tour-list').waitFor(); await sleep(1500); await shot('教程-列表')
      const count = await page().locator('.tour-list button').count()
      for (let i = 0; i < count; i++) {
        const item = page().locator('.tour-list button').nth(i), title = (await item.locator('b').textContent()).trim()
        await item.click(); await sleep(4200); await shot(`教程-${String(i + 1).padStart(2, '0')}-${title.replace(/[\\/:*?"<>|\s]+/g, '')}`)
      }
      return true })
  },
  // ---------------------------------------------------------------- 构成主义四个背景画面衬在文档库后面
  async loops() {
    const { CX_LOOP_IDS } = await page().evaluate(async () => ({ CX_LOOP_IDS: (await import('/src/background/loops.ts')).CX_LOOP_IDS }))
    for (const id of CX_LOOP_IDS) await state(`背景-${id}`, async () => {
      await setAppearance(page(), { manifold: { loops: [id] } })
      await page().waitForFunction(id => { const h = document.querySelector('.app-shell > .machine-background'); return !!h && h.children.length === 1 && h.dataset.loop === id }, id, { timeout: 20000 })
      await sleep(2500)
      await shot(`背景-${id}-列表`); await setAppearance(page(), { libraryView: 'grid' }); await sleep(1500); await shot(`背景-${id}-卡片`); await setAppearance(page(), { libraryView: 'list' }); await sleep(800)
      return true })
  },
}

try {
  for (const combo of COMBOS) {
    const s = await session(browser, origin, { width: combo.width, height: combo.height, colorScheme: combo.theme, allowed: [model.origin] })
    current = { page: s.page, combo }
    try {
      await seedAll(s.page)
      await toLibrary(s.page); await setAppearance(s.page, { style: combo.style, theme: combo.theme, libraryView: 'list' })
      console.log(`== ${section} ${combo.style} ${combo.theme} ${combo.width}`)
      await SECTIONS[section]()
    } catch (error) { missed.push({ state: '(整组)', combo: `${combo.style}-${combo.theme}-${combo.width}`, error: String(error?.message || error).slice(0, 300) }); console.log('FAIL combo', String(error).slice(0, 300)) }
    finally { s.errors.length && missed.push({ state: '(页面报错)', combo: `${combo.style}-${combo.theme}-${combo.width}`, error: s.errors.slice(0, 3).join(' | ').slice(0, 400) }); await s.context.close() }
    writeFileSync(join(OUT, `${section}-missed.json`), JSON.stringify(missed, null, 1))
  }
} finally { await browser.close(); await model.close(); await server.close() }
console.log(`done; missed ${missed.length}`)

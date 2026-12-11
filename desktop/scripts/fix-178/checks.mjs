// fix-178：整理检查脚本时查出来的 5 个应用毛病，每条一个针对性的检查（改前不过、改后过）。浏览器预览 + 本机假模型，页面只放行本机请求。
//   node scripts/fix-178/checks.mjs <outDir> <section…> [port=1647 model=1648 combos=warm:light:1400x980,…]
//   section：tabsend（标签条按 End 焦点落错）midclose（中键关标签）topbar（最小窗口下助手顶栏）outline（收起目录后比例回来）mixed（页宽不一的 PDF 适应宽度）
import { join } from 'node:path'
import { startVite, startModel, configureAi, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, openDoc, sleep, output } from '../opt-174/lib.mjs'
import { seedOwnerLibrary } from '../constructivist/owner-library.mjs'
import { writePdf } from '../release-173/lib.mjs'

const args = process.argv.slice(2), named = Object.fromEntries(args.filter(a => a.includes('=')).map(a => a.split('=')))
const [outArg, ...sections] = args.filter(a => !a.includes('='))
const { out, check, save, failed } = output(outArg || 'artifacts/fix-178')
const combos = (named.combos || 'warm:light:1400x980').split(',').map(text => { const [style, theme, size, dpr] = text.split(':'); const [width, height] = size.split('x').map(Number); return { style, theme, width, height, scale: Number(dpr || 1) } })
const tone = theme => theme === 'light' ? '浅色' : '深色'
const { server, origin } = await startVite(Number(named.port || 1647))
const model = await startModel(Number(named.model || 1648))
const browser = await launch(GPU_ARGS)
const tag = c => `${c.style}-${tone(c.theme)}-${c.width}x${c.height}${c.scale !== 1 ? `@${c.scale}x` : ''}`

const card = (page, name) => page.locator('.document-card', { has: page.locator(`h3[data-tip="${name}"]`) }).first()
/** 文档库里多选几份、「打开」：第一份打开，其余放进标签页。 */
async function openMany(page, names) {
  await toLibrary(page)
  for (const [i, name] of names.entries()) await card(page, name).click(i ? { modifiers: ['Control'] } : { modifiers: ['Control'] })
  await page.locator('button[data-tip="打开第一份，其余放入标签页"]').click()
  await page.locator('.file-tab').nth(names.length - 1).waitFor(); await sleep(1500)
}
const OWNER_DOCS = ['数学物理方法.pdf', '经典力学习题选.pdf', '大学物理实验.pdf', '群与同态.pdf', '西罗定理.pdf', '李代数入门笔记.md', '线性表与链表.pdf', '树与二叉树.pdf', '栈、队列与递归.pdf', '查找与排序笔记.md']

const RUN = {
  async tabsend(page, c) {
    await seedOwnerLibrary(page); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await setAppearance(page, { style: c.style, theme: c.theme, libraryView: 'list' })
    await openMany(page, OWNER_DOCS)
    // 每轮：关掉一个不是当前的标签，趁它还在退场动画里，在当前标签上按一个键；等切换落定后看焦点是不是在选中的那个上
    const results = []
    for (const key of ['End', 'Home', 'ArrowLeft', 'ArrowRight', 'End']) {
      const r = await page.evaluate(async key => {
        const strip = document.querySelector('.tab-strip'), live = () => [...strip.querySelectorAll('.file-tab:not([inert])')]
        const victim = live().find(t => !t.classList.contains('selected') && t !== live().at(-1)); victim.querySelector('.close-tab').click()
        await new Promise(r => requestAnimationFrame(() => r()))
        const retiring = strip.querySelectorAll('.file-tab[inert]').length
        const active = strip.querySelector('.file-tab.selected [role="tab"]'); active.focus()
        active.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        await new Promise(r => setTimeout(r, 1200))
        const focused = document.activeElement, selected = strip.querySelector('.file-tab:not([inert]) [role="tab"][aria-selected="true"]')
        const box = selected?.getBoundingClientRect(), view = strip.getBoundingClientRect()
        return { key, retiring, focusedName: focused?.getAttribute('aria-label'), selectedName: selected?.getAttribute('aria-label'), sameElement: focused === selected, inView: !!box && box.left >= view.left - 1 && box.right <= view.right + 1, at: box && [Math.round(box.left), Math.round(box.right)], view: [Math.round(view.left), Math.round(view.right)], scrollLeft: strip.scrollLeft }
      }, key)
      results.push(r); await sleep(600)
    }
    await page.screenshot({ path: join(out, `tabsend-${tag(c)}.png`), clip: { x: 0, y: 0, width: c.width, height: 60 } })
    check(`${tag(c)} 标签条：刚关掉的标签还在退场时按 End / Home / 左右键，焦点落在选中的那个上，选中的滚进可见区`, results.every(r => r.sameElement && r.inView) && results.every(r => r.retiring > 0), results)
  },
  async midclose(page, c) {
    await seedOwnerLibrary(page); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await setAppearance(page, { style: c.style, theme: c.theme, libraryView: 'list' })
    await openMany(page, OWNER_DOCS.slice(0, 2))
    const before = await page.locator('.file-tab:not([inert])').count()
    // 中键按下时浏览器的默认行为（可滚动区域里进自动滚动）要拦掉，否则 auxclick 不来；无头浏览器不进自动滚动，所以直接看默认行为有没有被拦
    await page.evaluate(() => { window.__mid = []; window.addEventListener('mousedown', e => { if (e.button === 1) window.__mid.push(e.defaultPrevented) }) })
    const target = page.locator('.file-tab:not(.selected):not([inert])').first(), b = await target.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down({ button: 'middle' }); await sleep(80); await page.mouse.up({ button: 'middle' }); await sleep(900)
    const after = await page.locator('.file-tab:not([inert])').count(), prevented = await page.evaluate(() => window.__mid)
    await page.screenshot({ path: join(out, `midclose-${tag(c)}.png`), clip: { x: 0, y: 0, width: c.width, height: 60 } })
    check(`${tag(c)} 中键点标签：按下时拦掉浏览器的默认行为（不进自动滚动），松开就关掉标签`, after === before - 1 && prevented.length === 1 && prevented[0] === true, { before, after, prevented })
  },
  async topbar(page, c) {
    await seedOwnerLibrary(page); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await setAppearance(page, { style: c.style, theme: c.theme, libraryView: 'list' }); await configureAi(page, model.origin, 'deepseek-v3.2-exp-thinking-long-context-preview-2026-12')
    await openDoc(page, '群与同态.pdf', { outline: false, assistant: true })
    const measure = () => page.evaluate(() => {
      const header = document.querySelector('.ai-pane:not(.embedded) .ai-header'), r = el => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), width: Math.round(b.width) } }
      const h = r(header), title = r(header.querySelector('.conversation-title')), summary = header.querySelector('.task-summary'), buttons = [...header.querySelectorAll('.header-button')].map(b => ({ name: b.getAttribute('aria-label'), ...r(b) }))
      const parts = [...header.children].filter(e => e.getBoundingClientRect().width > 0).map(r).sort((a, b) => a.left - b.left)
      const overlap = parts.some((p, i) => i && p.left < parts[i - 1].right - 1)
      return { header: h, title, summary: summary && { ...r(summary), text: summary.textContent.trim(), clipped: summary.scrollWidth > summary.clientWidth + 1 }, buttons, inside: buttons.every(b => b.left >= h.left - 1 && b.right <= h.right + 1 && b.width >= 30), overlap, pane: Math.round(header.closest('.ai-pane').getBoundingClientRect().width) }
    })
    const set = (running, queued) => page.evaluate(async ([running, queued]) => { const w = await import('/src/ai/workspace.ts'); w.taskSummary.running = running; w.taskSummary.queued = queued }, [running, queued])
    const results = []
    for (const width of ['默认', 300]) {
      if (width === 300) { const hd = page.locator('.panel-resizer').first(), hb = await hd.boundingBox(); await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down(); await page.mouse.move(hb.x + 600, hb.y + hb.height / 2, { steps: 10 }); await page.mouse.up(); await sleep(900) }
      for (const [running, queued] of [[1, 0], [2, 1], [12, 30]]) {
        await set(running, queued); await page.mouse.move(5, 5); await sleep(400)
        const m = await measure(); results.push({ width, running, queued, ...m })
        const hb = m.header; await page.screenshot({ path: join(out, `topbar-${tag(c)}-${width}-${running}-${queued}.png`), clip: { x: hb.left - 10, y: 50, width: hb.width + 20, height: 70 } })
      }
    }
    await set(0, 0)
    const bad = results.filter(r => !r.inside || r.overlap || r.title.width < 60)
    check(`${tag(c)} 助手顶栏（默认宽 / 最窄 300）：有提问在跑、排队时，按钮都在栏内、不重叠，标题至少留 60px`, !bad.length, results.map(r => ({ 宽: r.pane, 任务: `${r.running}/${r.queued}`, 标题: r.title.width, 任务块: r.summary && `${r.summary.text}${r.summary.clipped ? '（省略）' : ''}`, 按钮在栏内: r.inside, 重叠: r.overlap, ...(r.inside ? {} : { 栏: [r.header.left, r.header.right], 按钮: r.buttons.map(x => `${x.name}:${x.left}-${x.right}`) }) })))
  },
  async outline(page, c) {
    // 自定义缩放 100%、打开「侧栏打开后页面超宽时适应宽度」；收起侧栏、开着助手，在宽页上打开目录（页面为它缩小），再收起目录：回到 100%
    const lines = n => Array.from({ length: 20 }, (_, i) => ({ text: `第 ${n} 页第 ${i + 1} 行正文`, size: 14, x: 40, y: 900 - i * 36 }))
    const pdf = writePdf([lines(1), lines(2), lines(3)], { boxes: [[600, 1000], [1200, 1000], [600, 1000]], outline: [['宽的第二页', 2]] })
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '宽页目录.pdf', type: 'application/pdf', data: pdf }] })
    await page.getByRole('button', { name: '打开设置', exact: true }).click(); const dialog = page.getByRole('dialog', { name: '设置', exact: true }); await dialog.waitFor()
    await dialog.getByRole('button', { name: '阅读', exact: true }).click()
    await dialog.getByLabel('PDF 初始缩放模式', { exact: true }).selectOption('custom'); await dialog.getByLabel('PDF 初始缩放比例', { exact: true }).fill('100')
    await dialog.getByLabel('侧栏打开后页面超宽时适应宽度', { exact: true }).setChecked(true)
    await dialog.getByRole('button', { name: '保存', exact: true }).click(); await dialog.waitFor({ state: 'hidden' })
    await openDoc(page, '宽页目录.pdf', { outline: false, assistant: true })
    if (await page.locator('.app-sidebar').count()) { await page.getByRole('button', { name: '切换侧栏', exact: true }).click(); await page.locator('.app-sidebar').waitFor({ state: 'detached' }) }
    const settle = async () => { await page.waitForFunction(() => !document.querySelector('[class*="-enter-active"],[class*="-leave-active"]'), null, { timeout: 15000 }); await sleep(1600) }
    const zoom = () => page.evaluate(() => document.querySelector('.reader-pane:not([hidden]) .reader-zoom .zoom-fit')?.textContent.trim())
    const input = page.locator('.reader-pane:visible input[aria-label="页码"]').first(); await input.fill('2'); await input.press('Enter'); await settle()
    const before = await zoom()
    const outlineButton = page.locator('.reader-pane:visible .reader-tools').getByRole('button', { name: '目录', exact: true })
    await outlineButton.click(); await page.locator('.reader-pane:visible .document-outline').waitFor(); await settle()
    const opened = await zoom()
    await page.screenshot({ path: join(out, `outline-open-${tag(c)}.png`) })
    await outlineButton.click(); await page.locator('.reader-pane:visible .document-outline').waitFor({ state: 'detached' }); await settle(); await sleep(1500)
    const closed = await zoom()
    await page.screenshot({ path: join(out, `outline-closed-${tag(c)}.png`) })
    // 侧栏、阅读助手照旧：打开时为它缩小，收起后回到 100%
    const cycle = async (name, toggleButton, selector) => {
      await toggleButton().click(); await page.locator(selector).first().waitFor(); await settle(); const open = await zoom()
      await toggleButton().click(); await page.locator(selector).first().waitFor({ state: 'detached' }); await settle(); await sleep(1000); return { name, open, closed: await zoom() }
    }
    await page.locator('.ai-pane').getByRole('button', { name: '关闭阅读助手', exact: true }).first().click(); await page.locator('.ai-pane').waitFor({ state: 'detached' }); await settle(); await sleep(800)
    const others = [await cycle('侧栏', () => page.getByRole('button', { name: '切换侧栏', exact: true }), '.app-sidebar'), await cycle('阅读助手', () => page.getByRole('button', { name: '阅读助手', exact: true }).first(), '.ai-pane')]
    check(`${tag(c)} 自定义 100%：打开目录时为它缩小，收起目录后回到 100%；侧栏、阅读助手照旧会复原`, before === '100%' && opened !== '100%' && closed === '100%' && others.every(o => o.closed === '100%'), { before, opened, closed, others })
  },
  async mixed(page, c) {
    // 500pt 的书里夹一页 900pt（第 3 页）：适应宽度时当前页完整落在阅读区里、左右居中；宽页向两边等量伸出；翻到哪页哪页居中
    const lines = n => [{ text: `第 ${n} 页`, size: 28, x: 40, y: 640 }, ...Array.from({ length: 14 }, (_, i) => ({ text: `第 ${n} 页第 ${i + 1} 行正文`, size: 13, x: 40, y: 590 - i * 34 }))]
    const pdf = writePdf([1, 2, 3, 4, 5, 6].map(lines), { boxes: [1, 2, 3, 4, 5, 6].map(n => n === 3 ? [900, 700] : [500, 700]) })
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '宽窄混排.pdf', type: 'application/pdf', data: pdf }] })
    await openDoc(page, '宽窄混排.pdf', { outline: false, assistant: false })
    const settle = async () => { await page.waitForFunction(() => !document.querySelector('[class*="-enter-active"],[class*="-leave-active"]'), null, { timeout: 15000 }); await sleep(1500) }
    const measure = n => page.evaluate(n => {
      const view = document.querySelector('.reader-pane:not([hidden]) .pdf-scroll'), slot = view.querySelector(`.page-slot[data-page="${n}"]`)
      const v = view.getBoundingClientRect(), r = slot.getBoundingClientRect(), left = v.left + view.clientLeft, right = left + view.clientWidth
      return { page: n, view: [Math.round(left), Math.round(right)], slot: [Math.round(r.left), Math.round(r.right)], inside: r.left >= left - 1 && r.right <= right + 1, offCenter: Math.round(((r.left + r.right) / 2 - (left + right) / 2) * 10) / 10, zoom: document.querySelector('.reader-pane:not([hidden]) .reader-zoom .zoom-fit')?.textContent.trim() }
    }, n)
    const go = async n => { const input = page.locator('.reader-pane:visible input[aria-label="页码"]').first(); await input.fill(String(n)); await input.press('Enter'); await settle() }
    const steps = []
    await settle(); steps.push({ what: '打开（第 1 页）', ...await measure(1) })
    await page.screenshot({ path: join(out, `mixed-open-${tag(c)}.png`) })
    await go(3); steps.push({ what: '翻到宽的第 3 页', ...await measure(3) })
    await page.screenshot({ path: join(out, `mixed-wide-${tag(c)}.png`) })
    await go(5); steps.push({ what: '翻到第 5 页', ...await measure(5) })
    await page.getByRole('button', { name: '切换侧栏', exact: true }).click(); await settle(); steps.push({ what: '开 / 关侧栏后', ...await measure(5) })
    await page.getByRole('button', { name: '切换侧栏', exact: true }).click(); await settle(); steps.push({ what: '再开 / 关侧栏后', ...await measure(5) })
    await page.setViewportSize({ width: c.width - 220, height: c.height }); await settle(); steps.push({ what: '窗口变窄后', ...await measure(5) })
    await page.setViewportSize({ width: c.width, height: c.height }); await settle(); steps.push({ what: '窗口变回来后', ...await measure(5) })
    await page.screenshot({ path: join(out, `mixed-after-${tag(c)}.png`) })
    // 宽页：两边等量伸出；窄页：完整在阅读区里、居中
    const good = x => x.page === 3 ? Math.abs(x.offCenter) <= 1.5 : x.inside && Math.abs(x.offCenter) <= 1.5
    check(`${tag(c)} 页宽不一的 PDF 适应宽度：当前页完整在阅读区里、左右居中，宽页两边等量伸出；开关侧栏、改窗口宽度后照样`, steps.every(good), steps)
    // 放映：每页各自占满一屏（不退步）；双页：当前那一页在阅读区里
    await go(1)
    const r = page.locator('.reader-pane:visible .pdf-scroll').first(), rb = await r.boundingBox(); await page.mouse.click(rb.x + rb.width / 2, rb.y + 200)
    await page.keyboard.press('F5'); await page.waitForFunction(() => !!document.querySelector('.pdf-reader.presenting'), null, { timeout: 8000 }); await sleep(1800)
    const present = []
    for (const n of [1, 3]) {
      if (n === 3) { await page.keyboard.press('PageDown'); await sleep(900); await page.keyboard.press('PageDown'); await sleep(1500) }
      present.push(await page.evaluate(n => { const v = document.querySelector('.pdf-reader.presenting .pdf-scroll'), s = v.querySelector(`.page-slot[data-page="${n}"]`).getBoundingClientRect(), b = v.getBoundingClientRect(); return { page: n, inside: s.left >= b.left - 1 && s.right <= b.right + 1 && s.top >= b.top - 1 && s.bottom <= b.bottom + 1, fills: Math.max(s.width / b.width, s.height / b.height) > .9 } }, n))
    }
    await page.screenshot({ path: join(out, `mixed-present-${tag(c)}.png`) })
    await page.keyboard.press('Escape'); await sleep(1200)
    await page.locator('.reader-pane:visible .reader-tools button[aria-label="页面视图"], .reader-pane:visible .reader-tools button[data-tip="页面视图"]').first().click(); await page.locator('.page-view-menu').waitFor()
    await page.locator('.page-view-menu').getByText('双页', { exact: false }).first().click(); await settle(); await page.keyboard.press('Escape'); await sleep(600)
    const spread = await measure(1)
    await page.screenshot({ path: join(out, `mixed-spread-${tag(c)}.png`) })
    check(`${tag(c)} 页宽不一的 PDF：放映每页照旧占满一屏、整页在屏幕里；双页时当前页在阅读区里`, present.every(x => x.inside && x.fills) && spread.inside, { present, spread })
  },
}

try {
  for (const sectionName of sections) for (const c of combos) {
    const s = await session(browser, origin, { width: c.width, height: c.height, scale: c.scale, colorScheme: c.theme, allowed: [model.origin] })
    try { await RUN[sectionName](s.page, c) } catch (error) { check(`${sectionName} ${tag(c)} 脚本本身出错`, false, String(error?.stack || error).slice(0, 600)) }
    finally { await s.context.close() }
    save()
  }
} finally { save(); await browser.close(); await model.close(); await server.close(); process.exit(failed() ? 1 : 0) }

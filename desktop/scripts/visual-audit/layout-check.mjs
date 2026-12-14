// 文档库、助手和阅读区的布局回归检查。浏览器预览 + 本机假模型，页面只放行本机请求。
//   node scripts/visual-audit/layout-check.mjs <outDir> <section…> [port=1657 model=1658 combos=constructivist:light:2576x1378,…]
//   ui-check 的 ui-176-fixes 跑这八项：grid（卡片视图分组卡片对齐）narrow（助手栏很窄）width（助手栏宽度记住）learn（学习设置勾上那行粗体）
//            sec（构成主义 Markdown 页边节号挨近）explain（快速解释卡片开目录栏后跟着书页）peek（预览小窗底边渐隐）chip（构成主义组名黑带让开星标）
//   直接运行还可选 mdpos、hint、polish、cxai、barhint、switches、cxsecond、neterr、bmlabel、contrast、drag。
import { join } from 'node:path'
import { tone, startVite, startModel, configureAi, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, openDoc, sleep, settled, output } from '../ui-regressions/lib.mjs'
import { seedOwnerLibrary } from '../constructivist/owner-library.mjs'
import { followPdf, FOLLOW_MD } from '../peek-follow/fixtures.mjs'
import { parseCombos } from './combos.mjs'

const args = process.argv.slice(2), named = Object.fromEntries(args.filter(a => a.includes('=')).map(a => a.split('=')))
const [outArg, ...sections] = args.filter(a => !a.includes('='))
const { out, check, save, failed } = output(outArg || 'artifacts/ui-176/fixes')
const combos = parseCombos(named.combos || 'constructivist:light:2576x1378')
const { server, origin } = await startVite(Number(named.port || 1657))
const model = await startModel(Number(named.model || 1658))
const browser = await launch(GPU_ARGS)
const tag = c => `${c.style}-${tone(c.theme)}-${c.width}x${c.height}`
const close2 = (a, b, tol = 2) => Math.abs(a - b) <= tol

const SECS = `# 节号挨近的示例\n\n开头一段。\n\n## 第一节\n\n很短。\n\n## 第二节\n\n也很短。\n\n## 第三节\n\n${'这一段正文比较长，把下一节推到远处。'.repeat(60)}\n\n## 第四节\n\n结尾。\n`

const RUN = {
  async grid(page, c) {
    await seedOwnerLibrary(page); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await toLibrary(page); await setAppearance(page, { style: c.style, theme: c.theme, libraryView: 'grid' }); await sleep(900)
    const rows = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.document-collection.grid > .document-card')].map(card => card.getBoundingClientRect())
      const byRow = []; for (const card of cards) { const row = byRow.find(r => Math.abs(r.ref - card.top) < 30); if (row) row.items.push(card); else byRow.push({ ref: card.top, items: [card] }) }
      const chips = [...document.querySelectorAll('.document-collection.grid > .group-heading')].map(heading => {
        const box = heading.getBoundingClientRect(), first = heading.nextElementSibling.getBoundingClientRect()
        const covered = cards.some(card => card.bottom > box.top + 1 && card.top < box.bottom - 1 && card.right > box.left && card.left < box.right)
        return { name: heading.textContent, aligned: Math.abs(box.left - first.left) <= 1, covered }
      })
      return { offsets: byRow.map(r => Math.max(...r.items.map(i => i.top)) - Math.min(...r.items.map(i => i.top))), chips }
    })
    await page.screenshot({ path: join(out, `grid-${tag(c)}.png`), clip: { x: 230, y: 120, width: Math.min(c.width - 230, 1700), height: Math.min(c.height - 120, 900) } })
    check(`${tag(c)} 卡片视图：同一排的卡片顶边对齐（分组里的不再低几像素），组名没被别的卡片压住`, rows.offsets.every(v => v <= 1) && rows.chips.length && rows.chips.every(ch => ch.aligned && !ch.covered), rows)
  },
  async chip(page, c) {
    await seedOwnerLibrary(page)
    await page.evaluate(async () => { const { library } = await import('/src/sdk/index.ts'), { loadGroups, createGroup, assignGroup } = await import('/src/library/groups.ts'); await loadGroups(); const docs = await library.list(); const g = await createGroup('量子场论与粒子物理学的数学基础（含习题解答与课堂笔记，第三版）'); await assignGroup(['大学物理实验.pdf', '经典力学习题选.pdf'].map(n => docs.find(d => d.name === n)?.id).filter(Boolean), g.id); await new Promise(r => setTimeout(r, 600)) })
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await toLibrary(page); await setAppearance(page, { style: c.style, theme: c.theme, libraryView: 'grid' }); await sleep(900)
    const long = page.locator('.document-collection.grid > .group-heading', { hasText: '量子场论' })
    await long.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    const chips = await page.evaluate(() => [...document.querySelectorAll('.document-collection.grid > .group-heading')].map(heading => {
      const chip = heading.querySelector('.group-name'), star = heading.nextElementSibling.querySelector('.card-star').getBoundingClientRect()
      return { name: chip.textContent.slice(0, 8), gap: star.top - heading.getBoundingClientRect().bottom, cut: chip.scrollWidth > chip.clientWidth + 1, ellipsis: getComputedStyle(chip).textOverflow }
    }))
    const box = await long.boundingBox()
    await page.screenshot({ path: join(out, `chip-${tag(c)}.png`), clip: { x: box.x - 20, y: box.y - 20, width: box.width + 100, height: 160 } })
    check(`${tag(c)} 分组标题位于星标上方，长名截断处有省略号`, chips.every(ch => ch.gap >= 0 && (!ch.cut || ch.ellipsis === 'ellipsis')), chips)
  },
  async narrow(page, c) {
    await seed(page, { style: c.style, theme: c.theme }); await configureAi(page, model.origin, 'deepseek-v3.2-exp-thinking-long-context-preview-2026-12')
    await openDoc(page, '概率论讲义 · 第二版.pdf', { outline: false, assistant: true })
    const h = page.locator('.panel-resizer').first(), b = await h.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 600, b.y + b.height / 2, { steps: 10 }); await page.mouse.up(); await sleep(1200)
    await page.evaluate(() => { document.querySelector('.ai-pane textarea[aria-label="向 AI 提问"]').placeholder = '把这一页没看懂的地方说给我听，我先讲直观的图景，再一步步推导给你看。' }); await sleep(300)
    const m = await page.evaluate(() => { const pane = document.querySelector('.ai-pane'), ta = pane.querySelector('textarea[aria-label="向 AI 提问"]'), name = pane.querySelector('.picker-model'); const font = parseFloat(getComputedStyle(name).fontSize); return { pane: Math.round(pane.getBoundingClientRect().width), lines: Math.round(parseFloat(getComputedStyle(ta, '::placeholder').lineHeight) ? 0 : 0), nowrap: getComputedStyle(ta).whiteSpace, name: name.textContent, shownEm: +(name.clientWidth / font).toFixed(2) } })
    const composer = await page.locator('.ai-pane .composer-field').first().boundingBox()
    await page.screenshot({ path: join(out, `narrow-${tag(c)}.png`), clip: { x: composer.x - 10, y: composer.y - 10, width: composer.width + 20, height: composer.height + 20 } })
    check(`${tag(c)} 助手栏拖到最窄（${m.pane}px）：占位文字只占一行（不折行），模型名至少露出约 6 个字（≥ 4.5em）`, m.nowrap === 'nowrap' && m.shownEm >= 4.5, m)
  },
  async width(page, c) {
    await seed(page, { style: c.style, theme: c.theme })
    await openDoc(page, '概率论讲义 · 第二版.pdf', { outline: false, assistant: true })
    const widthNow = () => page.evaluate(() => Math.round(document.querySelector('.ai-panel').getBoundingClientRect().width))
    const first = await widthNow()
    const h = page.locator('.panel-resizer').first(), b = await h.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x - 180, b.y + b.height / 2, { steps: 10 }); await page.mouse.up(); await sleep(1000)
    const dragged = await widthNow()
    await page.getByRole('button', { name: '关闭阅读助手', exact: true }).first().click(); await sleep(900)
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await page.locator('.ai-pane').waitFor(); await sleep(1200)
    const reopened = await widthNow()
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(900)
    await openDoc(page, '概率论讲义 · 第二版.pdf', { outline: false, assistant: true })
    const restarted = await widthNow()
    await page.locator('.panel-resizer').first().dblclick(); await sleep(900)
    const reset = await widthNow()
    await page.getByRole('button', { name: '关闭阅读助手', exact: true }).first().click(); await sleep(900)
    await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await page.locator('.ai-pane').waitFor(); await sleep(1200)
    const afterReset = await widthNow()
    check(`${tag(c)} 助手栏拖宽后关掉再开、刷新以后再开，都是拖过的宽度；双击恢复后再开是默认宽度`, Math.abs(dragged - first) > 100 && close2(reopened, dragged) && close2(restarted, dragged) && close2(afterReset, first, 40), { 默认: first, 拖到: dragged, 关了再开: reopened, 刷新后: restarted, 双击恢复: reset, 恢复后再开: afterReset })
  },
  async mdpos(page, c) {
    // 第 7 条：Markdown 框选以后「已框选第 N 行…」那条还在时关掉再开（同一次运行里、刷新以后），读到的位置不偏
    const filler = n => Array.from({ length: n }, (_, i) => `这是用来拉开距离的第 ${i + 1} 段正文。它只是让文档长一些，好让位置检查有地方可滚。`).join('\n\n')
    const NAME = '位置检查.md', TEXT = `# 位置检查\n\n${filler(12)}\n\n本文的核心是这一段：框选它。\n\n${filler(10)}\n\n如图 2.1 所示，这是读到的地方。\n\n${filler(30)}`
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: NAME, type: 'text/markdown', data: TEXT }] })
    const top = () => page.evaluate(() => Math.round([...document.querySelectorAll('.markdown-scroll')].find(e => e.offsetParent).scrollTop))
    const results = []
    for (const reload of [false, true]) for (const bar of [false, true]) {
      await openDoc(page, NAME, { outline: false, assistant: false })
      if (bar) {
        const target = page.locator('.markdown-paper p', { hasText: '本文的核心' })
        await target.evaluate(e => e.scrollIntoView({ block: 'center' })); await sleep(600)
        const f = await target.boundingBox()
        await page.locator('.markdown-reader').getByRole('button', { name: '框选', exact: true }).click(); await sleep(200)
        await page.mouse.move(f.x - 6, f.y - 6); await page.mouse.down(); await page.mouse.move(f.x + f.width + 6, f.y + f.height + 6, { steps: 10 }); await page.mouse.up()
        await page.getByRole('dialog', { name: '框选快捷提问', exact: true }).waitFor(); await sleep(600)
        await page.getByRole('button', { name: '取消框选提问', exact: true }).click(); await sleep(600)
      }
      await page.locator('.markdown-paper p', { hasText: '如图 2.1 所示' }).evaluate(e => e.scrollIntoView({ block: 'start' })); await sleep(1500)
      const readAt = await top(), shown = await page.locator('.selection-context').count()
      await page.getByRole('button', { name: `关闭 ${NAME} 标签`, exact: true }).click(); await sleep(800)
      if (reload) { await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800) }
      await openDoc(page, NAME, { outline: false, assistant: false }); await sleep(600)
      const reopenedAt = await top()
      if (bar && !reload) await page.screenshot({ path: join(out, `mdpos-${tag(c)}.png`) })
      results.push({ reload, bar: shown, readAt, reopenedAt, diff: reopenedAt - readAt })
      await page.getByRole('button', { name: `关闭 ${NAME} 标签`, exact: true }).click(); await sleep(800)
    }
    check(`${tag(c)} Markdown 框选后「已框选…」那条还在时关掉再开（同一次运行、刷新以后）：读到的位置不偏（≤ 2px）`, results.every(r => Math.abs(r.diff) <= 2) && results.some(r => r.bar), results)
  },
  async hint(page, c) {
    // 第 3 条：总结设置「都可以不填 · 其他要求写入输入框…」的提示不压在书页底部的正文、页码上：在助手输入框正上方
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '书内链接示例.pdf', type: 'application/pdf', data: followPdf(30) }] }); await configureAi(page, model.origin, 'deepseek-flash')
    await page.evaluate(() => { localStorage.removeItem('kaizhi.hints.tries.v1'); localStorage.removeItem('kaizhi.hints.v1') }); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(600)
    await openDoc(page, '书内链接示例.pdf', { outline: false, assistant: true })
    const pane = page.locator('.ai-pane').first()
    await pane.getByRole('button', { name: '总结这份文档', exact: true }).click(); await pane.locator('.sum-card').waitFor()
    const hint = page.locator('.gesture-hint'); await hint.waitFor({ timeout: 5000 }); await sleep(700)
    const m = await page.evaluate(() => {
      const r = e => { const b = e.getBoundingClientRect(); return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) } }
      const hint = r(document.querySelector('.gesture-hint')), paneEl = document.querySelector('.ai-pane'), composer = r(paneEl.querySelector('.ai-composer')), card = r(paneEl.querySelector('.sum-card'))
      const reader = r(document.querySelector('.reader-pane:not([hidden]) .pdf-scroll'))
      return { text: document.querySelector('.gesture-hint').textContent.trim(), hint, composer, card, pane: r(paneEl), reader }
    })
    await page.screenshot({ path: join(out, `hint-${tag(c)}.png`) })
    const overReader = m.hint.left < m.reader.right && m.hint.right > m.reader.left && m.hint.top < m.reader.bottom
    // 窗口矮时设置卡片占满这一栏，提示会压住卡片最下面一截（只记下，不算错）：要紧的是不压书页
    check(`${tag(c)} 总结设置的「都可以不填」提示在助手输入框正上方，不压在书页上`, !overReader && m.hint.bottom <= m.composer.top && m.hint.left >= m.pane.left - 40, { ...m, 压住设置卡片: m.hint.top < m.card.bottom })
  },
  async polish(page, c) {
    // 拍图后修的：文档库搜索框占位文字放不下时以「…」结尾；构成主义的底部手势提醒、学习进度刻度是直角
    await seedOwnerLibrary(page); await toLibrary(page); await setAppearance(page, { style: c.style, theme: c.theme, libraryView: 'list' }); await sleep(800)
    const search = await page.locator('.library-search input').evaluate(el => ({ overflow: getComputedStyle(el).textOverflow, placeholderWider: (() => { const t = document.createElement('span'); t.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${getComputedStyle(el).font}`; t.textContent = el.placeholder; document.body.append(t); const w = t.offsetWidth; t.remove(); return w > el.clientWidth })() }))
    const box = await page.locator('.library-search').boundingBox(); await page.screenshot({ path: join(out, `search-${tag(c)}.png`), clip: { x: box.x - 10, y: box.y - 10, width: box.width + 20, height: box.height + 20 } })
    await page.evaluate(async () => { const h = await import('/src/ui/hints.ts'); h.dismissHint(); localStorage.removeItem('kaizhi.hints.tries.v1'); h.offerSpaced('ui-check', ['F2'], '重命名分组（也可双击）') }); await page.locator('.gesture-hint').waitFor(); await sleep(600)
    const hint = await page.locator('.gesture-hint').evaluate(el => ({ radius: getComputedStyle(el).borderTopLeftRadius, kbd: getComputedStyle(el.querySelector('kbd')).borderTopLeftRadius }))
    const hb = await page.locator('.gesture-hint').boundingBox(); await page.screenshot({ path: join(out, `hint-${tag(c)}.png`), clip: { x: hb.x - 20, y: hb.y - 20, width: hb.width + 40, height: hb.height + 40 } })
    await page.locator('.app-sidebar button', { hasText: '学习进度' }).first().click(); await page.locator('.board-steps i').first().waitFor(); await sleep(500)
    const steps = await page.locator('.board-steps i').first().evaluate(el => getComputedStyle(el).borderTopLeftRadius)
    const cx = c.style === 'constructivist'
    check(`${tag(c)} 文档库搜索框：占位文字放不下时以省略号结尾${cx ? '；手势提醒和按键框、学习进度刻度是直角' : ''}`, search.overflow === 'ellipsis' && (!cx || (parseFloat(hint.radius) === 0 && parseFloat(hint.kbd) === 0 && parseFloat(steps) === 0)), { search, hint, steps })
  },
  async cxai(page, c) {
    // 拍图后修的（构成主义）：回答里的代码块、页边书签名字条直角；斜杠命令菜单当前项是墨黑块
    await seedOwnerLibrary(page); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await toLibrary(page); await setAppearance(page, { style: c.style, theme: c.theme }); await configureAi(page, model.origin, 'deepseek-flash')
    await openDoc(page, '群与同态.pdf', { outline: false, assistant: true })
    const pane = page.locator('.ai-pane').first(), box = pane.locator('textarea[aria-label="向 AI 提问"]').first()
    model.state.answer = '例子：\n\n```python\nprint("代码块")\n```'
    await box.fill('举个例子'); await box.press('Enter'); await pane.locator('.ai-message.assistant .answer-meta').last().waitFor({ timeout: 30000 }); await sleep(800)
    await box.click(); await box.fill('/'); await pane.locator('.command-menu').waitFor(); await sleep(500)
    const m = await page.evaluate(() => {
      const st = sel => { const el = document.querySelector(sel); return el ? getComputedStyle(el) : null }
      const on = st('.command-menu button.on'), code = st('.answer-body .answer-code-block'), label = st('.bookmark-label')
      return { menuOn: on && { radius: on.borderTopLeftRadius, bg: on.backgroundColor, color: on.color }, code: code?.borderTopLeftRadius, label: label?.borderTopLeftRadius, block: getComputedStyle(document.documentElement).getPropertyValue('--cx-block').trim() }
    })
    const mb = await pane.locator('.command-menu').boundingBox(); await page.screenshot({ path: join(out, `cxai-menu-${tag(c)}.png`), clip: { x: mb.x - 10, y: mb.y - 10, width: mb.width + 20, height: mb.height + 120 } })
    await box.fill(''); await sleep(300)
    const cb = await pane.locator('.answer-code-block').last().boundingBox(); await page.screenshot({ path: join(out, `cxai-code-${tag(c)}.png`), clip: { x: cb.x - 10, y: cb.y - 10, width: cb.width + 20, height: cb.height + 20 } })
    const lb = await page.locator('.bookmark-label').first().boundingBox().catch(() => null); if (lb) await page.screenshot({ path: join(out, `cxai-bookmark-${tag(c)}.png`), clip: { x: lb.x - 80, y: lb.y - 20, width: lb.width + 100, height: lb.height + 40 } })
    check(`${tag(c)} 构成主义：斜杠命令菜单当前项是直角墨黑块，回答里的代码块、页边书签名字条是直角`, m.menuOn && parseFloat(m.menuOn.radius) === 0 && parseFloat(m.code) === 0 && (m.label === undefined || parseFloat(m.label) === 0), m)
  },
  async barhint(page, c) {
    // 拍图后修的：底下有「已框选…」那条时，手势提醒不压在那条上
    const NAME = '框选示例.md', TEXT = `# 框选示例\n\n${Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 段正文，用来撑起篇幅。`).join('\n\n')}`
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: NAME, type: 'text/markdown', data: TEXT }] })
    await openDoc(page, NAME, { outline: false, assistant: false })
    const target = page.locator('.markdown-paper p').nth(2); await target.evaluate(e => e.scrollIntoView({ block: 'center' })); await sleep(500)
    const f = await target.boundingBox()
    await page.locator('.markdown-reader').getByRole('button', { name: '框选', exact: true }).click(); await sleep(200)
    await page.mouse.move(f.x - 6, f.y - 6); await page.mouse.down(); await page.mouse.move(f.x + f.width + 6, f.y + f.height + 6, { steps: 10 }); await page.mouse.up()
    await page.getByRole('dialog', { name: '框选快捷提问', exact: true }).waitFor(); await sleep(500)
    await page.getByRole('button', { name: '取消框选提问', exact: true }).click(); await page.locator('.selection-context').waitFor(); await sleep(400)
    await page.evaluate(async () => { const h = await import('/src/ui/hints.ts'); h.dismissHint(); localStorage.removeItem('kaizhi.hints.tries.v1'); h.offerSpaced('ui-check', ['Shift'], '按住后框选，保留上一张截图') }); await sleep(900); await page.locator('.gesture-hint:not(.hint-leave-active)').waitFor()
    const m = await page.evaluate(() => { const r = s => { const b = document.querySelector(s === '.gesture-hint' ? '.gesture-hint:not(.hint-leave-active)' : s).getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) } }; return { hint: r('.gesture-hint'), bar: r('.selection-context') } })
    await page.screenshot({ path: join(out, `barhint-${tag(c)}.png`), clip: { x: 0, y: m.hint.top - 30, width: c.width, height: c.height - m.hint.top + 30 } })
    check(`${tag(c)} 底下有「已框选…」那条时，手势提醒在那条上面、不重叠`, m.hint.bottom <= m.bar.top, m)
  },
  async switches(page, c) {
    // 拍图后修的（构成主义）：总结设置、PDF「页面视图」里画出来的开关同设置里的开关，方轨方钮
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '书内链接示例.pdf', type: 'application/pdf', data: followPdf(30) }] }); await configureAi(page, model.origin, 'deepseek-flash')
    await openDoc(page, '书内链接示例.pdf', { outline: false, assistant: true })
    const pane = page.locator('.ai-pane').first()
    await pane.getByRole('button', { name: '总结这份文档', exact: true }).click(); await pane.locator('.sum-card').waitFor(); await sleep(500)
    await pane.locator('.sum-line[role="switch"]').first().click(); await sleep(400)
    const sum = await pane.locator('.sum-switch').evaluateAll(list => list.map(el => ({ radius: getComputedStyle(el).borderTopLeftRadius, knob: getComputedStyle(el, '::after').borderTopLeftRadius, bg: getComputedStyle(el).backgroundColor })))
    const sb = await pane.locator('.sum-line[role="switch"]').first().boundingBox(); await page.screenshot({ path: join(out, `switch-sum-${tag(c)}.png`), clip: { x: sb.x - 10, y: sb.y - 10, width: sb.width + 20, height: sb.height * 3 + 20 } })
    await page.locator('.reader-pane:visible .reader-tools button[aria-label="页面视图"], .reader-pane:visible .reader-tools button[data-tip="页面视图"]').first().click(); await page.locator('.page-view-menu').waitFor(); await sleep(400)
    const cover = await page.locator('.page-view-cover i').evaluate(el => ({ radius: getComputedStyle(el).borderTopLeftRadius, knob: getComputedStyle(el, '::after').borderTopLeftRadius }))
    const mb = await page.locator('.page-view-menu').boundingBox(); await page.screenshot({ path: join(out, `switch-view-${tag(c)}.png`), clip: { x: mb.x - 10, y: mb.y - 10, width: mb.width + 20, height: mb.height + 20 } })
    const zero = v => parseFloat(v) === 0
    check(`${tag(c)} 构成主义：总结设置、页面视图菜单里的开关是方轨方钮（同设置里的开关）`, sum.every(x => zero(x.radius) && zero(x.knob)) && zero(cover.radius) && zero(cover.knob), { sum, cover })
  },
  async cxsecond(page, c) {
    // 拍图后修的（构成主义次要界面）：总结 / 学习设置卡片、翻译栏输入框、检查更新按钮是直角
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '群论讲义.md', type: 'text/markdown', data: '# 群论讲义\n\n## 第 1 章 群的定义\n\n正文。\n\n## 第 2 章 同态\n\n正文。\n' }] }); await configureAi(page, model.origin, 'deepseek-flash')
    await openDoc(page, '群论讲义.md', { outline: false, assistant: true })
    const pane = page.locator('.ai-pane').first(), r = (sel, root = page) => root.locator(sel).first().evaluate(el => getComputedStyle(el).borderTopLeftRadius)
    await pane.getByRole('button', { name: '总结这份文档', exact: true }).click(); await pane.locator('.sum-card').waitFor(); await sleep(400)
    const sum = { card: await r('.sum-card'), start: await r('.sum-card .sum-start'), chapters: await r('.sum-card .sum-chapters') }
    await page.screenshot({ path: join(out, `cxsecond-sum-${tag(c)}.png`), clip: await pane.locator('.sum-card').boundingBox() })
    await pane.locator('.sum-card').getByRole('button', { name: '取消', exact: true }).first().click(); await sleep(500)
    await pane.getByRole('button', { name: '学习这一段', exact: true }).click(); await pane.locator('.learn-card').waitFor(); await sleep(400)
    const learn = { card: await r('.learn-card'), seg: await r('.learn-card .learn-seg'), start: await r('.learn-card .learn-start'), chapters: await r('.learn-card .learn-chapters') }
    await page.screenshot({ path: join(out, `cxsecond-learn-${tag(c)}.png`), clip: await pane.locator('.learn-card').boundingBox() })
    await page.locator('.topbar-actions .translate-toggle').first().click(); await page.locator('.tp-composer').waitFor(); await sleep(600)
    const tp = { composer: await r('.tp-composer'), send: await r('.tp-send'), auto: await r('.tp-auto i') }
    const tb = await page.locator('.tp-composer').boundingBox(); await page.screenshot({ path: join(out, `cxsecond-tp-${tag(c)}.png`), clip: { x: tb.x - 10, y: tb.y - 60, width: tb.width + 20, height: tb.height + 70 } })
    await page.locator('.topbar-actions .translate-toggle').first().click(); await sleep(400)
    await page.getByRole('button', { name: '打开设置', exact: true }).click(); const dlg = page.getByRole('dialog', { name: '设置', exact: true }); await dlg.waitFor(); await dlg.getByRole('button', { name: '更新', exact: true }).click(); await sleep(600)
    const upd = await r('.update-check')
    const all = [...Object.values(sum), ...Object.values(learn), ...Object.values(tp), upd]
    check(`${tag(c)} 构成主义次要界面：总结 / 学习设置卡片、翻译栏输入框和开关、检查更新按钮是直角`, all.every(v => parseFloat(v) === 0), { sum, learn, tp, upd })
  },
  async neterr(page, c) {
    // 收尾第 1 条：连不上 AI 服务时，回答出错的气泡显示中文说明；服务端回的具体报错照旧显示原文
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '群论讲义.md', type: 'text/markdown', data: '# 群论讲义\n\n正文。\n' }] })
    await configureAi(page, 'http://127.0.0.1:9', 'deepseek-flash')
    await openDoc(page, '群论讲义.md', { outline: false, assistant: true })
    const pane = page.locator('.ai-pane').first(), box = pane.locator('textarea[aria-label="向 AI 提问"]').first()
    await box.fill('这一次连不上'); await box.press('Enter'); await pane.locator('.ai-error').waitFor({ timeout: 20000 }); await sleep(500)
    const offline = (await pane.locator('.ai-error').textContent()).trim()
    const eb = await pane.locator('.ai-error').boundingBox(); await page.screenshot({ path: join(out, `neterr-offline-${tag(c)}.png`), clip: { x: eb.x - 20, y: eb.y - 140, width: eb.width + 40, height: eb.height + 160 } })
    await configureAi(page, model.origin, 'deepseek-flash'); model.state.fail = { status: 401, body: { error: { message: 'Invalid API key（测试用）' } } }
    await box.fill('这一次服务端报错'); await box.press('Enter'); await sleep(3000); await pane.locator('.ai-error').waitFor({ timeout: 20000 })
    const server = (await pane.locator('.ai-error').textContent()).trim(); model.state.fail = null
    const sb = await pane.locator('.ai-error').boundingBox(); await page.screenshot({ path: join(out, `neterr-server-${tag(c)}.png`), clip: { x: sb.x - 20, y: sb.y - 140, width: sb.width + 40, height: sb.height + 160 } })
    check(`${tag(c)} 回答出错：连不上时显示「无法连接 AI 服务，请检查网络或服务地址」；服务端报错照旧显示原文`, offline === '无法连接 AI 服务，请检查网络或服务地址' && /Invalid API key|401/.test(server), { offline, server })
  },
  async bmlabel(page, c) {
    // 收尾第 2 条：页边书签的名字条不再被阅读区右沿切掉半截；放不下时只露画，指上去 / 键盘停上去时从书页那边展开
    await seedOwnerLibrary(page); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await toLibrary(page); await setAppearance(page, { style: c.style, theme: c.theme }); await configureAi(page, model.origin, 'deepseek-flash')
    await openDoc(page, '群与同态.pdf', { outline: false, assistant: true }); await sleep(1800)
    // 每个名字条：看得见的部分有没有出了「纸」（书页滚动内容）的边、出了阅读区
    const measure = () => page.evaluate(() => [...document.querySelectorAll('.bookmark.on-page')].filter(b => b.offsetParent && b.querySelector('.bookmark-label')).map(b => {
      const label = b.querySelector('.bookmark-label'), l = label.getBoundingClientRect(), sheet = b.closest('.bookmark-sheet').getBoundingClientRect(), view = b.closest('.pdf-scroll').getBoundingClientRect()
      const shown = Number(getComputedStyle(label).opacity) > .5
      return { name: label.textContent, tuck: b.classList.contains('tuck'), shown, cut: shown && (l.right > Math.min(sheet.right, view.right) + .5 || l.left < Math.max(sheet.left, view.left) - .5), box: [Math.round(l.left), Math.round(l.right)], limit: Math.round(Math.min(sheet.right, view.right)) }
    }))
    const narrow = await measure()
    const first = page.locator('.bookmark.on-page.tuck .bookmark-hit').first()
    let hovered = null
    if (await first.count()) {
      const fb = await first.locator('.bookmark-art').boundingBox(); await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2); await sleep(700)
      hovered = (await measure()).find(x => x.tuck && x.shown) || null
      await page.screenshot({ path: join(out, `bmlabel-hover-${tag(c)}.png`), clip: { x: Math.max(0, fb.x - 260), y: fb.y - 40, width: 360, height: 100 } })
      await page.mouse.move(5, 5); await sleep(600)
      await page.screenshot({ path: join(out, `bmlabel-rest-${tag(c)}.png`), clip: { x: Math.max(0, fb.x - 260), y: fb.y - 40, width: 360, height: 100 } })
      // 键盘：焦点停到书签上也展开
      await first.focus(); await page.keyboard.press('Shift'); await sleep(600)
    }
    const focused = (await measure()).find(x => x.tuck && x.shown) || null
    // 放得下的时候和原来一样：关掉助手、缩到 50%，名字条平时就露着
    await page.locator('.ai-pane').getByRole('button', { name: '关闭阅读助手', exact: true }).first().click().catch(() => {}); await sleep(800)
    await page.locator('.reader-zoom .zoom-fit:visible').first().dblclick(); await sleep(300); const f = page.locator('.reader-zoom .zoom-edit input:visible').first(); await f.fill('50'); await f.press('Enter'); await sleep(2200)
    const wide = await measure()
    const wb = await page.locator('.bookmark.on-page .bookmark-label').first().boundingBox().catch(() => null)
    if (wb) await page.screenshot({ path: join(out, `bmlabel-wide-${tag(c)}.png`), clip: { x: Math.max(0, wb.x - 120), y: wb.y - 30, width: 360, height: 80 } })
    check(`${tag(c)} 页边书签名字条：放不下时只露画、不切半截字，指上去和键盘聚焦时从书页那边完整展开；放得下时照旧露着`,
      narrow.length > 0 && narrow.every(x => !x.cut) && narrow.some(x => x.tuck) && hovered && !hovered.cut && focused && !focused.cut && wide.length > 0 && wide.every(x => !x.cut && !x.tuck && x.shown),
      { narrow, hovered, focused, wide })
  },
  async contrast(page, c) {
    // 收尾第 3 条：几处小字的对比度（量截图：字框里最多的颜色当底色，离底色最远的那 3% 像素当字色）
    await seedOwnerLibrary(page); await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await toLibrary(page); await setAppearance(page, { style: c.style, theme: c.theme, libraryView: 'grid' }); await sleep(1200)
    const pick = async (label, selector, filter = '') => page.evaluate(([selector, filter, label]) => [...document.querySelectorAll(selector)].filter(el => el.offsetParent && el.textContent.trim() && (!filter || !el.closest(filter))).slice(0, 3).map(el => {
      const range = document.createRange(); range.selectNodeContents(el); const r = range.getBoundingClientRect(), cs = getComputedStyle(el)
      return { label, text: el.textContent.trim().slice(0, 12), box: [Math.floor(r.left), Math.floor(r.top), Math.ceil(r.width), Math.ceil(r.height)], color: cs.color, opacity: cs.opacity, size: cs.fontSize }
    }), [selector, filter, label])
    const ratioOf = async items => { const png = await page.screenshot(); return page.evaluate(async ({ b64, items }) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode()
      const cv = new OffscreenCanvas(img.width, img.height), g = cv.getContext('2d'); g.drawImage(img, 0, 0)
      const lum = ([r, gg, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(gg) + .0722 * f(b) }
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05) }
      return items.map(item => { const [x, y, w, h] = item.box; const d = g.getImageData(x, y, w, h).data
        // 底色：字框里颜色数最多的那一种；可它和字色几乎一样时（渐变的玻璃底颜色分散，数最多的反而是字自己），
        // 改取字框上下各外一行像素的中位数
        const counts = new Map(); for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 2) + ',' + (d[i + 1] >> 2) + ',' + (d[i + 2] >> 2); counts.set(k, (counts.get(k) || 0) + 1) }
        const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(v => v * 4 + 2)
        const own = item.color.match(/[\d.]+/g).map(Number).slice(0, 3)
        const edge = [...g.getImageData(x, Math.max(0, y - 2), w, 1).data, ...g.getImageData(x, Math.min(img.height - 1, y + h + 1), w, 1).data], ring = []
        for (let i = 0; i < edge.length; i += 4) ring.push([edge[i], edge[i + 1], edge[i + 2]])
        ring.sort((a, b) => lum(a) - lum(b))
        const bg = ratio(dominant, own) < 1.3 ? ring[Math.floor(ring.length / 2)] : dominant, px = []
        for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]])
        px.sort((a, b) => ratio(b, bg) - ratio(a, bg)); const ink = px[Math.floor(px.length * .03)]
        // 字色按算出来的颜色（连同自己的透明度）叠在截图量到的底色上算；只看像素的话小字的笔画到不了实色，会量低
        const n = item.color.match(/[\d.]+/g).map(Number), alpha = (n.length > 3 ? n[3] : 1) * Number(item.opacity), fg = n.slice(0, 3).map((v, i) => v * alpha + bg[i] * (1 - alpha))
        return { ...item, ratio: +ratio(fg, bg).toFixed(2), pixel: +ratio(ink, bg).toFixed(2) } })
    }, { b64: png.toString('base64'), items }) }
    const sidebar = [...await pick('侧栏计数', '.workspace-nav button:not(.selected) span, .tag-nav button:not(.selected) > span:last-child'), ...await pick('书签总数', '.mark-total')]
    const library = [...await pick('标题旁计数', '.heading-count'), ...await pick('Ctrl + O', '.import-button kbd'), ...await pick('卡片标签', '.document-grid .document-tags span, .document-collection .document-tags span')]
    const first = await ratioOf([...sidebar, ...library])
    await page.screenshot({ path: join(out, `contrast-sidebar-${tag(c)}.png`), clip: { x: 0, y: 0, width: 240, height: 620 } })
    const head = await page.locator('.library-header').first().boundingBox().catch(() => null)
    if (head) await page.screenshot({ path: join(out, `contrast-library-${tag(c)}.png`), clip: { x: head.x, y: head.y, width: Math.min(900, head.width), height: head.height + 360 } })
    // 底下「已框选…」那条：框选一段 Markdown 再取消
    const NAME = '框选示例.md'
    await page.evaluate(async ({ name, text }) => { const { importDroppedDocuments } = await import('/src/sdk/index.ts'); await importDroppedDocuments([new File([text], name, { type: 'text/markdown', lastModified: 7 })]) }, { name: NAME, text: `# 框选示例\n\n${Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 段正文，用来撑起篇幅。`).join('\n\n')}` })
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800); await toLibrary(page)
    await openDoc(page, NAME, { outline: false, assistant: false })
    const target = page.locator('.markdown-paper p').nth(2); await target.evaluate(e => e.scrollIntoView({ block: 'center' })); await sleep(500)
    const f = await target.boundingBox()
    await page.locator('.markdown-reader').getByRole('button', { name: '框选', exact: true }).click(); await sleep(200)
    await page.mouse.move(f.x - 6, f.y - 6); await page.mouse.down(); await page.mouse.move(f.x + f.width + 6, f.y + f.height + 6, { steps: 10 }); await page.mouse.up()
    await page.getByRole('dialog', { name: '框选快捷提问', exact: true }).waitFor(); await sleep(500)
    await page.getByRole('button', { name: '取消框选提问', exact: true }).click(); await page.locator('.selection-context').waitFor(); await page.mouse.move(5, 5); await sleep(900)
    const bar = await ratioOf([...await pick('已框选那条', '.selection-context > span'), ...await pick('已框选那条按钮', '.selection-context > button:not(:last-child)')])
    const bb = await page.locator('.selection-context').boundingBox(); await page.screenshot({ path: join(out, `contrast-bar-${tag(c)}.png`), clip: bb })
    const all = [...first, ...bar]
    console.log('MEASURE', tag(c), JSON.stringify(all.map(x => [x.label, x.text, x.ratio, x.color, x.opacity])))
    // 那条右边「问阅读助手」按钮是强调色底上的白字（按钮的样子），这一条不改，只记下数
    const judged = all.filter(x => x.label !== '已框选那条按钮')
    check(`${tag(c)} 侧栏计数、书签总数、标题旁计数、Ctrl + O、卡片标签、「已框选…」那条的字：对比度都 ≥ 4.5`, judged.length > 0 && judged.every(x => x.ratio >= 4.5), judged.filter(x => x.ratio < 4.5).map(x => [x.label, x.text, x.ratio, x.color, x.opacity]))
  },
  async learn(page, c) {
    const TEXT = `# 群论讲义\n\n## 第 1 章 群的定义\n\n### 1.1 运算\n\n正文。\n\n### 1.2 子群\n\n正文。\n\n## 第 2 章 同态\n\n### 2.1 核与像\n\n正文。\n`
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '群论讲义.md', type: 'text/markdown', data: TEXT }] })
    await openDoc(page, '群论讲义.md', { outline: false, assistant: true })
    const pane = page.locator('.ai-pane').first()
    await pane.getByRole('button', { name: '学习这一段', exact: true }).click(); await pane.locator('.learn-card').waitFor(); await sleep(500)
    await pane.locator('.learn-chapter', { hasText: '第 1 章' }).click(); await sleep(300)
    const weights = await pane.locator('.learn-chapter').evaluateAll(rows => rows.map(r => [r.querySelector('span').textContent, r.getAttribute('aria-checked'), getComputedStyle(r).fontWeight]))
    await pane.locator('.learn-chapters').screenshot({ path: join(out, `learn-${tag(c)}.png`) })
    check(`${tag(c)} 学习设置：勾上的那一行字是粗体（同总结设置），没勾的不是`, weights.every(([, on, w]) => on === 'true' ? Number(w) >= 600 : Number(w) < 600), weights)
  },
  async sec(page, c) {
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '节号挨近的示例.md', type: 'text/markdown', data: SECS }] })
    await openDoc(page, '节号挨近的示例.md', { outline: false, assistant: false }); await sleep(800)
    const info = await page.evaluate(() => [...document.querySelectorAll('.reader-pane:not([hidden]) .markdown-paper h2')].map(h => ({ title: h.textContent, top: Math.round(h.getBoundingClientRect().top), crowded: h.hasAttribute('data-sec-crowded'), shown: getComputedStyle(h, '::before').visibility !== 'hidden' })))
    await page.screenshot({ path: join(out, `sec-${tag(c)}.png`), clip: { x: 230, y: 100, width: Math.min(c.width - 230, 1400), height: Math.min(c.height - 100, 900) } })
    const shown = info.filter(h => h.shown), gaps = shown.slice(1).map((h, i) => h.top - shown[i].top)
    check(`${tag(c)} 构成主义 Markdown：页边的大号节号不叠在一起（挨近的后一个不画，画出来的两个之间 ≥ 259px）`, gaps.every(g => g >= 259) && info[0].shown, info)
  },
  async explain(page, c) {
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '书内链接示例.pdf', type: 'application/pdf', data: followPdf(30) }] }); await configureAi(page, model.origin, 'deepseek-flash'); model.state.answer = '群论研究带结合律和逆元的运算。'
    await openDoc(page, '书内链接示例.pdf', { outline: false, assistant: false })
    const reader = page.locator('.reader-pane:visible').first(), line = reader.locator('.page-slot[data-page="1"] .textLayer span').nth(12), b = await line.boundingBox()
    await page.mouse.move(b.x + 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 120, b.y + b.height / 2, { steps: 6 }); await page.mouse.up(); await sleep(300)
    await page.mouse.click(b.x + 40, b.y + b.height / 2, { button: 'middle' }); const card = page.locator('.explain-card').first(); await card.waitFor({ timeout: 15000 }); await sleep(2000)
    await card.locator('button[aria-label="钉住"], .ec-tool[aria-label="钉住"]').first().click(); await sleep(800)
    const rel = () => page.evaluate(() => { const card = document.querySelector('.explain-card').getBoundingClientRect(), slot = document.querySelector('.reader-pane:not([hidden]) .page-slot[data-page="1"]').getBoundingClientRect(); return { x: +((card.left - slot.left) / slot.width).toFixed(4), y: +((card.top - slot.top) / slot.height).toFixed(4), w: +(card.width / slot.width).toFixed(4) } })
    const before = await rel()
    await page.screenshot({ path: join(out, `explain-${tag(c)}-打开目录栏之前.png`) })
    await reader.locator('.reader-tools button', { hasText: '目录' }).first().click(); await sleep(2000); await settled(page)
    const after = await rel()
    await page.screenshot({ path: join(out, `explain-${tag(c)}-打开目录栏之后.png`) })
    await reader.locator('.reader-tools button', { hasText: '目录' }).first().click(); await sleep(2000)
    const closed = await rel()
    check(`${tag(c)} 快速解释卡片钉在书页上：适合宽度下开、关目录栏，卡片相对那一页的位置和大小不变`, [after, closed].every(r => Math.abs(r.x - before.x) < .01 && Math.abs(r.y - before.y) < .01 && Math.abs(r.w - before.w) < .01), { before, after, closed })
  },
  async drag(page, c) {
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '书内链接示例.pdf', type: 'application/pdf', data: followPdf(30) }] }); await configureAi(page, model.origin, 'deepseek-flash'); model.state.answer = '群论研究带结合律和逆元的运算。'
    await openDoc(page, '书内链接示例.pdf', { outline: false, assistant: false })
    const reader = page.locator('.reader-pane:visible').first()
    const extent = () => page.evaluate(() => { const l = document.querySelector('.reader-pane:not([hidden]) .pdf-scroll'); return [l.scrollWidth, l.scrollHeight, l.clientWidth] })
    // 按住标题栏拖到窗口右下角（不出窗口：窗口外的指针事件不一定送得到）
    const dragFar = async handle => { const b = await handle.boundingBox(), vp = page.viewportSize(), x0 = b.x + 20, y0 = b.y + b.height / 2; await page.mouse.move(x0, y0); await page.mouse.down(); for (let i = 1; i <= 12; i++) await page.mouse.move(x0 + (vp.width - 6 - x0) * i / 12, y0 + (vp.height - 6 - y0) * i / 12, { steps: 2 }); await page.mouse.up(); await sleep(700); return b }
    // 预览小窗：钉住（默认跟着书页），拖到右下角外面
    const link = reader.locator('.page-slot[data-page="1"] .link-layer button[aria-label="跳转文档内部链接"]').first(), lb = await link.boundingBox()
    await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2); await page.locator('.page-peek').first().waitFor({ timeout: 8000 }); await sleep(1500)
    await page.locator('.page-peek .peek-button[aria-label="钉住"]').first().click(); await sleep(1200)
    await page.evaluate(() => { const l = document.querySelector('.reader-pane:not([hidden]) .pdf-scroll'); l.scrollTop = l.scrollHeight }); await sleep(600)
    const before = await extent()
    await page.evaluate(() => { const l = document.querySelector('.reader-pane:not([hidden]) .pdf-scroll'); l.scrollTop = 0 }); await sleep(600)
    // 指针挪开，等悬停又弹出来的那张（没钉住的）收掉，免得按到它
    await page.mouse.move(5, 5); await page.locator('.page-peek:not(.pinned)').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
    const peekFrom = await dragFar(page.locator('.page-peek.pinned .peek-head').first())
    const peekTo = await page.locator('.page-peek.pinned').first().boundingBox()
    const afterPeek = await extent()
    await page.screenshot({ path: join(out, `drag-peek-${tag(c)}.png`) })
    await page.locator('.page-peek .peek-button[aria-label="关闭"]').first().click().catch(() => {}); await sleep(500)
    // 快速解释卡片：钉住，拖到右下角外面
    const line = reader.locator('.page-slot[data-page="1"] .textLayer span').nth(12), b = await line.boundingBox()
    await page.mouse.move(b.x + 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 120, b.y + b.height / 2, { steps: 6 }); await page.mouse.up(); await sleep(300)
    await page.mouse.click(b.x + 40, b.y + b.height / 2, { button: 'middle' }); const card = page.locator('.explain-card').first(); await card.waitFor({ timeout: 15000 }); await sleep(2000)
    await card.locator('button[aria-label="钉住"]').first().click(); await sleep(800)
    const cardFrom = await dragFar(card.locator('.ec-head').first())
    const cardTo = await card.boundingBox()
    const afterCard = await extent()
    await page.screenshot({ path: join(out, `drag-card-${tag(c)}.png`) })
    check(`${tag(c)} 钉住的预览小窗、快速解释卡片拖到页面右下角外面：阅读区不多出左右 / 上下滚动`, afterPeek[0] <= before[0] + 1 && afterPeek[1] <= before[1] + 1 && afterCard[0] <= before[0] + 1 && afterCard[1] <= before[1] + 1 && peekTo.x > peekFrom.x + 300 && cardTo.x > cardFrom.x + 300, { 原来: before, 拖小窗后: afterPeek, 拖卡片后: afterCard, 小窗挪了: Math.round(peekTo.x - peekFrom.x), 卡片挪了: Math.round(cardTo.x - cardFrom.x) })
  },
  async peek(page, c) {
    await seed(page, { style: c.style, theme: c.theme, extra: [{ name: '书内链接示例.pdf', type: 'application/pdf', data: followPdf(30) }, { name: '跟着正文走的示例.md', type: 'text/markdown', data: FOLLOW_MD }] })
    for (const doc of ['书内链接示例.pdf', '跟着正文走的示例.md']) {
      await openDoc(page, doc, { outline: false, assistant: false })
      const reader = page.locator('.reader-pane:visible').first()
      if (doc.endsWith('.md')) { await reader.locator('.ref-button').first().click(); await page.locator('.ref-menu').waitFor(); await page.locator('.ref-menu button').first().click(); await sleep(2500); await page.keyboard.press('Escape') }
      const link = doc.endsWith('.pdf') ? reader.locator('.page-slot[data-page="1"] .link-layer button[aria-label="跳转文档内部链接"]').first() : reader.locator('.md-ref-link').first()
      await link.scrollIntoViewIfNeeded(); const b = await link.boundingBox()
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); const peek = page.locator('.page-peek').first(); await peek.waitFor({ timeout: 8000 }); await sleep(1800)
      const fade = () => page.evaluate(() => { const p = document.querySelector('.page-peek'), s = p.querySelector('.peek-scroll'), f = p.querySelector('.peek-fade'); return { fade: f ? getComputedStyle(f).opacity : 'none', more: s.scrollTop + s.clientHeight < s.scrollHeight - 1 } })
      const top = await fade()
      const pb = await peek.boundingBox()
      await page.screenshot({ path: join(out, `peek-${doc.endsWith('.md') ? 'md' : 'pdf'}-${tag(c)}.png`), clip: { x: pb.x - 10, y: pb.y - 10, width: pb.width + 20, height: pb.height + 20 } })
      await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2); await page.mouse.wheel(0, 20000); await sleep(800)
      const bottom = await fade()
      await page.screenshot({ path: join(out, `peek-${doc.endsWith('.md') ? 'md' : 'pdf'}-${tag(c)}-滚到底.png`), clip: { x: pb.x - 10, y: pb.y - 10, width: pb.width + 20, height: pb.height + 20 } })
      check(`${tag(c)} ${doc.endsWith('.md') ? 'Markdown' : 'PDF'} 预览小窗：没到底时底边渐隐，滚到底不渐隐`, top.more && Number(top.fade) > .9 && !bottom.more && Number(bottom.fade) < .1, { 没到底: top, 到底: bottom })
      await page.mouse.move(5, 5); await sleep(1200)
    }
  },
}

try {
  for (const sectionName of sections) for (const c of combos) {
    const s = await session(browser, origin, { width: c.width, height: c.height, colorScheme: c.theme, allowed: [model.origin] })
    try { await RUN[sectionName](s.page, c) } catch (error) { check(`${sectionName} ${tag(c)} 脚本本身出错`, false, String(error?.stack || error).slice(0, 600)) }
    finally { await s.context.close() }
    save()
  }
} finally { save(); await browser.close(); await model.close(); await server.close(); process.exit(failed() ? 1 : 0) }

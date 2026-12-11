// 0.10.173 合并后新测的一组：钉住的预览小窗 × 缩略图栏 / 放映。PDF；默认 1280×800 和 2576×1378 各一遍。
// 钉两张：A 锚在第 12 页、跟着书页走；B 钉在第 1 页、改成停在屏幕上。目录开着，停在第 12 页进放映（开着缩略图栏），
// 用 ↓、点缩略图、↑ 翻几页，Esc 收栏、Ctrl+Shift+O 再开栏，每一步都看小窗藏没藏；退出放映后量：
// A 还在书页的滚动层里、还跟着第 12 页（相对那一页的位置 ≤1px），B 还在屏幕上原来的地方；再回到第 12 页看 A 看得见、在原处。
// 只记录、不改产品代码。页面只放行本机 Vite 的请求。
//
// 用法（在 desktop 目录下）：node scripts/release-173-peek-present.mjs [port=1712] [out=<输出目录>] [sizes=1280x800,2576x1378]
//   port 只用 1700–1719。结果写 <out>/peek-present.json，截图放 <out>/。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch } from './constructivist/lib.mjs'
import { followPdf } from './peek-follow/fixtures.mjs'
import { startVite, newSession, sleep, ROOT } from './release-173/lib.mjs'

const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
const PORT = Number(args.port || 1712)
const out = resolve(args.out || join(ROOT, 'artifacts', 'release-173', 'peek-present')); mkdirSync(out, { recursive: true })
const sizes = (args.sizes || '1280x800,2576x1378').split(',').map(text => text.split('x').map(Number))
const PDF = '跟着书页走.pdf', R = '.pdf-reader:visible'

const { server, origin } = await startVite(PORT)
const browser = await launch()
const report = { started: new Date().toISOString(), sizes: {}, errors: [], blocked: [] }
let page, session, tag = ''
const results = () => (report.sizes[tag] ||= { checks: [], notes: [] })
const check = (name, ok, detail) => { results().checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${tag}] ${name}  ${detail === undefined ? '' : JSON.stringify(detail)}`) }
const note = (name, detail) => { results().notes.push({ name, detail }); console.log(`NOTE  [${tag}] ${name}  ${JSON.stringify(detail)}`) }
const shot = name => page.screenshot({ path: join(out, `${tag}-${name}.png`) })
const round = value => Math.round(value * 100) / 100

/** 一次读完：放映 / 栏 / 目录面板、当前页、两张小窗（屏幕上的框、在不在滚动层里、藏没藏、看不看得见）、第 12 页的框。 */
const state = () => page.evaluate(() => {
  const reader = [...document.querySelectorAll('.pdf-reader')].find(element => element.offsetParent)
  const layer = reader.querySelector('.pdf-scroll'), view = layer.getBoundingClientRect()
  const box = element => { const rect = element.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } }
  const slot = reader.querySelector('.page-slot[data-page="12"]')
  const peeks = [...document.querySelectorAll('.page-peek.pinned')].map(peek => ({ ...box(peek), title: peek.querySelector('.peek-title').textContent.trim(), follow: ({ '固定在屏幕': '跟着书页走', '跟随书页': '停在屏幕上', '跟随正文': '停在屏幕上' })[peek.querySelector('.peek-follow')?.getAttribute('aria-label')] || null,
    inLayer: peek.parentElement === layer, away: peek.classList.contains('away'), shown: peek.getClientRects().length > 0 && getComputedStyle(peek).visibility !== 'hidden' && getComputedStyle(peek).display !== 'none',
    onScreen: (() => { const r = peek.getBoundingClientRect(); return r.bottom > view.top && r.top < view.bottom && r.right > view.left && r.left < view.right })() }))
  return { presenting: reader.classList.contains('presenting'), rail: !!document.querySelector('.present-rail'), panel: !!reader.querySelector('.document-outline:not(.present-rail)'),
    page: Number(reader.querySelector('.reader-page-control input')?.value), slot12: slot ? box(slot) : null, view: box(layer), peeks }
})
const relTo = (peek, slot) => ({ x: (peek.left - slot.left) / slot.width, y: (peek.top - slot.top) / slot.height })
const offBy = (peek, slot, rel) => Math.max(Math.abs(peek.left - (slot.left + rel.x * slot.width)), Math.abs(peek.top - (slot.top + rel.y * slot.height)))
const settle = () => page.waitForFunction(() => !document.querySelector('.pane-enter-active,.pane-leave-active,.view-enter-active,.view-leave-active'), null, { timeout: 8000 }).catch(() => {})
async function goTo(number) { const field = page.locator(`${R} .reader-page-control input`); await field.fill(String(number)); await field.press('Enter'); await sleep(1300) }
/** 用滚轮把链接挪到阅读区中间（程序里直接改 scrollTop 会被跳页还没走完的滑动盖回去），停稳了再往下走。 */
async function centerLink(link) {
  const where = await link.evaluate(element => { const view = element.closest('.pdf-scroll').getBoundingClientRect(), at = element.getBoundingClientRect(); return { x: view.left + view.width / 2, y: view.top + view.height / 2, delta: at.top + at.height / 2 - (view.top + view.height / 2) } })
  await page.mouse.move(where.x, where.y); if (Math.abs(where.delta) > 40) await page.mouse.wheel(0, where.delta); await sleep(1200)
}
async function pinFrom(link) {
  // 跳页后书页还在滚的话，悬停出来的预览会被「滚走了就收」收掉：挪开再悬停，最多三次。
  for (let attempt = 1; ; attempt++) {
    await centerLink(link)
    await page.mouse.move(5, 5); await sleep(350); await link.hover()
    try { await page.locator('.page-peek:not(.pinned) canvas').first().waitFor({ timeout: 6000 }); break } catch (error) { if (attempt === 3) throw error; note('悬停没弹出预览，重试', attempt) }
  }
  await sleep(400)
  await page.locator('.page-peek:not(.pinned) .peek-button[aria-label="钉住"]').click(); await page.mouse.move(5, 5); await sleep(300)
}
const peekA = s => s.peeks.find(item => item.follow === '跟着书页走'), peekB = s => s.peeks.find(item => item.follow === '停在屏幕上')
/** 放映中的一步之后：两张都藏着、A 不在滚动层里。 */
async function hiddenAfter(what) {
  const s = await state()
  check(`放映中${what}：两张小窗都藏着（不在屏幕上，A 也挪出了滚动层）`, s.presenting && s.peeks.length === 2 && s.peeks.every(item => !item.shown || item.away) && !s.peeks.some(item => item.inLayer), { page: s.page, rail: s.rail, peeks: s.peeks.map(item => ({ follow: item.follow, away: item.away, shown: item.shown, inLayer: item.inLayer })) })
  return s
}

try {
  for (const [width, height] of sizes) {
    tag = `${width}x${height}`
    session = await newSession(browser, { allowed: [origin], width, height, tag: () => tag })
    page = session.page
    await page.goto(origin); await page.locator('.app-shell').waitFor()
    await page.evaluate(async b64 => {
      const { importDroppedDocuments } = await import('/src/sdk/index.ts')
      const { useSettings } = await import('/src/settings/index.ts')
      const s = useSettings(); await s.load()
      const value = JSON.parse(JSON.stringify(s.preferences.value))
      Object.assign(value.appearance, { style: 'warm', theme: 'light' }); value.appearance.manifold.show = false
      await s.save(value)
      await importDroppedDocuments([new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], '跟着书页走.pdf', { type: 'application/pdf', lastModified: 1 })])
    }, followPdf(30).toString('base64'))
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await page.getByRole('button', { name: /全部文档/ }).click(); await sleep(600)
    await page.getByRole('button', { name: `打开 ${PDF}`, exact: true }).click()
    await page.locator(`${R} .page-ready`).first().waitFor({ timeout: 60000 }); await sleep(1000)
    if (!(await page.locator(`${R} .document-outline:not(.present-rail)`).count())) { await page.locator(`${R} .reader-tools button`, { hasText: '目录' }).first().click(); await sleep(900); await settle() }

    // B：第 1 页的链接，钉住后改成停在屏幕上；A：第 12 页的链接，钉住、跟着书页走。
    await goTo(1)
    await pinFrom(page.locator(`${R} .page-slot[data-page="1"] button.pdf-link`).first())
    await page.locator('.page-peek.pinned .peek-follow').first().click(); await page.mouse.move(5, 5); await sleep(300)
    await goTo(12)
    await pinFrom(page.locator(`${R} .page-slot[data-page="12"] button.pdf-link`).first())
    const before = await state(), A0 = peekA(before), B0 = peekB(before)
    check('准备：钉了两张，一张跟着书页走（在滚动层里），一张停在屏幕上', before.peeks.length === 2 && A0?.inLayer && B0 && !B0.inLayer, before.peeks.map(item => ({ follow: item.follow, inLayer: item.inLayer })))
    const relA = relTo(A0, before.slot12)
    note('进放映前（目录面板开着）', { page: before.page, A: { left: round(A0.left), top: round(A0.top), width: round(A0.width), rel: [round(relA.x * 1000) / 1000, round(relA.y * 1000) / 1000] }, B: { left: round(B0.left), top: round(B0.top), width: round(B0.width) } })
    await shot('1-进放映前')

    // 进放映（开着栏）。
    await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('F5')
    await page.locator('.pdf-reader.presenting').waitFor(); await sleep(2200); await settle()
    let s = await hiddenAfter('（刚进）')
    check('放映中开着缩略图栏', s.rail, { rail: s.rail })
    await shot('2-放映中-开着栏')
    await page.mouse.move(width / 2, height / 2)
    for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowDown'); await sleep(500) }
    await hiddenAfter('↓ 翻三页之后')
    await page.locator('.present-rail .rail-item[data-page="5"]').scrollIntoViewIfNeeded(); await page.locator('.present-rail .rail-item[data-page="5"]').click(); await sleep(1500)
    await hiddenAfter('点缩略图跳到第 5 页之后')
    await page.keyboard.press('ArrowUp'); await sleep(800)
    s = await hiddenAfter('↑ 回一页之后')
    // 焦点在栏里（刚点过缩略图）按 Esc 收栏，再用快捷键开栏。
    await page.locator('.present-rail').focus(); await page.keyboard.press('Escape'); await sleep(900); await settle()
    s = await hiddenAfter('Esc 收起栏之后')
    check('Esc 收起栏、还在放映', !s.rail && s.presenting, { rail: s.rail, presenting: s.presenting })
    await page.keyboard.press('Control+Shift+KeyO'); await sleep(1200); await settle()
    s = await hiddenAfter('Ctrl+Shift+O 再打开栏之后')
    note('放映中再开栏', { rail: s.rail, page: s.page })
    const lastPage = s.page
    await shot('3-放映中-翻过几页')

    // 退出放映。
    await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('F5'); await sleep(2200); await settle()
    s = await state()
    const A1 = peekA(s), B1 = peekB(s)
    note('退出放映后', { page: s.page, panel: s.panel, A: A1 && { inLayer: A1.inLayer, away: A1.away, onScreen: A1.onScreen, top: round(A1.top) }, B: B1 && { left: round(B1.left), top: round(B1.top), shown: B1.shown, away: B1.away } })
    check('退出放映：两张都还在', !s.presenting && s.peeks.length === 2 && !!A1 && !!B1, s.peeks.length)
    check('退出放映：目录面板回来了', s.panel)
    check(`退出放映：停在放映里最后那一页（第 ${lastPage} 页）`, s.page === lastPage, { page: s.page, lastPage })
    check('退出放映：A 回到书页的滚动层里、没藏着、还跟着第 12 页（相对那一页 ≤1px）', A1 && A1.inLayer && !A1.away && offBy(A1, s.slot12, relA) <= 1, A1 && { off: round(offBy(A1, s.slot12, relA)), inLayer: A1.inLayer, away: A1.away })
    check('退出放映：A 跟着第 12 页滚出了视野（现在在前面的页）', A1 && !A1.onScreen, A1 && { onScreen: A1.onScreen })
    check('退出放映：B 停在屏幕上原来的地方（≤1px）、看得见', B1 && B1.shown && Math.abs(B1.left - B0.left) <= 1 && Math.abs(B1.top - B0.top) <= 1, B1 && { dx: round(B1.left - B0.left), dy: round(B1.top - B0.top), shown: B1.shown })
    await shot('4-退出放映后')

    // 回到第 12 页：A 看得见、在原处。
    await goTo(12)
    await centerLink(page.locator(`${R} .page-slot[data-page="12"] button.pdf-link`).first())
    s = await state()
    const A2 = peekA(s)
    check('回到第 12 页：A 看得见，相对第 12 页的位置没变（≤1px），宽度没变（目录面板开着，和进放映前同样的版面）', A2 && A2.onScreen && A2.shown && offBy(A2, s.slot12, relA) <= 1 && Math.abs(A2.width - A0.width) <= 1, A2 && { off: round(offBy(A2, s.slot12, relA)), width: round(A2.width), widthBefore: round(A0.width), onScreen: A2.onScreen })
    await shot('5-回到第12页')

    // 从 A 所在的那一页直接进出放映，一页不翻。
    await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('F5'); await page.locator('.pdf-reader.presenting').waitFor(); await sleep(2000)
    await hiddenAfter('（第二次进，不翻页）')
    await page.keyboard.press('F5'); await sleep(2200); await settle()
    s = await state()
    const A3 = peekA(s)
    check('第二次进出放映（不翻页）：A 还在第 12 页上原来的位置（≤1px）、看得见', A3 && A3.inLayer && A3.shown && offBy(A3, s.slot12, relA) <= 1, A3 && { off: round(offBy(A3, s.slot12, relA)), onScreen: A3.onScreen, page: s.page })
    await shot('6-第二次进出放映后')

    report.errors.push(...session.errors); report.blocked.push(...session.blocked)
    await session.context.close(); session = null
  }
} catch (error) {
  check(`中途出错 ${String(error.message).split('\n')[0]}`, false)
  if (page) await page.screenshot({ path: join(out, `失败-${tag}.png`) }).catch(() => {})
  if (session) { report.errors.push(...session.errors); report.blocked.push(...session.blocked) }
} finally {
  check('全程没有页面报错 / 控制台报错', report.errors.length === 0, report.errors.slice(0, 3))
  report.passed = Object.values(report.sizes).flatMap(item => item.checks).filter(item => item.ok).length; report.failed = Object.values(report.sizes).flatMap(item => item.checks).filter(item => !item.ok).length
  writeFileSync(join(out, 'peek-present.json'), JSON.stringify(report, null, 1))
  await browser.close(); await server.close()
  console.log(`\n${report.passed}/${report.passed + report.failed} 项通过；页面报错 ${report.errors.length} 条；拦下的外部请求 ${report.blocked.length} 个`)
  process.exitCode = report.failed ? 1 : 0
}

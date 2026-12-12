// 放映：每一页各自放大或缩小到占满一屏（整页在一屏里、不溢出、不露出上一页下一页），不管从哪一页进放映。
// 三本书：mixed-sizes.pdf（12 页、A4 竖横、A5、Letter、300×300、200×842 各不相同）、封面比正文小的书、只有一页的书。
// 从不同的页进放映；用 ↓↑、缩略图、页码框翻页；放映中改窗口大小、开关缩略图栏、开着阅读助手；退出放映后回到原来的缩放和页。
// 每一步量屏幕正中那一页：超出一屏多少、有没有占满（宽或高贴满一屏；缩放到了 400% 上限的小页除外）、别的页露没露出来。
//   node scripts/ui-regressions/present-fit.mjs <outDir> [port=1651] [style=constructivist]
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { startVite, launch, GPU_ARGS, session, seed, setAppearance, openDoc, toLibrary, sleep, settled, output, retry, SIZES, tone } from './lib.mjs'
import { book } from '../constructivist/lib.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/present-fit')
const port = Number(process.argv[3] || 1651), style = process.argv[4] || 'constructivist'
const MIXED = 'mixed-sizes.pdf', COVER = '封面比正文小.pdf', SINGLE = '只有一页.pdf'

/** 几页大小各给的 PDF：每页画一圈边框、写上页码。 */
function pdfOf(boxes) {
  const objects = [], add = value => { objects.push(value); return objects.length }
  add(''); add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const pages = boxes.map(([width, height], index) => {
    const ops = `0 0 0.6 RG 4 w 10 10 ${width - 20} ${height - 20} re S\nBT /F1 ${Math.round(Math.min(width, height) / 6)} Tf ${width * .3} ${height / 2} Td (P${index + 1}) Tj ET`
    const content = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`)
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`)
  })
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[1] = `<< /Type /Pages /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`
  let body = '%PDF-1.7\n'; const offsets = []
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(body)); body += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body)
}

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
/** 屏幕正中那一页：超出多少、占满没有、缩放、别的页露出多少。 */
const measure = page => page.evaluate(() => {
  const reader = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent), scroll = reader.querySelector('.pdf-scroll'), box = scroll.getBoundingClientRect()
  const slot = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2).find(e => e.classList?.contains('page-slot'))
  if (!slot) return { page: null, input: Number(reader.querySelector('input[aria-label="页码"]').value), presenting: reader.classList.contains('presenting') } // 正中是两页之间的空白（退出放映后页面比阅读区宽时）
  const r = slot.getBoundingClientRect()
  const others = [...reader.querySelectorAll('.page-slot')].filter(s => s !== slot).map(s => s.getBoundingClientRect()).filter(o => Math.min(o.bottom, box.bottom) - Math.max(o.top, box.top) > 1 && Math.min(o.right, box.right) - Math.max(o.left, box.left) > 1).length
  const scale = parseFloat(getComputedStyle(slot).getPropertyValue('--scale-factor')) || null
  return { page: Number(slot.dataset.page), input: Number(reader.querySelector('input[aria-label="页码"]').value), over: Math.round(Math.max(0, box.top - r.top, r.bottom - box.bottom, box.left - r.left, r.right - box.right)),
    fills: Math.abs(r.width - box.width) <= 2 || Math.abs(r.height - box.height) <= 2, capped: scale >= 3.999, others, size: [Math.round(r.width), Math.round(r.height)], screen: [Math.round(box.width), Math.round(box.height)], presenting: reader.classList.contains('presenting') }
})
const ok = m => m.page && m.over <= 1 && (m.fills || m.capped) && m.others === 0
const describe = list => list.map(m => `第${m.page}页 ${m.size?.join('×')} 屏${m.screen?.join('×')} 超${m.over} ${m.fills ? '满' : m.capped ? '400%' : '没满'}${m.others ? ` 露出${m.others}页` : ''}`)
async function settle(page) { await sleep(900); await page.waitForFunction(() => { const r = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent); const n = r?.querySelector('input[aria-label="页码"]')?.value; return !!r?.querySelector(`.page-slot[data-page="${n}"].page-ready`) }, null, { timeout: 8000 }).catch(() => {}); await sleep(300) }
async function typePage(page, n) {
  // 放映时工具条藏在屏幕上沿外面：鼠标移到最上面它才滑下来
  if (await page.locator('.pdf-reader.presenting').count()) { const box = await page.locator('.pdf-reader.presenting').first().boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + 4); await sleep(700) }
  const input = page.locator('.pdf-reader:visible input[aria-label="页码"]').first()
  await input.click(); await input.fill(String(n)); await input.press('Enter'); await sleep(900)
  await page.evaluate(() => document.activeElement?.blur())
  await page.mouse.move(600, 500); await sleep(300)
}
const zoomLabel = page => page.locator('.pdf-reader:visible .reader-zoom .zoom-fit').first().textContent().then(t => t.trim()).catch(() => '')
async function present(page) { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('F5'); await page.locator('.pdf-reader.presenting').first().waitFor(); await sleep(2200); await settled(page); await settle(page) }
async function unpresent(page) { if (await page.locator('.pdf-reader.presenting').count()) { await page.keyboard.press('F5'); await sleep(1600); await settled(page) } }

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seed(page, { style, theme, extra: [
          { name: MIXED, type: 'application/pdf', data: readFileSync(book(MIXED)) },
          { name: COVER, type: 'application/pdf', data: pdfOf([[500, 560], ...Array.from({ length: 11 }, () => [500, 700])]) },
          { name: SINGLE, type: 'application/pdf', data: pdfOf([[842, 595]]) },
        ] })
        const tag = `${tone(theme)} ${size.width}×${size.height}`
        // ---- 页大小各不相同：从第 1、5（300×300 的小页）、6（200×842 的细长页）页进放映，一页页往后翻
        await openDoc(page, MIXED, { outline: true, assistant: false })
        for (const start of [1, 5, 6]) {
          await typePage(page, start)
          const zoomBefore = await zoomLabel(page)
          await present(page)
          const seen = [await measure(page)]
          if (start === 5) await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-从第5页进放映.png`) })
          for (let i = start; i < 12; i++) { await page.keyboard.press('ArrowDown'); await settle(page); seen.push(await measure(page)); if (start === 5 && i === start) await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-从第5页进放映-往后翻一页.png`) }) }
          for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowUp'); await settle(page); seen.push(await measure(page)) }
          check(`${tag}：页大小不一的书从第 ${start} 页进放映，↓↑ 翻到的每一页都整页占满一屏、不露出别的页`, seen[0].page === start && seen.every(ok), describe(seen.filter(m => !ok(m))).concat(seen[0].page !== start ? [`进去落在第 ${seen[0].page} 页`] : []))
          // 缩略图、页码框翻页
          const rail = page.locator('.present-rail')
          if (!(await rail.count())) { await page.keyboard.press('Control+Shift+O'); await sleep(900) }
          await page.locator('.present-rail [data-page="5"]').click(); await settle(page); const byRail = await measure(page)
          await page.locator('.present-rail [data-page="2"]').click(); await settle(page); const byRail2 = await measure(page)
          await typePage(page, 6); await settle(page); const byBox = await measure(page)
          check(`${tag}：缩略图点第 5、2 页，页码框输 6，都整页占满一屏`, byRail.page === 5 && byRail2.page === 2 && byBox.page === 6 && [byRail, byRail2, byBox].every(ok), describe([byRail, byRail2, byBox]))
          if (start === 1) {
            // 开着缩略图栏改窗口大小、收起栏、开着阅读助手
            await page.setViewportSize({ width: Math.round(size.width * .75), height: Math.round(size.height * .8) }); await sleep(1500); await settle(page); const smaller = await measure(page)
            await page.setViewportSize(size); await sleep(1500); await settle(page); const restored = await measure(page)
            await page.keyboard.press('Control+Shift+O'); await sleep(900); await settle(page); const noRail = await measure(page) // 收起缩略图栏（Esc 是退出放映）
            await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-收起缩略图栏.png`) })
            const aiButton = page.getByRole('button', { name: '阅读助手', exact: true }).first()
            let withAi = null
            if (await aiButton.count()) { await page.mouse.move(size.width / 2, 4); await sleep(500); await aiButton.click().catch(() => {}); await sleep(1500); await settle(page); withAi = await measure(page); await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-放映开着助手.png`) }); await page.getByRole('button', { name: '关闭阅读助手', exact: true }).first().click().catch(() => {}); await sleep(1200); await settle(page) }
            check(`${tag}：放映中窗口变小、变回来、收起缩略图栏${withAi ? '、开着阅读助手' : ''}，这一页都整页占满一屏`, [smaller, restored, noRail, ...(withAi ? [withAi] : [])].every(m => m.page === 6 && ok(m)), describe([smaller, restored, noRail, ...(withAi ? [withAi] : [])]))
          }
          // 翻回进放映的那一页再退出：缩放回到进放映前的（适合宽度按这一页算），停在这一页
          await typePage(page, start); await settle(page)
          await unpresent(page); await sleep(1200)
          const after = await measure(page), zoomAfter = await zoomLabel(page)
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-从第${start}页进-退出放映后.png`) })
          // 缩放：退出时照旧按「适合宽度」重算（按退出时这一页的宽算，页大小不一的书会和进去前不同；这一点没改），只记下来
          check(`${tag}：从第 ${start} 页进放映、翻回来退出：退出放映，停在这一页`, !after.presenting && after.input === start, { 缩放之前: zoomBefore, 缩放之后: zoomAfter, 页码框: after.input })
        }
        // ---- 封面比正文小：从封面进放映，翻到正文
        await toLibrary(page); await openDoc(page, COVER, { outline: false, assistant: false })
        await present(page)
        const cover = [await measure(page)]
        for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowDown'); await settle(page); cover.push(await measure(page)) }
        await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-封面小的书-翻到正文.png`) })
        check(`${tag}：封面比正文小的书从封面进放映，封面和正文每页都整页占满一屏`, cover.map(m => m.page).join() === '1,2,3,4' && cover.every(ok), describe(cover))
        await unpresent(page)
        // ---- 只有一页（横页）
        await toLibrary(page); await openDoc(page, SINGLE, { outline: false, assistant: false })
        await present(page)
        const single = await measure(page)
        await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-只有一页.png`) })
        check(`${tag}：只有一页的书，整页占满一屏`, single.page === 1 && ok(single), describe([single]))
        await unpresent(page)
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

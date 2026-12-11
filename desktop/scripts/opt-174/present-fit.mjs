// 第 9 条（只量，没改，留给主人定）：放映的缩放按进放映那一刻的当前页算。页大小不一的书（mixed-sizes.pdf：A4 竖横、A5、Letter、300×300、200×842），
// 从不同的页进放映，一页一页往后翻，量每一页有没有超出一屏（上下或左右溢出多少像素）。拍从小页进去以后翻到大页的样子。
//   node scripts/opt-174/present-fit.mjs <outDir> [port=1651] [style=warm]
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { startVite, launch, GPU_ARGS, session, seed, setAppearance, openDoc, sleep, output, retry, SIZES, tone } from './lib.mjs'
import { book } from '../constructivist/lib.mjs'

const { out, note, check, save, failed } = output('artifacts/opt-174/present-fit')
const port = Number(process.argv[3] || 1651), style = process.argv[4] || 'warm'
const DOC = 'mixed-sizes.pdf'

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
const measure = page => page.evaluate(() => {
  const reader = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent), scroll = reader.querySelector('.pdf-scroll'), box = scroll.getBoundingClientRect()
  const slot = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2).find(e => e.classList?.contains('page-slot'))
  const r = slot.getBoundingClientRect()
  return { page: Number(slot.dataset.page), over: Math.round(Math.max(0, box.top - r.top, r.bottom - box.bottom, box.left - r.left, r.right - box.right)), size: [Math.round(r.width), Math.round(r.height)], screen: [Math.round(box.width), Math.round(box.height)] }
})
try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seed(page, { style, theme, extra: [{ name: DOC, type: 'application/pdf', data: readFileSync(book(DOC)) }] })
        await openDoc(page, DOC, { outline: false, assistant: false })
        for (const start of [1, 5, 6]) {
          const input = page.locator('.pdf-reader:visible input[aria-label="页码"]').first()
          await input.click(); await input.fill(String(start)); await input.press('Enter'); await sleep(1200)
          await page.evaluate(() => document.activeElement?.blur())
          await page.keyboard.press('F5'); await sleep(2200)
          const pages = [await measure(page)]
          if (start === 5) await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-从第5页进放映-刚进去.png`) })
          for (let i = start; i < 12; i++) { await page.keyboard.press('ArrowRight'); await sleep(900); pages.push(await measure(page)); if (start === 5 && i === start) await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-从第5页进放映-往后翻一页.png`) }) }
          if (start === 5) { await page.keyboard.press('Home'); await sleep(900); await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-从第5页进放映-第1页.png`) }) }
          const over = pages.filter(p => p.over > 2)
          check(`${tone(theme)} ${size.width}×${size.height}：从第 ${start} 页进放映，往后每一页都整页在一屏里`, over.length === 0, { 超出的页: over.map(p => `第 ${p.page} 页超出 ${p.over}px（${p.size.join("×")}，屏 ${p.screen.join("×")}）`), 每页: pages.map(p => `${p.page}:${p.size.join("x")}`).join(" ") })
          await page.keyboard.press('F5'); await sleep(1200)
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

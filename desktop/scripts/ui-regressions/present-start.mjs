// 在页码框里输入页码、马上按 F5 进放映，应当从输入的那一页开始（原来输 300 落在 287–296）。
// 600 页的 refbook.pdf，每次都从第 1 页开始：输 300 → 回车 → 立刻 F5；回车等 1.5 秒再 F5；输 300 / 9999 / 0 不回车直接 F5（先用上框里的数，同回车）。
// 量屏幕正中是第几页、页码框写的是几，进放映后吸附有没有放开（下一页 / 上一页仍一页一页对齐）。五套风格、深浅两色、两种窗口。
//   node scripts/ui-regressions/present-start.mjs <outDir> [port=1650] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, openDoc, sleep, output, retry } from './lib.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/present-start')
const port = Number(process.argv[3] || 1650)
const styles = (process.argv[4] || STYLES.join(',')).split(',')
const DOC = 'refbook.pdf'

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
/** 屏幕正中那一页、页码框、整屏是不是正好一页（页的中线和视口中线对齐）、吸附开着没有。 */
const state = page => page.evaluate(() => {
  const reader = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)
  if (!reader) return { presenting: false }
  const scroll = reader.querySelector('.pdf-scroll'), box = scroll.getBoundingClientRect()
  const slot = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2).find(e => e.classList?.contains('page-slot'))
  const r = slot?.getBoundingClientRect()
  return { presenting: reader.classList.contains('presenting'), center: Number(slot?.dataset.page) || null, input: reader.querySelector('input[aria-label="页码"]').value, off: r ? Math.round(r.top + r.height / 2 - (box.top + box.height / 2)) : null, snap: getComputedStyle(scroll).scrollSnapType }
})
async function leave(page) {
  for (let i = 0; i < 3 && (await state(page)).presenting; i++) { await page.keyboard.press('Escape'); await sleep(600) }
  if ((await state(page)).presenting) { await page.keyboard.press('F5'); await sleep(800) }
}
async function round(page, mode) {
  await leave(page)
  const input = page.locator('.pdf-reader:visible input[aria-label="页码"]').first()
  // 先回到第 1 页：上一轮退出放映时还在按退出那一页重排，等它排完、停在第 1 页再往下
  for (let i = 0; i < 4; i++) { await input.click(); await input.fill('1'); await input.press('Enter'); await sleep(1200); if ((await state(page)).center === 1) break }
  const typed = mode.startsWith('输 ') ? mode.split(' ')[1] : '300'
  const was = (await state(page)).center
  await input.click(); await input.fill(typed)
  if (mode === '回车后马上 F5') { await input.press('Enter'); await page.keyboard.press('F5') }
  else if (mode === '回车等 1.5 秒再 F5') { await input.press('Enter'); await sleep(1500); await page.keyboard.press('F5') }
  else await page.keyboard.press('F5')
  await sleep(2200)
  return { ...(await state(page)), was }
}

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seed(page, { style: styles[0], theme })
        for (const [index, style] of styles.entries()) {
          await leave(page); await toLibrary(page); await setAppearance(page, { style, theme })
          await openDoc(page, DOC, { outline: false, assistant: false })
          // 不回车直接按 F5：先用上框里的数（超出页数的按最后一页，不合法的不跳，同回车）。
          const modes = index === 0 ? ['回车后马上 F5', '回车等 1.5 秒再 F5', '不回车直接 F5', '输 9999 不回车直接 F5', '输 0 不回车直接 F5', '不回车直接 F5'] : ['回车后马上 F5', '不回车直接 F5']
          for (const mode of modes) {
            const m = await round(page, mode)
            const want = mode.includes('9999') ? 600 : mode.includes('输 0') ? m.was : 300 // 输 0（不合法）：不跳，从原来那页开始
            if (mode === '回车后马上 F5' || mode === '不回车直接 F5') await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-${mode === '回车后马上 F5' ? '输300马上F5' : '输300不回车F5'}.png`) })
            check(`${style} ${tone(theme)} ${size.width}×${size.height}：${mode.startsWith('输 ') ? mode : `输 300，${mode}`}——放映从第 ${mode.includes('输 0') ? '原来那' : want} 页开始，整页在屏幕正中`, m.presenting && m.center === want && m.input === String(want) && Math.abs(m.off) <= 2, m)
          }
          // 吸附放开了：往下翻一页、往上翻一页，仍然整页对齐
          const snapped = await state(page)
          await page.evaluate(() => document.activeElement?.blur()) // 焦点还在页码框里时方向键是挪光标
          await page.keyboard.press('ArrowRight'); await sleep(1200); const next = await state(page)
          await page.keyboard.press('ArrowLeft'); await sleep(1200); const back = await state(page)
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：进放映后吸附照旧开着，翻一页、翻回来都整页对齐`, snapped.snap.includes('mandatory') && next.center === 301 && back.center === 300 && Math.abs(next.off) <= 2 && Math.abs(back.off) <= 2, { snapped, next, back })
          // 放映中改窗口高度（拖窗口、进出全屏同理）：仍停在这一页
          if (index === 0) {
            await page.setViewportSize({ width: size.width, height: size.height - 120 }); await sleep(1500); const shorter = await state(page)
            await page.setViewportSize(size); await sleep(1500); const restored = await state(page)
            check(`${style} ${tone(theme)} ${size.width}×${size.height}：放映中窗口变矮、再变回来，仍停在第 300 页`, shorter.center === 300 && restored.center === 300 && Math.abs(shorter.off) <= 2 && Math.abs(restored.off) <= 2, { shorter, restored })
          }
          await leave(page)
          await page.locator('button.close-tab').first().click().catch(() => {}); await sleep(600)
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

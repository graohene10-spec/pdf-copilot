// 底部的手势提醒（.gesture-hint）该在窗口正中。五套风格、深浅两色、两种窗口，直接把一条提醒挂出来，
// 量它的中心离窗口中线多远；进场动画（从下面 12px 升上来）中途也取一帧看横向有没有跳。
//   node scripts/ui-regressions/gesture-hint.mjs <outDir> [port=1646] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, sleep, output, retry } from './lib.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/gesture-hint')
const port = Number(process.argv[3] || 1646)
const styles = (process.argv[4] || STYLES.join(',')).split(',')

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
const show = page => page.evaluate(async () => { const { currentHint } = await import('/src/ui/hints.ts'); currentHint.value = { id: 'opt-174-probe', keys: ['右键菜单'], text: '可开启「右键拖动截图」' } })
const hide = page => page.evaluate(async () => { const { dismissHint } = await import('/src/ui/hints.ts'); dismissHint() })
const measure = page => page.evaluate(() => { const e = document.querySelector('.gesture-hint'); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { center: Math.round(r.left + r.width / 2), mid: Math.round(innerWidth / 2), off: Math.round(r.left + r.width / 2 - innerWidth / 2), width: Math.round(r.width), bottom: Math.round(innerHeight - r.bottom), translate: cs.translate } })

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seed(page, { style: styles[0], theme })
        await toLibrary(page)
        for (const style of styles) {
          await setAppearance(page, { style, theme }); await page.mouse.move(5, 5); await sleep(400)
          await show(page); await page.locator('.gesture-hint').waitFor(); await sleep(120)
          const mid = await measure(page) // 进场途中
          await sleep(1100)
          const m = await measure(page)
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}.png`), clip: { x: 0, y: size.height - 120, width: size.width, height: 120 } })
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：手势提醒在窗口正中（偏差 ≤ 1px）`, m && Math.abs(m.off) <= 1, m)
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：进场途中横向也在正中`, mid && Math.abs(mid.off) <= 1, mid)
          await hide(page); await sleep(500)
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

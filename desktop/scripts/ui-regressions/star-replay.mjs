// 回到文档库时，已收藏的星星不该再播一次「收藏」动画；只在点星星收藏的那一下播。
// 主人的文档库（四份已收藏），列表、卡片两种视图：打开一份文档再回到文档库，马上数星星上在跑的动画、拍一张；
// 再点一颗没收藏的星星，看它播；再点一下取消。五套风格、深浅两色、两种窗口。
//   node scripts/ui-regressions/star-replay.mjs <outDir> [port=1647] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, launch, GPU_ARGS, session, setAppearance, toLibrary, openDoc, sleep, settled, output, retry } from './lib.mjs'
import { seedOwnerLibrary } from '../constructivist/owner-library.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/star-replay')
const port = Number(process.argv[3] || 1647)
const styles = (process.argv[4] || STYLES.join(',')).split(',')
const PICK = '大学物理实验.pdf' // 没收藏的那份：点它的星星

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
/** 所有星星按钮（和里面的 svg）上正在跑的动画（不算 transition）。 */
const running = page => page.evaluate(() => [...document.querySelectorAll('.document-collection .card-star')].flatMap(star => [star, ...star.querySelectorAll('svg')]).flatMap(el => el.getAnimations().filter(a => a.playState === 'running' && a.animationName).map(a => ({ doc: el.closest('.document-card')?.getAttribute('aria-label')?.slice(3, 12), name: a.animationName }))))

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seedOwnerLibrary(page)
        await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
        for (const style of styles) for (const view of ['list', 'grid']) {
          await toLibrary(page); await setAppearance(page, { style, theme, libraryView: view })
          await openDoc(page, '数学物理方法.pdf', { outline: false, assistant: false })
          // 回到文档库：卡片一出来就数
          await page.getByRole('button', { name: '返回文档库' }).first().click().catch(() => page.locator('.tab-library').first().click())
          await page.locator('.document-collection .card-star.is-starred').first().waitFor()
          const back = await running(page)
          await sleep(60); await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-${view}-回到文档库.png`) })
          check(`${style} ${tone(theme)} ${size.width}×${size.height} ${view === 'list' ? '列表' : '卡片'}：回到文档库，已收藏的星星不播动画`, back.length === 0, back)
          await sleep(900); await settled(page)
          // 点一颗没收藏的星星：它播；别的星星不播
          const card = page.locator('.document-card', { has: page.locator(`h3[data-tip="${PICK}"]`) })
          await card.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await sleep(300)
          await card.hover(); await sleep(250)
          await card.locator('.card-star').click()
          await card.locator('.card-star.is-starred').waitFor(); await sleep(40)
          const clicked = await running(page)
          const box = await card.boundingBox()
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-${view}-点收藏.png`), clip: { x: Math.max(0, box.x - 20), y: Math.max(0, box.y - 20), width: Math.min(size.width - Math.max(0, box.x - 20), box.width + 40), height: box.height + 40 } })
          const pop = style === 'constructivist' ? true : clicked.some(a => a.doc && PICK.startsWith(a.doc.slice(0, 4)))
          check(`${style} ${tone(theme)} ${size.width}×${size.height} ${view === 'list' ? '列表' : '卡片'}：点星星收藏，那一颗照旧播（构成主义是转 72° 的过渡和迸发，不数）`, pop && clicked.every(a => PICK.startsWith(a.doc?.slice(0, 4) || '')), clicked)
          await sleep(900)
          await card.locator('.card-star').click(); await card.locator('.card-star:not(.is-starred)').waitFor(); await sleep(500)
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

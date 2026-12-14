// 卡片视图里很长的分组名。主人的文档库（owner-library）再加一个很长名字的分组，五套风格、深浅两色、两种窗口，
// 量标题的长名省略、与首张卡片对齐和星标避让。
//   node scripts/ui-regressions/group-chip.mjs <outDir> [port=1642] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, launch, GPU_ARGS, session, setAppearance, toLibrary, sleep, output, retry } from './lib.mjs'
import { seedOwnerLibrary } from '../constructivist/owner-library.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/group-chip')
const port = Number(process.argv[3] || 1642)
const styles = (process.argv[4] || STYLES.join(',')).split(',')
const LONG = '量子场论与粒子物理学的数学基础（含习题解答与课堂笔记，第三版）'
const MEMBERS = ['大学物理实验.pdf', '经典力学习题选.pdf']

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
const chips = page => page.evaluate(() => [...document.querySelectorAll('.document-collection .group-name')].map(chip => {
  const heading = chip.closest('.group-heading'), first = heading.nextElementSibling
  const box = heading.getBoundingClientRect(), card = first.getBoundingClientRect(), star = first.querySelector('.card-star').getBoundingClientRect()
  return { name: chip.textContent, cut: chip.scrollWidth > chip.clientWidth + 1, ellipsis: getComputedStyle(chip).textOverflow,
    overflow: getComputedStyle(chip).overflowX, aligned: first.matches('.document-card') && Math.abs(box.left - card.left) <= 1,
    above: box.bottom <= card.top + 1 && box.bottom <= star.top + 1, width: Math.round(box.width) }
}))

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme, scale: Number(process.env.SCALE || 1) }), { page } = s
      try {
        await seedOwnerLibrary(page)
        await page.evaluate(async ({ LONG, MEMBERS }) => {
          const { library } = await import('/src/sdk/index.ts'), { loadGroups, createGroup, assignGroup } = await import('/src/library/groups.ts')
          await loadGroups(); const docs = await library.list(), group = await createGroup(LONG)
          await assignGroup(MEMBERS.map(name => docs.find(doc => doc.name === name)?.id).filter(Boolean), group.id)
          await new Promise(done => setTimeout(done, 600))
        }, { LONG, MEMBERS })
        await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
        for (const style of styles) {
          await toLibrary(page); await setAppearance(page, { style, theme, libraryView: 'grid' }); await sleep(900)
          const card = page.locator(`.document-collection.grid > .group-heading:has-text("${LONG}") + .document-card`)
          await card.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await sleep(500); await page.mouse.move(5, size.height - 5); await sleep(300)
          const all = await chips(page)
          const box = await card.boundingBox()
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-卡片.png`), clip: { x: Math.max(0, box.x - 40), y: Math.max(0, box.y - 60), width: Math.min(size.width - Math.max(0, box.x - 40), box.width * 2.4 + 80), height: Math.min(size.height - Math.max(0, box.y - 60), box.height + 100) } })
          const narrow = await page.addStyleTag({ content: '.document-collection.grid { max-width: 460px }' })
          const long = (await chips(page)).find(c => c.name === LONG)
          await narrow.evaluate(el => el.remove())
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：窄栏长组名省略、与首卡对齐、不压星标`, long.cut && long.ellipsis === 'ellipsis' && ['hidden', 'clip'].includes(long.overflow) && all.every(c => c.aligned && c.above), { all, long })
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：短组名不截`, all.filter(c => c.name !== LONG).every(c => !c.cut), all.filter(c => c.name !== LONG).map(c => [c.name, c.cut]))
          if (sizeName === 'wide') {
            // 列表视图照旧：组名放得下，不截
            await setAppearance(page, { libraryView: 'list' }); await sleep(700)
            const row = page.locator(`.document-collection.list > .group-heading:has-text("${LONG}") + .document-card`)
            await row.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await sleep(400)
            const list = (await chips(page)).find(c => c.name === LONG)
            check(`${style} ${tone(theme)} 列表视图：长组名放得下，不截`, list && !list.cut, list)
            const rbox = await row.boundingBox()
            await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-列表.png`), clip: { x: Math.max(0, rbox.x - 30), y: Math.max(0, rbox.y - 50), width: Math.min(1100, size.width - rbox.x + 30), height: rbox.height * 2 + 80 } })
          }
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

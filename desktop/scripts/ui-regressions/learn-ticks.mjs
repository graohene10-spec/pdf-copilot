// 学习设置「按章节选」里勾上的小方框，和总结设置里同一处比。只打开设置表格，不点「开始」，不调用模型。
// 一份带章节的 Markdown：总结、学习两张表里各勾一整章、再只勾另一章的一节，拍章节列表；量勾上的方框里有没有画对勾。
//   node scripts/ui-regressions/learn-ticks.mjs <outDir> [port=1643] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, openDoc, sleep, settled, output, retry } from './lib.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/learn-ticks')
const port = Number(process.argv[3] || 1643)
const styles = (process.argv[4] || STYLES.join(',')).split(',')
const NAME = '群论讲义.md'
const para = '这一段是正文，只用来撑起篇幅。'.repeat(6)
const TEXT = `# 群论讲义\n\n${para}\n\n## 第 1 章 群的定义\n\n${para}\n\n### 1.1 运算与单位元\n\n${para}\n\n### 1.2 子群\n\n${para}\n\n## 第 2 章 同态\n\n${para}\n\n### 2.1 核与像\n\n${para}\n\n### 2.2 同构定理\n\n${para}\n\n## 第 3 章 群作用\n\n${para}\n`

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
/** 勾上的方框（aria-checked=true）里画的东西：背景图（总结用一张对勾的 SVG）、::after。 */
const boxes = (page, card, row) => page.locator(`.ai-pane ${card} ${row}`).evaluateAll(rows => rows.map(r => { const i = r.querySelector('i'), cs = getComputedStyle(i), after = getComputedStyle(i, '::after'); return { title: r.querySelector('span').textContent, state: r.getAttribute('aria-checked'), tick: cs.backgroundImage !== 'none' || (after.content !== 'none' && after.backgroundImage !== 'none'), bg: cs.backgroundColor } }))

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seed(page, { style: styles[0], theme, extra: [{ name: NAME, type: 'text/markdown', data: TEXT }] })
        for (const style of styles) {
          await toLibrary(page); await setAppearance(page, { style, theme })
          await openDoc(page, NAME, { outline: false, assistant: true })
          const pane = page.locator('.ai-pane').first()
          // 总结
          await pane.getByRole('button', { name: '总结这份文档', exact: true }).click(); await pane.locator('.sum-card').waitFor(); await sleep(500)
          const scope = pane.locator('.sum-line', { hasText: '范围' })
          if (await scope.getAttribute('aria-expanded') !== 'true') { await scope.click(); await sleep(500) }
          await pane.getByRole('button', { name: '展开「第 2 章 同态」的小节' }).click(); await sleep(400)
          await pane.locator('.sum-chapter', { hasText: '第 1 章 群的定义' }).click(); await pane.locator('.sum-chapter', { hasText: '2.1 核与像' }).click(); await sleep(400)
          await page.mouse.move(5, size.height - 5); await sleep(300)
          const sum = await boxes(page, '.sum-card', '.sum-chapter')
          await pane.locator('.sum-chapters').screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-总结.png`) })
          await pane.locator('.sum-cancel').click(); await sleep(600)
          // 学习
          await pane.getByRole('button', { name: '学习这一段', exact: true }).click(); await pane.locator('.learn-card').waitFor(); await sleep(500)
          await pane.getByRole('button', { name: '展开「第 2 章 同态」的小节' }).click(); await sleep(400)
          await pane.locator('.learn-chapter', { hasText: '第 1 章 群的定义' }).click(); await pane.locator('.learn-chapter', { hasText: '2.1 核与像' }).click(); await sleep(400)
          await page.mouse.move(5, size.height - 5); await sleep(300)
          const learn = await boxes(page, '.learn-card', '.learn-chapter')
          await pane.locator('.learn-chapters').screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-学习.png`) })
          await pane.locator('.learn-card').screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-学习整张.png`) })
          await pane.locator('.learn-cancel').click(); await sleep(600)
          const on = list => list.filter(b => b.state === 'true')
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：总结里勾上的方框画了对勾`, on(sum).length >= 2 && on(sum).every(b => b.tick), on(sum))
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：学习里勾上的方框也画了对勾`, on(learn).length >= 2 && on(learn).every(b => b.tick), on(learn))
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：没勾的方框两边都是空的`, [...sum, ...learn].filter(b => b.state === 'false').every(b => !b.tick), [...sum, ...learn].filter(b => b.state === 'false' && b.tick))
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

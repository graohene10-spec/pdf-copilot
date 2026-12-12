// Markdown 框选后底下的提示。框选一段 → 弹出的快捷提问按 Esc 取消 → 看提示的字和位置；再把助手打开、关掉，位置不该变。
//   node scripts/ui-regressions/md-capture-hint.mjs <outDir> [port=1640] [styles=glass,crystal,warm,sketch,constructivist]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, openDoc, sleep, settled, output, retry } from './lib.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/md-capture-hint')
const port = Number(process.argv[3] || 1640)
const styles = (process.argv[4] || STYLES.join(',')).split(',')
const NAME = '框选提示示例.md'
const TEXT = ['# 框选提示示例', '', ...Array.from({ length: 160 }, (_, i) => `第 ${3 + 2 * i} 行：这一行是用来撑长文档的正文，框选时看底下的提示写的是第几行。`).flatMap(line => [line, ''])].join('\n')

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
const hint = page => page.evaluate(() => { const e = document.querySelector('.selection-context'); if (!e) return null; const r = e.getBoundingClientRect(); return { text: e.querySelector('span')?.textContent, left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), bottom: Math.round(r.bottom) } })
async function capture(page) {
  // 滚到第 85 行附近，框住它
  await page.evaluate(() => { const block = document.querySelector('.markdown-paper [data-source-line="85"]'); block?.scrollIntoView({ block: 'center' }) })
  await sleep(500)
  await page.locator('.markdown-reader').getByRole('button', { name: '框选', exact: true }).click()
  const box = await page.locator('.markdown-paper [data-source-line="85"]').boundingBox()
  await page.mouse.move(box.x - 4, box.y - 4); await page.mouse.down()
  await page.mouse.move(box.x + box.width * .8, box.y + box.height + 4, { steps: 8 }); await page.mouse.up()
  const quick = page.getByRole('dialog', { name: '框选快捷提问', exact: true }); await quick.waitFor()
  await page.waitForFunction(() => document.querySelector('#app').__vue_app__._instance?.setupState?.selection?.image)
  await sleep(600); await page.keyboard.press('Escape'); await quick.waitFor({ state: 'detached' })
  await page.locator('.selection-context').waitFor(); await sleep(900)
}
async function toggleAssistant(page) {
  await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await page.locator('.ai-pane').waitFor(); await sleep(900); await settled(page)
  await page.locator('.ai-pane').getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await page.locator('.ai-pane').waitFor({ state: 'detached' }); await sleep(1200); await settled(page)
}

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme }), { page } = s
      try {
        await seed(page, { style: styles[0], theme, extra: [{ name: NAME, type: 'text/markdown', data: TEXT }] })
        for (const style of styles) {
          await toLibrary(page); await setAppearance(page, { style, theme })
          await openDoc(page, NAME, { outline: false, assistant: false })
          await capture(page)
          const first = await hint(page)
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-取消后.png`) })
          await toggleAssistant(page)
          const again = await hint(page)
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-开关助手后.png`) })
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：提示写「第 85 行」`, first?.text === '已框选第 85 行的图表或公式', first?.text)
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：开关助手后提示位置不变`, first && again && first.left === again.left && first.top === again.top && first.width === again.width, { first, again })
          await page.locator('.selection-context button[aria-label="清除选区"]').click().catch(() => {})
          await page.getByRole('button', { name: '返回文档库' }).first().click().catch(() => {}); await sleep(600)
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

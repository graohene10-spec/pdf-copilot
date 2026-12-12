// 助手回答下面「重试（模型名）」的悬停提示。模型名很长时提示从助手栏左边伸出去，盖到阅读区上。
// 本机假模型（OpenAI 兼容流），模型名起得很长；问一句、等答完，鼠标停在「重试」上，量提示和助手栏的左右边。
// 顺带量助手栏顶上几个按钮的提示（靠右边的那几个），看收进栏里以后没有别的走样。
//   node scripts/ui-regressions/retry-tip.mjs <outDir> [port=1644] [modelPort=1645] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, startModel, configureAi, launch, GPU_ARGS, session, seed, setAppearance, toLibrary, openDoc, sleep, settled, output, retry } from './lib.mjs'

const { out, check, note, save, failed } = output('artifacts/opt-174/retry-tip')
const port = Number(process.argv[3] || 1644), modelPort = Number(process.argv[4] || 1645)
const styles = (process.argv[5] || STYLES.join(',')).split(',')
const LONG_MODEL = 'deepseek-v3.2-exp-thinking-long-context-preview-2026-12'

const { server, origin } = await startVite(port)
const model = await startModel(modelPort)
const browser = await launch(GPU_ARGS)
const tipBox = async (page, locator) => {
  await page.mouse.move(2, 400); await sleep(500)
  await locator.hover(); await page.locator('.glass-tooltip.visible').waitFor({ timeout: 5000 }); await sleep(450)
  return page.evaluate(() => { const t = document.querySelector('.glass-tooltip.visible'), p = document.querySelector('.ai-pane').getBoundingClientRect(), r = t.getBoundingClientRect(); return { text: t.textContent, tip: [Math.round(r.left), Math.round(r.right)], pane: [Math.round(p.left), Math.round(p.right)], outLeft: Math.round(p.left - r.left), outRight: Math.round(r.right - p.right) } })
}

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme, allowed: [model.origin] }), { page } = s
      try {
        await seed(page, { style: styles[0], theme })
        await configureAi(page, model.origin, LONG_MODEL)
        await openDoc(page, '概率论讲义 · 第二版.pdf', { outline: false, assistant: true })
        const pane = page.locator('.ai-pane').first(), prompt = pane.locator('textarea[aria-label="向 AI 提问"]')
        await prompt.fill('这一页讲的是什么？'); await prompt.press('Enter')
        await pane.locator('.ai-message.assistant .answer-meta').first().waitFor({ timeout: 30000 }); await sleep(800)
        for (const style of styles) {
          await setAppearance(page, { style, theme }); await sleep(600)
          const button = pane.locator('.meta-button[aria-label^="重试"]').last()
          const r = await tipBox(page, button)
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}.png`) })
          const t = await page.locator('.glass-tooltip.visible').boundingBox()
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-近看.png`), clip: { x: Math.max(0, t.x - 160), y: Math.max(0, t.y - 120), width: Math.min(size.width - Math.max(0, t.x - 160), t.width + 320), height: 240 } })
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：「${r.text}」的提示留在助手栏里`, r.outLeft <= 0 && r.outRight <= 0, r)
          // 栏里别的提示：顶上最右边那个按钮、输入框旁的发送
          for (const [name, locator] of [['顶栏最右的按钮', pane.locator('.ai-header button[data-tip]:visible').last()], ['顶栏最左的按钮', pane.locator('.ai-header button[data-tip]:visible').first()]]) {
            if (!(await locator.count())) continue
            const o = await tipBox(page, locator)
            check(`${style} ${tone(theme)} ${size.width}×${size.height}：${name}「${o.text}」的提示也在栏里`, o.outLeft <= 0 && o.outRight <= 0, o)
          }
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save({ modelRequests: model.state.requests.length }); await browser.close(); await model.close(); await server.close(); process.exit(failed() ? 1 : 0) }

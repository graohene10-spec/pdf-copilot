// 主对话换了模型以后，附属对话（侧边对话）的模型按钮、「重试（模型名）」也该跟着换，和实际发出去用的一致。
// 本机假模型（OpenAI 兼容流）。主对话、附属对话各问一句；在主对话里换模型，看附属对话写的是什么、再问一句实际用的是什么；
// 反过来在附属对话里换回去，看主对话。五套风格、深浅两色、两种窗口，拍助手栏。
//   node scripts/ui-regressions/side-model.mjs <outDir> [port=1648] [modelPort=1649] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, startModel, configureAi, launch, GPU_ARGS, session, seed, setAppearance, openDoc, sleep, output, retry } from './lib.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/side-model')
const port = Number(process.argv[3] || 1648), modelPort = Number(process.argv[4] || 1649)
const styles = (process.argv[5] || STYLES.join(',')).split(',')
const NAMES = { 'deepseek-flash': 'DeepSeek Flash', 'deepseek-v4-pro': 'DeepSeek V4 Pro' }

const { server, origin } = await startVite(port)
const model = await startModel(modelPort)
const browser = await launch(GPU_ARGS)

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme, allowed: [model.origin] }), { page } = s
      try {
        await seed(page, { style: styles[0], theme })
        for (const style of styles) {
          // 刷新一下回到干净的开头；浏览器预览里 key 只在内存里，刷新后重新配假模型
          await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
          await configureAi(page, model.origin, 'deepseek-flash')
          await setAppearance(page, { style, theme })
          await openDoc(page, '概率论讲义 · 第二版.pdf', { outline: false, assistant: true })
          const main = page.locator('.ai-pane:not(.embedded)').first(), mainCol = main.locator(':scope > .ai-columns > .ai-main')
          const side = page.locator('.ai-pane.embedded').first()
          // 新对话：上一轮留下的不算
          const fresh = main.locator('.ai-header .header-button[aria-label="新对话"]'); if (await fresh.isEnabled().catch(() => false)) { await fresh.click(); await sleep(400) }
          const ask = async (pane, text) => {
            const before = await pane.locator('.ai-message.assistant').count(), sent = model.state.requests.length
            const box = pane.locator('textarea[aria-label="向 AI 提问"]').first(); await box.fill(text); await box.press('Enter')
            await pane.locator('.ai-message.assistant').nth(before).locator('.answer-meta').waitFor({ timeout: 30000 }); await sleep(500)
            return model.state.requests.slice(sent).map(r => r.model).filter(Boolean)
          }
          const labels = async pane => ({ button: (await pane.locator('.picker-model').first().textContent())?.trim(), retry: await pane.locator('.meta-button[aria-label^="重试"]').last().getAttribute('aria-label') })
          await ask(mainCol, '这一页讲的是什么？')
          await main.getByRole('button', { name: '打开附属对话', exact: true }).click(); await side.waitFor(); await sleep(700)
          await ask(side, '再说细一点？')
          // 在主对话里换成 V4 Pro
          await mainCol.locator('.model-picker').click(); await sleep(400)
          await mainCol.getByRole('option', { name: NAMES['deepseek-v4-pro'], exact: true }).click(); await sleep(300)
          await mainCol.locator('.model-picker').click(); await sleep(500)
          const m1 = await labels(mainCol), s1 = await labels(side)
          await page.mouse.move(5, size.height / 2); await sleep(300)
          const paneBox = await main.boundingBox()
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-主对话换了模型.png`), clip: paneBox })
          // 模型按钮在窄栏里会被省略号截掉：鼠标停在附属对话的「重试」上，拍出它的提示（写着模型名）
          await side.locator('.meta-button[aria-label^="重试"]').last().hover(); await page.locator('.glass-tooltip.visible').waitFor({ timeout: 5000 }).catch(() => {}); await sleep(450)
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-主对话换了模型-附属对话的重试.png`), clip: await side.boundingBox().then(b => ({ x: b.x, y: b.y, width: b.width, height: Math.min(b.height, 420) })) })
          await page.mouse.move(5, size.height / 2); await sleep(300)
          const used = await ask(side, '举个例子？')
          const s1b = await labels(side)
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：主对话换成 V4 Pro，附属对话的模型按钮、重试跟着写 V4 Pro`, m1.button === NAMES['deepseek-v4-pro'] && s1.button === NAMES['deepseek-v4-pro'] && s1.retry === `重试（${NAMES['deepseek-v4-pro']}）`, { 主: m1, 附属: s1 })
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：附属对话再问一句，实际用的就是写的那个`, used.includes('deepseek-v4-pro') && s1b.retry === `重试（${NAMES['deepseek-v4-pro']}）`, { 实际: used, 写的: s1b })
          // 反过来：在附属对话里换回 Flash
          await side.locator('.model-picker').click(); await sleep(400)
          await side.getByRole('option', { name: NAMES['deepseek-flash'], exact: true }).click(); await sleep(300)
          await side.locator('.model-picker').click(); await sleep(500)
          const m2 = await labels(mainCol), s2 = await labels(side)
          await page.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}-附属对话换回.png`), clip: paneBox })
          const used2 = await ask(mainCol, '还有吗？')
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：附属对话换回 Flash，主对话也写 Flash，实际用的也是 Flash`, s2.button === NAMES['deepseek-flash'] && m2.button === NAMES['deepseek-flash'] && m2.retry === `重试（${NAMES['deepseek-flash']}）` && used2.includes('deepseek-flash'), { 主: m2, 附属: s2, 实际: used2 })
          await main.getByRole('button', { name: '收起附属对话', exact: true }).click().catch(() => {}); await sleep(500)
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await model.close(); await server.close(); process.exit(failed() ? 1 : 0) }

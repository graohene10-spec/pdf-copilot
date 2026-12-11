// 第 11 条：助手回答里的 Mermaid 图，中文节点的字被裁掉一半（所有风格）。
// 本机假模型回一张带中文节点的流程图；五套风格、深浅两色、两种窗口，量每个标签的字有没有超出 Mermaid 给它量好的框
// （超出的部分被裁掉）；拍图。
//   node scripts/opt-174/mermaid-cjk.mjs <outDir> [port=1653] [modelPort=1654] [styles=…]
import { join } from 'node:path'
import { STYLES, SIZES, tone, startVite, startModel, configureAi, launch, GPU_ARGS, session, seed, setAppearance, openDoc, sleep, output, retry } from './lib.mjs'

const { out, check, save, failed } = output('artifacts/opt-174/mermaid-cjk')
const port = Number(process.argv[3] || 1653), modelPort = Number(process.argv[4] || 1654)
const styles = (process.argv[5] || STYLES.join(',')).split(',')
const ANSWER = '示意图如下：\n\n```mermaid\nflowchart TD\n  A[特征值与特征向量] --> B{矩阵能不能对角化}\n  B -->|能| C[对角化以后求高次幂]\n  B -->|不能| D[约当标准形]\n  C --> E[应用：常系数微分方程组]\n  D --> E\n```\n'

const { server, origin } = await startVite(port)
const model = await startModel(modelPort)
model.state.answer = ANSWER
const browser = await launch(GPU_ARGS)
/** 每个标签（节点、连线上的字）：Mermaid 把字放在 foreignObject 里，框的大小是它事先量好的；字比框宽、或者折成两行比框高，多出来的就被裁掉。 */
const nodes = page => page.evaluate(() => {
  const svg = [...document.querySelectorAll('.ai-pane .answer-diagram.rendered svg')].at(-1)
  if (!svg) return null
  return [...svg.querySelectorAll('foreignObject')].map(box => {
    const content = box.firstElementChild, inner = content?.querySelector('p, span') || content
    if (!content || !content.textContent.trim()) return null
    const width = Number(box.getAttribute('width')), height = Number(box.getAttribute('height'))
    const lines = inner ? Math.round(inner.getBoundingClientRect().height / (parseFloat(getComputedStyle(inner).lineHeight) || 1) * (width / (box.getBoundingClientRect().width || width))) : 1
    return { text: content.textContent.trim(), box: [width, height], content: [content.scrollWidth, content.scrollHeight], lines, cut: content.scrollWidth > width + 1 || content.scrollHeight > height + 1, font: getComputedStyle(inner).fontFamily.slice(0, 40) }
  }).filter(Boolean)
})

try {
  for (const [sizeName, size] of Object.entries(SIZES)) for (const theme of ['light', 'dark']) {
    await retry(`${sizeName}-${theme}`, async () => {
      const s = await session(browser, origin, { ...size, colorScheme: theme, allowed: [model.origin] }), { page } = s
      try {
        await seed(page, { style: styles[0], theme })
        for (const style of styles) {
          await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
          await configureAi(page, model.origin, 'deepseek-flash')
          await setAppearance(page, { style, theme })
          await openDoc(page, '概率论讲义 · 第二版.pdf', { outline: false, assistant: true })
          const pane = page.locator('.ai-pane').first()
          const fresh = pane.locator('.ai-header .header-button[aria-label="新对话"]'); if (await fresh.isEnabled().catch(() => false)) { await fresh.click(); await sleep(400) }
          const box = pane.locator('textarea[aria-label="向 AI 提问"]').first(); await box.fill('画一张图'); await box.press('Enter')
          await pane.locator('.answer-diagram.rendered svg').last().waitFor({ timeout: 30000 }); await sleep(1200)
          const list = await nodes(page)
          const figure = pane.locator('.answer-diagram.rendered').last()
          await figure.scrollIntoViewIfNeeded(); await sleep(300)
          await figure.screenshot({ path: join(out, `${style}-${tone(theme)}-${size.width}x${size.height}.png`) })
          const bad = (list || []).filter(n => n.cut)
          check(`${style} ${tone(theme)} ${size.width}×${size.height}：每个中文节点的字都在自己的框里、整张图里`, list?.length >= 5 && bad.length === 0, { 有问题的: bad, 全部: (list || []).map(n => `${n.text} 框${n.box.join('x')} 字${n.content.join('x')}`), 字体: list?.[0]?.font })
        }
      } finally { await s.context.close() }
    })
    save()
  }
} catch (error) { check('脚本本身出错', false, String(error?.stack || error).slice(0, 1200)) }
finally { save(); await browser.close(); await model.close(); await server.close(); process.exit(failed() ? 1 : 0) }

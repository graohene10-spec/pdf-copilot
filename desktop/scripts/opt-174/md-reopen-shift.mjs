// 第 1 条的后半（只量，没改）：Markdown 框选、取消提问后底下那条「已框选……」还在时，关掉文档、刷新、再打开，
// 读到的位置和关之前差多少。不留那条时作对照。
//   node scripts/opt-174/md-reopen-shift.mjs <outDir> [port=1641] [style=sketch]
import { join } from 'node:path'
import { startVite, launch, GPU_ARGS, session, seed, openDoc, sleep, output } from './lib.mjs'

const { out, note, save } = output('artifacts/opt-174/md-reopen-shift')
const port = Number(process.argv[3] || 1641), STYLE = process.argv[4] || 'sketch'
const filler = n => Array.from({ length: n }, (_, i) => `这是用来拉开距离的第 ${i + 1} 段正文。它只是让文档长一些，好让跳转真的是一次远跳，而不是在同一屏里挪一下。`).join('\n\n')
const NAME = '阅读位置示例.md'
const SAMPLE = `# 阅读位置示例\n\n## 1 数列的极限\n\n${filler(10)}\n\n## 2 函数的极限\n\n**定理 2.3**（夹逼定理）设在 $a$ 附近 $f\\le g\\le h$，则\n\n$$\n\\lim_{x\\to a} g(x) = L \\tag{2.4}\n$$\n\n如图 2.1 所示，表 1 列出了几个常见的极限。\n\n${filler(10)}\n\n## 3 小结\n\n本文的核心是定理 2.3，它的结论写成式 (2.4)。\n\n## 4 附录\n\n${filler(8)}\n`

const { server, origin } = await startVite(port)
const browser = await launch(GPU_ARGS)
const s = await session(browser, origin, { width: 1280, height: 820 }), { page } = s
const scrollTop = () => page.evaluate(() => Math.round([...document.querySelectorAll('.markdown-scroll')].find(e => e.offsetParent).scrollTop))
const close = () => page.getByRole('button', { name: `关闭 ${NAME} 标签`, exact: true }).click()
try {
  await seed(page, { style: STYLE, theme: 'light', extra: [{ name: NAME, type: 'text/markdown', data: SAMPLE }] })
  for (const withBar of [false, true]) {
    await openDoc(page, NAME, { outline: false, assistant: false })
    if (withBar) {
      const summary = page.locator('.markdown-paper p', { hasText: '本文的核心' })
      await summary.evaluate(e => e.scrollIntoView({ block: 'center' })); await sleep(600)
      const frame = await summary.boundingBox()
      await page.locator('.markdown-reader').getByRole('button', { name: '框选', exact: true }).click(); await sleep(200)
      await page.mouse.move(frame.x - 6, frame.y - 6); await page.mouse.down(); await page.mouse.move(frame.x + frame.width + 6, frame.y + frame.height + 6, { steps: 10 }); await page.mouse.up()
      await page.getByRole('dialog', { name: '框选快捷提问', exact: true }).waitFor(); await sleep(600)
      await page.getByRole('button', { name: '取消框选提问', exact: true }).click(); await sleep(600)
    }
    await page.locator('.markdown-paper p', { hasText: '如图 2.1 所示' }).evaluate(e => e.scrollIntoView({ block: 'start' })); await sleep(1500)
    const readAt = await scrollTop(), client = await page.evaluate(() => [...document.querySelectorAll('.markdown-scroll')].find(e => e.offsetParent).clientHeight)
    await page.screenshot({ path: join(out, `${withBar ? '留着那条' : '没有那条'}-关之前.png`) })
    await close(); await sleep(800)
    await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(800)
    await openDoc(page, NAME, { outline: false, assistant: false })
    const reopenedAt = await scrollTop()
    await page.screenshot({ path: join(out, `${withBar ? '留着那条' : '没有那条'}-重开后.png`) })
    note(`${withBar ? '留着「已框选」那条' : '没有那条'}：关掉、刷新、重开`, { 关之前: readAt, 重开后: reopenedAt, 差: reopenedAt - readAt, 关之前正文窗口高: client })
    await close(); await sleep(800)
  }
} finally { save(); await browser.close(); await server.close() }

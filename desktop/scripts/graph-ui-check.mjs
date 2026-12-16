// npm run ui-check -- graph。两套外观各用一个空文档库，不接模型。
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { newSession, outDir, setAppearance, showLibrary, sleep, startVite, vitePort } from './ui-check/lib.mjs'
import { graphBook } from './ui-check/graph-book.mjs'

const out = outDir('artifacts/graph')
const { server, origin } = await startVite(vitePort(1590))
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const results = [], errors = []
const book = '群论讲义.pdf'

async function visit(page, graph, number, target, shot) {
  const label = graph.locator(`[data-node="theorem/${number}"]`)
  await label.waitFor()
  await sleep(600)
  const point = await label.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const x = rect.left - Number(el.dataset.offset), y = rect.top + rect.height / 2
    const canvas = el.closest('.graph-stage').querySelector('canvas')
    const box = canvas.getBoundingClientRect()
    const pixel = canvas.getContext('2d').getImageData((x - box.left) * canvas.width / box.width, (y - box.top) * canvas.height / box.height, 1, 1).data
    return { x, y, alpha: pixel[3] }
  })
  assert.ok(point.alpha, '标签旁有对应的节点')
  await page.mouse.move(point.x, point.y)
  const peek = page.locator('.page-peek:visible')
  await peek.locator('.peek-page canvas').first().waitFor()
  assert.ok((await peek.locator('.peek-title').innerText()).includes(`定理 ${number} · 第 ${target} 页`))
  await sleep(350)
  await page.screenshot({ path: join(out, shot + '.png'), fullPage: true })
  const marks = () => page.locator('.bookmark.hollow[data-mark]').evaluateAll(list => [...new Set(list.map(el => el.dataset.mark))])
  const before = await marks()
  await page.mouse.click(point.x, point.y)
  const slot = page.locator(`.pdf-reader:visible .page-slot[data-page="${target}"]`)
  await slot.locator('.citation-highlight.landing').waitFor()
  const landed = await slot.evaluate((slot, number) => {
    const top = slot.closest('.pdf-scroll').getBoundingClientRect().top
    const mark = slot.querySelector('.landing').getBoundingClientRect()
    const line = [...slot.querySelectorAll('.textLayer span')].find(el => el.textContent.replace(/\s/g, '').includes('定理' + number))
    const rect = line.getBoundingClientRect()
    return mark.top <= rect.top + 2 && mark.bottom >= rect.bottom - 2 && rect.top - top > 24 && rect.top - top < 120
  }, number)
  assert.ok(landed, '跳到对应行并高亮')
  assert.ok((await marks()).some(id => !before.includes(id)), '留下新的跳转前书签')
}

try {
  for (const style of ['sketch', 'constructivist']) {
    const session = await newSession(browser, { allowed: [origin], width: 1440, height: 900, tag: () => style })
    const { page } = session
    try {
      await page.goto(origin)
      await page.locator('.app-shell').waitFor()
      await setAppearance(page, { style, theme: style === 'sketch' ? 'light' : 'dark' })
      await page.evaluate(async ({ book, data }) => {
        const { importDroppedDocuments } = await import('/src/sdk/index.ts')
        await importDroppedDocuments([new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], book, { type: 'application/pdf' })])
      }, { book, data: graphBook().toString('base64') })
      await page.reload()
      await showLibrary(page)
      await page.getByRole('button', { name: '打开 ' + book, exact: true }).click()
      await page.locator('.page-ready').first().waitFor()
      await page.getByRole('button', { name: '阅读助手', exact: true }).click()
      await page.getByRole('button', { name: '总结这份文档', exact: true }).click()
      assert.equal(await page.getByRole('radio', { name: '文字总结' }).getAttribute('aria-checked'), 'true')
      await page.getByRole('radio', { name: '命题关系图' }).click()
      const draft = page.locator('.graph-draft:visible')
      await draft.getByRole('button', { name: '存入文档库' }).click()
      await draft.locator('.draft-link').waitFor()
      await visit(page, draft, '1.14', 5, style)
      await draft.waitFor({ state: 'hidden' })
      results.push({ name: style + ' · 总结、节点、切图、落行与跳转前', ok: true })

      await page.getByRole('button', { name: `关闭 ${book} 标签`, exact: true }).click()
      await showLibrary(page)
      await page.getByRole('button', { name: '打开 群论讲义 · 命题关系图.md', exact: true }).click()
      const saved = page.locator('.reader-pane .graph-view:visible')
      await saved.getByRole('button', { name: '下一章' }).click()
      assert.equal(await page.locator('.pdf-reader').count(), 0)
      await visit(page, saved, '2.14', 10, style + '-saved')
      assert.equal(await page.locator('.reader-pane:visible').count(), 2)
      assert.ok(await saved.isVisible())
      results.push({ name: style + ' · 单独打开图文档、换章、切图、并排跳转', ok: true })
    } catch (error) {
      results.push({ name: style, ok: false, error: String(error.stack) })
      await page.screenshot({ path: join(out, style + '-failed.png'), fullPage: true })
    } finally {
      errors.push(...session.errors)
      await session.context.close()
    }
  }
  const passed = results.filter(r => r.ok).length
  const report = { passed, failed: results.length - passed + errors.length, results, errors }
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  console.log(report)
  if (report.failed) process.exitCode = 1
} finally {
  await browser.close()
  await server.close()
}

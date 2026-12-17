import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { newSession, passed, showLibrary, startVite, vitePort, writePdf } from './ui-check/lib.mjs'

const checks = passed()
const boxes = Array.from({ length: 96 }, (_, i) => [500, 620 + i * 37 % 251])
const pdf = writePdf(boxes.map(() => [{ raw: '0.5 g 40 400 300 10 re f' }]), { boxes })
const position = { page: 86, fraction: 0.32 }
const { server, origin } = await startVite(vitePort(1667))
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', executablePath: process.env.UI_CHECK_BROWSER, headless: true })
  const { page, errors } = await newSession(browser, { allowed: [origin] })
  await page.goto(origin)
  await page.locator('.app-shell').waitFor()
  // 预置书签，避免先去目标页加书签把那一段的页高量好了。
  await page.evaluate(async ({ bytes, position }) => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const [doc] = await importDroppedDocuments([new File([new Uint8Array(bytes)], '变页高.pdf')])
    await library.setSetting('bookmarks.v1.' + doc.id, JSON.stringify([{ id: 'far', name: '', position, createdAt: Date.now() }]))
  }, { bytes: [...pdf], position })
  await page.reload()
  await showLibrary(page)
  await page.getByRole('button', { name: '打开 变页高.pdf', exact: true }).click()
  await page.locator('#page-surface.page-ready[data-page="1"]').waitFor()
  await page.locator('.bookmark-layer > .bookmark').waitFor()
  await page.locator('.page-ready[data-page="5"]').waitFor()
  await page.waitForTimeout(800)
  await page.evaluate(async position => {
    const slot = document.querySelector(`.page-slot[data-page="${position.page}"]`)
    window.estimated = slot.offsetTop + slot.offsetHeight * position.fraction
    const { PageWindow } = await import('/src/reader/page-window.mjs')
    const measure = PageWindow.prototype.measure
    window.measured = 0
    window.corrections = []
    PageWindow.prototype.measure = function (number, page) {
      window.measured++
      const before = this.container.scrollTop
      measure.call(this, number, page)
      const after = this.container.scrollTop
      if (before !== after) window.corrections.push({ number, before, after })
    }
  }, position)
  await page.keyboard.press('Control+ArrowDown')
  await page.waitForTimeout(2500)
  const result = await page.locator('.pdf-scroll').evaluate((view, position) => {
    const slot = view.querySelector('#page-surface')
    const box = slot.getBoundingClientRect()
    const offset = view.getBoundingClientRect().top + view.clientTop - box.top
    return { page: Number(slot.dataset.page), fraction: offset / box.height, errorPx: offset - position.fraction * box.height,
      top: view.scrollTop, estimated: window.estimated, measured: window.measured, corrections: window.corrections.length, last: window.corrections.at(-1) }
  }, position)
  console.log({ position, result })
  assert.equal(result.page, position.page)
  assert.ok(Math.abs(result.errorPx) <= 1)
  assert.deepEqual(errors, [])
  checks.push(result)
} finally {
  await browser?.close()
  await server.close()
}

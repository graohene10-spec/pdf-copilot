import assert from 'node:assert/strict'
import { openSamplePdf } from './checks.mjs'
import { checkChild, slotGeometry, windows } from './web-layout.mjs'

export async function checkWebCorner({ page, pid }, id) {
  await openSamplePdf(page, id)
  await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
  const baseline = await windows(pid)
  assert.equal(baseline.length, 1, '打开网页前应只有主视图')
  await page.locator('.ai-toggle').click()
  await page.getByRole('button', { name: '切换阅读助手', exact: true }).click()
  await page.getByRole('menuitemradio', { name: 'Claude', exact: true }).click()
  await page.locator('html:not([data-pane-motion]) .web-pane[data-site="claude"][data-phase="ready"] .web-slot').waitFor()

  const mini = page.locator('.tour.mini')
  async function position() {
    await mini.waitFor()
    return mini.evaluate(async el => {
      await Promise.all(el.getAnimations().map(a => a.finished))
      const { left, right, bottom } = el.getBoundingClientRect()
      return {
        visible: el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
        left, right, bottomGap: innerHeight - bottom, rightGap: innerWidth - right,
      }
    })
  }
  const moved = await position()
  const { box, slot } = await slotGeometry(page)
  assert(moved.visible && moved.left >= 8 && Math.abs(box.left - moved.right - 12) <= 1 && Math.abs(moved.bottomGap - 18) <= 1,
    `教程小窗未让到网页槽左侧：${JSON.stringify(moved)}，槽左沿 ${box.left}`)
  checkChild(await windows(pid), baseline[0].hwnd, null, slot)

  await page.locator('.web-pane .close-assistant').click()
  await page.locator('.ai-panel').waitFor({ state: 'detached' })
  const restored = await position()
  assert(restored.visible && Math.abs(restored.rightGap - 18) <= 1 && Math.abs(restored.bottomGap - 18) <= 1,
    `关栏后教程小窗未归位：${JSON.stringify(restored)}`)
  return '教程小窗让到槽左侧，Claude 子窗口可见且四边与槽对齐，关栏后小窗回到右下角'
}

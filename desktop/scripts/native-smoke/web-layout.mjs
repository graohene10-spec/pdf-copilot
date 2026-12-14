import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { withAssistantPage } from './web-assistant.mjs'

const execute = promisify(execFile)
async function windows(pid) {
  const script = join(import.meta.dirname, 'webview-rects.ps1')
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script, String(pid)],
    { windowsHide: true, timeout: 10_000 })
  return JSON.parse(stdout)
}

export function checkChild(views, main, child, expected) {
  assert(views.some(view => view.hwnd === main && view.visible), '主视图不可见')
  const children = views.filter(view => view.hwnd !== main)
  assert.equal(children.length, 1, '应有一个助手子窗口')
  const [view] = children
  if (child) assert.equal(view.hwnd, child, '助手子窗口被替换')
  assert.equal(view.visible, Boolean(expected), '助手子窗口显隐不符')
  if (expected) {
    const delta = expected.map((edge, i) => Math.abs(edge - view.edges[i]))
    assert(delta.every(d => d <= 1), `网页槽 ${expected}，子窗口 ${view.edges}，偏差 ${delta} px`)
  }
  return view.hwnd
}

async function slotEdges(page) {
  return page.locator('.ai-panel .web-slot').evaluate(slot => {
    const { left, top, right, bottom } = slot.getBoundingClientRect()
    const grip = slot.closest('.ai-panel').querySelector('.panel-resizer')
    const bounds = grip.getBoundingClientRect()
    const edges = grip.dataset.edge === 'left'
      ? [Math.max(left, bounds.right), top, right, bottom]
      : [left, top, Math.min(right, bounds.left), bottom]
    return edges.map(edge => Math.round(edge * window.devicePixelRatio))
  })
}

async function dragDivider(page) {
  const grip = page.locator('.ai-panel .panel-resizer')
  const { x, y, width, height } = await grip.boundingBox()
  const dx = await grip.getAttribute('data-edge') === 'left' ? -76 : 76
  await page.mouse.move(x + width / 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width / 2 + dx, y + height / 2, { steps: 8 })
  await page.mouse.up()
}

export async function checkWebLayout({ page, pid }, output) {
  await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
  await page.locator('.tour.mini .tour-dismiss').click()
  await page.locator('.tour').waitFor({ state: 'detached' })
  await page.locator('.ai-toggle').click()
  await page.locator('.ai-panel .ai-body').waitFor()
  const baseline = await windows(pid)
  assert.equal(baseline.length, 1, '打开网页前应只有主视图')
  const main = baseline[0].hwnd
  const measurements = { baseline }
  let child
  async function measure(stage, visible) {
    const views = await windows(pid)
    const expected = visible ? await slotEdges(page) : null
    measurements[stage] = { views, expected }
    writeFileSync(join(output, 'web-layout.json'), JSON.stringify(measurements, null, 2))
    child = checkChild(views, main, child, expected)
    return expected
  }
  return withAssistantPage(page, async ({ command, expectViews, waitFor }) => {
    const id = await command('open', { site: 'custom' })
    try {
      await expectViews('assistant-web')
      await page.evaluate(id => window.nativeSmoke.mountWeb(id), id)
      await waitFor('denied')
      await waitFor('visible')
      const initial = await measure('initial', true)
      await dragDivider(page)
      const resized = await measure('resized', true)
      assert(resized[2] - resized[0] > initial[2] - initial[0] + 10, '拖动后助手栏未变宽')
      await page.getByRole('button', { name: '打开设置', exact: true }).click()
      await page.locator('.settings-dialog').waitFor()
      await measure('settings', false)
      await page.locator('.settings-close').click()
      await page.locator('.settings-backdrop').waitFor({ state: 'detached' })
      await measure('restored', true)
      await page.evaluate(() => window.nativeSmoke.builtin())
      await page.locator('.ai-panel .ai-body').waitFor()
      await measure('builtin', false)
      return '回环子页 IPC 被拒，分栏与恢复误差 ≤ 1 px，设置和内置模式隐藏'
    } finally {
      await command('destroy', { id })
    }
  })
}

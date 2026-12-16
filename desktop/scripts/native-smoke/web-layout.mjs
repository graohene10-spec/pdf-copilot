import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { withAssistantPage } from './web-assistant.mjs'

const execute = promisify(execFile)
export async function windows(pid) {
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

export function checkFrame(child, slot, tips) {
  assert(child[0] >= slot[0] && child[1] >= slot[1] && child[2] <= slot[2] && child[3] <= slot[3],
    `子窗口 ${child} 遮住槽外框 ${slot}`)
  for (const { name, placement, bottom, anchor } of tips) {
    assert(placement === 'above' && bottom <= anchor && bottom <= child[1], `${name} 提示未在按钮和网页上方`)
  }
}

export async function slotGeometry(page) {
  return page.locator('.web-pane .web-slot').evaluate(slot => {
    const { left, top, right, bottom } = slot.getBoundingClientRect()
    const style = getComputedStyle(slot)
    const physical = edges => edges.map(edge => Math.round(edge * window.devicePixelRatio))
    const grip = slot.closest('.ai-panel').querySelector('.panel-resizer')
    const bounds = grip.getBoundingClientRect()
    const edges = grip.dataset.edge === 'left'
      ? [Math.max(left, bounds.right), top, right, bottom]
      : [left, top, Math.min(right, bounds.left), bottom]
    return {
      expected: physical(edges), slot: physical([left, top, right, bottom]),
      margin: style.margin, border: style.borderWidth, outline: style.outlineStyle,
      offset: style.outlineOffset, width: parseFloat(style.outlineWidth) * devicePixelRatio,
    }
  })
}

async function headerTips(page) {
  const buttons = page.locator('.web-pane .ai-header button[data-tip-above]')
  assert.equal(await buttons.count(), 7)
  const tips = []
  for (const button of await buttons.all()) {
    await button.hover()
    const name = await button.getAttribute('data-tip')
    const tip = page.getByRole('tooltip').getByText(name, { exact: true })
    await tip.waitFor()
    tips.push(await button.evaluate(async el => {
      const bubble = document.querySelector('.glass-tooltip.visible')
      await Promise.all(bubble.getAnimations().map(a => a.finished))
      return {
        name: el.dataset.tip, placement: bubble.dataset.placement,
        bottom: Math.round(bubble.getBoundingClientRect().bottom * devicePixelRatio),
        anchor: Math.round(el.getBoundingClientRect().top * devicePixelRatio),
      }
    }))
  }
  return tips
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
  const baseline = await windows(pid)
  assert.equal(baseline.length, 1, '打开网页前应只有主视图')
  const main = baseline[0].hwnd
  const measurements = { baseline }
  let child
  async function measure(stage, visible, tips = []) {
    const views = await windows(pid)
    const geometry = visible ? await slotGeometry(page) : null
    const expected = geometry?.expected ?? null
    measurements[stage] = { views, expected, geometry, tips }
    writeFileSync(join(output, 'web-layout.json'), JSON.stringify(measurements, null, 2))
    child = checkChild(views, main, child, expected)
    if (geometry) {
      assert.equal(geometry.margin, '8px')
      assert.equal(geometry.border, '0px')
      assert.equal(geometry.outline, 'solid')
      assert.equal(geometry.offset, '0px')
      assert(geometry.width >= .99)
      checkFrame(views.find(v => v.hwnd === child).edges, geometry.slot, tips)
    }
    return expected
  }
  return withAssistantPage(page, async ({ customUrl, waitFor }) => {
    await page.evaluate(url => window.nativeSmoke.useCustomAssistant(url), customUrl)
    try {
      await page.locator('.ai-toggle').click()
      await page.locator('.web-pane .web-slot').waitFor()
      await waitFor('denied')
      await waitFor('visible')
      await page.evaluate(() => window.nativeSmoke.layoutStyle())
      await page.locator('html[data-cx="constructivist"]:not([data-view-switch]):not([data-theme-transition]):not([data-pane-motion]) .web-slot:empty').waitFor()
      const initial = await measure('initial', true, await headerTips(page))
      await dragDivider(page)
      const resized = await measure('resized', true)
      assert(resized[2] - resized[0] > initial[2] - initial[0] + 10, '拖动后助手栏未变宽')
      await page.getByRole('button', { name: '打开设置', exact: true }).click()
      await page.locator('.settings-dialog').waitFor()
      await measure('settings', false)
      await page.locator('.settings-close').click()
      await page.locator('.settings-backdrop').waitFor({ state: 'detached' })
      assert.deepEqual(await measure('restored', true), resized)
      await page.getByRole('button', { name: '返回内置助手' }).click()
      await page.locator('.ai-panel .ai-body').waitFor()
      await measure('builtin', false)
      return '回环子页 IPC 被拒，分栏与恢复误差 ≤ 1 px，外框可见，提示在网页上方，设置和内置模式隐藏'
    } finally {
      await page.evaluate(() => window.nativeSmoke.restoreAssistant())
      await page.waitForFunction(async () => (await window.__TAURI_INTERNALS__.invoke('plugin:webview|get_all_webviews')).length === 1)
      await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
    }
  })
}

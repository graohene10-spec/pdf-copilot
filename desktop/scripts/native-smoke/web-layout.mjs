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

export function checkFrame(child, slot, tips, decorations = []) {
  assert(child[0] >= slot[0] && child[1] >= slot[1] && child[2] <= slot[2] && child[3] <= slot[3],
    `子窗口 ${child} 遮住槽外框 ${slot}`)
  for (const { name, edges: [l, t, r, b] } of decorations) {
    assert(l < r && t < b && (r <= child[0] || b <= child[1] || l >= child[2] || t >= child[3]),
      `${name} ${[l, t, r, b]} 与原生页 ${child} 相交或为空`)
  }
  for (const { name, placement, bottom, anchor, header } of tips) {
    assert(placement === 'above' && bottom <= anchor && bottom <= header && bottom <= child[1], `${name} 提示未在顶栏和网页上方`)
  }
}

// 伪元素没有 DOMRect。用实测的包含块和计算样式还原旋转后的四角。
function rotatedBox({ x, y, w, h, origin, angle }) {
  const [ox, oy] = origin.split(' ').map(parseFloat)
  const a = angle * Math.PI / 180
  const xs = [], ys = []
  for (const dx of [-ox, w - ox]) for (const dy of [-oy, h - oy]) {
    xs.push(x + ox + dx * Math.cos(a) - dy * Math.sin(a))
    ys.push(y + oy + dy * Math.cos(a) + dx * Math.sin(a))
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

// 背景定位的百分比以绘图区减去本层尺寸为基准。右侧、底部的偏移会序列化成 calc(100% - Npx)。
function position(value, span) {
  const far = /^(right|bottom) (.+)$/.exec(value)
  if (far) return span - parseFloat(far[2])
  const calc = /^calc\(100% - ([\d.]+)px\)$/.exec(value)
  if (calc) return span - Number(calc[1])
  assert.match(value, /^-?[\d.]+(px|%)$/)
  return parseFloat(value) * (value.endsWith('%') ? span / 100 : 1)
}

export function decorations({ kind, box, mount, header, rule, clip, tape, cuts, shadow, scale }) {
  const result = []
  const add = (name, edges) => result.push({ name, edges: edges.map(n => Math.round(n * scale)) })
  if (kind === 'sketch') {
    add('回形针', rotatedBox(clip))
    add('胶带', rotatedBox(tape))
  }
  if (kind === 'constructivist') {
    add('报头墨线', [header.left, header.bottom - rule, header.right, header.bottom])
    assert.equal(cuts.sizes.length, 11)
    cuts.sizes.forEach((size, i) => {
      const [w, h] = size.split(' ').map(parseFloat)
      const x = mount.left + position(cuts.x[i], mount.width - w)
      const y = mount.top + position(cuts.y[i], mount.height - h)
      add(i < 8 ? '裁切线' : '色标', [x, y, x + w, y + h])
    })
  }
  // 外阴影在槽内裁空，按偏移、扩张量与模糊半径取四周的外接条带。
  const { left: l, top: t, right: r, bottom: b } = box
  assert(!shadow.includes('inset') && shadow !== 'none', '缺少槽外阴影或墨线')
  const layers = shadow.split(/, (?![^()]*\))/).map(layer => layer.match(/-?[\d.]+px/g).map(parseFloat))
  const extent = (axis, sign) => Math.max(...layers.map(v => sign * v[axis] + 1.5 * v[2] + v[3]))
  const x1 = l - extent(0, -1), x2 = r + extent(0, 1), y1 = t - extent(1, -1), y2 = b + extent(1, 1)
  const label = kind === 'constructivist' ? '槽边墨线' : '槽外阴影'
  add(label, [x1, y1, x2, t])
  add(label, [x1, b, x2, y2])
  add(label, [x1, t, l, b])
  add(label, [r, t, x2, b])
  return result
}

const slotSelector = '.web-pane .web-frame > .web-mount > .web-slot'
export async function slotGeometry(page) {
  return page.locator(slotSelector).evaluate(slot => {
    const box = slot.getBoundingClientRect().toJSON()
    const { left, top, right, bottom } = box
    const style = getComputedStyle(slot)
    const physical = edges => edges.map(edge => Math.round(edge * devicePixelRatio))
    const panel = slot.closest('.ai-panel')
    const grip = panel.querySelector('.panel-resizer')
    const bounds = grip.getBoundingClientRect()
    const edges = grip.dataset.edge === 'left'
      ? [Math.max(left, bounds.right), top, right, bottom]
      : [left, top, Math.min(right, bounds.left), bottom]
    const pane = slot.closest('.web-pane')
    const head = pane.querySelector('.web-header')
    const header = head.getBoundingClientRect().toJSON()
    const mount = slot.parentElement.getBoundingClientRect().toJSON()
    const root = document.documentElement.dataset
    const kind = root.cx || root.style
    function ornament(parent, pseudo) {
      const rect = parent.getBoundingClientRect()
      const css = getComputedStyle(parent, pseudo)
      if (css.content === 'none') throw Error('装饰缺失 ' + pseudo)
      const w = parseFloat(css.width), h = parseFloat(css.height)
      const x = pseudo === '::after' ? rect.left + parseFloat(getComputedStyle(parent).borderLeftWidth) + parseFloat(css.left)
        : rect.right - parseFloat(css.right) - w
      const y = rect.top + parseFloat(getComputedStyle(parent).borderTopWidth) + parseFloat(css.top)
      return { x, y, w, h, origin: css.transformOrigin, angle: parseFloat(css.rotate) }
    }
    const cut = getComputedStyle(slot.parentElement, '::before')
    return {
      kind, scale: devicePixelRatio, panel: panel.getBoundingClientRect().width, box, mount, header,
      rule: parseFloat(getComputedStyle(head).borderBottomWidth),
      clip: kind === 'sketch' && ornament(pane, '::after'),
      tape: kind === 'sketch' && ornament(head, '::before'),
      cuts: kind === 'constructivist' && { sizes: cut.backgroundSize.split(', '), x: cut.backgroundPositionX.split(', '), y: cut.backgroundPositionY.split(', ') },
      expected: physical(edges), slot: physical([left, top, right, bottom]),
      margin: style.margin, border: style.borderWidth, radius: style.borderRadius, outline: style.outlineStyle, shadow: style.boxShadow,
    }
  })
}

export function checkMount(geometry, child, tips = []) {
  const { mount, box, slot } = geometry
  assert.equal(geometry.margin, '0px')
  assert.equal(geometry.border, '0px')
  assert.equal(geometry.radius, '0px')
  assert.equal(geometry.outline, 'none')
  assert(box.left > mount.left && box.right < mount.right && box.bottom < mount.bottom && box.top >= mount.top, '网页槽留边缺失')
  assert.deepEqual(geometry.expected, slot, '拖动热区侵入网页槽')
  const measured = decorations(geometry)
  checkFrame(child, slot, tips, measured)
  return measured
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
        header: Math.round(el.closest('.web-header').getBoundingClientRect().top * devicePixelRatio),
        anchor: Math.round(el.getBoundingClientRect().top * devicePixelRatio),
      }
    }))
  }
  return tips
}

async function dragDivider(page, target) {
  const grip = page.locator('.ai-panel .panel-resizer')
  const { x, y, width, height } = await grip.boundingBox()
  const delta = target - (await page.locator('.ai-panel').boundingBox()).width
  const dx = await grip.getAttribute('data-edge') === 'left' ? -delta : delta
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
      measurements[stage].decorations = checkMount(geometry, views.find(v => v.hwnd === child).edges, tips)
    }
    return expected
  }
  return withAssistantPage(page, async ({ customUrl, waitFor }) => {
    const { saved, viewport, style } = await page.evaluate(url => {
      const saved = localStorage.getItem('kaizhi.assistant.width')
      localStorage.removeItem('kaizhi.assistant.width')
      const style = window.nativeSmoke.useCustomAssistant(url)
      return { saved, viewport: innerWidth, style }
    }, customUrl)
    try {
      await page.locator('.ai-toggle').click()
      await page.locator('.web-pane[data-phase="ready"] .web-slot').waitFor()
      await waitFor('denied')
      await waitFor('visible')
      const normal = Math.min(420, Math.max(320, Math.round(viewport * .27)))
      const wide = Math.min(1100, Math.round(viewport * .6))
      const styles = [...new Set([style, 'sketch', 'glass', 'constructivist'])]
      async function measureWidth(label, width) {
        let edges
        for (const current of styles) {
          await page.evaluate(style => window.nativeSmoke.layoutStyle(style), current)
          await page.locator('html:not([data-view-switch]):not([data-theme-transition]):not([data-pane-motion]) .web-pane[data-phase="ready"] .web-slot').waitFor()
          const stage = label + '-' + current
          edges = await measure(stage, true, await headerTips(page))
          const { geometry } = measurements[stage]
          assert.equal(geometry.kind, current === 'crystal' ? 'glass' : current)
          assert(Math.abs(geometry.panel - width) <= 1, `${stage} 栏宽 ${geometry.panel}，预期 ${width}`)
        }
        return edges
      }
      const initial = await measureWidth('default', normal)
      await dragDivider(page, wide)
      const resized = await measureWidth('wide', wide)
      assert(resized[2] - resized[0] > initial[2] - initial[0] + 10, '拖动后助手栏未变宽')
      await page.locator('.web-title').click({ button: 'right' })
      const menu = page.locator('.context-menu')
      await menu.waitFor()
      assert(await menu.evaluate(el => {
        const r = el.getBoundingClientRect()
        const s = document.querySelector('.web-slot').getBoundingClientRect()
        return r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top
      }), '菜单未盖到网页')
      await measure('menu', false)
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'detached' })
      assert.deepEqual(await measure('menu-restored', true), resized)
      await page.getByRole('button', { name: '打开设置', exact: true }).click()
      await page.locator('.settings-dialog').waitFor()
      await measure('settings', false)
      await page.locator('.settings-close').click()
      await page.locator('.settings-backdrop').waitFor({ state: 'detached' })
      assert.deepEqual(await measure('restored', true), resized)
      await page.getByRole('button', { name: '返回内置助手' }).click()
      await page.locator('.ai-panel .ai-body').waitFor()
      await measure('builtin', false)
      return `回环子页 IPC 被拒，${styles.join('/')} 两档栏宽 ${normal}/${wide}，四边偏差 ≤ 1 px，装饰与提示无遮挡，菜单和设置让位并恢复，内置模式隐藏`
    } finally {
      await page.evaluate(saved => {
        window.nativeSmoke.restoreAssistant()
        if (saved === null) localStorage.removeItem('kaizhi.assistant.width')
        else localStorage.setItem('kaizhi.assistant.width', saved)
      }, saved)
      await page.waitForFunction(async () => (await window.__TAURI_INTERNALS__.invoke('plugin:webview|get_all_webviews')).length === 1)
      await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
    }
  })
}

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { samplePdf } from '../../tests/fixtures/pdf.mjs'
import { newSession, outDir, passed, setAppearance, showLibrary, viteOptions, vitePort } from './ui-check/lib.mjs'
import { checkWebHeader } from './ui-check/web-header.mjs'

const out = outDir('../.astra/out/web-assistant'), checks = passed(out)
const port = vitePort(1692), origin = 'http://127.0.0.1:' + port
const server = await createServer(viteOptions('web-assistant', {
  cacheDir: join(out, 'vite'),
  plugins: [{
    name: 'count-assistant-requests', enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/ai\/(workspace\.ts|predict\.ts|providers\.mjs)$/.test(id)) return
      return code.replace(/^export async function (sendChat|predictQuestion|streamChat)\(.*\).*\{\s*$/gm,
        (start, name) => start + `\nwindow.assistantRequests.push('${name}')\n`)
    },
  }],
  resolve: { alias: { './web-assistant-bridge.ts': join(import.meta.dirname, 'fixtures/web-assistant-bridge.mjs').replaceAll('\\', '/') } },
  server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false },
}))
await server.listen()
let browser, page
const button = name => page.getByRole('button', { name, exact: true })
const toggle = () => page.locator('.ai-toggle').click()
const switcher = () => button('切换阅读助手')
// 网页助手的标题栏里，开关摊开成一排（工具条），没有菜单；内置助手里仍是按钮 + 菜单。
const strip = () => page.getByRole('toolbar', { name: '切换阅读助手', exact: true })
const segment = name => strip().getByRole('button', { name, exact: true })
const selected = () => strip().locator('[aria-pressed=true]').getAttribute('aria-label')
const focused = locator => locator.evaluate(el => document.activeElement === el)
const menu = () => page.locator('.assistant-menu')
const calls = () => page.evaluate(() => window.webMock.calls)
const commands = async () => (await calls()).map(call => call.command.slice('web_assistant_'.length))
const visible = show => page.waitForFunction(show => window.webMock.visible === show, show)
const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))))
const closeSettings = async save => {
  await page.locator('.settings-footer').getByRole('button', { name: save ? '保存' : '取消', exact: true }).click()
  await page.locator('.settings-dialog').waitFor({ state: 'detached' })
}
async function settings() {
  await button('打开设置').click()
  await page.locator('.settings-tabs').getByRole('button', { name: 'AI', exact: true }).click()
  await page.locator('.web-settings').waitFor()
}
async function selectFromMenu(name) {
  await switcher().click()
  await menu().getByRole('menuitemradio', { name, exact: true }).click()
  await menu().waitFor({ state: 'detached' })
}
async function checkSite(id, name) {
  await page.waitForFunction(id => window.webMock.shown === id, id)
  await checkBounds()
  assert.equal(await selected(), name)
  assert.equal(await page.locator('.web-slot .placard').count(), 0)
}
async function checkBounds() {
  await visible(true)
  await frames()
  const measured = await page.locator('.web-slot').evaluate(slot => {
    const r = slot.getBoundingClientRect()
    const grip = slot.closest('.ai-panel').querySelector('.panel-resizer')
    const edge = grip.getBoundingClientRect()
    const px = n => Math.round(n * devicePixelRatio)
    const x = px(grip.dataset.edge === 'left' ? Math.max(r.left, edge.right) : r.left)
    const right = px(grip.dataset.edge === 'right' ? Math.min(r.right, edge.left) : r.right)
    return { expected: { x, y: px(r.top), width: right - x, height: px(r.bottom) - px(r.top) }, actual: window.webMock.rect }
  })
  assert.deepEqual(measured.actual, measured.expected)
  assert(!(await calls()).some(call => call.show && call.moving))
  return measured.actual
}
async function checkReaderOverlays() {
  const positions = await page.addStyleTag({ content: `
    /* 设置气泡带快捷键，留足右边距，排除窗口边缘本身的限位。 */
    .topbar-actions { margin-right: 48px }
    .bookmark-layer > .bookmark { top: 50% !important }
    #page-surface .pdf-link { left: 85% !important; width: 10% !important; top: 24% !important }
  ` })
  async function outsideSlot(layer) {
    await layer.waitFor()
    await frames()
    const bounds = await layer.evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished))
      const r = el.getBoundingClientRect(), slot = document.querySelector('.web-slot').getBoundingClientRect()
      return { right: r.right, edge: slot.left, beside: r.bottom > slot.top && r.top < slot.bottom, visible: window.webMock.visible }
    })
    assert(bounds.beside && bounds.right <= bounds.edge && bounds.visible, JSON.stringify(bounds))
  }
  const settingsButton = page.locator('.topbar-actions > button:last-child')
  await settingsButton.hover()
  const tip = page.locator('.glass-tooltip.visible[data-placement=below]', { hasText: await settingsButton.getAttribute('data-tip') })
  await tip.waitFor()
  const centers = await tip.evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished))
    const bubble = el.getBoundingClientRect(), slot = document.querySelector('.web-slot').getBoundingClientRect()
    const button = document.querySelector('.topbar-actions > button:last-child').getBoundingClientRect()
    const x = button.left + button.width / 2
    return { button: x, tip: bubble.left + bubble.width / 2, above: x > slot.left && x < slot.right && bubble.bottom <= slot.top }
  })
  assert(centers.above && Math.abs(centers.tip - centers.button) <= 2, JSON.stringify(centers))
  await page.keyboard.press('Alt+KeyB')
  const mark = page.locator('.bookmark-layer > .bookmark .bookmark-hit')
  await mark.hover()
  await outsideSlot(page.locator('.glass-tooltip.visible', { hasText: await mark.getAttribute('data-tip') }))
  await mark.press('Delete')
  await page.locator('#page-surface.page-ready button.pdf-link').hover()
  const peek = page.locator('.page-peek:not(.pinned)')
  await outsideSlot(peek)
  await page.mouse.move(0, 0)
  await peek.waitFor({ state: 'detached' })
  await positions.evaluate(el => el.remove())
  checks.push('顶栏设置气泡居中，书签气泡与书内链接悬停预览在网页槽左侧，网页保持显示')
}
async function headerLayout() {
  // 铅笔草稿的按钮悬停会旋转，首尾两格旋转后的外接矩形会伸出工具条。
  // 移开指针，等按钮回正再量布局。悬停和点击命中另查。
  await page.mouse.move(0, 0)
  const layout = await page.locator('.web-pane .ai-header').evaluate(async header => {
    const rotations = header.getAnimations({ subtree: true }).filter(a => a.transitionProperty === 'rotate')
    await Promise.all(rotations.map(a => a.finished))
    const box = el => el.getBoundingClientRect().toJSON()
    const button = el => {
      const rect = box(el)
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return { ...rect, hit: !el.disabled && el.contains(target), label: el.getAttribute('aria-label') }
    }
    const line = el => {
      const style = getComputedStyle(el)
      return { ...box(el), ellipsis: style.whiteSpace === 'nowrap' && style.textOverflow === 'ellipsis'
        && style.overflow === 'hidden' && el.scrollWidth > el.clientWidth }
    }
    return {
      style: document.documentElement.dataset.cx || document.documentElement.dataset.style,
      header: box(header), title: box(header.querySelector('.web-title')), name: line(header.querySelector('.web-name')), host: line(header.querySelector('.web-host')),
      strip: box(header.querySelector('.strip')), segments: [...header.querySelectorAll('.segment')].map(button),
      close: button(header.querySelector('.close-assistant')),
    }
  })
  checkWebHeader(layout)
  return layout
}
async function checkMinimum(longHost) {
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 1000, height: 680 })
  await page.evaluate(host => window.webMock.state('ready', 1, host), longHost)
  for (const style of ['sketch', 'constructivist', 'warm', 'glass', 'crystal']) {
    await setAppearance(page, { style })
    await checkBounds()
    assert.equal((await page.locator('.ai-panel').boundingBox()).width, 290)
    const layout = await headerLayout()
    assert.equal(layout.style, style === 'crystal' ? 'glass' : style)
    assert.equal(await page.locator('html').getAttribute('data-material'), style === 'crystal' ? 'crystal' : 'classic')
    assert.equal(layout.header.width, (await page.locator('.web-frame').boundingBox()).width)
    assert(layout.host.ellipsis, style)
    assert.equal(await strip().locator('.site-mark').count(), 6)
    const target = segment('ChatGPT')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const background = () => target.evaluate(el => getComputedStyle(el).backgroundColor)
    const idle = await background()
    await target.hover()
    assert.notEqual(await background(), idle, style + ' 悬停')
    const durations = await target.evaluate(el => getComputedStyle(el).transitionDuration)
    assert(durations.split(',').every(value => value.trim() === '0s'), style + ' 减少动效 ' + durations)
    await page.mouse.move(0, 0)
    await segment('Claude').focus()
    await page.keyboard.press('ArrowRight')
    assert(await target.evaluate(el => {
      const css = getComputedStyle(el)
      return el.matches(':focus-visible') && css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) >= 1 && css.outlineColor !== 'rgba(0, 0, 0, 0)'
    }), style + ' 焦点环')
    assert.equal(await selected(), 'Claude')
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' })
    assert(await strip().evaluate(toolbar => {
      const marks = toolbar.querySelectorAll('.site-mark[data-site] path')
      const selected = toolbar.querySelector('[aria-pressed=true]')
      const bottom = el => parseFloat(getComputedStyle(el).borderBottomWidth)
      return marks.length === 4 && [...marks].every(path => {
        const css = getComputedStyle(path)
        return css.opacity === '1' && css.fill === getComputedStyle(toolbar).color
      }) && getComputedStyle(toolbar.querySelector('.painted image')).display === 'none'
        && bottom(selected) > bottom(toolbar.querySelector('[aria-pressed=false]'))
    }), style + ' 系统前景色与选中标记')
    await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' })
  }
  await page.setViewportSize(viewport)
  await frames()
  await headerLayout()
  await setAppearance(page, { style: 'sketch' })
  checks.push('1000×680 五种风格长主机名省略，六格与关闭均可点，悬停、焦点与高对比度标志')
}
async function checkNarrowPane(longHost) {
  const slot = page.locator('.web-slot')
  const outline = () => slot.evaluate(el => getComputedStyle(el).outlineStyle)
  assert.equal(await outline(), 'none')
  const bounds = await slot.boundingBox()
  assert.notEqual(await slot.evaluate(el => getComputedStyle(el).boxShadow), 'none')
  assert.equal(await page.locator('.web-pane').getAttribute('data-phase'), 'content')
  assert.equal((await page.locator('.ai-panel').boundingBox()).width, 300)
  await headerLayout()
  const setUrl = value => page.evaluate(async value => {
    const { useSettings } = await import('/src/settings/index.ts')
    const { assistant } = useSettings().preferences.value
    const old = assistant.customUrl
    assistant.customUrl = value
    return old
  }, value)
  const previousUrl = await setUrl('https://' + longHost)
  await segment('自定义').hover()
  const tip = page.locator('.glass-tooltip.visible[data-placement=above]').getByText(longHost, { exact: true })
  await tip.waitFor()
  assert(await tip.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'))
  await page.mouse.move(0, 0)
  await setUrl(previousUrl)
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' })
  await page.evaluate(() => window.webMock.state('loading'))
  await visible(false)
  const shuttle = slot.locator('.placard-track i')
  await shuttle.waitFor()
  assert.equal(await outline(), 'solid')
  assert.deepEqual(await slot.boundingBox(), bounds)
  assert(await shuttle.evaluate(el => getComputedStyle(el).animationName === 'none' && !el.getAnimations().length))
  assert(await segment('Claude').evaluate(el => parseFloat(getComputedStyle(el).borderBottomWidth) > 0))
  assert.equal(await slot.locator('.failed').count(), 0)
  const tile = slot.locator('.placard-tile')
  const loading = await tile.boundingBox()
  await page.evaluate(() => window.webMock.state('failed'))
  await slot.getByRole('status').waitFor()
  assert.equal(await outline(), 'solid')
  assert.deepEqual(await slot.boundingBox(), bounds)
  assert.equal(await shuttle.count(), 0)
  assert.deepEqual(await tile.boundingBox(), loading)
  await page.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' })
  await page.evaluate(() => { window.webMock.holdReady = false; window.webMock.state('ready') })
  await checkSite(1, 'Claude')
  assert.equal(await outline(), 'none')
  assert.deepEqual(await slot.boundingBox(), bounds)
  checks.push('300 px 标题与分段，悬停提示，高对比度选中标记，减少动效，加载与失败不跳位，槽位不变，常规阴影与高对比度实线')
}
async function drag(selector, to) {
  const area = await page.locator(selector).boundingBox()
  const x = area.x + area.width / 2, y = area.y + area.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  const before = (await calls()).length
  await page.mouse.move(to(x), y, { steps: 12 })
  await frames()
  assert.ok(await page.evaluate(() => window.webMock.visible))
  await page.mouse.up()
  await page.waitForTimeout(560)
  assert.ok(!(await calls()).slice(before).some(c => c.command === 'web_assistant_visible'), '调宽或换位时网页不可消失')
  return checkBounds()
}
async function captureDrag(x, y, button = 'right', cancel) {
  const before = await calls()
  const shown = await page.evaluate(() => window.webMock.shown)
  await page.mouse.move(x, y)
  await page.mouse.down({ button })
  await page.mouse.move(x + 110, y + 48, { steps: 6 })
  await page.locator('.selection-box:visible').waitFor()
  await frames()
  assert.equal(await page.evaluate(() => window.webMock.shown), shown)
  assert.deepEqual(await calls(), before)
  if (cancel === 'Escape') {
    await page.keyboard.press('Escape')
    await page.locator('.selection-box:visible').waitFor({ state: 'hidden' })
  } else if (cancel === 'outside') {
    const slot = await page.locator('.web-slot').boundingBox()
    await page.mouse.move(slot.x + 30, slot.y + 60)
  } else if (cancel === 'small') await page.mouse.move(x + 3, y + 3)
  await page.mouse.up({ button })
  await frames()
  assert.equal(await page.locator('.selection-box:visible, .context-menu, .capture-quick-overlay').count(), 0)
  if (cancel) {
    assert.equal(await page.locator('.selection-context').count(), 0)
    assert.deepEqual(await calls(), before)
  }
}
async function pdfPoint() {
  const paper = await page.locator('#page-surface.page-ready').boundingBox()
  const scroll = await page.locator('.pdf-scroll').boundingBox()
  return [Math.max(paper.x, scroll.x) + 50, Math.max(paper.y, scroll.y) + 60]
}
async function expectPaste(count, kind, source) {
  await page.waitForFunction(n => window.webMock.writes.length >= n, count + 1)
  await page.waitForFunction(() => !document.querySelector('#app').__vue_app__._instance.setupState.selection)
  await frames()
  const pastes = (await calls()).filter(c => c.command.endsWith('_paste'))
  assert.equal(pastes.length, count)
  const last = pastes.at(-1)
  assert(last.visible && !last.moving && last.matches)
  assert.equal(last.kind, kind)
  assert.equal(last.source, source)
  assert.equal(last.copied, count + 1) // 首次复制故意失败。
  assert.equal(await page.evaluate(() => window.webMock.writes.length), count + 1)
  assert.equal(await page.locator('.capture-quick-overlay').count(), 0)
}

async function checkDragGestures(initial) {
  // 真实的框选从阅读区右缘按下，跨到网页上方，松开或按 Esc 后还原。
  await page.keyboard.press('Alt+b')
  await page.locator('.bookmark-layer .bookmark').first().waitFor()
  const rail = await page.locator('.bookmark-layer').boundingBox(), slotBox = await page.locator('.web-slot').boundingBox()
  const bandStart = (await calls()).length
  for (const cancel of [false, true]) {
    await page.mouse.move(rail.x + rail.width - 16, rail.y + 160)
    await page.mouse.down()
    await page.mouse.move(slotBox.x + 95, rail.y + 430, { steps: 9 })
    await page.locator('.mark-band').waitFor()
    await page.waitForFunction(() => window.webMock.rect?.cutouts?.length >= 3)
    assert.ok(await page.evaluate(() => window.webMock.visible))
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.locator('.mark-band').waitFor({state:'detached'})
    await checkBounds()
  }
  assert.ok(!(await calls()).slice(bandStart).some(c => c.command === 'web_assistant_visible'))
  checks.push('跨栏选书签和取消时保留网页，只露出选框边线')
  const wider = await drag('.panel-resizer', x => x - 86)
  assert(wider.width > initial.width + 60)
  const left = await drag('.web-pane .web-title', () => 130)
  assert(left.x < wider.x)
}

async function checkOcclusion() {
  // 用可控的位置逐组核对真实的浮层选择器，两个层反序退出，最后一层移出相交区。
  const layerCount = await page.evaluate(() => {
    const slot = document.querySelector('.web-slot').getBoundingClientRect()
    window.layers = ['dialog-backdrop', 'context-menu', 'page-peek', 'history-menu', 'assistant-menu',
      'selection-box', 'selection-context', 'rubber-band-box', 'capture-quick-overlay'].map(name => {
      const node = document.createElement('div')
      node.className = name
      node.style.cssText = 'all:initial;position:fixed;display:block;width:50px;height:50px;top:' + (slot.top + 30) + 'px;left:' + (slot.left + 30) + 'px'
      return node
    })
    return window.layers.length
  })
  for (let i = 0; i < layerCount; i++) {
    await page.evaluate(i => document.body.append(window.layers[i]), i)
    if (i === 0 || i === layerCount - 1) await visible(false)
    else await page.waitForFunction(() => window.webMock.visible && window.webMock.rect?.cutouts?.length)
    await page.evaluate(i => window.layers[i].remove(), i)
    await checkBounds()
  }
  await page.evaluate(() => document.body.append(...window.layers.slice(0, 2)))
  await visible(false)
  await page.evaluate(() => window.layers[1].remove())
  await frames()
  assert.equal(await page.evaluate(() => window.webMock.visible), false)
  await page.evaluate(() => { window.layers[0].style.top = '-100px' })
  await checkBounds()
  await page.evaluate(() => {
    const layer = window.layers[0]
    layer.style.top = document.querySelector('.web-slot').getBoundingClientRect().top + 'px'
    window.fade = layer.animate([{ opacity: 1 }, { opacity: 0 }], 10000)
  })
  await visible(false)
  await page.evaluate(() => { window.fade.cancel(); window.layers[0].remove() })
  await checkBounds()
  // 全局弹窗退出后让恢复定位迟到，检查迟到的恢复不能盖住设置窗口。
  await page.evaluate(() => { window.webMock.pause = 'move' })
  await page.evaluate(() => document.body.append(window.layers[0]))
  await visible(false)
  await page.evaluate(() => window.layers[0].remove())
  await page.waitForFunction(() => !!window.webMock.release)
  assert.equal((await calls()).at(-1).command, 'web_assistant_move')
  await settings()
  await frames()
  const beforeRelease = (await calls()).length
  await page.evaluate(() => window.webMock.release())
  await frames()
  assert(!(await calls()).slice(beforeRelease).some(call => call.show))
  assert.equal(await page.evaluate(() => window.webMock.visible), false)
  await closeSettings(false)
  await checkBounds()
  checks.push('全局、菜单、预览、跨栏遮挡，叠层让位和移出，迟到定位不盖住设置')

}

async function run() {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const session = await newSession(browser, { allowed: [origin], width: 1440, height: 900 })
  page = session.page
  await page.addInitScript(() => { window.assistantRequests = [] })
  await page.goto(origin)
  await showLibrary(page)
  const chooser = page.waitForEvent('filechooser')
  await button('加入文档').click()
  await (await chooser).setFiles([
    { name: 'web.pdf', mimeType: 'application/pdf', buffer: samplePdf(2, false, true, { lines: { 1: ['web assistant'] } }) },
    { name: 'web.md', mimeType: 'text/markdown', buffer: Buffer.from('# Web\n\n测试正文。') },
  ])
  const pdf = page.getByRole('tab', { name: 'web.pdf', exact: true })
  const md = page.getByRole('tab', { name: 'web.md', exact: true })
  await pdf.click()
  await page.locator('#page-surface.page-ready').waitFor()
  await toggle()
  if (process.argv.includes('--overlays') || process.argv.includes('--gestures')) {
    await selectFromMenu('Claude')
    const initial = await checkBounds()
    await checkReaderOverlays()
    if (process.argv.includes('--gestures')) {
      page.setDefaultTimeout(9000)
      await checkDragGestures(initial)
      await checkOcclusion()
      console.log('WebView gestures passed')
    }
    assert.deepEqual(session.errors, [])
    return
  }
  const input = page.getByRole('textbox', { name: '向 AI 提问' })
  await input.fill('保留这条草稿')
  assert.deepEqual(await calls(), [])
  await switcher().hover()
  assert.deepEqual(await commands(), ['warm'])
  assert.equal(await menu().count(), 0)
  await switcher().click()
  await menu().locator('[aria-checked=true]:focus').waitFor()
  await page.keyboard.press('Escape')
  await menu().waitFor({ state: 'detached' })
  assert(await focused(switcher()))
  await page.keyboard.press('Enter')
  await menu().locator('[aria-checked=true]:focus').waitFor()
  const options = menu().getByRole('menuitemradio')
  assert.deepEqual(await options.evaluateAll(items => items.map(i => i.textContent.replace(/\s/g, ''))), ['内置', 'Claude', 'ChatGPT', 'Gemini', 'DeepSeek', '自定义'])
  await menu().evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)).then(() => true))
  assert.equal(await menu().locator('.menu-mark .site-mark').count(), 6)
  const iconLefts = await options.evaluateAll(items => items.map(item => item.firstElementChild.getBoundingClientRect().left))
  assert(Math.max(...iconLefts) - Math.min(...iconLefts) <= 1, '阅读助手菜单图标左边缘不齐')
  for (const [key, index] of [['ArrowDown', 1], ['End', 5], ['Home', 0], ['ArrowUp', 5]]) {
    await page.keyboard.press(key)
    assert(await options.nth(index).evaluate(el => document.activeElement === el))
  }
  await page.keyboard.press('Enter')
  const defaults = page.getByLabel('默认阅读助手', { exact: true })
  const url = page.getByLabel('自定义网址', { exact: true })
  await url.waitFor()
  assert.equal(await defaults.inputValue(), 'builtin')
  await url.fill('http://invalid.org')
  assert.equal(await url.getAttribute('aria-invalid'), 'false')
  await url.blur()
  await page.locator('#url-error').waitFor()
  await url.fill('https://chat.example.org/one')
  assert.equal(await url.getAttribute('aria-invalid'), 'false')
  await defaults.selectOption('deepseek')
  await page.locator('.settings-footer').getByText('取消', { exact: true }).click()
  await button('放弃').click()
  await page.locator('.settings-dialog').waitFor({ state: 'detached' })
  await settings()
  assert.equal(await defaults.inputValue(), 'builtin')
  assert.equal(await url.inputValue(), '')
  await defaults.selectOption('custom')
  await page.locator('.settings-save').click()
  await page.locator('#url-error').waitFor()
  const customHost = 'chat.'.repeat(12) + 'example.org'
  await url.fill('https://' + customHost + '/one')
  await defaults.selectOption('claude')
  await closeSettings(true)
  assert.equal(await input.inputValue(), '保留这条草稿')
  assert.deepEqual(await commands(), ['warm'])
  checks.push('悬停与开菜单只预热一次，Esc 归还焦点，键盘与未配置自定义入口，失焦和保存校验，取消回滚，改默认不跳站')

  await toggle()
  await input.waitFor({ state: 'detached' })
  await page.evaluate(() => { window.webMock.holdReady = true })
  await toggle()
  const initial = await checkBounds()
  assert.deepEqual((await commands()).slice(0, 4), ['warm', 'open', 'move', 'visible'])
  assert.equal((await calls())[1].site, 'claude')
  assert.equal(await page.evaluate(() => window.webMock.pages[1].phase), 'content')
  assert.equal(await page.locator('.web-pane').getAttribute('data-phase'), 'content')
  assert.equal(await page.locator('.web-slot .placard').count(), 0)
  const slotColor = () => page.locator('.web-slot').evaluate(el => getComputedStyle(el).backgroundColor.match(/\d+/g).slice(0, 3).map(Number))
  assert.deepEqual((await calls())[1].background, await slotColor())
  await page.evaluate(() => { window.webMock.holdReady = false; window.webMock.state('ready') })
  checks.push('正文到达即显示，整页尚未加载完成，原生底色取网页槽 RGB')
  await checkReaderOverlays()
  const hostLabel = page.locator('.web-pane .ai-header .web-host')
  const changeHost = async host => {
    await page.evaluate(host => window.webMock.state('ready', undefined, host), host)
    await frames()
  }
  assert.equal(await hostLabel.textContent(), 'example.org')
  const beforeDownload = await calls()
  await page.evaluate(() => window.webMock.state('loading', 1, 'files.example.org'))
  await frames()
  assert.equal(await hostLabel.textContent(), 'example.org')
  assert.equal(await page.locator('.web-pane').getAttribute('data-phase'), 'ready')
  assert.equal(await page.locator('.web-slot .placard').count(), 0)
  await changeHost('example.org')
  await checkSite(1, 'Claude')
  assert.deepEqual(await calls(), beforeDownload)
  checks.push('附件导航未换正文，原页保持就绪，主机名不变，网页不隐藏')
  await changeHost('claude.ai')
  assert.equal(await hostLabel.count(), 0)
  const longHost = 'redirect.'.repeat(20) + 'example.org'
  await changeHost(longHost)
  assert.equal(await hostLabel.textContent(), longHost)
  assert(await hostLabel.evaluate(el => {
    const style = getComputedStyle(el)
    return style.whiteSpace === 'nowrap' && style.textOverflow === 'ellipsis' && style.overflow === 'hidden'
      && el.clientWidth > 0 && el.scrollWidth > el.clientWidth && !el.isContentEditable && el.tabIndex < 0 && !el.closest('a,button')
  }))
  assert.deepEqual(await checkBounds(), initial)
  await changeHost('claude.ai')
  checks.push('跨站显示主机名，长主机名单行截断，返回原站后隐藏，网页槽位置不变')
  await checkMinimum(longHost)
  await changeHost('claude.ai')
  assert.deepEqual(await checkBounds(), initial)
  // 一排都在标题栏里：键盘在里面挪动不换站、不让网页让位。
  const beforeKeys = await calls()
  await button('关闭阅读助手').focus()
  await page.keyboard.press('Shift+Tab')
  assert(await focused(segment('Claude')))
  for (const [key, name] of [['ArrowRight', 'ChatGPT'], ['ArrowLeft', 'Claude'], ['End', '自定义'], ['Home', '返回内置助手']]) {
    await page.keyboard.press(key)
    assert(await focused(segment(name)))
    assert.equal(await selected(), 'Claude')
  }
  await page.locator('.glass-tooltip.visible[data-placement=above]').getByText('返回内置助手', { exact: true }).waitFor()
  assert.deepEqual(await checkBounds(), initial)
  assert.deepEqual(await calls(), beforeKeys)
  checks.push('Tab 落在当前站，左右与首尾键仅挪焦点，提示在上方，网页不隐藏、不重定位')
  await button('返回内置助手').click()
  await visible(false)
  assert.equal(await input.inputValue(), '保留这条草稿')
  await button('打开附属对话').click()
  await page.locator('.ai-side .ai-pane').waitFor()
  assert.equal(await switcher().count(), 1)
  assert.equal(await page.locator('.ai-side .assistant-switch').count(), 0)
  await selectFromMenu('Claude')
  await checkBounds()
  assert.equal(await page.locator('.ai-side, .ai-panel.with-side, .ai-composer, .task-summary, .prompt-ghost').count(), 0)
  await button('关闭阅读助手').click()
  await visible(false)
  await page.locator('.web-pane').waitFor({ state: 'detached' })
  const theme = await page.locator('html').getAttribute('data-theme')
  await button(theme === 'dark' ? '切换浅色主题' : '切换深色主题').click()
  await page.waitForFunction(before => {
    const root = document.documentElement.dataset
    return root.theme !== before && !root.themeTransition
  }, theme)
  await setAppearance(page, { style: 'crystal' })
  await toggle()
  await checkBounds()
  const restored = (await calls()).findLast(call => call.show)
  assert.deepEqual(restored.background, await slotColor())
  assert.notDeepEqual(restored.background, (await calls())[1].background)
  assert.deepEqual((await commands()).filter(op => !['move', 'visible'].includes(op)), ['warm', 'open'])
  checks.push('保留草稿，释放附属栏，同站复用，切换主题后更新底色')

  await setAppearance(page, { style: 'sketch' })
  await checkBounds()
  await pdf.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '为这份文档单独开阅读助手' }).click()
  await input.waitFor()
  assert.equal(await strip().count(), 1)
  assert.equal(await page.locator('.ai-pane:not(.web-pane) .assistant-switch').count(), 0)
  await toggle()
  await page.locator('.web-pane').waitFor({ state: 'detached' })
  assert(await input.isVisible())
  await toggle()
  await checkBounds()
  assert.equal(await page.locator('.ai-panel').count(), 2)
  assert(await strip().locator('[aria-pressed=true]').evaluate(async el => {
    const { useSettings } = await import('/src/settings/index.ts')
    const { preferences } = useSettings()
    preferences.value.shortcuts.aiSend = 'Ctrl+Shift+KeyY'
    return el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Y', code: 'KeyY', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }))
  }))
  await page.locator('.ai-pane:not(.web-pane) .close-assistant').click()
  await input.waitFor({ state: 'detached' })
  await checkBounds()
  checks.push('固定栏不显示切换器、不截走网页入口，快捷发送不串栏')

  const pdfCrop = page.locator('.pdf-reader .crop-toggle')
  await pdfCrop.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '开启右键拖动截图' }).click()
  await checkBounds()
  const beforeTool = (await calls()).length
  await pdfCrop.click()
  await captureDrag(...await pdfPoint(), 'left')
  const ask = page.locator('.selection-context').getByRole('button', { name: '问阅读助手' })
  await ask.waitFor()
  await checkBounds()
  assert.equal(await page.locator('.capture-quick-overlay').count(), 0)
  assert(!(await commands()).includes('paste'))
  assert.equal(await page.evaluate(() => window.webMock.writes.length), 0)
  await page.evaluate(() => { window.webMock.fail = 'copy' })
  await ask.click()
  await page.locator('.toast-message').getByText('复制失败', { exact: true }).waitFor()
  await ask.waitFor()
  assert(!(await commands()).includes('paste'))
  await page.locator('.toast-message [aria-label="关闭提示"]').click()
  await ask.click()
  await expectPaste(1, 'png', 'tool')
  await checkBounds()
  assert((await commands()).slice(beforeTool).every(op => ['move', 'paste'].includes(op)))
  checks.push('工具框选不隐藏网页，点问前零写入，复制失败保留截图，重试仅粘贴所选 PNG')

  await page.mouse.click(...await pdfPoint(), { button: 'right' })
  await page.getByRole('menuitem', { name: '关闭右键拖动截图' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.context-menu').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.webMock.writes.length), 2)
  await toggle()
  await page.locator('.web-pane').waitFor({ state: 'detached' })
  await page.locator('#page-surface.page-ready').waitFor()
  await page.keyboard.down('Shift')
  await captureDrag(...await pdfPoint())
  await page.keyboard.up('Shift')
  await expectPaste(2, 'png', 'right')
  await checkBounds()
  checks.push('普通右击只开菜单，Shift 右划只交付本次截图，展开并显示后单次粘贴')

  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (done, ...args) {
      HTMLCanvasElement.prototype.toBlob = encode
      encode.call(this, blob => { window.finishCrop = () => done(blob) }, ...args)
    }
  })
  await captureDrag(...await pdfPoint())
  await page.waitForFunction(() => !!window.finishCrop)
  await md.click()
  await page.locator('.markdown-paper:visible').waitFor()
  await page.evaluate(() => window.finishCrop())
  await frames()
  await pdf.click()
  await page.locator('#page-surface.page-ready').waitFor()
  await checkBounds()
  assert.equal(await page.evaluate(() => window.webMock.writes.length), 3)
  assert.equal((await commands()).filter(c => c === 'paste').length, 2)
  await button('清除选区').click()
  await checkBounds()
  checks.push('切书后完成的编码不写入剪贴板，切回不补发')

  await page.evaluate(() => { window.webMock.state('loading'); window.webMock.state('content') })
  await checkSite(1, 'Claude')
  const beforeDrags = (await calls()).length
  for (const end of ['Escape', 'outside', 'small']) await captureDrag(...await pdfPoint(), 'right', end)
  assert.equal(await page.evaluate(() => window.webMock.writes.length), 3)
  await captureDrag(...await pdfPoint())
  await page.waitForFunction(() => window.webMock.writes.length === 4)
  await frames()
  assert.equal((await calls()).length, beforeDrags)
  await page.evaluate(() => window.webMock.state('ready'))
  await expectPaste(3, 'png', 'right')
  await captureDrag(...await pdfPoint())
  await expectPaste(4, 'png', 'right')
  await checkSite(1, 'Claude')
  assert.deepEqual((await calls()).slice(beforeDrags).map(c => [c.command, c.id]),
    [['web_assistant_paste', 1], ['web_assistant_paste', 1]])
  checks.push('Esc、拖出、过小不粘贴，正文可见时等待整页就绪，连续右划同页各粘贴一次，全程无显隐切换')

  await checkDragGestures(initial)
  await page.setViewportSize({ width: 1320, height: 820 })
  const unscaled = await checkBounds()
  const originalScale = await page.evaluateHandle(() => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio')
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1.25 })
    window.dispatchEvent(new Event('resize'))
    return descriptor
  })
  assert((await checkBounds()).width > unscaled.width)
  await page.evaluate(descriptor => {
    Object.defineProperty(window, 'devicePixelRatio', descriptor)
    window.dispatchEvent(new Event('resize'))
  }, originalScale)
  await originalScale.dispose()
  assert.deepEqual(await checkBounds(), unscaled)
  await md.click()
  await page.locator('.markdown-paper:visible').waitFor()
  await checkBounds()
  const paragraph = page.locator('.markdown-paper:visible p').first()
  await paragraph.evaluate(node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    window.webMock.expectedText = selection.toString()
  })
  await frames()
  assert.equal(await page.evaluate(() => window.webMock.expectedText), '测试正文。')
  assert.equal(await page.evaluate(() => window.webMock.writes.length), 5)
  await paragraph.click({ button: 'right', position: { x: 8, y: 12 } })
  await page.getByRole('menuitem', { name: '问阅读助手' }).click()
  await expectPaste(5, 'text')
  await page.locator('.markdown-reader .crop-toggle').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '开启右键拖动截图' }).click()
  await pdf.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在右侧并排打开' }).click()
  await page.locator('.reader-pane.focused:not(.entering) #page-surface.page-ready').waitFor()
  await checkBounds()
  const region = await paragraph.boundingBox()
  await captureDrag(region.x + 2, region.y + 1)
  await expectPaste(6, 'png', 'right')
  assert.equal(await md.getAttribute('aria-selected'), 'true')
  await page.locator('.reader-pane:has(.pdf-reader) .pill-close').click()
  await page.locator('.reader-pane.focused').waitFor({ state: 'detached' })
  await checkBounds()
  assert.deepEqual(await page.evaluate(() => window.assistantRequests), [])
  assert.equal(await page.locator('.toast-message').getByText('复制失败').count(), 0)
  checks.push('普通选字零写入，菜单点问粘贴原文，非焦点分屏 Markdown 右划仅 PNG，无内置发送、预判或模型调用')
  await page.locator('.tab-library').click()
  await visible(false)
  await page.locator('.library-view').waitFor()
  await md.click()
  await checkBounds()
  assert.equal((await commands()).filter(op => op === 'open').length, 1)
  checks.push('拖宽、换位、窗口尺寸、PDF 与 Markdown 切换、回库与恢复')

  await checkOcclusion()
  await segment('自定义').click()
  await checkSite(2, '自定义')
  assert.equal(await page.locator('.web-name').textContent(), customHost)
  await changeHost(customHost)
  assert.equal(await hostLabel.count(), 0)
  await changeHost('login.example.org')
  assert.equal(await hostLabel.textContent(), 'login.example.org')
  const fullSize = page.viewportSize()
  await page.setViewportSize({ width: 1000, height: 680 })
  await changeHost(longHost)
  const custom = await headerLayout()
  assert(custom.name.ellipsis && custom.host.ellipsis)
  await segment('自定义').hover()
  await segment('自定义').click({ trial: true })
  await page.setViewportSize(fullSize)
  await settings()
  await visible(false)
  const changedUrl = 'https://' + customHost + '/two'
  await url.fill(changedUrl)
  await closeSettings(true)
  await checkBounds()
  const changes = (await calls()).filter(call => /_(open|destroy)$/.test(call.command))
  assert.deepEqual(changes.map(c => c.site || c.id), ['claude', 'custom', 2, 'custom'])
  await page.evaluate(() => window.webMock.state('failed', 2, 'stale.example.org'))
  await frames()
  assert.equal(await hostLabel.textContent(), 'example.org')
  assert.equal(await page.locator('.web-slot .failed').count(), 0)
  await page.evaluate(() => window.webMock.state('failed'))
  await visible(false)
  await button('重试').click()
  await checkBounds()
  assert.equal((await calls()).filter(call => call.site === 'custom').length, 3)
  checks.push('换站保留，自定义改址仅销毁旧地址，忽略过期状态，加载失败后重试')

  for (const [name, id] of [['ChatGPT', 5], ['Claude', 1], ['Gemini', 6]]) {
    await segment(name).click()
    await checkSite(id, name)
  }
  assert.deepEqual(await page.evaluate(() => Object.keys(window.webMock.pages)), ['1', '5', '6'])
  assert.deepEqual((await calls()).filter(c => c.command.endsWith('_destroy')).map(c => c.id), [2, 3, 4])
  assert.equal((await commands()).filter(op => op === 'warm').length, 1)
  checks.push('切回 Claude 复用原页，保留三页，淘汰最久未选的站点')

  await page.locator('.markdown-paper:visible').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '总结这份文档…' }).click()
  await page.locator('.sum-card').waitFor()
  await visible(false)
  checks.push('明确的总结入口恢复内置助手')
  writeFileSync(join(out, 'before-reload.json'), JSON.stringify(await calls(), null, 2))

  await page.reload()
  await showLibrary(page)
  await page.waitForFunction(() => window.webMock.calls.length > 0)
  assert.deepEqual(await commands(), ['warm'])
  await button('打开 web.pdf').click()
  await page.locator('#page-surface.page-ready').waitFor()
  await setAppearance(page, { style: 'constructivist' })
  await page.evaluate(() => {
    localStorage.setItem('kaizhi.assistant.width', '300')
    window.webMock.holdReady = true
  })
  await toggle()
  await checkSite(1, 'Claude')
  assert.equal((await calls())[1].site, 'claude')
  await checkNarrowPane(longHost)
  await segment('Claude').focus()
  for (const [move, key, name, id] of [['ArrowRight', 'Enter', 'ChatGPT', 2], ['ArrowLeft', 'Space', 'Claude', 1]]) {
    const previous = await selected()
    await page.keyboard.press(move)
    assert(await focused(segment(name)))
    assert.equal(await selected(), previous)
    await page.keyboard.press(key)
    await checkSite(id, name)
  }
  assert.equal(await page.evaluate(() => Object.keys(window.webMock.pages).length), 2)
  checks.push('Enter 和空格切换到焦点站点，保留已打开的两页')
  await settings()
  await visible(false)
  const clear = button('清除网页登录')
  await clear.click()
  await page.locator('.confirm-pair .text-action:focus').waitFor()
  await page.keyboard.press('Escape')
  assert(await clear.evaluate(el => document.activeElement === el))
  assert(!(await commands()).includes('clear'))
  await clear.click()
  await button('确认清除').click()
  await page.locator('.row-status').filter({ hasText: '已清除' }).waitFor()
  assert.equal((await commands()).filter(op => op === 'clear').length, 1)
  assert.deepEqual(await page.evaluate(() => window.webMock.pages), {})
  assert.equal(await defaults.inputValue(), 'claude')
  assert.equal(await url.inputValue(), changedUrl)
  await closeSettings(false)
  await input.waitFor()
  assert.equal(await page.locator('.web-pane').count(), 0)
  await switcher().press('Enter')
  await menu().locator('[aria-checked=true]:focus').waitFor()
  assert.equal((await commands()).filter(op => op === 'warm').length, 2)
  await page.keyboard.press('Escape')
  await menu().waitFor({ state: 'detached' })
  await settings()
  await page.evaluate(() => { window.webMock.fail = 'clear'; window.webMock.pause = 'clear' })
  await clear.click()
  await button('确认清除').click()
  await page.waitForFunction(() => !!window.webMock.release)
  assert(await button('确认清除').isDisabled())
  await page.evaluate(() => window.webMock.release())
  await page.locator('.row-status.failed').filter({ hasText: '清除失败' }).waitFor()
  await page.locator('.settings-tabs').getByText('阅读', { exact: true }).click()
  await page.locator('.settings-tabs').getByText('AI', { exact: true }).click()
  assert.equal(await page.locator('.row-status').textContent(), '')
  await closeSettings(false)
  assert(!(await commands()).includes('paste'))
  assert.deepEqual(session.errors, [])
  checks.push('重载默认值，Esc 取消清除，确认仅清一次，回内置且偏好保留')
  writeFileSync(join(out, 'after-reload.json'), JSON.stringify(await calls(), null, 2))
}

try {
  await run()
} finally {
  await browser?.close()
  await server.close()
}

import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { sampleLine, sampleText } from './checks.mjs'
import { ipcDenied, withAssistantPage } from './web-assistant.mjs'
import { slotGeometry } from './web-layout.mjs'
import { invoke } from './runtime.mjs'

export function observePaste(input, expected, report, sequence = ['image', 'text']) {
  const doc = input.ownerDocument
  let pastes = 0, submits = 0
  input.form.onsubmit = event => {
    event.preventDefault()
    ++submits
    report('submit-error')
  }
  doc.onkeydown = event => {
    if (event.key === 'Enter') report('enter-error')
  }
  doc.onpaste = async event => {
    event.preventDefault()
    const index = ++pastes
    if (!event.isTrusted || event.target !== input || doc.hidden || doc.activeElement !== input || !doc.hasFocus()) {
      return report('focus-error')
    }
    const { files } = event.clipboardData
    const text = event.clipboardData.getData('text/plain')
    const kind = sequence[index - 1]
    if (kind === 'image') {
      if (text || files.length !== 1 || files[0].type !== 'image/png' || !files[0].size) return report('image-error')
      const bitmap = await createImageBitmap(files[0])
      const aspect = bitmap.width / bitmap.height
      const ctx = doc.createElement('canvas').getContext('2d')
      ctx.drawImage(bitmap, 0, 0, 1, 1)
      bitmap.close()
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      if (Math.abs(aspect - 100 / 42) > .3 || r > 50 || g > 50 || b < 200 || a !== 255) return report('crop-error')
    } else if (kind !== 'text' || files.length || text !== expected) return report('text-error')
    report(kind + '-' + index + '-' + submits)
  }
  function focus() {
    if (doc.hidden) return
    input.focus()
    report(doc.activeElement === input ? 'focused' : 'focus-error')
  }
  doc.addEventListener('visibilitychange', focus)
  focus()
}

export function pastePage(marker) {
  return `<!doctype html><meta charset="utf-8"><form><input autofocus><button></button></form>
    <script>
      (${observePaste})(document.querySelector('input'), ${JSON.stringify(sampleText)},
        name => fetch('/${marker}/' + name, { method: 'POST' }))
    </script>
    <script>
      (${ipcDenied})().then(ok => fetch('/${marker}/' + (ok ? 'denied' : 'ipc-error'), { method: 'POST' }))
    </script>`
}

export async function focusReader(page) {
  await page.bringToFront()
  await page.waitForFunction(() => window.__TAURI_INTERNALS__.invoke('plugin:window|is_focused', { label: 'main' }),
    undefined, { polling: 100, timeout: 3000 })
}

export async function cropPoints(page, canvas) {
  await page.waitForFunction(() => {
    const scroll = document.querySelector('#page-surface.page-ready:not(.pdf-preview)')?.closest('.pdf-scroll')
    return scroll && !scroll.style.width && !scroll.getAnimations().length
      && !scroll.querySelector('.page-stack').style.transform && !document.documentElement.matches('[data-pane-motion],[data-theme-transition]')
  })
  return canvas.and(page.locator('.page-slot:not(.pdf-preview) > canvas')).evaluate(el => {
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    const { x, y, width, height } = el.getBoundingClientRect()
    const from = [x + width * .4, y + height * .47], to = [x + width * .6, y + height * .53]
    const slot = el.parentElement
    if (![from, to].every(point => slot.contains(document.elementFromPoint(...point)))) throw Error('截图起止点未命中目标书页')
    window.nativeSmoke.release = null
    document.addEventListener('pointerup', e => {
      const hit = document.elementFromPoint(e.clientX, e.clientY)
      const box = slot.querySelector('.selection-box')
      window.nativeSmoke.release = {
        x: e.clientX, y: e.clientY, inside: slot.contains(hit), hit: hit?.getAttribute('class'),
        captured: slot.hasPointerCapture(e.pointerId), box: [box.offsetWidth, box.offsetHeight], focused: document.hasFocus(),
      }
    }, { capture: true, once: true })
    return { from, to }
  })
}

export function checkRelease(release, action) {
  assert(release, '主视图没有收到松手事件')
  if (action === 'Escape') {
    assert(!release.captured && release.box.every(size => !size), 'Esc 后仍在框选')
    return
  }
  assert.equal(release.inside, action !== 'outside', '松手位置与预期不符')
  assert(release.captured, '松手前丢失了指针捕获')
  const [width, height] = release.box
  assert.equal(width >= 8 && height >= 8, action !== 'small', '松手时截图框尺寸与预期不符')
}

export async function verifyRelease(page, action) {
  const release = await page.evaluate(() => window.nativeSmoke.release)
  console.log('smoke release', action, JSON.stringify(release))
  checkRelease(release, action)
}

async function rightCrop(page, canvas) {
  const { from, to } = await cropPoints(page, canvas)
  await page.mouse.move(...from)
  await page.mouse.down({ button: 'right' })
  try {
    await page.mouse.move(...to, { steps: 8 })
    await canvas.locator('..').locator('.selection-box').waitFor()
  } finally {
    await page.mouse.up({ button: 'right' })
  }
  await verifyRelease(page, 'paste')
}

export async function selectText(page, canvas) {
  await focusReader(page)
  const span = canvas.locator('..').locator('.textLayer').getByText(sampleLine, { exact: true })
  await span.scrollIntoViewIfNeeded()
  const { x, y, width, height } = await span.evaluate(el => {
    const range = document.createRange()
    range.setStart(el.firstChild, 1)
    range.setEnd(el.firstChild, el.textContent.length - 1)
    return range.getBoundingClientRect().toJSON()
  })
  await page.mouse.move(x + 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width - 2, y + height / 2, { steps: 8 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => getSelection().toString()), sampleText)
  await span.click({ button: 'right' })
  return page.getByRole('menuitem', { name: '问阅读助手', exact: true })
}

export async function checkPaste(page, canvas) {
  const panel = page.locator('.ai-panel')
  if (await panel.isVisible()) {
    await page.locator('.ai-toggle').click()
    await panel.waitFor({ state: 'detached' })
  }
  await page.locator('.pdf-reader:visible .crop-toggle').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '开启右键拖动截图', exact: true }).click()
  return withAssistantPage(page, async ({ customUrl, waitFor, events }) => {
    await page.evaluate(url => window.nativeSmoke.useCustomAssistant(url), customUrl)
    try {
      await page.locator('.ai-toggle').click()
      const slot = panel.locator('.web-pane .web-frame > .web-mount > .web-slot')
      await panel.locator('.ai-body, .web-pane .web-slot').waitFor()
      assert(await slot.isVisible(),
        await panel.locator('.assistant-switch').count() ? '已接入切换器，但未进入自定义网页助手' : '当前构建缺少网页助手入口，无法检查粘贴')
      await waitFor('focused')
      await waitFor('denied')
      await panel.locator('.web-pane[data-phase="ready"] .web-slot').waitFor()
      const initial = await slotGeometry(page)
      assert.deepEqual(initial.expected, initial.slot)
      const views = await invoke(page, 'plugin:webview|get_all_webviews')
      assert.match(views.map(v => v.label).sort().join(','), /^assistant-web-\d+,main$/)
      const reports = () => events.filter(name => !['focused', 'denied'].includes(name))
      assert.deepEqual(reports(), [])
      await focusReader(page)
      await rightCrop(page, canvas)
      await waitFor('image-1-0')
      await sleep(500)
      const ask = await selectText(page, canvas)
      await ask.waitFor()
      await sleep(300)
      assert.deepEqual(reports(), ['image-1-0'])
      await ask.click()
      await waitFor('text-2-0')
      await sleep(500)
      assert.deepEqual(reports(), ['image-1-0', 'text-2-0'])
      assert.deepEqual((await slotGeometry(page)).slot, initial.slot)
      return '右划截图与选区提问各粘贴一次，图片和原文匹配，提交 0 次'
    } finally {
      await page.evaluate(() => window.nativeSmoke.restoreAssistant())
    }
  }, pastePage)
}

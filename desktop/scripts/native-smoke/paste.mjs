import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { sampleLine, sampleText } from './checks.mjs'
import { ipcDenied, withAssistantPage } from './web-assistant.mjs'
import { invoke } from './runtime.mjs'

function observePaste(input, expected, report) {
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
    if (index === 1) {
      if (text || files.length !== 1 || files[0].type !== 'image/png' || !files[0].size) return report('image-error')
      const bitmap = await createImageBitmap(files[0])
      const aspect = bitmap.width / bitmap.height
      const ctx = doc.createElement('canvas').getContext('2d')
      ctx.drawImage(bitmap, 0, 0, 1, 1)
      bitmap.close()
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      if (Math.abs(aspect - 100 / 42) > .3 || r > 50 || g > 50 || b < 200 || a !== 255) return report('crop-error')
    } else if (index !== 2 || files.length || text !== expected) return report('text-error')
    report((index === 1 ? 'image' : 'text') + '-' + pastes + '-' + submits)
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

async function rightCrop(page, canvas) {
  await page.locator('html[data-pane-motion]').waitFor({ state: 'detached' })
  await canvas.and(page.locator('.page-slot:not(.pdf-preview) > canvas')).waitFor()
  await canvas.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const { x, y, width, height } = await canvas.boundingBox()
  await page.mouse.move(x + width * .4, y + height * .47)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(x + width * .6, y + height * .53, { steps: 8 })
  await page.mouse.up({ button: 'right' })
}

async function selectText(page, canvas) {
  await page.bringToFront()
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
      await panel.locator('.ai-body, .web-pane .web-slot').waitFor()
      assert(await panel.locator('.web-pane .web-slot').isVisible(),
        await panel.locator('.assistant-switch').count() ? '已接入切换器，但未进入自定义网页助手' : '当前构建缺少网页助手入口，无法检查粘贴')
      await waitFor('focused')
      await waitFor('denied')
      const views = await invoke(page, 'plugin:webview|get_all_webviews')
      assert.match(views.map(v => v.label).sort().join(','), /^assistant-web-\d+,main$/)
      const reports = () => events.filter(name => !['focused', 'denied'].includes(name))
      assert.deepEqual(reports(), [])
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
      return '右划截图与选区提问各粘贴一次，图片和原文匹配，提交 0 次'
    } finally {
      await page.evaluate(() => window.nativeSmoke.restoreAssistant())
    }
  }, pastePage)
}

import assert from 'node:assert/strict'
import { statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bodyLines, writePdf } from '../ui-check/lib.mjs'
import { runOcrTrial, withTrialCopy } from '../ocr-trial.mjs'
import { invoke } from './runtime.mjs'
import { focusReader } from './paste.mjs'

const printed = 'BOOK PAGE 2026 1234'

function trialBook(image) {
  const scan = [580, 528, 476].map(y => ({ raw: image(y) }))
  const prose = text => [...bodyLines(4, 610, 1), { text, size: 12, x: 60, y: 500 }, ...bodyLines(6, 470, 2)]
  return writePdf([scan, [], prose('定理 1.2 设线性映射可逆。'), scan, prose('由定理 1.2 可知，逆映射也是线性的。')])
}

export async function checkOcr(page, directory, output) {
  const { languages } = await invoke(page, 'ocr_languages')
  if (!languages.length) return '跳过：系统未安装识别语言'

  const jpeg = await page.evaluate(line => {
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 200
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'black'
    ctx.font = '80px Arial'
    ctx.fillText(line, 50, 125)
    return canvas.toDataURL('image/jpeg', 1).split(',')[1]
  }, printed)
  const hex = Buffer.from(jpeg, 'base64').toString('hex')
  const image = y => `q 288 0 0 48 56 ${y} cm BI /W 1200 /H 200 /CS /RGB /BPC 8 /F [/AHx /DCT] ID\n${hex}>\nEI Q`
  const path = join(directory, 'ocr.pdf')
  const total = 7
  writeFileSync(path, writePdf(Array.from({ length: total }, () => [{ raw: image(580) }])))
  const [doc] = await invoke(page, 'import_documents', { paths: [path] })
  await page.locator('.app-sidebar .brand').click()
  await page.getByRole('button', { name: '打开 ocr.pdf', exact: true }).click()
  const reader = page.locator(`.reader-pane[data-pane-id="${doc.id}"]`)
  const progress = reader.locator('.ocr-progress')
  await progress.waitFor({ timeout: 30000 })
  assert.match(await progress.textContent(), /^文字识别 \d+ \/ 7$/)
  const spans = reader.locator('.page-ready[data-page="1"]:not(.pdf-preview) .textLayer[data-ocr] span')
  await spans.first().waitFor({ timeout: 30000 })
  await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
  if (await page.locator('.tour.mini .tour-dismiss').isVisible()) await page.locator('.tour.mini .tour-dismiss').click()
  await focusReader(page)
  const text = (await spans.allTextContents()).join('').trim().toUpperCase()
  const words = printed.split(' ').filter(word => text.split(/\s+/).includes(word))
  assert(words.length >= 2, `图中文字未识别：${text}`)

  await spans.first().scrollIntoViewIfNeeded()
  const first = await spans.first().boundingBox(), last = await spans.last().boundingBox()
  await page.mouse.move(first.x + 1, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(last.x + last.width - 1, last.y + last.height / 2, { steps: 12 })
  await page.mouse.up()
  const selected = await page.evaluate(() => getSelection().toString().trim().toUpperCase())
  assert(words.every(word => selected.includes(word)), `选区不符：${selected}`)
  await page.evaluate(() => navigator.clipboard.writeText('ocr-pending'))
  await page.keyboard.press('Control+c')
  await page.evaluate(() => {
    const box = document.createElement('textarea')
    box.id = 'ocr-paste'
    document.body.append(box)
    box.focus()
  })
  await page.keyboard.press('Control+v')
  await page.waitForFunction(expected => {
    const pasted = document.querySelector('#ocr-paste').value.trim().toUpperCase()
    return expected.every(word => pasted.split(/\s+/).includes(word))
  }, words)
  await page.locator('#ocr-paste').evaluate(box => box.remove())
  await progress.waitFor({ state: 'detached', timeout: 60000 })
  const search = reader.locator('.reader-search')
  await search.locator('input').fill(words[0])
  await search.locator('.reader-search-count').filter({ hasText: `1 / ${total}` }).waitFor()
  await reader.locator('.document-search-current').first().waitFor()
  // 反向跳到最后一处，验证首次打开时不在渲染窗口内的页也能高亮。
  await search.locator('input').press('Shift+Enter')
  await reader.locator(`.page-ready[data-page="${total}"] .document-search-current`).first().waitFor()
  const book = join(directory, 'mixed.pdf')
  writeFileSync(book, trialBook(image))
  await withTrialCopy(book, output, async (copy, out) => {
    const stats = await runOcrTrial(page, copy, out)
    assert.equal(stats.pages, 5)
    assert.equal(stats.scanned, 2)
    assert(stats.characters > 0 && stats.totalMs >= stats.medianMs && stats.medianMs > 0 && stats.longestMs > 0)
    assert.equal(stats.links, 1)
    assert.equal(stats.definitions, 1)
    assert(stats.previewed)
    for (const name of ['selection', 'search', 'preview']) assert(statSync(join(out, name + '.png')).size > 0)
  })
  return `图片页选中并复制 ${words.join(' ')}，搜索 ${words[0]} 命中 ${total} 页，试跑三张截图齐全`
}

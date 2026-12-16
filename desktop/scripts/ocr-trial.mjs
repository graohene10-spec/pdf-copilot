import assert from 'node:assert/strict'
import { constants, copyFileSync, mkdirSync, mkdtempSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { invoke, startApp } from './native-smoke/runtime.mjs'
import { searchTerm } from './native-smoke/ocr-metrics.mjs'

export async function withTrialCopy(source, root, run) {
  mkdirSync(root, { recursive: true })
  const output = mkdtempSync(resolve(root, 'ocr-trial-'))
  const copy = join(output, 'trial.pdf')
  copyFileSync(source, copy, constants.COPYFILE_EXCL)
  try {
    return await run(copy, output)
  } finally {
    assert.equal(dirname(resolve(copy)), output)
    unlinkSync(copy)
  }
}

async function go(reader, number) {
  const field = reader.locator('input[aria-label="页码"]')
  await field.fill(String(number))
  await field.press('Enter')
  const slot = reader.locator(`.page-slot.page-ready:not(.pdf-preview)[data-page="${number}"]`)
  await slot.waitFor()
  return slot
}

async function selectionAndSearch(page, reader, body, nativeBody, output, timeout) {
  const slot = await go(reader, body ?? nativeBody)
  const layer = slot.locator(body ? '.textLayer[data-ocr]' : '.textLayer')
  await layer.locator('span').first().waitFor()
  const selected = await layer.evaluate(el => {
    const words = [...el.querySelectorAll('span[role="presentation"]')].filter(span => /[\p{L}\p{N}]/u.test(span.textContent))
    const first = Math.floor(words.length / 3)
    let end = first, size = words[first].textContent.length
    while (size < 80 && end + 1 < words.length) size += words[++end].textContent.length
    words[Math.floor((first + end) / 2)].scrollIntoView({ block: 'center', behavior: 'instant' })
    el.closest('.pdf-scroll').focus({ preventScroll: true })
    const selection = getSelection()
    selection.setBaseAndExtent(words[first], 0, words[end], words[end].childNodes.length)
    return selection.toString().trim()
  })
  assert(selected, '正文选区为空')
  await page.screenshot({ path: join(output, 'selection.png') })
  await page.evaluate(() => getSelection().removeAllRanges())
  const term = searchTerm(selected)
  assert(term, '选区没有可搜索的字')
  const input = reader.locator('.reader-search input')
  await input.fill(term)
  await reader.locator('.reader-search-count').filter({ hasText: /^1 \/ [1-9]\d*$/ }).waitFor({ timeout })
  const hit = reader.locator('.page-ready:not(.pdf-preview) .document-search-current').first()
  await hit.scrollIntoViewIfNeeded({ timeout })
  await page.screenshot({ path: join(output, 'search.png') })
  await input.fill('')
}

async function preview(page, reader, sources, output) {
  for (const number of sources) {
    const slot = await go(reader, number)
    const link = slot.locator('.ref-link').first()
    const drawn = await link.waitFor({ timeout: 2000 }).then(() => true, error => {
      if (error.name !== 'TimeoutError') throw error
      return false
    })
    if (!drawn) continue
    await link.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await link.hover()
    const target = await link.evaluate(el => el.refTarget.page)
    await page.waitForFunction(target => {
      const box = document.querySelector(`.page-peek:not(.pinned) .peek-scroll[aria-label="跳到第 ${target} 页"]`)
      const canvas = box?.querySelector('.peek-page > canvas')
      if (!canvas || box.closest('.page-peek').getAnimations().length) return false
      const scale = canvas.width / canvas.clientWidth
      const y = Math.floor(box.scrollTop * scale)
      const h = Math.min(canvas.height - y, Math.ceil(box.clientHeight * scale))
      const pixels = canvas.getContext('2d').getImageData(0, y, canvas.width, h).data
      let paper = false, ink = false
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 210) paper = true
        if (pixels[i + 3] && pixels[i] < 180) ink = true
        if (paper && ink) return true
      }
      return false
    }, target)
    await page.screenshot({ path: join(output, 'preview.png') })
    return true
  }
  return false
}

const ms = value => value === null ? '无样本' : value.toFixed(1) + ' ms'

export async function runOcrTrial(page, copy, output) {
  const [doc] = await invoke(page, 'import_documents', { paths: [copy] })
  await page.locator('.app-sidebar .brand').click()
  const selector = `.reader-pane[data-pane-id="${doc.id}"]`
  await page.evaluate(selector => window.nativeSmoke.watchOcr(selector), selector)
  await page.getByRole('button', { name: '打开 trial.pdf', exact: true }).click()
  const reader = page.locator(selector)
  await reader.locator('.page-ready canvas.pdf-canvas').first().waitFor({ timeout: 60000 })
  await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })

  const pages = Number(await reader.locator('input[aria-label="页码"]').getAttribute('max'))
  const timeout = 60000 + pages * 10000
  await page.waitForFunction(() => globalThis.ocrTrial.result, null, { polling: 200, timeout })
  const result = await page.evaluate(() => globalThis.ocrTrial.result)
  assert.equal(result.pages, pages)
  assert(!result.failed, '部分页面识别失败')
  console.log(`页数 ${pages}，扫描页数 ${result.scanned}，认出 ${result.characters} 字`)
  console.log(`识别总耗时 ${ms(result.totalMs)}，每页中位数 ${ms(result.medianMs)}，滚动最长帧间隔 ${ms(result.longestMs)}`)

  await reader.locator('.ref-button').click()
  await page.locator('.ref-menu').getByRole('button', { name: '识别', exact: true }).click()
  await reader.locator('.ref-button.done, .ref-button.textless').waitFor({ timeout })
  const index = await page.evaluate(() => globalThis.ocrTrial.index)
  console.log(`书内链接 ${index.links} 处，定义 ${index.definitions} 条`)
  console.log('截图目录', output)
  if (result.body || index.nativeBody) await selectionAndSearch(page, reader, result.body, index.nativeBody, output, timeout)
  else console.warn('未识别出正文，跳过选区和搜索截图')
  const previewed = await preview(page, reader, index.sources, output)
  if (!previewed) console.warn('无可悬停的书内链接，跳过预览截图')
  return { ...result, ...index, previewed }
}

if (import.meta.main) {
  assert.equal(process.argv.length, 3, '用法：node scripts/ocr-trial.mjs <PDF 路径>')
  await withTrialCopy(process.argv[2], resolve(import.meta.dirname, '../../.astra/out'), async (copy, output) => {
    const app = await startApp(true)
    try {
      const { languages } = await invoke(app.page, 'ocr_languages')
      if (!languages.length) console.log('跳过：系统未安装识别语言')
      else {
        await app.page.locator('.tour.mini .tour-dismiss').click()
        await app.page.locator('.tour').waitFor({ state: 'detached' })
        await runOcrTrial(app.page, copy, output)
      }
    } finally {
      await app.stop()
    }
  })
}

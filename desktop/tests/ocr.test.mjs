import assert from 'node:assert/strict'
import test from 'node:test'
import { ocrContent, postFixGlyphs } from '../src/reader/ocr/items.mjs'
import { grayPixels, needsScan, preferredLanguage, scanPage } from '../src/reader/ocr/scan.ts'
import { openCache, OCR_FORMAT } from '../src/reader/ocr/cache.ts'
import { visibleOcr } from '../src/reader/ocr/visible.ts'

const word = (str, x, y = 40, width = 8) => ({ str, transform: [10, 0, 0, 10, x, y], width, height: 10 })
const fix = (...items) => postFixGlyphs(items).map(it => it.str).join('')
const viewport = { width: 144, height: 216, convertToPdfPoint: (x, y) => [10 + x, 240 - y] }
const record = (scale, ...rows) => ({
  w: 144 * scale, h: 216 * scale, angle: null,
  lines: rows.map(row => ({
    text: row.map(w => w.str).join(''),
    words: row.map(w => [w.str, w.transform[4] * scale, (w.transform[5] - w.height) * scale, w.width * scale, w.height * scale]),
  })),
})
const strings = content => content.items.map(w => w.str).join('')

test('编号修正：报告中的数字、粘连字形与紧邻分隔符，保留列举和正文', () => {
  for (const [raw, fixed] of [
    ['l2', '12'], ['3.l', '3.1'], ['1O', '10'], ['6，3', '6.3'], ['7.2.6·', '7.2.6.'],
    ['(L4)', '(1.4)'], ['&2', '8.2'], ['2彐', '2.1'], ['(3·o)', '(3.0)'],
    ['6.5,6.6', '6.5,6.6'], ['Oil', 'Oil'], ['A&2', 'A&2'],
  ]) assert.equal(fix(word(raw, 0)), fixed)
  assert.equal(fix(word('定理', 0), word('L', 9), word('4', 18)), '定理1.4')
  assert.equal(fix(word('6', 0), word('，', 9), word('3', 18)), '6.3')
  assert.equal(fix(word('6.5', 0), word('，', 9), word('6.6', 20)), '6.5，6.6')
  assert.equal(fix(word('6', 0), word('，', 9), word('3', 18, 55)), '6，3')
  assert.equal(fix(word('7', 0), word('彐', 9)), '7.1')
})

test('按位置合并两种分辨率：补回 (5.63)、拆开的词和整行漏号，保留主遍正文和有效编号', () => {
  const main = record(3, [word('定理', 0), word('1.2', 20), word('063)', 80, 40, 24)], [word('正文', 0, 60)])
  const other = record(2, [word('错误', 0), word('1.3', 20), word('(5.', 80), word('63', 89), word(')', 98)],
    [word('2.1', 90, 50)], [word('3.1', 30, 60)])
  const result = ocrContent(main, other, viewport, 'zh-CN')
  assert.equal(strings(result), '定理1.2(5.63)2.1正文3.1')
  assert.equal(strings(ocrContent(main, main, viewport, 'zh-CN')), '定理1.2 063)正文')
})

test('词框换回裁切后的 PDF 坐标，保留行基线、字高、换行和中英文间距', () => {
  const main = record(4, [word('第', 1), word('一', 12, 41), word('章', 24)], [word('BOOK', 12, 70, 36), word('PAGE', 52, 70, 35)])
  const content = ocrContent(main, null, viewport, 'zh-CN')
  assert.equal(strings(content), '第一章BOOK PAGE')
  const [first, second, last, book] = content.items
  assert.equal(first.transform[4], 11)
  assert.equal(first.transform[5], 200)
  assert.equal(second.transform[5], first.transform[5])
  assert.equal(first.height, 10.3)
  assert.equal(first.width, 8)
  assert.equal(last.hasEOL, true)
  assert.equal(book.width, 40)
  assert.equal(content.styles[first.fontName].fontFamily, 'sans-serif')
  assert.equal(strings(ocrContent(record(1, [word('End.', 0), word('Next', 20)]), null, viewport, 'en')), 'End. Next')
  const rotated = ocrContent(main, null, { ...viewport, convertToPdfPoint: (x, y) => [20 + y / 2, 10 + x / 2] }, 'en')
  assert.deepEqual(rotated.items[0].transform, [0, 5.15, -5.15, 0, 40, 10.5])
  assert.equal(rotated.items[0].width, 4)
  assert.equal(strings(ocrContent(record(1, [word('中 文', 0), word('A   B', 20)]), null, viewport, 'zh')), '中文A B')
})

test('扫描页要求不足 20 个非空白字符且页面有墨迹', async () => {
  assert(needsScan([]))
  assert(needsScan(['\n\t', '字 '.repeat(18), '𠀀']))
  assert(!needsScan(['字 '.repeat(19), '\nA']))
  const white = new Uint8ClampedArray(800).fill(255)
  const gray = new Uint8Array(white.length / 4)
  assert.equal(grayPixels(white, gray, 0), 0)
  white.fill(0, 0, 3)
  assert.equal(grayPixels(white, gray, 0), 1)
  assert.deepEqual(gray.slice(0, 2), new Uint8Array([0, 255]))
  const page = { pageNumber: 1, getViewport: () => viewport }
  const blank = await scanPage(page, { maxImageDimension: 4096 }, 'zh', () => true, { raster: async () => null, recognize: assert.fail })
  assert.deepEqual(blank.items, [])
})

test('按 300 和 200 DPI 识别，拉丁字母占优换英文，尺寸受限时去重，离开页面停止', async () => {
  const info = { languages: ['en-US', 'zh-Hans-CN'], maxImageDimension: 4096 }
  const language = preferredLanguage(info.languages, 'zh-CN')
  assert.equal(language, 'zh-Hans-CN')
  const calls = []
  const page = { pageNumber: 1, getViewport: () => viewport }
  let valid = true
  const read = () => scanPage(page, info, language, () => valid, {
    raster: async (_, w, h) => new Uint8Array(w * h),
    async recognize(bytes, w, h, lang) {
      assert.equal(bytes.length, w * h)
      calls.push([w, h, lang])
      return record(w / viewport.width, [word('Introduction', 10, 50, 80)])
    },
  })
  assert.equal((await read()).lang, 'en-US')
  assert.deepEqual(calls, [[600, 900, language], [600, 900, 'en-US'], [400, 600, 'en-US']])
  calls.length = 0
  info.maxImageDimension = 300
  info.languages = [language]
  await read()
  assert.deepEqual(calls, [[200, 300, language]])
  valid = false
  assert.equal(await read(), undefined)
  assert.equal(calls.length, 1)
})

test('缓存按库条目、文档身份、语言和格式校验，重开可读，换语言不复用旧页，临时文档只用内存', async () => {
  const rows = new Map()
  const storage = {
    async get(key) { return structuredClone(rows.get(JSON.stringify(key))) },
    async put(key, value) { rows.set(JSON.stringify(key), structuredClone(value)) },
  }
  const open = (id = 'a', book = 'file', languages = ['zh', 'en']) => openCache(id, book, languages, 'zh', storage)
  const zh = { items: [], styles: {}, lang: 'zh' }
  const en = { items: [word('BOOK', 0)], styles: {}, lang: 'en' }
  const cache = await open()
  await cache.write(1, zh)
  assert.equal(await cache.read(1), zh)
  await cache.write(2, en)
  assert.equal(await cache.read(1), undefined)
  const reopened = await open()
  assert.equal(reopened.language, 'en')
  assert.deepEqual(await reopened.read(2), en)
  assert.equal(await (await open('b')).read(2), undefined)
  assert.equal(await (await open('a', 'changed')).read(2), undefined)
  assert.equal(await (await open('a', 'file', ['zh'])).read(2), undefined)
  rows.get('["a",2]').format = OCR_FORMAT - 1
  assert.equal(await (await open()).read(2), undefined)
  const temp = await openCache('a', 'file', ['zh'], 'zh')
  await temp.write(3, zh)
  assert.equal(await temp.read(3), zh)
  assert.equal(await (await open()).read(3), undefined)
})

test('可见页异步换层，关掉恢复自带文字，重开复用识别，滚走后不提交', { timeout: 3000 }, async t => {
  const calls = []
  const pending = Promise.withResolvers()
  const started = Promise.withResolvers()
  const result = record(1, [word('BOOK', 0), word('PAGE', 40)])
  globalThis.window = { __TAURI_INTERNALS__: {
    invoke(command) {
      if (command === 'ocr_languages') return { languages: ['en-US'], maxImageDimension: 4096 }
      calls.push(command)
      if (calls.length === 3) { started.resolve(); return pending.promise }
      return result
    },
  } }
  globalThis.document = { createElement: () => ({ getContext: () => ({
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  }) }) }
  const node = () => ({ style: {}, dataset: {}, cloneNode: node, replaceWith() {} })
  const native = node()
  const page = { pageNumber: 1, getViewport: () => viewport, render: () => ({ promise: Promise.resolve() }) }
  const view = { number: 1, ready: true, text: native, page, viewport, layer: { textContentItemsStr: ['1'] } }
  const viewer = {
    pdf: { numPages: 2 }, views: new Map([[1, view]]), currentPage: 1, lastScroll: -1000,
    pdfjs: { TextLayer: class {
      constructor({ textContentSource }) { this.textContentItemsStr = textContentSource.items.map(it => it.str) }
      async render() {}
    } },
  }
  const ocr = visibleOcr(viewer, 'doc', Promise.resolve('book'), true, {
    progress() {}, language: assert.fail, layer() { viewer.suspended = view.text !== native },
  })
  t.after(() => { ocr.enable(false); delete globalThis.window; delete globalThis.document })
  for (let i = 0; i < 2; i++) {
    ocr.enable(true)
    await t.waitFor(() => assert.notEqual(view.text, native))
    assert.deepEqual(view.layer.textContentItemsStr, ['BOOK ', 'PAGE'])
    ocr.enable(false)
    assert.equal(view.text, native)
    assert.deepEqual(view.layer.textContentItemsStr, ['1'])
  }
  assert.deepEqual(calls, ['ocr_recognize', 'ocr_recognize'])
  view.number = page.pageNumber = viewer.currentPage = 2
  viewer.views = new Map([[2, view]])
  ocr.enable(true)
  await started.promise
  view.disposed = true
  viewer.views.clear()
  ocr.enable(false)
  pending.resolve(result)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(view.text, native)
  assert.equal(calls.length, 3)
})

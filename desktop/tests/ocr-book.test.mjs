import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { visibleOcr } from '../src/reader/ocr/visible.ts'
import { disk, forgetOcr, OCR_FORMAT } from '../src/reader/ocr/cache.ts'
import { providePageText, readPageText, sharePageText } from '../src/reader/page-text.mjs'
import { buildReferenceIndex } from '../src/reader/ref-links.ts'
import { scanPdfMatches } from '../src/reader/search.mjs'
import { DocumentService } from '../src/document/pdf-service.mjs'
import { referenceIdentity, deserializeReferences, serializeReferences } from '../src/reader/reference-cache.ts'
import { needsSelectionImage } from '../src/reader/selection-image.ts'

const identity = JSON.stringify([['photo', null], 6, 70, 'hash'])
const viewport = { width: 72, height: 72, convertToPdfPoint: (x, y) => [x, 72 - y] }
const printed = {
  w: 300, h: 300, angle: null,
  lines: [{ text: '量子 BOOK', words: [['量', 10, 30, 25, 25], ['子', 40, 30, 25, 25], ['BOOK', 80, 30, 80, 25]] }],
}

function fixture(t, recognize = () => printed) {
  const reads = [], calls = [], released = [], progress = [], rows = new Map()
  t.mock.method(disk, 'get', async key => structuredClone(rows.get(key.join('/'))))
  t.mock.method(disk, 'put', async (key, value) => rows.set(key.join('/'), structuredClone(value)))
  globalThis.window = { __TAURI_INTERNALS__: {
    invoke(name) {
      if (name === 'ocr_languages') return { languages: ['zh-CN'], maxImageDimension: 300 }
      calls.push(reads.at(-1))
      return recognize(calls.length)
    },
  } }
  globalThis.document = { createElement: () => ({ getContext: () => ({
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  }) }) }
  const pdf = {
    numPages: 6, async getPageLabels() { return null }, async getOutline() { return [] },
    async getPage(number) {
      return {
        pageNumber: number, getViewport: () => viewport,
        async getTextContent() {
          reads.push(number)
          return { items: number === 2 ? [{ str: 'a full native text layer' }] : [], styles: {} }
        },
        render() { return { promise: Promise.resolve() } },
        cleanup() { released.push(number) },
      }
    },
  }
  const viewer = { pdf, currentPage: 4, views: new Map(), lastScroll: -1000, suspended: false }
  function open(temporary = false) {
    const job = visibleOcr(viewer, 'book', Promise.resolve(identity), temporary, {
      progress: done => progress.push(done), layer: assert.fail, language() {},
    })
    t.after(() => job.enable(false))
    job.enable(true)
    return job
  }
  t.after(() => { delete globalThis.window; delete globalThis.document })
  return { viewer, pdf, open, reads, calls, progress, rows, released }
}

test('后台先认当前页和邻页，搜索和独立助手按页取字，整本完成后重开直接使用分页缓存', async t => {
  const { pdf, open, reads, calls, progress, rows, released } = fixture(t)
  const job = open()
  const assistant = { ...pdf }
  sharePageText(assistant, 'book', identity)
  const service = new DocumentService(assistant, {}, () => 4, assert.fail)
  const seed = await service.begin('session-001', 4, false)
  assert.equal(seed.seed.evidence[0].text, '量子BOOK')
  service.close()
  const hits = []
  const search = await scanPdfMatches(pdf, '量子', { onPage(n, matches) { if (matches.length) hits.push(n) } })
  await job.ready
  assert.equal(search.total, 5)
  assert.deepEqual(hits, [1, 3, 4, 5, 6])
  assert.deepEqual(reads.slice(0, 3), [4, 3, 5])
  assert.deepEqual(calls, [4, 4, 3, 3, 5, 5, 1, 1, 6, 6])
  assert.deepEqual(released.sort(), [1, 2, 3, 4, 5, 6])
  assert.equal(progress[0], 0)
  assert(progress.includes(5))
  assert.equal(progress.at(-1), null)
  assert.equal(job.signature, `|ocr:${OCR_FORMAT}:zh-CN`)
  assert.deepEqual(rows.get('book/0').scanned.sort(), hits)
  job.enable(false)
  const resumed = open()
  const page = await assistant.getPage(6)
  await resumed.ready
  assert.equal((await readPageText(page, 'page', assistant)).items[2].str, 'BOOK')
  assert.equal(calls.length, 10)
  const changed = { ...pdf }
  sharePageText(changed, 'book', 'other-file')
  assert.deepEqual((await readPageText(page, 'page', changed)).items, [])
  resumed.enable(false)
  assert.deepEqual((await readPageText(page, 'page', assistant)).items, [])
})

test('滚动和缩放让路，停手重排，隐藏暂停，关闭时不再发下一遍，重开接续', { timeout: 4000 }, async t => {
  const blocked = Promise.withResolvers(), waiting = Promise.withResolvers()
  const { viewer, open, reads, calls, rows } = fixture(t, n => {
    if (n === 1) {
      viewer.lastScroll = performance.now()
      viewer.currentPage = 6
    }
    if (n === 4) { waiting.resolve(); return blocked.promise }
    return printed
  })
  const job = open()
  await t.waitFor(() => assert.equal(calls.length, 1))
  job.interact()
  await delay(60)
  assert.equal(calls.length, 1)
  await waiting.promise
  assert.deepEqual(reads, [4, 6, 5])
  job.enable(false)
  blocked.resolve(printed)
  assert(rows.has('book/6'))
  assert(!rows.has('book/5'))
  assert.equal(rows.get('book/0').scanned, undefined)
  viewer.suspended = true
  const reopened = open()
  await delay(30)
  assert.equal(calls.length, 4)
  viewer.suspended = false
  reopened.schedule()
  await reopened.ready
  assert.equal(reads.filter(n => n === 6).length, 1)
  assert(rows.has('book/5'))
})

test('临时文档识别不写磁盘，没有系统语言时正文直接使用原文', async t => {
  const { pdf, rows, open } = fixture(t)
  const job = open(true)
  await job.ready
  assert.equal(rows.size, 0)
  assert.equal((await scanPdfMatches(pdf, 'BOOK')).total, 5)
  job.enable(false)
  window.__TAURI_INTERNALS__.invoke = () => ({ languages: [] })
  const empty = open()
  const search = scanPdfMatches(pdf, 'native')
  await empty.ready
  assert.equal((await search).total, 1)
  assert.equal(rows.size, 0)
})

test('识别格式、语言或开关变化后旧落点失效，文档身份保留移交 worker 前的字节', async () => {
  const pdf = { fingerprints: ['photo', null], numPages: 6 }
  const data = Uint8Array.of(7, 9)
  const before = await referenceIdentity(pdf, data)
  const later = referenceIdentity(Promise.resolve(pdf), data)
  structuredClone(data, { transfer: [data.buffer] })
  assert.equal(await later, before)
  const version = '6.4|ocr:1:zh-CN'
  const raw = serializeReferences(new Map(), identity, version, false, [{ title: '量子', page: 3, y: 20, depth: 0 }])
  assert.equal(deserializeReferences(raw, identity, version, 6).outline[0].title, '量子')
  for (const other of ['6.4', '6.4|ocr:2:zh-CN', '6.4|ocr:1:en-US']) {
    assert.equal(deserializeReferences(raw, identity, other, 6), null)
  }
})

test('普通词选区只在与扫描层相交时附图，原生公式仍附图', () => {
  const pane = { querySelectorAll: selector => selector === '.textLayer[data-ocr]' ? ['scan'] : [] }
  const native = { intersectsNode: () => false }
  assert(!needsSelectionImage('普通词', pane, native))
  assert(needsSelectionImage('普通词', pane, { intersectsNode: layer => layer === 'scan' }))
  assert(needsSelectionImage('α + β', pane, native))
})

test('纯图片页的书内链接和目录共用识别文字及落点', async t => {
  const pdf = {
    numPages: 2, async getPage(pageNumber) {
      return { pageNumber, view: [0, 0, 600, 800], getTextContent: assert.fail }
    },
  }
  function line(str, y, h = 12) {
    return { str, transform: [h, 0, 0, h, 60, y], width: str.length * h, height: h, fontName: 'ocr', hasEOL: true }
  }
  t.after(providePageText(pdf, 'scan', Promise.resolve('scan'), async n => ({
    styles: { ocr: { fontFamily: 'sans-serif' } },
    items: [line(n === 1 ? '第一章 线性代数' : '第二章 微积分', 650, 20),
      line(n === 1 ? '定理 1.2 设线性映射可逆。' : '由定理 1.2 可知。', 500),
      line('正文第一行。', 400), line('正文第二行。', 384), line('正文第三行。', 368)],
  })))
  const result = await buildReferenceIndex(pdf, [], () => false, () => {})
  assert.equal(result.textless, false)
  assert.equal(result.links.get(2)[0].target.page, 1)
  assert.equal(result.links.get(2)[0].segments[0].item, 1)
  assert.deepEqual(result.outline.map(row => row.page), [1, 2])
})

test('移出文档库按条目删除语言头和全部分页，保留相邻文档', async t => {
  const rows = [['a', 0], ['a', 1], ['a', 5000], ['ab', 0], ['b', 1]]
  globalThis.IDBKeyRange = { bound: (from, to) => ({ from, to }) }
  globalThis.indexedDB = { open() {
    const request = { result: { transaction() {
      const tx = { objectStore: () => ({ delete({ from, to }) {
        for (const [i, [id, n]] of rows.entries().toArray().reverse()) {
          if (id >= from[0] && id <= to[0] && n >= from[1] && n <= to[1]) rows.splice(i, 1)
        }
        queueMicrotask(() => tx.oncomplete())
      } }) }
      return tx
    } } }
    queueMicrotask(() => request.onsuccess())
    return request
  } }
  t.after(() => { delete globalThis.indexedDB; delete globalThis.IDBKeyRange })
  await forgetOcr('a')
  assert.deepEqual(rows, [['ab', 0], ['b', 1]])
})

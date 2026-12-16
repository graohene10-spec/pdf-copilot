import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrowserPdfSettings, EXTENSION_PAGES } from '../src/settings/browserPdf.ts'
import { browserPdfMock } from '../src/sdk/browser.ts'

test('登记草稿只在保存改动时写入，重开读取当前副本的登记', async () => {
  const writes = []
  const api = {
    status: browserPdfMock.status,
    async setEnabled(value) {
      writes.push(value)
      await browserPdfMock.setEnabled(value)
    },
  }
  const first = createBrowserPdfSettings(api)
  await first.load()
  assert.equal(first.enabled, false)
  first.enabled = true
  assert.equal(first.dirty, true)
  assert.equal(await api.status(), false)

  const reopened = createBrowserPdfSettings(api)
  await reopened.load()
  assert.equal(reopened.enabled, false)
  await reopened.save()
  reopened.enabled = true
  await reopened.save()
  assert.equal(reopened.dirty, false)
  await reopened.save()
  assert.deepEqual(writes, [true])
  await first.load()
  assert.equal(first.enabled, true)
  await browserPdfMock.setEnabled(false)
  await first.load()
  assert.equal(first.enabled, false)
  assert.equal(first.dirty, false)
})

test('登记读失败不覆盖未知值，开关写失败恢复原值，重试可保存', async () => {
  let writes = 0
  const api = {
    async status() { throw new Error('read') },
    async setEnabled() { if (++writes === 1) throw new Error('write') },
  }
  const bridge = createBrowserPdfSettings(api)
  await bridge.load()
  assert.equal(bridge.original, null)
  await bridge.save()
  assert.equal(writes, 0)
  api.status = async () => true
  await bridge.load()
  bridge.enabled = false
  await assert.rejects(bridge.save(), { message: '登记失败' })
  assert.equal(bridge.enabled, true)
  assert.equal(bridge.dirty, false)
  bridge.enabled = false
  await bridge.save()
  assert.equal(bridge.original, false)
  assert.equal(writes, 2)
})

test('打开扩展目录不改登记和草稿，完成或失败都解除忙碌状态', async () => {
  const folder = Promise.withResolvers()
  const api = { async status() { return false }, showFolder: () => folder.promise }
  const bridge = createBrowserPdfSettings(api)
  await bridge.load()
  bridge.enabled = true
  assert.equal(bridge.guide, false)
  const opening = bridge.showFolder()
  assert.equal(bridge.guide, true)
  assert.equal(bridge.opening, true)
  folder.reject(new Error('missing'))
  assert.equal(await opening, '打开失败')
  assert.equal(bridge.opening, false)
  api.showFolder = browserPdfMock.showFolder
  assert.equal(await bridge.showFolder(), '')
  assert.equal(bridge.opening, false)
  assert.equal(bridge.enabled, true)
  assert.equal(bridge.original, false)
  assert.equal(bridge.dirty, true)
})

test('扩展页地址写完才提示成功，再次复制失败不保留旧提示', async () => {
  const bridge = createBrowserPdfSettings(browserPdfMock)
  const writes = []
  for (const [name, url] of [['Chrome', 'chrome://extensions'], ['Edge', 'edge://extensions']]) {
    const copy = bridge.copyPage(EXTENSION_PAGES[name], { async writeText(text) { writes.push(text) } })
    assert.equal(bridge.copyStatus, '')
    await copy
    assert.equal(bridge.copyStatus, '已复制 ' + url)
  }
  await bridge.copyPage(EXTENSION_PAGES.Chrome, { async writeText() { throw Error('denied') } })
  assert.equal(bridge.copyStatus, '复制失败')
  assert.deepEqual(writes, ['chrome://extensions', 'edge://extensions'])
  assert.equal(bridge.dirty, false)
})

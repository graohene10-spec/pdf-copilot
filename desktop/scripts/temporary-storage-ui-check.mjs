import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { newSession, passed, startVite, vitePort } from './ui-check/lib.mjs'

const checks = passed()
const { server, origin } = await startVite(vitePort(1497))
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const { page, errors } = await newSession(browser, { allowed: [origin] })
  const url = origin + '/storage.html'
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Storage</title>' }))
  await page.goto(url)
  const legacy = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('phydog-browser-prototype', 1)
      req.onupgradeneeded = () => {
        const settings = req.result.createObjectStore('settings')
        settings.put(true, 'samples-seeded')
        const docs = req.result.createObjectStore('documents', { keyPath: 'doc.id' })
        const doc = { id: 'legacy', name: '旧书.md', path: '旧书.md', kind: 'markdown', tags: ['旧标签'], starred: true,
          size: 3, modifiedAt: 100, addedAt: 200, lastOpenedAt: 300, progress: 0.5, page: 2, pageCount: 4 }
        docs.put({ doc, text: 'old', data: new TextEncoder().encode('old') })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    db.close()
    const { library } = await import('/src/sdk/index.ts')
    const [doc] = await library.list('旧标签')
    return [doc.id, !!doc.temporary, doc.progress, new TextDecoder().decode(await library.read(doc.id))]
  })
  assert.deepEqual(legacy, ['legacy', false, 0.5, 'old'])
  checks.push('旧版 IndexedDB 无临时字段，保留字节、标签和进度')

  const batch = await page.evaluate(async () => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const old = new File(['old'], '旧书.md', { lastModified: 100 })
    const fresh = new File(['隐藏正文'], '临时.md', { lastModified: 200 })
    const docs = await importDroppedDocuments([old, fresh, fresh], 'temporary')
    const { id } = docs[1]
    await library.update(id, { tags: ['标记'], progress: 0.25 })
    const visible = await Promise.all(['', '临时', '标记', '隐藏正文'].map(async q => (await library.list(q)).map(d => d.id)))
    const [temp] = await library.listTemporary()
    const invalid = await importDroppedDocuments([fresh, new File(['bad'], 'bad.pdf')]).then(() => false, () => true)
    const rolledBack = await library.setTemporary([id, 'missing'], false).then(() => false, () => true)
    return { states: docs.map(d => [d.previous, !!d.temporary]), id, visible, temp, invalid, rolledBack,
      retained: (await library.listTemporary()).map(d => d.id) }
  })
  assert.deepEqual(batch.states, [['library', false], ['new', true]])
  assert.deepEqual(batch.visible, [['legacy'], [], [], []])
  assert.ok(batch.invalid && batch.rolledBack && !('previous' in batch.temp))
  assert.deepEqual(batch.retained, [batch.id])
  checks.push('混批去重、搜索过滤、无效批次和切换失败时回滚')

  await page.reload()
  const promoted = await page.evaluate(async id => {
    const { library } = await import('/src/sdk/index.ts')
    const [doc] = await library.setTemporary([id], false)
    const refused = await library.purgeTemporary(id).then(() => false, () => true)
    return { doc, refused, results: (await library.list('隐藏正文')).map(d => d.id), text: new TextDecoder().decode(await library.read(id)) }
  }, batch.id)
  assert.deepEqual(promoted.doc, { ...batch.temp, temporary: false })
  assert.ok(promoted.refused)
  assert.deepEqual(promoted.results, [batch.id])
  assert.equal(promoted.text, '隐藏正文')
  checks.push('重载后转正只改标记，永久文档拒绝临时清理')

  const race = await page.evaluate(async id => {
    const { library } = await import('/src/sdk/index.ts')
    await library.setTemporary([id], true)
    const keys = ['pdf.aiscan.' + id + '.97', 'ink.v1.' + id, 'ink.v1.legacy', 'pdf.aiscan.' + id + '.97x']
    for (const key of keys) await library.setSetting(key, 'saved')
    await Promise.all([library.update(id, { page: 1 }), library.index(id, '并发索引'), library.purgeTemporary(id)])
    const late = await Promise.allSettled([library.update(id, { starred: true }), library.index(id, '迟到'), library.read(id)])
    return { late: late.map(r => r.status), keys: await Promise.all(keys.map(key => library.getSetting(key))),
      ids: [...await library.list(), ...await library.listTemporary()].map(d => d.id) }
  }, batch.id)
  assert.deepEqual(race.late, ['rejected', 'rejected', 'rejected'])
  assert.deepEqual(race.keys, [null, null, 'saved', 'saved'])
  assert.deepEqual(race.ids, ['legacy'])
  checks.push('并发更新和索引不复活已删记录，清掉孤块并保留相邻键')

  const calls = await page.evaluate(async () => {
    const calls = []
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      calls.push([cmd, args])
      return cmd === 'import_documents' ? [{ id: 'one', previous: 'new' }] : []
    } }
    const { library, importExternal, importDroppedDocuments } = await import('/src/sdk/index.ts?native-storage')
    await importDroppedDocuments(['old.md'])
    await importExternal({ path: 'browser-inbox/book/a.pdf', name: '外送.pdf' })
    await library.listTemporary()
    await library.setTemporary(['one'], false)
    await library.purgeTemporary('one')
    return calls
  })
  assert.deepEqual(calls, [
    ['import_documents', { paths: ['old.md'], temporary: false }],
    ['import_documents', { paths: ['browser-inbox/book/a.pdf'], temporary: true, externalName: '外送.pdf' }],
    ['list_temporary_documents', {}],
    ['set_documents_temporary', { ids: ['one'], temporary: false }],
    ['purge_temporary_document', { id: 'one' }],
  ])
  assert.deepEqual(errors, [])
  checks.push('桌面导入默认永久，外送和三个新命令的 IPC 参数正确')
} finally {
  await browser?.close()
  await server.close()
}

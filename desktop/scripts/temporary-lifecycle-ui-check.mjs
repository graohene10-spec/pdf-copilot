import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { newSession, passed, showLibrary, startVite, vitePort } from './ui-check/lib.mjs'

const checks = passed()
const { server, origin } = await startVite(vitePort(1498))
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const { page, errors } = await newSession(browser, { allowed: [origin] })
  const url = origin + '/lifecycle.html'
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Lifecycle</title>' }))
  await page.goto(url)
  const fixture = await page.evaluate(async () => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    await library.setSetting('samples-seeded', 'true')
    const file = name => new File(['# ' + name], name + '.md', { lastModified: 101 })
    const [other] = await importDroppedDocuments([file('邻书')])
    const [empty, old, chat, mark, both] = await importDroppedDocuments(['空文档', '满七天', '有对话', '有书签', '转正'].map(file), 'temporary')
    const now = Date.now()
    await library.update(old.id, { lastOpenedAt: now - 604800000 })
    await library.update(chat.id, { lastOpenedAt: now - 6 * 86400000 })
    const save = (key, value) => library.setSetting(key, JSON.stringify(value))
    const bookmarks = [{ id: 'mark', name: '手动书签', position: { progress: 0.25, line: 1 }, createdAt: now }]
    const talk = { activeId: 'talk', list: [{ id: 'talk', messages: [{ id: 'msg', role: 'user', content: '保留的问题', sources: [] }] }] }
    await save('bookmarks.v1.' + empty.id, [{ ...bookmarks[0], kind: 'return' }])
    await save('ai.conversations.v1.' + empty.id, { list: [{ messages: [] }] })
    await save('ink.v1.' + empty.id, { pages: { 1: [] } })
    for (const doc of [old, chat, both]) await save('ai.conversations.v1.' + doc.id, talk)
    for (const doc of [old, mark, both]) await save('bookmarks.v1.' + doc.id, bookmarks)
    const privateKeys = ['cover.v1.', 'pdf.references.', 'md.references.', 'ink.v1.', 'learn.map.v1.', 'pdf.aiscan.']
    for (const prefix of privateKeys) await save(prefix + old.id, { stale: true })
    await save('pdf.aiscan.' + old.id + '.17', ['孤块'])
    await save('pdf.aiscan.' + other.id + '.17', ['邻书'])
    const pair = value => ({ [old.id]: value, [other.id]: value })
    const ids = [old.id, other.id]
    const note = [{ id: 'note', text: '释义', term: '词', line: 1 }]
    const entries = { oldTalk: { documentId: old.id, items: ['甲'] }, keptTalk: { documentId: other.id, items: ['乙'] } }
    const shared = {
      'markdown.anchor.v1': pair({ line: 1, offset: 3, progress: 0.2 }),
      'library.groups.v1': { groups: [{ id: 'group', name: '分组' }], members: pair('group') },
      'library.order.v1': ids, 'bookmarks.order.v1': ids, 'cover.v1.index': ids,
      'explain.cards.v1': pair(note), 'explain.notes.v1': pair(note),
      'ai.conversations.books.v1': pair({ title: '书', kind: 'markdown', at: now }),
      'ai.conversations.order.v1': { books: ids, talks: pair(['talk']) },
      'ai.memory.v1': { entries }, 'learn.sessions.v1': entries, 'learn.map.books.v1': pair('书'),
    }
    for (const [key, value] of Object.entries(shared)) await save(key, value)
    const local = { 'kaizhi.rightCapture.v1': ids, 'ai.memory.merged': pair(now), 'kaizhi.explain.notes.v1': pair(note) }
    for (const [key, value] of Object.entries(local)) localStorage.setItem(key, JSON.stringify(value))
    sessionStorage.setItem('kaizhi.session.v1', JSON.stringify({ tabs: ids, active: old.id }))
    return { old: old.id, other: other.id, empty: empty.id, chat: chat.id, mark: mark.id, both: both.id, bookmarks, talk,
      privateKeys: [...privateKeys, 'bookmarks.v1.', 'ai.conversations.v1.'], shared: Object.keys(shared), local: Object.keys(local) }
  })

  await page.goto(origin)
  await page.waitForFunction(async () => {
    const { temporaryDocuments } = await import('/src/library/temporary.ts')
    return temporaryDocuments.size === 3
  })
  await showLibrary(page)
  await page.locator('.document-card').first().waitFor()
  assert.deepEqual(await page.locator('.document-card').evaluateAll(cards => cards.map(card => card.dataset.reorderId)), [fixture.other])
  const result = await page.evaluate(async f => {
    const { library } = await import('/src/sdk/index.ts')
    const ids = (await library.listTemporary()).map(doc => doc.id)
    const dedicated = [...f.privateKeys.map(prefix => prefix + f.old), 'pdf.aiscan.' + f.old + '.17',
      ...['bookmarks.v1.', 'ai.conversations.v1.', 'ink.v1.'].map(prefix => prefix + f.empty)]
    return { ids, dedicated: await Promise.all(dedicated.map(key => library.getSetting(key))),
      shared: await Promise.all(f.shared.map(key => library.getSetting(key))), local: f.local.map(key => localStorage.getItem(key)),
      session: JSON.parse(sessionStorage.getItem('kaizhi.session.v1')),
      other: JSON.parse(await library.getSetting('pdf.aiscan.' + f.other + '.17')) }
  }, fixture)
  assert.deepEqual(result.ids.sort(), [fixture.chat, fixture.mark, fixture.both].sort())
  checks.push('空文档和满七天的文档已清理，仅有对话或手动书签的文档保留，普通列表只列邻书')
  assert.ok(result.dedicated.every(value => value === null))
  for (const value of [...result.shared, ...result.local]) {
    assert.ok(!value.includes(fixture.old) && value.includes(fixture.other), value)
  }
  assert.deepEqual(result.other, ['邻书'])
  assert.deepEqual(result.session, { tabs: [fixture.other], active: null })
  checks.push('清除专用键、孤块和共享记录，释义备份不回流，邻书数据仍在')

  const promoted = await page.evaluate(async id => {
    const { library } = await import('/src/sdk/index.ts')
    const { setTemporary, isTemporary } = await import('/src/library/temporary.ts')
    await setTemporary([id], false)
    return { temporary: isTemporary(id), found: (await library.list('转正')).map(doc => doc.id),
      talk: JSON.parse(await library.getSetting('ai.conversations.v1.' + id)), marks: JSON.parse(await library.getSetting('bookmarks.v1.' + id)) }
  }, fixture.both)
  assert.deepEqual(promoted, { temporary: false, found: [fixture.both], talk: fixture.talk, marks: fixture.bookmarks })
  await page.locator('.document-card[data-reorder-id="' + fixture.both + '"]').waitFor()
  await page.locator('.mark-group[data-reorder-id="' + fixture.both + '"]').waitFor()
  checks.push('转正保留原编号、对话和书签，文档卡片和跨书书签同步出现')

  // 仅模拟外送的 IPC，读文档和写进度仍走预览的 IndexedDB。
  const received = await page.evaluate(async () => {
    const { openExternal } = await import('/src/library/imports.ts')
    const { importDroppedDocuments } = await import('/src/sdk/index.ts')
    const calls = []
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      calls.push([cmd, args])
      return importDroppedDocuments([new File(['# 外送正文'], args.externalName)], 'temporary')
    } }
    const doc = await openExternal({ path: 'browser-inbox/book/a.md', name: '外送.md' })
    delete window.__TAURI_INTERNALS__
    return { calls, doc }
  })
  assert.deepEqual(received.calls, [['import_documents', { paths: ['browser-inbox/book/a.md'], temporary: true, externalName: '外送.md' }]])
  assert.ok(received.doc.temporary && !('previous' in received.doc))
  await page.locator('.markdown-paper').filter({ hasText: '外送正文' }).waitFor()
  const tab = page.getByRole('tab', { name: '外送.md', exact: true })
  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '详情与标签…' }).click()
  await page.locator('.document-details h4').filter({ hasText: '外送.md' }).waitFor()
  assert.equal(await page.locator('.document-details .remove-document').count(), 0)
  await page.getByRole('button', { name: '关闭文档详情' }).click()
  await tab.click({ button: 'middle' })
  await tab.waitFor({ state: 'detached' })
  assert.ok(await page.evaluate(async id => {
    const { library } = await import('/src/sdk/index.ts')
    return (await library.listTemporary()).some(doc => doc.id === id && doc.lastOpenedAt > 0)
  }, received.doc.id))
  checks.push('外送临时文档可阅读和查看详情，末签关闭保留文档和打开时间')
  await page.reload()
  await page.waitForFunction(async () => {
    const { temporaryDocuments } = await import('/src/library/temporary.ts')
    return temporaryDocuments.size === 2
  })
  const reopened = await page.evaluate(async id => {
    const { library } = await import('/src/sdk/index.ts')
    return {
      temporary: (await library.listTemporary()).map(doc => doc.id).sort(),
      permanent: (await library.list()).map(doc => doc.id).sort(),
      talk: JSON.parse(await library.getSetting('ai.conversations.v1.' + id)),
      marks: JSON.parse(await library.getSetting('bookmarks.v1.' + id)),
    }
  }, fixture.both)
  assert.deepEqual(reopened, {
    temporary: [fixture.chat, fixture.mark].sort(), permanent: [fixture.other, fixture.both].sort(),
    talk: fixture.talk, marks: fixture.bookmarks,
  })
  checks.push('下次启动清理无标记的外送文档，已转正的文档、对话和书签仍在')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}

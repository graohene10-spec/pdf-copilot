import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { newSession, passed, showLibrary, startVite, vitePort, writePdf } from './ui-check/lib.mjs'

const checks = passed()
const { server, origin } = await startVite(vitePort(1499))
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const { page, errors } = await newSession(browser, { allowed: [origin], width: 2576, height: 1378 })
  const url = origin + '/temporary-group.html'
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Temporary</title>' }))
  await page.goto(url)
  const fixture = await page.evaluate(async bytes => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const { defaultPreferences, saveSettings } = await import('/src/settings/index.ts')
    const prefs = defaultPreferences()
    Object.assign(prefs.appearance, { style: 'constructivist', libraryView: 'list' })
    await saveSettings(prefs)
    await library.setSetting('samples-seeded', 'true')
    const [md, pdf, discard] = await importDroppedDocuments([
      new File(['# 重开正文'], '重开.md'), new File([new Uint8Array(bytes)], '讲义.pdf'), new File(['待删正文'], '待删.md'),
    ], 'temporary')
    const now = Date.now()
    for (const [index, doc] of [pdf, discard, md].entries()) {
      await library.update(doc.id, { lastOpenedAt: now - (index + 1) * 60000 })
      const position = doc.kind === 'pdf' ? { page: 1 } : { progress: 0, line: 1 }
      await library.setSetting('bookmarks.v1.' + doc.id, JSON.stringify([{ id: doc.id, name: '书签', position, createdAt: now }]))
    }
    await library.update(pdf.id, { page: 2, pageCount: 3, progress: 0.5 })
    const data = {
      ['ai.conversations.v1.' + pdf.id]: { list: [{ id: 'talk', messages: [{ role: 'user', content: '问题' }] }] },
      ['ink.v1.' + pdf.id]: { pages: { 1: [{ id: 'stroke' }] } },
      ['pdf.references.' + pdf.id]: { links: [] },
      ['pdf.aiscan.' + pdf.id + '.1']: ['识别'],
    }
    for (const [key, value] of Object.entries(data)) await library.setSetting(key, JSON.stringify(value))
    await library.setSetting('markdown.anchor.v1', JSON.stringify({ [discard.id]: { line: 1 }, [md.id]: { line: 1, progress: 0, offset: 0 } }))
    return { md: md.id, pdf: pdf.id, discard: discard.id, data }
  }, [...writePdf([1, 2, 3].map(n => [{ text: '讲义 ' + n, size: 16, x: 30, y: 600 }]))])

  const shelf = page.locator('.temp-shelf')
  const row = name => shelf.locator('.temp-row').filter({ hasText: name })
  const names = () => shelf.locator('.temp-open').allTextContents()
  const tab = name => page.getByRole('tab', { name, exact: true })
  const menu = name => page.getByRole('menuitem', { name, exact: true })
  const nav = text => page.locator('.workspace-nav button', { hasText: text }).click()
  const card = id => page.locator(`.document-card[data-reorder-id="${id}"]`)
  const libraryView = async () => {
    await page.waitForFunction(async () => !!(await import('/src/library/temporary.ts')).workspace)
    await showLibrary(page)
  }
  await page.goto(origin)
  await libraryView()
  const heading = shelf.getByRole('button', { name: '展开 临时' })
  await heading.waitFor()
  assert.equal(await heading.getAttribute('aria-expanded'), 'false')
  assert.equal(await heading.locator('.group-count').textContent(), '3 份')
  assert.equal(await shelf.locator('.system .group-mark').count(), 1)
  assert.equal(await page.locator('.library-empty, .document-collection, .temp-row').count(), 0)
  await heading.press('Space')
  await row('讲义.pdf').waitFor()
  assert.deepEqual(await names(), ['讲义.pdf', '待删.md', '重开.md'])
  assert.equal(await shelf.locator('[data-reorder-id]').count(), 0)
  const shelfOnly = await shelf.boundingBox()
  checks.push('仅有临时文档时默认折叠，无空态，按最近打开排序')

  await page.evaluate(async () => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const [doc] = await importDroppedDocuments([new File(['# 邻书'], '邻书.md')])
    await library.setSetting('library.groups.v1', JSON.stringify({ groups: [{ id: 'user', name: '临时' }], members: { [doc.id]: 'user' } }))
  })
  await page.reload()
  await libraryView()
  await page.locator('.document-collection + .temp-shelf .temp-list').waitFor()
  await page.locator('.document-collection .group-toggle').click()
  assert.equal((await names()).length, 3)
  await page.locator('.document-collection .group-toggle').click()
  for (const width of [2576, 1000]) {
    await page.setViewportSize({ width, height: 1378 })
    for (const [view, mode] of [['列表视图', 'list'], ['卡片视图', 'grid']]) {
      await page.locator('.view-switch').getByRole('button', { name: view }).click()
      const collection = page.locator('.document-collection.' + mode)
      await collection.waitFor()
      assert.equal(await page.locator('.document-collection + .temp-shelf .temp-row').count(), 3)
      const docs = await collection.boundingBox()
      const parts = [await shelf.locator('.group-heading').boundingBox(), await shelf.locator('.temp-list').boundingBox()]
      if (width === 2576 && mode === 'list') parts.push(shelfOnly)
      for (const part of parts) {
        assert(Math.abs(part.x - docs.x) <= 1 && Math.abs(part.x + part.width - docs.x - docs.width) <= 1,
          `${width}px ${view} 临时组左右边缘与文档区不齐`)
      }
    }
  }
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.keyboard.press('Control+a')
  assert.equal(await page.locator('.batch-count b').textContent(), '1')
  await page.getByRole('button', { name: '取消选择', exact: true }).click()
  for (const category of ['最近阅读', '我的收藏', '学习进度']) {
    await nav(category)
    assert.equal(await shelf.count(), 0)
  }
  await page.locator('.group-nav [data-group-id="user"]').click()
  assert.equal(await shelf.count(), 0)
  await nav('全部文档')
  await page.getByRole('textbox', { name: '搜索文档' }).fill('重开')
  await page.locator('.library-empty').waitFor()
  assert.equal(await shelf.count(), 0)
  await page.getByRole('button', { name: '清除搜索' }).click()
  await page.locator('.document-card').first().waitFor()
  checks.push('重载、切视图和同名分组折叠不改变临时组，筛选和搜索隐藏，全选只含普通文档')

  const original = tab('重开.md'), copy = tab('重开.md（2）')
  const mdPath = await row('重开.md').locator('svg path').first().getAttribute('d')
  assert.match(mdPath, /^M3 9V5h5 /)
  const openCopies = async () => {
    await row('重开.md').locator('.temp-open').click()
    await page.locator('.markdown-paper').filter({ hasText: '重开正文' }).first().waitFor()
    assert.equal(await original.getAttribute('data-tip'), '重开.md · 临时')
    assert.equal(await original.getAttribute('aria-description'), '临时')
    assert.equal(await original.locator('svg path').getAttribute('d'), mdPath)
    await original.click({ button: 'right' })
    await menu('在右侧再开一份').click()
    await copy.waitFor()
    await page.locator('.reader-pane .markdown-paper').nth(1).waitFor()
    assert.match(await copy.getAttribute('aria-description'), /^临时，并排组/)
  }
  await openCopies()
  await original.click({ button: 'middle' })
  await original.waitFor({ state: 'detached' })
  await page.locator('.tab-library').click()
  await shelf.waitFor()
  assert.deepEqual(await names(), ['讲义.pdf', '待删.md'])
  await copy.click({ button: 'middle' })
  await page.locator('.file-tab').first().waitFor({ state: 'detached' })
  await row('重开.md').waitFor()
  assert.deepEqual(await names(), ['重开.md', '讲义.pdf', '待删.md'])
  checks.push('临时标签使用断框图标，副签仍开时不归组，末签关闭后按新打开时间归组')

  await openCopies()
  await copy.click({ button: 'right' })
  await menu('加入文档库').waitFor()
  assert.equal(await page.getByRole('menuitem').first().innerText(), '加入文档库')
  assert.equal(await page.locator('.context-menu button:first-of-type + hr').count(), 1)
  await menu('加入文档库').click()
  await page.locator('.file-tab [role="tab"][data-tip="重开.md"]').waitFor()
  for (const current of [original, copy]) {
    assert.doesNotMatch(await current.getAttribute('aria-description'), /临时/)
    assert.match(await current.locator('svg.permanent path').getAttribute('d'), /^M3 5h18v14H3z/)
  }
  await original.click({ button: 'right' })
  await menu('关闭标签').waitFor()
  assert.equal(await menu('加入文档库').count(), 0)
  await page.keyboard.press('Escape')
  await page.locator('.tab-library').click()
  await card(fixture.md).waitFor()
  assert.equal(await row('重开.md').count(), 0)
  checks.push('副签菜单首项加入文档库，原签与副签同步，永久标签菜单无此项')

  const pdf = row('讲义.pdf')
  assert.equal(await pdf.locator('svg path').first().getAttribute('d'), await shelf.locator('.group-mark path').getAttribute('d'))
  const add = pdf.getByRole('button', { name: '加入文档库' })
  assert.equal(await add.getAttribute('data-tip'), '加入文档库')
  await add.click()
  await card(fixture.pdf).waitFor()
  await pdf.waitFor({ state: 'detached' })
  const del = row('待删.md').getByRole('button', { name: '删除' })
  assert.equal(await del.getAttribute('data-tip'), '删除')
  await del.click()
  await shelf.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.confirm-dialog').count(), 0)
  await page.reload()
  await libraryView()
  await card(fixture.pdf).waitFor()
  assert.equal(await shelf.count(), 0)
  const stored = await page.evaluate(async f => {
    const { library } = await import('/src/sdk/index.ts')
    const docs = await library.list()
    const pdf = docs.find(doc => doc.id === f.pdf)
    const data = {}
    for (const key of Object.keys(f.data)) data[key] = JSON.parse(await library.getSetting(key))
    return { names: docs.map(doc => doc.name).sort(), temporary: await library.listTemporary(),
      marks: await Promise.all([f.md, f.pdf, f.discard].map(async id => JSON.parse(await library.getSetting('bookmarks.v1.' + id))?.[0].id ?? null)),
      anchors: JSON.parse(await library.getSetting('markdown.anchor.v1')), position: [pdf.page, pdf.pageCount, pdf.progress], data }
  }, fixture)
  assert.deepEqual(stored.names, ['重开.md', '讲义.pdf', '邻书.md'].sort())
  assert.deepEqual(stored.temporary, [])
  assert.deepEqual(stored.marks, [fixture.md, fixture.pdf, null])
  assert.ok(!(fixture.discard in stored.anchors))
  assert.deepEqual(stored.position, [2, 3, 0.5])
  assert.deepEqual(stored.data, fixture.data)
  checks.push('组内直接加入或删除，空组消失，重载后编号、书签、对话、墨迹、进度和识别数据仍在')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}

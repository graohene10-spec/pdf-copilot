import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { newSession, passed, showLibrary, startVite, vitePort } from './ui-check/lib.mjs'

const checks = passed()
const { server, origin } = await startVite(vitePort(1502))
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const { page, errors } = await newSession(browser, { allowed: [origin] })
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  const button = name => dialog.getByRole('button', { name, exact: true })
  const mode = dialog.getByLabel('导入方式', { exact: true })
  const tab = name => page.getByRole('tab', { name, exact: true })
  const notice = page.locator('.import-notice:not(.toast-leave-active)')
  const action = notice.locator('.toast-action')
  const done = () => page.locator('.import-button:not(:disabled)').waitFor({ state: 'attached' })
  async function reading() {
    await page.getByRole('button', { name: '打开设置' }).click()
    await button('阅读').click()
    await mode.waitFor()
  }
  async function save() {
    await button('保存').click()
    await dialog.waitFor({ state: 'detached' })
  }
  async function pick(...names) {
    const chooser = page.waitForEvent('filechooser')
    await page.locator('.import-button').click()
    await (await chooser).setFiles(names.map(name => ({ name, mimeType: 'text/markdown', buffer: Buffer.from('# ' + name) })))
    await done()
  }
  async function drop(...names) {
    await page.evaluate(names => {
      const dataTransfer = new DataTransfer()
      for (const name of names) dataTransfer.items.add(new File(['# ' + name], name, { lastModified: 123 }))
      for (const event of ['dragenter', 'dragover', 'drop']) {
        document.querySelector('.app-shell').dispatchEvent(new DragEvent(event, { dataTransfer, bubbles: true, cancelable: true }))
      }
    }, names)
    await done()
  }
  async function expectNotice(label, control) {
    await notice.locator(':scope > span').filter({ hasText: label }).waitFor()
    assert.equal(await notice.count(), 1)
    assert.equal(await notice.getAttribute('role'), 'status')
    assert.equal(await notice.locator(':scope > span').textContent(), label)
    assert.deepEqual(await notice.locator('button').allTextContents(), control ? [control] : [])
    assert.equal(await notice.evaluate(el => el.contains(document.activeElement)), false)
  }
  const stored = () => page.evaluate(async () => {
    const { library } = await import('/src/sdk/index.ts')
    const index = docs => Object.fromEntries(docs.map(doc => [doc.name, doc.id]))
    return { library: index(await library.list()), temporary: index(await library.listTemporary()) }
  })
  async function switchMode() {
    await action.click()
    await page.locator('.import-notice').waitFor({ state: 'detached' })
  }

  await page.clock.install()
  await page.goto(origin)
  await showLibrary(page)
  await page.locator('.document-card').first().waitFor()
  assert.equal(await notice.count(), 0)
  await reading()
  assert.equal(await mode.inputValue(), 'library')
  assert.deepEqual(await mode.locator('option').allTextContents(), ['加入文档库', '临时打开'])
  await mode.selectOption('temporary')
  await button('取消').click()
  await button('放弃').click()
  await dialog.waitFor({ state: 'detached' })
  await pick()
  assert.equal(await notice.count(), 0)
  await pick('选取.md')
  await expectNotice('已加入文档库', '临时打开')
  await page.locator('.markdown-paper').filter({ hasText: '选取.md' }).waitFor()
  const picked = (await stored()).library['选取.md']
  assert.ok(picked)
  await page.keyboard.press('Escape')
  await switchMode()
  assert.equal((await stored()).temporary['选取.md'], picked)
  assert.equal(await tab('选取.md').getAttribute('aria-description'), '临时')
  checks.push('默认加入文档库，取消设置和取消选取均无副作用，提示不抢焦点、不占 Esc，切到临时沿用原 ID')

  await drop('常驻.md')
  await expectNotice('已加入文档库', '临时打开')
  const permanent = (await stored()).library['常驻.md']
  await drop('常驻.md', '常驻.md')
  await notice.locator('.toast-action').waitFor({ state: 'detached' })
  await expectNotice('已加入文档库')
  assert.equal((await stored()).library['常驻.md'], permanent)
  await drop('无效.pdf')
  await page.locator('.toast-message:not(.import-notice)').filter({ hasText: '导入失败' }).waitFor()
  await expectNotice('已加入文档库')
  assert.equal((await stored()).library['无效.pdf'], undefined)
  checks.push('已有永久文档重复拖入不显示切换动作，导入失败的普通提示与导入条并存')

  await reading()
  await mode.selectOption('temporary')
  await save()
  await page.reload()
  await showLibrary(page)
  await page.locator('.document-card').first().waitFor()
  await pick('暂阅.md')
  await expectNotice('临时打开', '加入文档库')
  assert.ok((await stored()).temporary['暂阅.md'])
  await drop('甲.md', '常驻.md', '乙.md', '甲.md')
  await expectNotice('临时打开 · 3 份', '加入文档库')
  const mixed = await stored()
  assert.equal(await tab('甲.md').getAttribute('aria-selected'), 'true')
  assert.equal(await tab('甲.md').count(), 1)
  assert.equal(mixed.library['常驻.md'], permanent)
  assert.ok(mixed.temporary['甲.md'] && mixed.temporary['乙.md'])
  await tab('乙.md').click({ button: 'middle' })
  await tab('暂阅.md').click()
  await switchMode()
  const after = await stored()
  assert.equal(after.library['甲.md'], mixed.temporary['甲.md'])
  assert.equal(after.library['常驻.md'], permanent)
  assert.equal(after.temporary['乙.md'], mixed.temporary['乙.md'])
  assert.equal(after.temporary['暂阅.md'], mixed.temporary['暂阅.md'])
  checks.push('保存后选取和拖入都按临时打开，混批去重只出一条，首签激活，切换不涉及已关签、旧批和常驻文档')

  await drop('乙.md')
  await expectNotice('临时打开', '加入文档库')
  await tab('乙.md').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '加入文档库' }).click()
  await action.waitFor({ state: 'detached' })
  assert.equal((await stored()).library['乙.md'], mixed.temporary['乙.md'])
  await reading()
  assert.equal(await mode.inputValue(), 'temporary')
  await button('恢复默认').click()
  assert.equal(await mode.inputValue(), 'library')
  await save()
  checks.push('菜单转正使提示动作失效，阅读页恢复默认后导入方式为加入文档库')

  const received = await page.evaluate(async () => {
    const { openExternal } = await import('/src/library/imports.ts')
    const { importDroppedDocuments } = await import('/src/sdk/index.ts')
    const calls = []
    window.__TAURI_INTERNALS__ = { invoke: (command, args) => {
      calls.push([command, args])
      return importDroppedDocuments([new File(['# 外送正文'], args.externalName)], 'temporary')
    } }
    const doc = await openExternal({ path: 'browser-inbox/item/book.md', name: '外送.md' })
    delete window.__TAURI_INTERNALS__
    return { doc, calls }
  })
  assert.deepEqual(received.calls, [['import_documents', { paths: ['browser-inbox/item/book.md'], temporary: true, externalName: '外送.md' }]])
  assert.equal(received.doc.temporary, true)
  await expectNotice('临时打开', '加入文档库')
  await page.locator('.markdown-paper').filter({ hasText: '外送正文' }).waitFor()
  await switchMode()
  assert.equal((await stored()).library['外送.md'], received.doc.id)
  checks.push('模拟外送命令始终临时打开，提示可直接加入文档库')

  await page.mouse.move(2, 2)
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 60000)))
  await drop('计时.md')
  await expectNotice('已加入文档库', '临时打开')
  await page.clock.runFor(500)
  const box = await notice.boundingBox()
  assert.equal(await notice.evaluate(el => el.offsetHeight), 44)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const line = () => notice.evaluate(el => {
    const style = getComputedStyle(el, '::after')
    return [style.animationDuration, style.animationPlayState]
  })
  assert.deepEqual(await line(), ['8s', 'paused'])
  await page.clock.fastForward(9000)
  await action.focus()
  await page.mouse.move(2, 2)
  await page.clock.fastForward(9000)
  assert.deepEqual(await line(), ['8s', 'paused'])
  await action.blur()
  assert.deepEqual(await line(), ['8s', 'running'])
  await page.clock.fastForward(7499)
  assert.equal(await notice.count(), 1)
  await page.clock.fastForward(1)
  assert.equal(await notice.count(), 0)
  await page.clock.runFor(500)
  assert.equal(await page.locator('.import-notice').count(), 0)
  assert.ok((await stored()).library['计时.md'])
  checks.push('悬停与焦点重叠时倒计时暂停，累计 7999 ms 仍在，8000 ms 开始淡出，文档状态不变')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}

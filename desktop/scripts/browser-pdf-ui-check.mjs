import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { modelPort, newSession, passed, showLibrary, startModel, useLocalModel, viteOptions, vitePort } from './ui-check/lib.mjs'
import { readerActions, until } from './ui-check/reader-actions.mjs'

const checks = passed()
const port = vitePort(1499)
const origin = `http://127.0.0.1:${port}`
let deferMount = true
const server = await createServer(viteOptions('browser-pdf', {
  plugins: [{
    name: 'defer-browser-pdf-mount',
    transformIndexHtml(html) {
      return deferMount ? html.replace('<script type="module" src="/src/main.ts"></script>', '') : html
    },
  }],
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null },
}))
const model = await startModel(modelPort(1500))
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const { page, errors, blocked } = await newSession(browser, { allowed: [origin, model.origin] })
  const dialogs = []
  page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss() })
  const tab = name => page.getByRole('tab', { name, exact: true })
  const notice = page.locator('.import-notice')
  const promote = notice.getByRole('button', { name: '加入文档库' })
  const ready = () => page.locator('.reader-pane:visible #page-surface.page-ready').first().waitFor()
  const receipt = async (id, ok) => {
    await page.waitForFunction(id => window.inbox.results.some(result => result.id === id), id)
    assert.deepEqual(await page.evaluate(id => window.inbox.results.filter(result => result.id === id), id), [{ id, ok }])
  }
  const enqueue = (name, bytes) => page.evaluate(([name, bytes]) => window.inbox.enqueue(name, bytes), [name, bytes])

  await page.goto(origin)
  deferMount = false
  assert.equal(await page.locator('#app > *').count(), 0)
  const cold = await page.evaluate(async () => {
    const { browserPdfMock, browserLibrary } = await import('/src/sdk/browser.ts')
    window.inbox = browserPdfMock
    window.library = browserLibrary
    const finish = browserPdfMock.finish
    window.readyAtFinish = []
    browserPdfMock.finish = function (id, ok) {
      if (ok) {
        const reader = document.querySelector('#app')._vnode.component.exposed.reader.value
        window.readyAtFinish.push([id, document.querySelector('.file-tab.selected')?.dataset.id, reader?.getPdf()?.numPages])
      }
      return finish.call(this, id, ok)
    }
    window.notices = []
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.classList?.contains('toast-message')) window.notices.push(node.textContent.trim())
      }
    }).observe(document.querySelector('#app'), { childList: true, subtree: true })
    const id = await browserPdfMock.enqueue('启动收件.pdf')
    await import('/src/main.ts')
    return id
  })
  await receipt(cold, true)
  await promote.hover()
  await ready()
  assert.equal(await tab('启动收件.pdf').getAttribute('aria-selected'), 'true')
  const first = await page.evaluate(async () => {
    const [doc] = await window.library.listTemporary()
    return { doc, found: await window.library.list(doc.name), notices: window.notices,
      pages: document.querySelector('#app')._vnode.component.exposed.reader.value.getPdf().numPages }
  })
  assert.ok(first.pages > 0 && first.doc.temporary)
  assert.deepEqual(await page.evaluate(() => window.readyAtFinish), [[cold, first.doc.id, first.pages]])
  assert.equal(first.doc.path, `browser-inbox/${cold}/body.pdf`)
  assert.deepEqual(first.found, [])
  const session = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('kaizhi.session.v1')))
  assert.ok(!((await session())?.tabs || []).includes(first.doc.id))
  assert.deepEqual(first.notices, ['临时打开加入文档库'])
  checks.push('挂载前收件，阅读器就绪后仅一次提示和成功回执，普通库不可见')

  await page.evaluate(() => {
    const save = window.library.setTemporary
    window.library.setTemporary = async () => {
      window.library.setTemporary = save
      window.failedOnce = true
      throw new Error('write')
    }
  })
  await promote.click()
  await page.waitForFunction(() => window.failedOnce)
  assert.equal(await page.evaluate(async () => (await window.library.listTemporary())[0].id), first.doc.id)
  await promote.click()
  await notice.waitFor({ state: 'detached' })
  const saved = await page.evaluate(async () => (await window.library.list('启动收件.pdf'))[0])
  assert.equal(saved.id, first.doc.id)
  assert.equal(saved.path, first.doc.path)
  assert.equal(saved.temporary, false)
  assert.equal((await session()).active, saved.id)
  checks.push('转正失败可重试，保留原文件和编号')

  const { column, prompt, settled, newConversation } = readerActions(() => page)
  await useLocalModel(page, model.origin, { provider: 'custom', key: '' })
  model.state.mode = 'slow'
  await page.locator('.ai-toggle').click()
  await prompt().waitFor()
  await settled()
  await newConversation()
  await prompt().click()
  await prompt().fill('那特征值是负数时呢？')
  await prompt().press('Enter')
  await until(async () => {
    assert.deepEqual(await column().locator('.ai-error').allTextContents(), [])
    assert.deepEqual(errors, [])
    assert.deepEqual(blocked, [])
    return model.state.live.size === 1
  }, '本地模型开始回答')
  const answer = column().locator('.ai-message.assistant').last()
  const body = answer.locator('.answer-body')
  await body.waitFor()
  await until(async () => (await body.textContent()).length > 12, '显示流式回答')
  const messageId = await answer.getAttribute('data-id')
  assert.ok(messageId)
  const prefix = (await body.textContent()).trim().slice(0, 12)
  const warm = await enqueue('运行收件.pdf')
  await receipt(warm, true)
  await promote.waitFor()
  await ready()
  assert.equal(await tab('运行收件.pdf').getAttribute('aria-selected'), 'true')
  assert.equal(await page.evaluate(async () => (await window.library.list('运行收件.pdf')).length), 0)
  assert.equal(model.state.live.size, 1)
  assert.equal(model.state.aborted, 0)
  await tab('运行收件.pdf').click({ button: 'middle' })
  await notice.waitFor({ state: 'detached' })
  await body.waitFor()
  assert.equal(await answer.getAttribute('data-id'), messageId)
  const length = (await body.textContent()).length
  await until(async () => (await body.textContent()).length > length, '原回答继续生成')
  model.finishAll()
  await answer.locator('.answer-meta').waitFor()
  assert.equal(await answer.locator('.meta-flag').count(), 0)
  assert.ok((await body.textContent()).trim().startsWith(prefix))
  assert.equal(model.state.aborted, 0)
  const temporary = await page.evaluate(async () => (await window.library.listTemporary())[0])
  assert.equal(temporary.name, '运行收件.pdf')
  assert.deepEqual(await page.evaluate(() => window.readyAtFinish[1]), [warm, temporary.id, first.pages])
  checks.push('挂载后收件，原文档回答不中断，关闭临时标签回到原文档')

  const key = '00'.repeat(32)
  const locked = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj
3 0 obj << /Filter /Standard /V 1 /R 2 /O <${key}> /U <${key}> /P -4 >> endobj
trailer << /Root 1 0 R /Encrypt 3 0 R /Size 4 /ID [<0123><0123>] >>
%%EOF`
  for (const [name, bytes] of [['坏件.pdf', '%PDF-bad'], ['加密.pdf', locked]]) {
    await receipt(await enqueue(name, bytes), false)
    await tab(name).waitFor({ state: 'detached' })
    await ready()
    assert.equal(await tab('启动收件.pdf').getAttribute('aria-selected'), 'true')
  }
  assert.deepEqual(dialogs, [])
  assert.equal(await page.locator('.error-state, [role=dialog]').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.notices), ['临时打开加入文档库', '临时打开加入文档库'])
  assert.equal(await page.evaluate(() => window.inbox.results.length), 4)
  checks.push('坏件和加密件静默失败，原标签仍可阅读，无重复提示')

  await page.reload()
  await page.waitForFunction(async () => {
    const { library } = await import('/src/sdk/index.ts')
    return (await library.listTemporary()).length === 0
  })
  await showLibrary(page)
  await page.getByRole('button', { name: '打开 启动收件.pdf', exact: true }).click()
  await ready()
  const reopened = await page.evaluate(async () => {
    const { library } = await import('/src/sdk/index.ts')
    const [doc] = await library.list('启动收件.pdf')
    return { id: doc.id, path: doc.path, size: (await library.read(doc.id)).length, temporary: await library.listTemporary() }
  })
  assert.deepEqual(reopened, { id: saved.id, path: saved.path, size: saved.size, temporary: [] })
  assert.equal(await notice.count(), 0)
  assert.deepEqual(errors, [])
  assert.deepEqual(blocked, [])
  checks.push('重启清理无标记临时文档，转正副本可从文档库重开')
} finally {
  await browser?.close()
  await model.close()
  await server.close()
}

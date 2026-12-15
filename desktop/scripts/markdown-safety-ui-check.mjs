import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { newSession, outDir, passed, viteOptions, vitePort } from './ui-check/lib.mjs'

const checks = passed(outDir('../.astra/markdown-safety'))
const port = vitePort(1496), origin = `http://127.0.0.1:${port}`
const cacheDir = resolve('../.astra/vite-markdown-safety')
const server = await createServer(viteOptions('markdown-safety', {
  cacheDir,
  server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false, fs: { allow: [cacheDir] } },
  optimizeDeps: { entries: ['index.html'] },
}))
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const { page, errors } = await newSession(browser, { allowed: [origin] })
  await page.route(/^https?:\/\/example\.invalid\/(answer|empty|draft|html|node)$/, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12"/></svg>',
  }))
  await page.goto(origin)
  const name = '排版检查.md'
  const source = '# 排版检查\n\n<form id="raw-marker">原文</form>\n\n![本地图片](local.png)'
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '加入文档', exact: true }).click()
  await (await chooser).setFiles({ name, mimeType: 'text/markdown', buffer: Buffer.from(source) })
  const paper = page.locator('.markdown-reader .markdown-paper')
  await paper.locator('h1').waitFor()
  await page.getByRole('button', { name: '查看源码', exact: true }).click()
  await paper.locator('pre').waitFor()
  const during = await paper.evaluate(async element => {
    const { library } = await import('/src/sdk/index.ts')
    const read = library.readAsset, gate = Promise.withResolvers()
    let waiting = false
    library.readAsset = async (...args) => { waiting = true; await gate.promise; return read(...args) }
    document.querySelector('.markdown-reader [aria-label="阅读视图"]').click()
    await new Promise(requestAnimationFrame)
    const snapshot = { waiting, text: element.querySelector('pre')?.textContent, form: !!element.querySelector('#raw-marker') }
    library.readAsset = read
    gate.resolve()
    return snapshot
  })
  assert.deepEqual(during, { waiting: true, text: source, form: false })
  await paper.locator('h1').waitFor()
  assert.equal(await paper.locator('#raw-marker').count(), 0)
  checks.push('源码切回排版，等待读图时原文仍是纯文本，排版后没有表单')

  await page.getByRole('button', { name: '阅读助手', exact: true }).click()
  await page.locator('.ai-pane').waitFor()
  const diagramSource = 'flowchart TD\nA@{ img: "https://example.invalid/node", label: "图" }'
  await page.evaluate(async ({ name, diagramSource }) => {
    const { library } = await import('/src/sdk/index.ts')
    const { chatState, loadConversations } = await import('/src/ai/workspace.ts')
    const { emptySummaryOptions } = await import('/src/ai/summary.ts')
    const { id } = (await library.list()).find(doc => doc.name === name)
    await loadConversations(id)
    const state = chatState(id)
    state.summary = { options: emptySummaryOptions(), started: true }
    const fence = '```mermaid\n' + diagramSource + '\n```'
    const content = [
      '![图 <img src=x> & 说明](https://example.invalid/answer)![](//example.invalid/empty)',
      fence,
      '<summary-doc>',
      '![草稿图](http://example.invalid/draft) <img src="//example.invalid/html" alt="插图">',
      fence,
      '[甲](https://example.invalid/one) <a href="https://example.invalid/two" target="_self">乙</a>',
      '</summary-doc>',
    ].join('\n\n')
    state.messages = [{ id: 'answer', role: 'assistant', content, sources: [], finishedAt: Date.now() }]
  }, { name, diagramSource })
  const renderedImages = root => root.locator('img').evaluateAll(nodes => Promise.all(nodes.map(async img => {
    await img.decode()
    return [img.getAttribute('src'), img.alt]
  })))
  const answer = page.locator('.ai-pane .answer-body')
  await answer.locator('.draft-chip').waitFor()
  assert.deepEqual(await renderedImages(answer), [
    ['https://example.invalid/answer', '图 <img src=x> & 说明'], ['//example.invalid/empty', ''],
  ])
  checks.push('回答显示远程图片，图片说明保留为纯文本')

  const diagram = answer.locator('.answer-diagram.rendered')
  await diagram.waitFor()
  const images = await diagram.evaluate(async figure => {
    const { renderDiagrams } = await import('/src/ai/render.ts')
    const inspect = () => [...figure.querySelectorAll('svg image')].map(image => image.getAttribute('href'))
    const first = inspect()
    figure.replaceChildren()
    delete figure.dataset.rendered
    const style = document.documentElement.dataset.style
    await renderDiagrams(figure.parentElement, document.documentElement.dataset.theme === 'dark', style === 'crystal' ? 'glass' : style)
    return [first, inspect()]
  })
  for (const list of images) assert.deepEqual(list, ['https://example.invalid/node'])
  assert.match(await diagram.textContent(), /图/)
  checks.push('Mermaid 首次绘制和重绘均保留远程图片和文字')

  await answer.locator('.draft-chip').click()
  const draft = page.locator('.draft-paper')
  await draft.waitFor()
  assert.deepEqual(await renderedImages(draft), [
    ['http://example.invalid/draft', '草稿图'], ['//example.invalid/html', '插图'],
  ])
  assert.equal((await draft.locator('pre code.language-mermaid').textContent()).trim(), diagramSource)
  checks.push('草稿显示 Markdown 和 HTML 远程图片，图示保留代码')
  const links = await draft.locator('a').evaluateAll(nodes => nodes.map(a => [a.href, a.target, a.rel]))
  assert.deepEqual(links, ['one', 'two'].map(path => [`https://example.invalid/${path}`, '_blank', 'noopener noreferrer']))
  checks.push('草稿两种链接均与阅读器外链使用相同的打开方式')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}

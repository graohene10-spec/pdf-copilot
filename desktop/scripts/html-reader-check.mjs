// node scripts/html-reader-check.mjs [生产构建目录]。不传参数时额外验证本地 CSS / 图片的读取接口。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { preview } from 'vite'
import { launch, newPage, startVite } from './constructivist/lib.mjs'
const outDir = process.argv[2]
const csp = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security.csp
const port = 1598, origin = 'http://127.0.0.1:' + port
const server = outDir ? await preview({ build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true, headers: { 'Content-Security-Policy': csp } } }) : (await startVite(port)).server
const browser = await launch()
const { page, blocked, errors } = await newPage(browser, { origin, reducedMotion: 'reduce' })
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const source = '<!doctype html><html><head><title>文献</title><meta http-equiv="refresh" content="0;url=https://test.invalid/refresh">' +
  '<style>body .intro{color:rgb(13,42,87)}.intro{background-image:url(https://test.invalid/bg)}</style>' +
  '<link rel="stylesheet" href="styles/main.css"><link rel="preload" as="image" href="https://test.invalid/preload"></head>' +
  '<body onload="window.bad=1"><script>window.bad=2;fetch("https://test.invalid/script")</script>' +
  '<form><input value="secret"></form><iframe src="https://test.invalid/frame"></iframe><article>' +
  '<h1>本地资料</h1><p class="intro" onclick="window.bad=3">目录正文 <a href="#%E7%BB%88%E7%AB%A0">前往终章</a></p>' +
  '<img alt="内嵌" src="data:image/png;base64,' + pixel + '"><img alt="本地" src="pics/a.png">' +
  '<img alt="远程" src="https://test.invalid/bad" srcset="https://test.invalid/x 2x" onerror="alert(1)">' +
  '<a href="javascript:alert(1)">跳转</a><a href="file:///bad.html">本地文件</a><p hidden>隐藏内容</p>' +
  '<table><tr><td colspan="2">表格内容</td></tr></table><pre><code># 代码标题\n  return 42</code></pre>' +
  Array.from({length:110}, (_,i) => '<div>文档段落' + i + ' 这是一段正文</div>').join('') +
  '<h2 id="终章">最后一章</h2><p>搜索特征短语</p>' + '<p>后续文字</p>'.repeat(22) + '</article></body></html>'
async function add(name) {
  const waiting = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '加入文档', exact: true }).click()
  const chooser = await waiting
  assert.match(await chooser.element().getAttribute('accept'), /\.html,\.htm/)
  await chooser.setFiles({ name, mimeType: 'text/html', buffer: Buffer.from(source) })
}
const paper = page.locator('.markdown-paper')
const choice = page.locator('.html-choice')
const original = page.frameLocator('.html-original iframe')
try {
  await page.addInitScript(() => window === window.top && localStorage.setItem('tour.v2', JSON.stringify({seen:{},hidden:true})))
  await page.goto(origin)
  async function showLibrary() {
    const toggle = page.locator('.breadcrumb-toggle')
    await toggle.waitFor()
    if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click()
  }
  await showLibrary()
  await page.locator('.document-card').first().waitFor()
  page.setDefaultTimeout(8500)
  if (!outDir) await page.evaluate(async pixel => {
    const { library } = await import('/src/sdk/index.ts')
    window.assetPaths = []
    library.readAsset = async (_,path) => {
      window.assetPaths.push(path)
      if (path === 'styles/main.css') return { mime: 'text/css', data: new TextEncoder().encode('h1 { color: rgb(2, 3, 4); background: url(../pics/a.png) }') }
      if (path === 'pics/a.png') return { mime: 'image/png', data: Uint8Array.from(atob(pixel), ch => ch.charCodeAt(0)) }
      throw Error('unexpected asset')
    }
  }, pixel)
  await add('长文.HTML')
  await choice.waitFor()
  assert.equal(await choice.locator('.primary-button').innerText(), '阅读模式')
  await page.keyboard.press('Escape')
  await paper.locator('h2').waitFor({state:'attached'})
  assert.equal(await paper.locator('script,style,iframe,form,input,[onerror],[onclick],[srcset],.intro,[hidden],a[href^="javascript:"],a[href^="file:"]').count(), 0)
  assert.equal(await paper.locator('td').innerText(), '表格内容')
  assert.equal(await paper.locator('h1,h2').count(), 2)
  assert.match(await paper.locator('code').innerText(), /return 42/)
  await page.waitForFunction(() => document.querySelector('img[alt="内嵌"]')?.naturalWidth === 1)
  if (!outDir) await page.waitForFunction(() => document.querySelector('img[alt="本地"]')?.naturalWidth === 1)
  await paper.getByText('前往终章').click()
  await page.waitForFunction(() => document.querySelector('.markdown-scroll')?.scrollTop > 1800)
  await page.locator('.reader-search input').fill('搜索特征短语')
  await page.locator('[aria-label="下一个搜索结果"]:enabled').waitFor()
  await page.locator('[aria-label="清除搜索"]').click()
  await page.getByLabel('放大', {exact:true}).first().click()
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.markdown-paper')).zoom) > 1)
  await page.getByLabel('缩小', {exact:true}).first().click()
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.markdown-paper')).zoom) === 1)
  await page.locator('.reader-tools').getByText('目录', {exact:true}).click()
  assert.deepEqual(await page.locator('.document-outline .outline-title').allTextContents(), ['本地资料','最后一章'])
  await page.locator('.document-outline .outline-title').last().click()
  await page.waitForTimeout(450)
  await page.locator('.reader-tools').getByText('目录', {exact:true}).click()
  await page.keyboard.press('Alt+KeyB')
  await page.locator('.bookmark-layer .bookmark:not(.hollow)').first().waitFor()
  await page.locator('.ink-toggle').click()
  await paper.locator('.ink-layer').first().waitFor({state:'attached'})
  await page.locator('.ink-toggle').click()
  await page.waitForTimeout(550)
  const before = await page.locator('.markdown-scroll').evaluate(el => el.scrollTop)
  await page.getByLabel('直接打开原网页').click()
  await original.locator('.intro').waitFor()
  assert.equal(await original.locator('.intro').evaluate(el => getComputedStyle(el).color), 'rgb(13, 42, 87)')
  assert.equal(await original.locator('script,iframe,form,link,[onload],[srcset],a[href^="javascript:"]').count(), 0)
  assert.equal(await page.locator('iframe').first().getAttribute('sandbox'), '')
  assert.equal(await original.locator('body').evaluate(() => window.bad), undefined)
  if (!outDir) {
    assert.equal(await original.locator('h1').evaluate(el => getComputedStyle(el).color), 'rgb(2, 3, 4)')
    assert.equal(await original.locator('img[alt="本地"]').evaluate(el => el.naturalWidth), 1)
    assert.deepEqual(await page.evaluate(() => [...new Set(window.assetPaths)].sort()), ['pics/a.png','styles/main.css'])
  }
  await page.locator('.html-original button').click()
  await paper.waitFor()
  await page.waitForTimeout(500)
  const after = await page.locator('.markdown-scroll').evaluate(el => el.scrollTop)
  assert.ok(Math.abs(before-after) < 5, JSON.stringify({before,after}))
  await page.locator('[aria-label="查看源码"]').click()
  await paper.locator('pre').filter({ hasText: '<!doctype html>' }).waitFor()
  await page.locator('[aria-label="阅读视图"]').click()
  await paper.locator('h1').waitFor({state:'attached'})
  console.log('阅读、目录、缩放、书签、搜索、手写、原网页、源码和切换定位通过', {before,after})
  if (!outDir) {
    const doc = await page.evaluate(async () => {
      const { library } = await import('/src/sdk/index.ts')
      const { openAiContext } = await import('/src/document/ai-context.mjs')
      const doc = (await library.list()).find(d => d.kind === 'html')
      const {context} = await openAiContext(doc, {}, new AbortController().signal)
      return { last: context.headings.at(-1), text: context.text }
    })
    assert.doesNotMatch(doc.text,/test.invalid|window.bad|隐藏内容/)
    assert.equal(doc.text.split('\n')[doc.last.line-1],'## 最后一章')
    assert.equal(await paper.locator('h2').getAttribute('data-source-line'),String(doc.last.line))
    const paragraph = paper.getByText('搜索特征短语', { exact:true })
    await paragraph.evaluate(el => el.scrollIntoView({block:'center'}))
    await page.waitForTimeout(500)
    await page.locator('.markdown-reader .crop-toggle').click()
    const bounds = await paragraph.boundingBox()
    await page.mouse.move(bounds.x + 1, bounds.y - 4)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 208, bounds.y + bounds.height + 4, {steps:8})
    await page.mouse.up()
    await page.waitForFunction(() => document.querySelector('#app').__vue_app__._instance.setupState.selection?.image)
    await page.keyboard.press('Escape')
    console.log('框选截图和助手正文引用通过')
  }
  await page.evaluate(source => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([source], '拖入.htm', {type:'text/html'}))
    document.dispatchEvent(new DragEvent('drop', {dataTransfer, bubbles:true, cancelable:true}))
  },source)
  await choice.waitFor()
  await choice.locator('input').check()
  await choice.getByText('直接打开', {exact:true}).click()
  await original.locator('h1').waitFor()
  await page.reload()
  await showLibrary()
  await page.locator('.document-card.html').first().click()
  await original.locator('h1').waitFor()
  assert.equal(await choice.count(), 0)
  await page.keyboard.press('Control+,')
  await page.locator('.settings-tabs').getByText('阅读', {exact:true}).click()
  const mode = page.getByLabel('HTML 默认打开方式')
  assert.equal(await mode.inputValue(), 'original')
  await mode.selectOption('reader')
  await page.getByLabel('打开 HTML 时询问').check()
  await page.locator('.settings-save').click()
  await page.locator('.settings-save').waitFor({state:'hidden'})
  await page.reload()
  await showLibrary()
  await page.locator('.document-card.html').first().click()
  await choice.waitFor()
  assert.equal(await choice.locator('.primary-button').innerText(), '阅读模式')
  await choice.locator('.primary-button').click()
  await paper.locator('h1').waitFor({state:'attached'})
  await page.keyboard.press('Control+Backslash')
  const picker = page.getByRole('dialog', {name:'并排阅读'})
  await picker.getByRole('option', {name:/HTML/}).first().click()
  await choice.locator('.primary-button').click()
  await page.waitForFunction(() => document.querySelectorAll('.reader-pane .markdown-paper h1').length === 2)
  const records = await page.evaluate(async () => {
    const db = await new Promise(resolve => { const op=indexedDB.open('phydog-browser-prototype'); op.onsuccess=()=>resolve(op.result) })
    const records = await new Promise(resolve => { const op=db.transaction('documents').objectStore('documents').getAll(); op.onsuccess=()=>resolve(op.result) })
    db.close()
    return records.filter(r=>r.doc.kind==='html').map(r=>({name:r.doc.name, text:r.text, raw:new TextDecoder().decode(r.data)}))
  })
  assert.equal(records.length, 2)
  for(const record of records) {
    assert.equal(record.raw,source)
    assert.match(record.text,/搜索特征短语/)
    assert.doesNotMatch(record.text,/script|test.invalid|隐藏内容|secret|base64/)
  }
  assert.deepEqual(blocked,[])
  assert.deepEqual(errors.filter(e => !/Content Security Policy|Refused to load the image|violates the following/i.test(e)),[])
  console.log('拖入、默认设置、恢复弹窗、正文索引、原文件和隔离检查通过', { blocked })
} catch (error) {
  console.error({errors:errors.slice(0,5),blocked, text:(await page.locator('body').innerText()).slice(0,390)})
  throw error
} finally { await browser.close(); await server.close() }

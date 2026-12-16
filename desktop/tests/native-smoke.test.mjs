import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, toNamespacedPath } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { checkedExecutable, prepareChildEnvironment, clearSmokeDirectory, identifier, smokeDirectories } from '../scripts/native-smoke/runtime.mjs'
import { checkDenied, checkTemporary, documentIds, plan, sampleLine, sampleText, writeSamples } from '../scripts/native-smoke/checks.mjs'
import { checkBrowserPdf, publishPdf } from '../scripts/native-smoke/browser-pdf.mjs'
import { checkChild, checkFrame, decorations } from '../scripts/native-smoke/web-layout.mjs'
import { canTrigger, downloaded, downloadResponse, featurePage, navigationOutcome, observed } from '../scripts/native-smoke/web-features.mjs'
import { timingPage, visibleAfter } from '../scripts/native-smoke/web-timing.mjs'
import { checkRelease, pastePage } from '../scripts/native-smoke/paste.mjs'
import { capturePage, captureState } from '../scripts/native-smoke/capture-web.mjs'
import { withTrialCopy } from '../scripts/ocr-trial.mjs'
import { createOcrTrial, searchTerm } from '../scripts/native-smoke/ocr-metrics.mjs'

function workspace(t) {
  const root = resolve(import.meta.dirname, '../../.astra')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'native-smoke-test-'))
  t.after(() => {
    assert(dirname(dir) === root && basename(dir).startsWith('native-smoke-test-'))
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

test('试跑只传入独立副本，异常退出也只清理该副本，保留原书和截图', async t => {
  const root = workspace(t)
  const source = join(root, 'trial.pdf')
  writeFileSync(source, '原书')
  let copy, shot
  await assert.rejects(withTrialCopy(source, root, async (path, out) => {
    copy = path
    assert.equal(readFileSync(copy, 'utf8'), '原书')
    writeFileSync(copy, '副本')
    shot = join(out, 'selection.png')
    writeFileSync(shot, '截图')
    throw new Error('试跑中断')
  }), /试跑中断/)
  assert.equal(readFileSync(source, 'utf8'), '原书')
  assert(!existsSync(copy))
  assert(existsSync(shot))
})

test('试跑按最终语言和页码去重，单页中位数排除中断，总耗时包含重试和滚动', t => {
  let now = 0
  const box = { scrollTop: 0, clientHeight: 640 }
  const frames = []
  globalThis.document = { querySelector: () => box }
  globalThis.requestAnimationFrame = f => frames.push(f)
  t.after(() => { delete globalThis.document; delete globalThis.requestAnimationFrame })
  const trial = createOcrTrial('.reader', () => now)
  trial.begin(6)
  trial.timePage(1)
  trial.ink()
  while (frames.length) { now += box.scrollTop === 80 ? 60 : 16; frames.shift()() }
  assert.equal(box.scrollTop, 640)
  const page = (n, str, elapsed, lang = 'en') => {
    const end = trial.timePage(n)
    now += elapsed
    end([{ str }], lang)
  }
  page(1, '旧', 100, 'zh')
  page(3, '2026', 20)
  page(2, 'Old', 60)
  page(2, 'BOOK \n 𠀀', 40)
  now += 500
  trial.finish(false)
  assert.deepEqual(trial.result, { pages: 6, scanned: 2, totalMs: 1020, medianMs: 30, characters: 9, longestMs: 60, body: 2, failed: false })
  trial.references(new Map([[2, [1]], [6, [1, 2]]]), 7)
  assert.equal(trial.index.definitions, 7)
  assert.equal(trial.index.links, 3)
  assert.deepEqual(trial.index.sources, [6, 2])
  assert.equal(searchTerm('3.2 线性映射的性质'), '线性映射的性')
  assert.equal(searchTerm('2026 BOOK PAGE'), 'BOOK')
  assert.equal(searchTerm(' 1234 '), '1234')
})

test('单项运行只准备必要的前置步骤，空库检查先于导入', () => {
  assert.deepEqual(plan([]).selected, ['launch', 'commands', 'import', 'open', 'restart', 'denied', 'browser-pdf', 'temporary', 'web-features', 'web-layout', 'capture-web', 'paste', 'web-timing'])
  assert.deepEqual(plan(['web-features']).steps, ['launch', 'import', 'web-features'])
  assert.deepEqual(plan(['capture-web']).steps, ['launch', 'import', 'capture-web'])
  assert.deepEqual(plan(['web-timing']).steps, ['launch', 'import', 'web-timing'])
  assert.deepEqual(plan(['paste']).steps, ['launch', 'import', 'paste'])
  assert.deepEqual(plan(['web-layout']).steps, ['launch', 'import', 'web-layout'])
  assert.deepEqual(plan(['temporary', 'browser-pdf']).steps, ['launch', 'browser-pdf', 'temporary'])
  assert.deepEqual(plan(['web-assistant']).steps, ['launch', 'web-assistant'])
  assert.deepEqual(plan(['ocr']).steps, ['launch', 'ocr'])
  assert.deepEqual(plan(['restart', 'out=目录 A', 'restart']), {
    out: '目录 A', selected: ['restart'], steps: ['launch', 'import', 'restart'],
  })
  assert.deepEqual(plan(['open', 'commands']).steps, ['launch', 'commands', 'import', 'open'])
  assert.deepEqual(plan(['denied']).steps, ['launch', 'denied'])
  assert.throws(() => plan(['unknown']), /未知项目/)
})

test('链接只靠 download，附件只靠响应头，落盘文件逐字节核对此轮标记和类型', t => {
  const dir = workspace(t)
  for (const name of ['link', 'attachment']) {
    const file = join(dir, name + '.txt')
    const events = [{ id: 2, phase: 'ready' }, 'download-' + name]
    assert.equal(downloaded(dir, name, 'probe', events, 2), false)
    downloadResponse(name, {
      writeHead(code, headers) {
        assert.equal(code, 200)
        assert.equal(headers['Content-Disposition'], name === 'link' ? undefined : 'attachment; filename="attachment.txt"')
        return this
      },
      end(body) { writeFileSync(file, body) },
    }, 'probe')
    assert(downloaded(dir, name, 'probe', events, 2))
    assert.throws(() => downloaded(dir, name, 'old', events, 2), /内容不符/)
    writeFileSync(file, 'blob:probe')
    assert.throws(() => downloaded(dir, name, 'probe', events, 2), /内容不符/)
  }
})

test('下载逐笔等原生事件、文件和就绪状态，提示可以共用或未打开', t => {
  const dir = workspace(t)
  const ready = { id: 2, phase: 'ready' }
  const events = [ready]
  for (const name of ['link', 'blob', 'attachment']) {
    writeFileSync(join(dir, name + '.txt'), name + ':probe')
    const verified = () => downloaded(dir, name, 'probe', events, 2)
    assert(!verified())
    events.push('download-' + name)
    if (name === 'attachment') {
      events.push({ id: 2, phase: 'loading' })
      assert(!verified())
      events.push(ready)
    }
    assert(verified())
    if (name === 'link') events.push('download-dialog')
  }
  events.push('download-handled-error')
  assert.throws(() => downloaded(dir, 'attachment', 'probe', events, 2), /download-handled-error/)
})

test('文件已落盘时也要等最近一次下载提示关闭、窗口聚焦且原页就绪才能继续', () => {
  const ready = { id: 1, phase: 'ready' }
  const events = ['settings', ready, 'download-link']
  assert(canTrigger(events, 1, true))
  for (const next of ['download-blob', 'download-attachment']) {
    events.push('download-dialog')
    assert(!canTrigger(events, 1, true))
    events.push('download-dialog-closed')
    assert(!canTrigger(events, 1, false))
    assert(canTrigger(events, 1, true))
    events.push(next)
  }
  events.push({ id: 1, phase: 'loading' }, { id: 2, phase: 'ready' })
  assert(!canTrigger(events, 1, true))
  events.push(ready)
  assert(canTrigger(events, 1, true))
})

test('原生回报必须匹配就绪代次，权限和下载提示不能互相代替', () => {
  const events = [{ id: 2, phase: 'ready' }, 'notification']
  assert(observed(events, 2, 'notification'))
  assert(!observed(events, 1, 'notification'))
  assert(!observed(events, 2, 'download-dialog'))
  assert(!observed([...events, { id: 2, phase: 'loading' }], 2, 'notification'))
  assert.throws(() => observed([...events, 'permission-error'], 2, 'notification'))
  assert.throws(() => observed([...events, { id: 2, phase: 'failed' }], 2, 'notification'))
})

test('附件导航记录原始错误码，下载事件晚到也不许闪过失败状态', () => {
  const loading = { id: 1, phase: 'loading' }, ready = { id: 1, phase: 'ready' }
  const failed = { id: 1, phase: 'failed' }
  const completed = { nav: 7, webErrorStatus: 123 }
  const download = 'download-attachment'
  assert(!navigationOutcome([loading, ready, download], 1, false))
  assert(!navigationOutcome([loading, completed], 1, false))
  assert(navigationOutcome([loading, completed, ready, download], 1, false))
  assert(navigationOutcome([loading, download, completed, ready], 1, false))
  assert.throws(() => navigationOutcome([loading, completed, failed, download, ready], 1, false))
  assert.throws(() => navigationOutcome([loading, { nav: 7, isErrorPage: false }, completed, ready], 1, false))
  const error = { nav: 7, isErrorPage: true }
  assert(!navigationOutcome([loading, { ...error, nav: 6 }, failed, completed], 1, true))
  assert(navigationOutcome([loading, error, failed, completed], 1, true))
  assert.throws(() => navigationOutcome([loading, error, failed, completed, ready], 1, true))
})

async function featureFixture({ allowed, type = 'navigate', permission = 'prompt', hidden = false } = {}) {
  const events = [], clicks = []
  const document = {
    hidden, hasFocus: () => true, querySelector: () => ({ focus() { document.activeElement = this } }),
    addEventListener(name, callback) { this[name] = callback },
    getElementById: id => ({ click() { clicks.push([id, this.href]) } }),
    documentElement: { async requestFullscreen() { document.fullscreenElement = this; clicks.push('full') } },
    async exitFullscreen() { document.fullscreenElement = null; clicks.push('exit') },
  }
  const html = featurePage('probe', 49155)
  const ready = runInNewContext(html.match(/<script>([\s\S]+)<\/script>/)[1], {
    document, Blob, URL: { createObjectURL: blob => blob },
    window: {
      __TAURI_INTERNALS__: { async invoke(command) { if (command !== allowed) throw Error('denied') } },
      open: (...args) => clicks.push(args),
    },
    performance: { getEntriesByType: () => [{ type }] },
    navigator: { permissions: { async query() { return { state: permission } } } },
    Notification: { async requestPermission() { return 'denied' } },
    location: { reload: () => clicks.push('reload'), assign: url => clicks.push(url) },
    fetch: path => events.push(path.slice('/probe/'.length)),
  })
  if (hidden) {
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(events, [])
    document.hidden = false
    document.visibilitychange()
  }
  await ready
  const paste = (isTrusted = true) => document.onpaste({
    isTrusted, preventDefault() {}, clipboardData: { getData: () => 'probe' },
  })
  return { events, clicks, paste }
}

test('回环页按受信粘贴逐次打开新窗、下载、请求通知、全屏和刷新', async () => {
  const { events, clicks, paste } = await featureFixture({ hidden: true })
  assert.deepEqual(events, ['microphone-prompt', 'camera-prompt', 'notifications-prompt', 'clipboard-read-prompt', 'permissions'])
  for (let i = 0; i < 8; ++i) await paste()
  assert.deepEqual(clicks.slice(0, 3), [['external', undefined], ['http://127.0.0.1:1/open', '_blank'], ['link', undefined]])
  assert.equal(clicks[3][0], 'blob')
  assert.equal(await clicks[3][1].text(), 'blob:probe')
  assert.deepEqual(clicks.slice(4), [['attachment', undefined], 'full', 'exit', 'reload'])
  assert.deepEqual(events.slice(-2), ['answered', 'fullscreen'])
  const reloaded = await featureFixture({ type: 'reload' })
  assert.deepEqual(reloaded.events, ['reloaded'])
  await reloaded.paste()
  assert.deepEqual(reloaded.clicks, ['http://127.0.0.1:49155/offline'])
})

test('直接授权、拒绝、合成粘贴和刷新后 IPC 放行分别报错', async () => {
  for (const permission of ['granted', 'denied']) {
    const { events } = await featureFixture({ permission })
    assert(events.includes('camera-' + permission + '-error'))
  }
  const { events, clicks, paste } = await featureFixture()
  paste(false)
  assert.equal(events.at(-1), 'paste-error')
  assert.deepEqual(clicks, [])
  for (const allowed of [undefined, 'list_documents', 'plugin:window|title']) {
    const { events } = await featureFixture({ type: 'reload', allowed })
    assert.deepEqual(events, [allowed ? 'ipc-error' : 'reloaded'])
  }
})

test('计时页在图片加载前即可报告首次可见，隐藏、旧回报和加载完成不计入切回时间', async () => {
  const events = [], commands = []
  const document = { hidden: true, addEventListener(name, fn) { this[name] = fn } }
  const performance = { timeOrigin: 1000, now: () => 30.5 }
  const html = timingPage('A', 'probe')
  assert.match(html, /<p>A<\/p>[\s\S]*<img src="\/probe\/slow.svg"/)
  const context = {
    document, performance,
    window: { __TAURI_INTERNALS__: { async invoke(command) { commands.push(command); throw new Error('not allowed') } } },
    fetch(path) { events.push(path.slice('/probe/'.length)) },
  }
  await runInNewContext(html.match(/<script>([\s\S]+)<\/script>/)[1], context)
  assert.deepEqual(commands, ['list_documents', 'plugin:window|title'])
  assert.deepEqual(events, ['denied'])
  document.hidden = false
  document.visibilitychange()
  assert.equal(visibleAfter(events, 1010), 1030.5)
  events.push('loaded')
  document.hidden = true
  document.visibilitychange()
  assert.equal(visibleAfter(events, 3200), undefined)
  performance.now = () => 2212
  document.hidden = false
  document.visibilitychange()
  assert.equal(visibleAfter(events, 3200), 3212)
  assert.equal(visibleAfter(events, 1010), 1030.5)
})

test('计时页初始已可见也能计时，任一命令获准或图片失败都不能通过', async () => {
  for (const allowed of ['list_documents', 'plugin:window|title']) {
    const events = []
    await runInNewContext(timingPage('B', 'probe').match(/<script>([\s\S]+)<\/script>/)[1], {
      document: { hidden: false, addEventListener() {} },
      performance: { timeOrigin: 1000, now: () => 20 },
      window: { __TAURI_INTERNALS__: { async invoke(command) { if (command !== allowed) throw new Error('denied') } } },
      fetch(path) { events.push(path.slice('/probe/'.length)) },
    })
    assert.deepEqual(events, ['visible/1020', 'ipc-error'])
    assert.throws(() => visibleAfter(events, 1000), /ipc-error/)
  }
  assert.throws(() => visibleAfter(['visible/1020', 'image-error'], 1000), /image-error/)
})

const [pasteScript, permissionScript] = Array.from(pastePage('probe').matchAll(/<script>([\s\S]+?)<\/script>/g), match => match[1])

test('粘贴页同时核对应用和插件权限，任一命令获准就报告错误', async () => {
  for (const allowed of [undefined, 'list_documents', 'plugin:window|title']) {
    const events = []
    await runInNewContext(permissionScript, {
      window: { __TAURI_INTERNALS__: { async invoke(command) { if (command !== allowed) throw Error('denied') } } },
      fetch(path) { events.push(path) },
    })
    assert.deepEqual(events, [allowed ? '/probe/ipc-error' : '/probe/denied'])
  }
})

function pasteProbe(script = pasteScript) {
  const reports = []
  const context = {
    drawImage(file) { this.pixel = file.pixel },
    getImageData() { return { data: this.pixel } },
  }
  const document = Object.assign(new EventTarget(), {
    hidden: true, hasFocus: () => true, querySelector: () => input,
    createElement: () => ({ getContext: () => context }),
  })
  const input = { form: {}, value: 'draft', ownerDocument: document, focus() { document.activeElement = input } }
  const env = {
    document, createImageBitmap: async file => ({ ...file, close() {} }),
    fetch(path) { reports.push(path.slice('/probe/'.length)) },
    performance: { timeOrigin: 1234, now: () => 5 },
    scrollTo(x, y) { env.scrollY = y },
    window: { __TAURI_INTERNALS__: { async invoke() { throw Error('denied') } } },
  }
  runInNewContext(script, env)
  assert(!reports.includes('focused'))
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  const paste = (files, text, isTrusted = true) => {
    document.dispatchEvent(new Event('paste'))
    return document.onpaste({
      target: input, isTrusted, preventDefault() {},
      clipboardData: { files, getData: type => type === 'text/plain' ? text : '' },
    })
  }
  const png = { type: 'image/png', size: 100, width: 150, height: 63, pixel: [0, 0, 255, 255] }
  return { document, input, reports, png, paste, env }
}

test('截图冒烟以松手时的捕获、书页命中和框尺寸区分交付及三种取消', () => {
  const drag = { inside: true, captured: true, box: [100, 42] }
  checkRelease(drag, 'right-1')
  checkRelease(drag, 'tool')
  for (const [action, release] of [
    ['outside', { ...drag, inside: false }],
    ['small', { ...drag, box: [3, 3] }],
    ['Escape', { ...drag, captured: false, box: [0, 0] }],
  ]) {
    checkRelease(release, action)
    assert.throws(() => checkRelease(drag, action))
    assert.throws(() => checkRelease(release, 'paste'))
  }
  assert.throws(() => checkRelease(null, 'paste'), /松手事件/)
  assert.throws(() => checkRelease({ ...drag, captured: false }, 'right-2'), /捕获/)
})

test('截图冒烟记录短暂隐藏和新导航，连续两次右划、工具框选与文字提问核对草稿和滚动', async () => {
  const script = capturePage('probe').match(/<script>([\s\S]+)<\/script>/)[1]
  const { reports, paste, png, env } = pasteProbe(script)
  for (let i = 0; i < 3; ++i) await paste([png], '')
  await paste([], sampleText)
  assert(!reports.some(name => name.endsWith('-error')))
  const state = captureState(reports)
  assert.deepEqual(state, {
    visible: true, hidden: 1, navigation: ['navigation-1234'],
    pastes: ['image-1-0', 'image-2-0', 'image-3-0', 'text-4-0'],
  })
  assert.deepEqual(captureState([...reports, 'visible-1281', 'hidden-1280']), { ...state, hidden: 2 })
  assert.equal(captureState([...reports, 'navigation-1500']).navigation.length, 2)
  env.scrollY = 0
  await paste([png], '')
  assert(reports.includes('state-error'))
})

test('回环输入框可见后聚焦，蓝色截图、所选原文各一次，重复粘贴失败', async () => {
  const { paste, png, reports } = pasteProbe()
  await paste([png], '')
  await paste([], sampleText)
  assert.deepEqual(reports, ['focused', 'image-1-0', 'text-2-0'])
  await paste([], sampleText)
  assert.equal(reports.at(-1), 'text-error')
})

test('回环页拒绝伪造事件、失焦、错图、混合内容和错误文字', async () => {
  for (const fault of ['synthetic', 'blur', 'hidden', 'empty', 'type', 'white', 'page', 'mixed', 'duplicate', 'text']) {
    const { paste, png, document, reports } = pasteProbe()
    if (fault === 'blur') document.hasFocus = () => false
    if (fault === 'hidden') document.hidden = true
    if (fault === 'empty') png.size = 0
    if (fault === 'type') png.type = 'text/plain'
    if (fault === 'white') png.pixel = [255, 255, 255, 255]
    if (fault === 'page') Object.assign(png, { width: 500, height: 700 })
    await paste([png], fault === 'mixed' ? sampleText : '', fault !== 'synthetic')
    if (fault === 'duplicate') await paste([png], '')
    if (fault === 'text') await paste([], sampleLine)
    assert.match(reports.at(-1), /-error$/, fault)
  }
})

test('回环页记录回车与表单提交，提交计数跨两次操作保留', async () => {
  const { document, input, paste, reports, png } = pasteProbe()
  document.onkeydown({ key: 'Enter' })
  input.form.onsubmit({ preventDefault() {} })
  await paste([png], '')
  await paste([], sampleText)
  input.form.onsubmit({ preventDefault() {} })
  assert.deepEqual(reports, ['focused', 'enter-error', 'submit-error', 'image-1-1', 'text-2-1', 'submit-error'])
})

test('外送 PDF 只发布到隔离的本地收件目录，请求与目录同号，不预写回执', t => {
  const root = workspace(t)
  const env = { APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local') }
  const { id, name, path, result } = publishPdf(env)
  assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  const dir = join(env.LOCALAPPDATA, identifier, 'browser-inbox', id)
  assert.equal(path, join(dir, 'body.pdf'))
  assert.match(readFileSync(path, 'ascii'), /^%PDF-.*%%EOF$/s)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'request.json'), 'utf8')), { v: 1, id, name })
  assert.equal(result, join(dir, 'result.json'))
  assert(!existsSync(result) && !existsSync(env.APPDATA))
  assert.notEqual(publishPdf(env).id, id)
})

test('外送 PDF 只观察自动收件，回执、选中标签和临时记录必须对应同一份文件', async t => {
  const root = workspace(t)
  const env = { APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local') }
  function app(fault) {
    const doc = { id: 'document', temporary: true, kind: 'pdf', name: 'external.pdf' }
    const nativeSmoke = { listenPdf() { this.pending = false } }
    const observe = fn => runInNewContext(`(${fn})()`, { window: { nativeSmoke } })
    const page = {
      evaluate(fn, args) {
        if (!args) return observe(fn)
        if (args.command === 'list_temporary_documents') return [doc]
        if (args.command === 'list_documents') return fault === 'library' ? [doc] : []
        assert.fail('检查不得代应用取件、打开或回执')
      },
      waitForFunction(fn) { assert.equal(observe(fn), true) },
      getByRole(role, options) {
        assert.equal(role, 'tab')
        assert.deepEqual(options, { name: doc.name, selected: true, exact: true })
        return { waitFor() {} }
      },
      locator(selector) {
        if (selector === '.file-tab.selected') return { getAttribute: () => fault === 'tab' ? 'other' : doc.id }
        assert.match(selector, /data-pane-id="document".*data-page="1".*canvas/)
        return { waitFor() {} }
      },
    }
    function forwardPdf(id) {
      assert.equal(nativeSmoke.pending, false)
      nativeSmoke.pending = true
      const dir = join(env.LOCALAPPDATA, identifier, 'browser-inbox', id)
      doc.path = toNamespacedPath(join(dir, fault === 'path' ? 'other.pdf' : 'body.pdf'))
      const receipt = { id: fault === 'id' ? 'other' : id, ok: fault !== 'failed' }
      setImmediate(() => writeFileSync(join(dir, 'result.json'), JSON.stringify(receipt)))
      return 123
    }
    return { page, forwardPdf }
  }
  await checkBrowserPdf(app(), env)
  for (const fault of ['failed', 'id', 'tab', 'path', 'library']) await assert.rejects(checkBrowserPdf(app(fault), env))
})

test('临时文档检查核对两张列表，串入文档库或转正后改号均失败', async t => {
  const dir = workspace(t)
  function page(fault) {
    const item = { name: 'temporary.md', id: 'sample', temporary: true }
    const other = { name: 'other.pdf', id: 'other' }
    return { evaluate: async (_, { command, args }) => {
      switch (command) {
        case 'import_documents':
          assert.deepEqual(args, { paths: [join(dir, item.name)], temporary: true })
          return [{ ...item, previous: 'new' }]
        case 'list_documents': return item.temporary && fault !== 'leak' ? [other] : [other, item]
        case 'list_temporary_documents': return item.temporary || fault === 'stale' ? [item] : []
        case 'set_documents_temporary':
          assert.deepEqual(args, { ids: [item.id], temporary: false })
          item.temporary = false
          if (fault === 'replaced') item.id = 'different'
          return [item]
        default: assert.fail(command)
      }
    } }
  }
  await checkTemporary(page(), dir)
  for (const fault of ['leak', 'replaced', 'stale']) await assert.rejects(checkTemporary(page(fault), dir))
})

test('Win32 以句柄区分主视图与助手，四边各允许一个物理像素，销毁不能冒充隐藏', () => {
  const main = { hwnd: 10, visible: true }
  const child = { hwnd: 11, visible: true, edges: [100, 60, 520, 800] }
  assert.equal(checkChild([child, main], 10, undefined, [99, 61, 521, 799]), 11)
  checkChild([main, { ...child, visible: false }], 10, 11, null)
  for (let i = 0; i < 4; i++) {
    const off = child.edges.with(i, child.edges[i] + 2)
    assert.throws(() => checkChild([main, child], 10, 11, off), /偏差/)
  }
  assert.throws(() => checkChild([main, child], 10, 11, null), /显隐/)
  assert.throws(() => checkChild([main], 10, 11, null), /子窗口/)
  assert.throws(() => checkChild([main, child], 10, 12, child.edges), /替换/)
})

test('一像素误差也不能越过外框，提示须位于控件与原生页上方', () => {
  const slot = [100, 60, 520, 800]
  const tip = { name: 'Claude', placement: 'above', bottom: 14, anchor: 22, header: 16 }
  checkFrame([105, 60, 520, 800], slot, [tip])
  for (const [i, delta] of [-1, -1, 1, 1].entries()) {
    assert.throws(() => checkFrame(slot.with(i, slot[i] + delta), slot, [tip]), /外框/)
  }
  for (const change of [{ placement: 'below' }, { bottom: 17 }, { bottom: 23 }, { anchor: 70, header: 62, bottom: 61 }]) {
    assert.throws(() => checkFrame(slot, slot, [{ ...tip, ...change }]), /提示/)
  }
})

test('非整数缩放下回形针、胶带与外阴影分别测量，旋转后压入网页也报错', () => {
  const box = { left: 30, top: 70, right: 400, bottom: 610 }
  const slot = [38, 88, 500, 763]
  const clip = { x: 28, y: 0, w: 23, h: 52, origin: '11.5px 13px', angle: -3 }
  const tape = { x: 250, y: 10, w: 76, h: 21, origin: '38px 10.5px', angle: 2.5 }
  const frame = { kind: 'sketch', scale: 1.25, box, clip, tape,
    shadow: 'rgba(60, 50, 30, 0.22) 0.5px 1px 0px 0px, rgba(60, 50, 30, 0.22) 2px 3px 7px -3px' }
  const parts = decorations(frame)
  assert.equal(parts.length, 6)
  checkFrame(slot, slot, [], parts)
  const rotated = decorations({ ...frame, tape: { ...tape, y: 49 } })
  assert.throws(() => checkFrame(slot, slot, [], rotated), /胶带/)
})

test('构成主义逐层定位裁切线和色标，报头和槽边墨线均在网页之外', () => {
  const slot = [14, 64, 386, 536]
  const frame = {
    kind: 'constructivist', scale: 1, box: { left: 14, top: 64, right: 386, bottom: 536 },
    header: { left: 0, right: 400, bottom: 50 }, rule: 3,
    mount: { left: 0, top: 50, width: 400, height: 500 },
    shadow: 'rgb(20, 20, 20) 0px 0px 0px 1px',
    cuts: { sizes: Array(11).fill('7px 1px'), x: Array(11).fill('calc(100% - 2px)'), y: Array(11).fill('13px') },
  }
  const parts = decorations(frame)
  assert.equal(parts.length, 16)
  assert.deepEqual(parts[1].edges, [391, 63, 398, 64])
  checkFrame(slot, slot, [], parts)
  frame.cuts.x[4] = '12px'
  frame.cuts.y[4] = '14px'
  assert.throws(() => checkFrame(slot, slot, [], decorations(frame)), /裁切线/)
})

test('只接受目标目录下带隔离标识的 debug 程序，支持标识跨读取块', async t => {
  const root = workspace(t)
  const config = JSON.parse(readFileSync(new URL('../scripts/native-smoke/override.json', import.meta.url)))
  assert.deepEqual(config, { identifier: 'dev.kaizhi.smoke' })
  await assert.rejects(checkedExecutable(''), /CARGO_TARGET_DIR/)
  writeFileSync(join(root, 'phydog.exe'), config.identifier)
  await assert.rejects(checkedExecutable(root), { code: 'ENOENT' })
  mkdirSync(join(root, 'debug'))
  const exe = join(root, 'debug', 'phydog.exe')
  writeFileSync(exe, 'non-smoke')
  await assert.rejects(checkedExecutable(root), /缺少标识/)
  writeFileSync(exe, Buffer.concat([Buffer.alloc(65530), Buffer.from(config.identifier)]))
  assert.equal(await checkedExecutable(root), exe)
})

test('隔离清理保留相邻目录，调试参数只传给子进程', async t => {
  const root = workspace(t)
  const env = { APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), CARGO_TARGET_DIR: root }
  assert.throws(() => smokeDirectories({}), /绝对路径/)
  for (const dir of smokeDirectories(env)) {
    const sibling = dir + '-other'
    mkdirSync(dir, { recursive: true })
    mkdirSync(sibling)
    writeFileSync(join(dir, 'old'), 'old')
    await assert.rejects(clearSmokeDirectory(sibling), /非冒烟目录/)
    await assert.rejects(clearSmokeDirectory(join(dir, '..')), /非冒烟目录/)
  }
  const child = await prepareChildEnvironment({ ...env, WEBVIEW2_USER_DATA_FOLDER: root, KAIZHI_SMOKE_DOWNLOAD_DIR: root }, 24001, true)
  for (const dir of smokeDirectories(env)) {
    assert(!existsSync(join(dir, 'old')))
    const sibling = dir + '-other'
    assert(existsSync(sibling))
  }
  assert(!('WEBVIEW2_USER_DATA_FOLDER' in child))
  assert.equal(child.KAIZHI_SMOKE_DOWNLOAD_DIR, join(env.LOCALAPPDATA, identifier, 'Temp', 'downloads'))
  assert(existsSync(child.KAIZHI_SMOKE_DOWNLOAD_DIR))
  assert.match(child.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, /--remote-debugging-port=24001\b/)
  assert.equal(child.HTTPS_PROXY, 'http://127.0.0.1:1')
  assert.equal(child.CARGO_TARGET_DIR, root)
  assert.equal(env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, undefined)
})

test('子进程临时文件与样本分开，重启保留，下一轮清除', async t => {
  const root = workspace(t)
  const samples = mkdtempSync(join(root, 'kaizhi-smoke-'))
  const paths = writeSamples(samples)
  const env = { APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), TEMP: samples, TMP: samples }
  const child = await prepareChildEnvironment(env, 24001, true)
  assert.equal(child.TEMP, join(env.LOCALAPPDATA, identifier, 'Temp'))
  assert.equal(child.TMP, child.TEMP)
  const file = join(child.TEMP, 'webview.tmp')
  writeFileSync(file, 'pending')
  await prepareChildEnvironment(env, 24002, false)
  assert(existsSync(file))
  await prepareChildEnvironment(env, 24003, true)
  assert(!existsSync(file))
  assert(paths.every(path => existsSync(path)))
})

test('样本与数据库记录按文件名和类型匹配，忽略排序，拒绝缺失和重复', t => {
  const [pdf, md] = writeSamples(workspace(t))
  assert.match(readFileSync(pdf, 'ascii'), /^%PDF-.*%%EOF$/s)
  assert.match(readFileSync(md, 'utf8'), /Markdown 正文/)
  const a = { id: 'first', name: basename(pdf), kind: 'pdf' }
  const b = { id: 'second', name: basename(md), kind: 'markdown' }
  assert.deepEqual(documentIds([b, a]), ['first', 'second'])
  for (const docs of [[a], [a, a], [a, { ...b, id: a.id }], [a, b, b]]) assert.throws(() => documentIds(docs))
})

test('拒绝未知命令后还要能执行正常 IPC，超时、崩溃或放行均失败', async () => {
  function page(missing, list) {
    const commands = { smoke_missing_command: missing, list_documents: list }
    return { evaluate: (_, { command }) => commands[command]() }
  }
  const denied = async () => { throw new Error('Command not found') }
  const closed = async () => { throw new Error('Target closed') }
  const success = async () => []
  await checkDenied(page(denied, success))
  await assert.rejects(checkDenied(page(denied, closed)))
  await assert.rejects(checkDenied(page(closed, success)))
  await assert.rejects(checkDenied(page(async () => { throw new Error('IPC timeout') }, success)))
  await assert.rejects(checkDenied(page(success, success)))
})

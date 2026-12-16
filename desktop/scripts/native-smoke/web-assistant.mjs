import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { identifier, invoke } from './runtime.mjs'

// 仅放入本地冒烟页，同时核对应用命令和插件命令。
export async function ipcDenied() {
  async function denied(command, args) {
    try { await window.__TAURI_INTERNALS__.invoke(command, args) }
    catch (e) { return /not allowed|denied/i.test(String(e)) }
    return false
  }
  return await denied('list_documents', { query: '' }) && await denied('plugin:window|title', { label: 'main' })
}

function fixture(marker) {
  return `<!doctype html><meta charset="utf-8"><form><textarea autofocus></textarea></form>
  <script>
    const report = name => fetch('/${marker}/' + name, { method: 'POST' })
    async function check() {
      if (!await (${ipcDenied})()) return report('ipc-error')
      await report('denied')
      if (window.opener) {
        window.opener.postMessage('${marker}', location.origin)
        window.close()
        return
      }
      const input = document.querySelector('textarea')
      let shown = false, hidden = false
      function visibility() {
        if (document.hidden) {
          hidden = shown
          return
        }
        report(hidden ? 'resumed' : 'visible')
        shown = true
      }
      document.addEventListener('visibilitychange', visibility)
      visibility()
      input.focus()
      let count = 0
      input.form.onsubmit = e => { e.preventDefault(); report('submit-error') }
      input.onpaste = async e => {
        e.preventDefault()
        if (!document.hasFocus()) return report('focus-error')
        if (++count === 1 && e.clipboardData.getData('text/plain') === '${marker}') {
          report('paste')
          window.open('/${marker}/login', '_blank')
          return
        }
        const [file] = e.clipboardData.files
        if (count !== 2 || file?.type !== 'image/png' || e.clipboardData.getData('text/plain')) return report('paste-error')
        const image = await createImageBitmap(file)
        report(image.width === 17 && image.height === 9 ? 'png' : 'png-error')
        image.close()
      }
      window.onmessage = e => {
        if (e.origin === location.origin && e.data === '${marker}') report('login')
      }
      const saved = localStorage.getItem('assistant') === '${marker}'
      localStorage.setItem('assistant', '${marker}')
      report(saved ? 'saved' : 'fresh')
    }
    check()
  </script>`
}

export async function withAssistantPage(page, run, render = fixture, retained = [], resource) {
  assert.equal(await invoke(page, 'plugin:app|identifier'), identifier)
  const marker = randomUUID()
  const events = []
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url.startsWith('/' + marker + '/')) {
      events.push(req.url.split('/').at(-1))
      res.writeHead(204).end()
    } else if (req.url === '/' + marker || req.url === '/' + marker + '/login') {
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self' ipc: http://ipc.localhost",
      }).end(render(marker))
    } else if (resource && req.method === 'GET' && req.url.startsWith('/' + marker + '/')) {
      resource(req.url.slice(marker.length + 2), res, marker)
    } else res.writeHead(404).end()
  })
  const key = 'app.preferences.v1'
  const original = await invoke(page, 'get_setting', { key })
  const prefs = JSON.parse(original ?? '{}')
  const command = (name, args) => invoke(page, 'web_assistant_' + name,
    ['open', 'visible'].includes(name) ? { background: [24, 25, 26], ...args } : args)
  async function expectViews(...labels) {
    const views = await invoke(page, 'plugin:webview|get_all_webviews')
    assert.deepEqual(views.map(view => view.label).sort(), ['main', ...labels].sort())
  }
  async function waitFor(name, count = 1) {
    const deadline = Date.now() + 10000
    while (events.filter(e => e === name).length < count) {
      assert(!events.some(e => e.endsWith('-error')) && Date.now() < deadline, name + ' / ' + events.join(', '))
      await sleep(50)
    }
  }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const customUrl = `http://127.0.0.1:${server.address().port}/${marker}`
  const value = JSON.stringify({ ...prefs, assistant: { ...prefs.assistant, customUrl } })
  try {
    await expectViews(...retained)
    await page.bringToFront()
    await invoke(page, 'set_setting', { key, value })
    const reason = await run({ command, expectViews, waitFor, marker, key, value, customUrl, events })
    assert(!events.some(e => e.endsWith('-error')), events.join(', '))
    return reason
  } finally {
    server.close()
    await invoke(page, 'set_setting', { key, value: original ?? '{}' })
  }
}

export function checkWebAssistant(page) {
  return withAssistantPage(page, async ({ command, expectViews, waitFor, marker, key, value, events }) => {
    async function open() {
      const id = await command('open', { site: 'custom' })
      await expectViews('assistant-web-' + id)
      // 粘贴检查须等到整页完成。
      await page.waitForFunction(id => window.smokeStates.some(s => s.id === id && s.phase === 'ready' &&
        s.host === '127.0.0.1' && Object.keys(s).length === 3), id)
      assert.deepEqual(await page.evaluate(id => window.smokeStates.filter(s => s.id === id).map(s => s.phase), id), ['loading', 'content', 'ready'])
      await command('move', { id, rect: { x: 40, y: 60, width: 400, height: 480 } })
      await command('visible', { id, show: true })
      return id
    }
    await page.evaluate(async marker => {
      window.smokeStates = []
      const api = window.__TAURI_INTERNALS__
      await api.invoke('plugin:event|listen', {
        event: 'assistant-web-state', target: { kind: 'Webview', label: 'main' },
        handler: api.transformCallback(({ payload }) => window.smokeStates.push(payload)),
      })
      localStorage.setItem('smoke-main', marker)
    }, marker)
    await command('clear')
    await expectViews()
    await command('warm')
    await command('warm')
    const first = await open()
    await waitFor('fresh')
    await waitFor('visible')
    await command('visible', { id: first, show: false })
    await expectViews('assistant-web-' + first)
    await assert.rejects(command('paste', { id: first }), /stale web assistant/)
    await page.evaluate(marker => navigator.clipboard.writeText(marker), marker)
    await command('visible', { id: first, show: true })
    await waitFor('resumed')
    assert.equal(events.filter(e => e === 'fresh').length, 1)
    assert.equal(await page.evaluate(() => document.hasFocus()), true)
    await command('paste', { id: first })
    await waitFor('paste')
    await waitFor('login')
    await waitFor('denied', 2)
    await page.waitForFunction(async () => !(await window.__TAURI_INTERNALS__.invoke('plugin:webview|get_all_webviews'))
      .some(view => view.label.startsWith('assistant-auth-')))
    await command('visible', { id: first, show: false })
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 17
      canvas.height = 9
      canvas.getContext('2d').fillRect(0, 0, 17, 9)
      const png = await new Promise(done => canvas.toBlob(done, 'image/png'))
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    })
    await command('visible', { id: first, show: true })
    await waitFor('resumed', 2)
    await command('paste', { id: first })
    await waitFor('png')
    assert.deepEqual(events.filter(name => ['paste', 'png'].includes(name)), ['paste', 'png'])
    await command('destroy', { id: first })
    await expectViews()
    const second = await open()
    assert.notEqual(second, first)
    await assert.rejects(command('destroy', { id: first }), /stale web assistant/)
    await waitFor('saved')
    await waitFor('denied', 3)
    await command('clear')
    await expectViews()
    const third = await open()
    await waitFor('fresh', 2)
    await waitFor('denied', 4)
    await command('destroy', { id: third })
    await expectViews()
    assert.equal(await page.evaluate(() => localStorage.getItem('smoke-main')), marker)
    assert.equal(await invoke(page, 'get_setting', { key }), value)
    return '子页与登录窗 IPC 隔离，文字和 PNG 各粘贴一次，显隐、换代与专用资料清除'
  })
}

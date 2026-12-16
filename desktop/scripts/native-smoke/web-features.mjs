import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { until } from '../ui-check/reader-actions.mjs'
import { invoke, unusedPort } from './runtime.mjs'
import { ipcDenied, withAssistantPage } from './web-assistant.mjs'
import { slotGeometry } from './web-layout.mjs'

export function downloadResponse(name, res, marker) {
  if (!['link', 'attachment'].includes(name)) return res.writeHead(404).end()
  const headers = { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }
  if (name === 'attachment') headers['Content-Disposition'] = 'attachment; filename="attachment.txt"'
  res.writeHead(200, headers).end(name + ':' + marker)
}

export function downloaded(dir, name, marker, events, id) {
  if (!observed(events, id, 'download-' + name)) return false
  const file = join(dir, name + '.txt')
  if (!existsSync(file)) return false
  assert.deepEqual(readFileSync(file), Buffer.from(name + ':' + marker), name + ' 下载内容不符')
  return true
}

async function exercise(marker, report, closedPort) {
  const reloaded = performance.getEntriesByType('navigation')[0].type === 'reload'
  if (document.hidden) {
    if (reloaded) return report('hidden-error')
    await new Promise(resolve => document.addEventListener('visibilitychange', resolve, { once: true }))
  }
  const input = document.querySelector('textarea')
  input.focus()
  if (document.activeElement !== input) return report('focus-error')
  const click = id => document.getElementById(id).click()
  const actions = reloaded ? [() => location.assign('http://127.0.0.1:' + closedPort + '/offline')] : [
    () => click('external'),
    () => window.open('http://127.0.0.1:1/open', '_blank'),
    () => click('link'),
    () => {
      const link = document.getElementById('blob')
      link.href = URL.createObjectURL(new Blob(['blob:' + marker], { type: 'text/plain' }))
      link.click()
    },
    () => click('attachment'),
    () => Notification.requestPermission().then(result => report(result === 'denied' ? 'answered' : 'notification-error')),
    () => document.documentElement.requestFullscreen().then(async () => {
      if (document.fullscreenElement !== document.documentElement) return report('fullscreen-error')
      await document.exitFullscreen()
      report(document.fullscreenElement ? 'fullscreen-error' : 'fullscreen')
    }, () => report('fullscreen-unavailable')),
    () => location.reload(),
  ]
  document.onpaste = event => {
    event.preventDefault()
    if (!event.isTrusted || event.clipboardData.getData('text/plain') !== marker) return report('paste-error')
    if (document.hidden || !document.hasFocus()) return report('focus-error')
    return actions.shift()()
  }
  if (reloaded) return report('reloaded')
  await Promise.all(['microphone', 'camera', 'notifications', 'clipboard-read'].map(async name => {
    const { state } = await navigator.permissions.query({ name })
    await report(name + '-' + state + (state === 'prompt' ? '' : '-error'))
  }))
  return report('permissions')
}

export function featurePage(marker, closedPort) {
  return `<!doctype html><meta charset="utf-8"><textarea autofocus></textarea>
    <a id="external" href="http://127.0.0.1:1/link" target="_blank"></a>
    <a id="link" href="/${marker}/link" download="link.txt"></a>
    <a id="blob" download="blob.txt"></a>
    <a id="attachment" href="/${marker}/attachment"></a>
    <script>
      const report = name => fetch('/${marker}/' + name, { method: 'POST' });
      window.onerror = () => report('script-error');
      window.onunhandledrejection = () => report('promise-error');
      (async () => {
        if (!await (${ipcDenied})()) return report('ipc-error')
        await (${exercise})('${marker}', report, ${closedPort})
      })()
    </script>`
}

async function listen(page) {
  await page.evaluate(async () => {
    const api = window.__TAURI_INTERNALS__
    window.featureEvents = []
    for (const event of ['assistant-web-state', 'assistant-web-smoke']) {
      await api.invoke('plugin:event|listen', {
        event, target: { kind: 'Webview', label: 'main' },
        handler: api.transformCallback(({ payload }) => window.featureEvents.push(payload)),
      })
    }
  })
}

export function observed(events, id, expected) {
  const native = events.filter(e => typeof e === 'string')
  const phases = events.filter(e => e.id === id).map(e => e.phase)
  assert(!native.some(e => e.endsWith('-error')) && !phases.includes('failed'), JSON.stringify(events))
  return native.includes(expected) && phases.at(-1) === 'ready'
}

export function canTrigger(events, id, focused) {
  return observed(events, id, 'settings') && focused &&
    events.lastIndexOf('download-dialog') <= events.lastIndexOf('download-dialog-closed')
}

export function navigationOutcome(events, id, errorPage) {
  const phases = events.filter(e => e.id === id).map(e => e.phase)
  const completed = events.find(e => Number.isInteger(e.webErrorStatus))
  if (!completed) return false
  const content = events.find(e => e.nav === completed.nav && typeof e.isErrorPage === 'boolean')
  if (errorPage) {
    if (!content || !phases.includes('failed')) return false
    assert.equal(content.isErrorPage, true)
    assert.deepEqual(phases, ['loading', 'failed'])
  } else {
    assert.equal(content, undefined)
    assert(!phases.includes('failed'), JSON.stringify(events))
    if (!phases.includes('ready')) return false
    assert.deepEqual(phases, ['loading', 'ready'])
  }
  return true
}

export async function checkWebFeatures({ page, downloads }, output) {
  const closedPort = await unusedPort()
  return withAssistantPage(page, async ({ command, customUrl, marker, waitFor, expectViews, events }) => {
    await listen(page)
    await page.evaluate(text => navigator.clipboard.writeText(text), marker)
    const trace = { events, native: [], verified: [], action: 'open' }
    const save = () => writeFileSync(join(output, 'web-features.json'), JSON.stringify(trace, null, 2))
    save()
    await page.evaluate(url => window.nativeSmoke.useCustomAssistant(url), customUrl)
    let id
    async function snapshot() {
      trace.native = await page.evaluate(() => window.featureEvents)
      assert(!events.some(e => e.endsWith('-error')), events.join(', '))
      return trace.native
    }
    const native = name => until(async () => observed(await snapshot(), id, name), name)
    async function trigger(action) {
      trace.action = action
      save()
      await until(async () => {
        trace.focused = await invoke(page, 'plugin:window|is_focused')
        return canTrigger(await snapshot(), id, trace.focused)
      }, action + ' 前恢复焦点和页面就绪')
      await command('paste', { id })
    }
    try {
      await page.locator('.ai-toggle').click()
      const ready = page.locator('.web-pane[data-site="custom"][data-phase="ready"] .web-frame .web-slot')
      await ready.waitFor()
      id = (await snapshot()).find(e => e.phase === 'ready').id
      await native('settings')
      await waitFor('permissions')
      trace.slot = (await slotGeometry(page)).slot
      for (const name of ['microphone', 'camera', 'notifications', 'clipboard-read']) {
        assert(events.includes(name + '-prompt'), events.join(', '))
      }
      await trigger('external-link')
      await native('external-link')
      await sleep(1100)
      await trigger('external-open')
      await native('external-open')
      await expectViews('assistant-web-' + id)
      for (const name of ['link', 'blob', 'attachment']) {
        assert(!existsSync(join(downloads, name + '.txt')))
        const start = trace.native.length
        await trigger(name)
        await until(async () => downloaded(downloads, name, marker, await snapshot(), id), name + ' 下载')
        if (name === 'attachment') {
          await until(async () => navigationOutcome((await snapshot()).slice(start), id, false), '附件下载保留原页')
          assert(await ready.isVisible())
          assert.equal(await ready.locator('.placard').count(), 0)
          assert.deepEqual((await slotGeometry(page)).slot, trace.slot)
        }
        trace.verified.push(name)
      }
      await trigger('notification')
      await native('notification')
      await waitFor('answered')
      trace.verified.push('notification')
      await trigger('fullscreen')
      await until(() => events.some(e => e.startsWith('fullscreen')), '全屏请求')
      await until(async () => !await invoke(page, 'plugin:window|is_fullscreen'), '退出全屏')
      trace.verified.push(events.includes('fullscreen') ? 'fullscreen' : 'fullscreen-unavailable')
      const beforeReload = (await snapshot()).length
      await trigger('reload')
      await waitFor('reloaded')
      await until(async () => {
        const phases = (await snapshot()).slice(beforeReload).filter(e => e.id === id).map(e => e.phase)
        return phases.includes('loading') && phases.at(-1) === 'ready'
      }, '刷新完成')
      await expectViews('assistant-web-' + id)
      trace.verified.push('reload')
      const beforeFailure = trace.native.length
      await trigger('offline')
      await until(async () => navigationOutcome((await snapshot()).slice(beforeFailure), id, true), '连接失败显示错误页')
      await page.locator('.web-pane[data-phase="failed"] .web-slot .failed').waitFor()
      assert.deepEqual((await slotGeometry(page)).slot, trace.slot)
      await assert.rejects(command('paste', { id }), /stale web assistant/)
      trace.verified.push('offline')
      const full = events.includes('fullscreen') ? '全屏进退' : '全屏未获准'
      const count = trace.native.filter(e => e === 'download-dialog').length
      const dialogs = count ? `原生下载提示打开 ${count} 次` : '未观测到原生下载提示，需手测'
      return `链接、blob、附件落盘内容正确，附件保留原页，${dialogs}，四项权限状态与通知事件，两种新窗外送，${full}，刷新后 IPC 仍被拒，连接失败显示错误页`
    } finally {
      save()
      await page.locator('.web-pane .close-assistant').click()
      await page.locator('.ai-panel').waitFor({ state: 'detached' })
      await page.evaluate(() => window.nativeSmoke.restoreAssistant())
      await page.waitForFunction(async () => (await window.__TAURI_INTERNALS__.invoke('plugin:webview|get_all_webviews')).length === 1)
    }
  }, marker => featurePage(marker, closedPort), [], downloadResponse)
}

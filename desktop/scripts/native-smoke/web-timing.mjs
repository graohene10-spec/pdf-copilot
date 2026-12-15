import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { until } from '../ui-check/reader-actions.mjs'
import { identifier, invoke } from './runtime.mjs'
import { ipcDenied, withAssistantPage } from './web-assistant.mjs'

export function timingPage(site, token) {
  return `<!doctype html><meta charset="utf-8"><p>${site}</p>
    <script>
      const report = name => fetch('/${token}/' + name, { method: 'POST' })
      function visible() {
        if (!document.hidden) report('visible/' + (performance.timeOrigin + performance.now()))
      }
      document.addEventListener('visibilitychange', visible)
      visible();
      (${ipcDenied})().then(ok => report(ok ? 'denied' : 'ipc-error'))
    </script>
    <img src="/${token}/slow.svg" onload="report('loaded')" onerror="report('image-error')">`
}

function timingSite(site) {
  let token
  const events = []
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/') {
      // 新文档单独编号，切回时不能沿用上次导航的加载或权限回报。
      token = randomUUID()
      events.length = 0
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; script-src 'unsafe-inline'; connect-src 'self' ipc: http://ipc.localhost",
      }).end(timingPage(site, token))
    } else if (req.url === `/${token}/slow.svg`) {
      setTimeout(() => res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
        .end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'), 2000)
    } else if (req.method === 'POST' && req.url.startsWith(`/${token}/`)) {
      events.push(req.url.slice(token.length + 2))
      res.writeHead(204).end()
    } else res.writeHead(404).end()
  })
  return { server, events, document: () => token }
}

export async function startTimingSites() {
  const a = timingSite('A'), b = timingSite('B')
  for (const { server } of [a, b]) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }
  return {
    A: a.events, B: b.events,
    documentA: a.document,
    ports: { A: a.server.address().port, B: b.server.address().port },
    close() { a.server.close(); b.server.close() },
  }
}

// 两个 WebView 的 performance.now() 起点不同。按事件的绝对时间计算，排除 HTTP 回报和轮询耗时。
export function visibleAfter(events, start) {
  assert(!events.some(name => name.endsWith('-error')), events.join(', '))
  const times = events.filter(name => name.startsWith('visible/')).map(name => Number(name.slice(8)))
  return times.find(time => Number.isFinite(time) && time >= start)
}

export async function checkWebTiming(page, sites) {
  assert.equal(await invoke(page, 'plugin:app|identifier'), identifier)
  const button = name => page.getByRole('button', { name, exact: true })
  const builtin = page.locator('.ai-panel .ai-body')

  await page.locator('.ai-toggle').click()
  await builtin.waitFor()

  async function menuItem(name) {
    await button('切换阅读助手').click()
    return page.getByRole('menuitemradio', { name, exact: true })
  }
  const strip = page.getByRole('toolbar', { name: '切换阅读助手' })
  async function measure(site, item) {
    await item.evaluate(el => el.addEventListener('click', () => {
      window.nativeSmoke.clicked = performance.timeOrigin + performance.now()
    }, { capture: true, once: true }))
    await item.click()
    const start = await page.evaluate(() => window.nativeSmoke.clicked)
    const events = sites[site]
    // 等子资源和 IPC 检查完成再切站，计时终点只取首次可见。
    await until(() => visibleAfter(events, start) !== undefined &&
      events.includes('denied') && events.includes('loaded'), `站点 ${site} 可见、子页 IPC 被拒、图片加载`)
    return Math.round(visibleAfter(events, start) - start)
  }

  const first = await measure('A', await menuItem('Claude'))
  const documentA = sites.documentA()
  const next = await measure('B', strip.getByRole('button', { name: 'ChatGPT', exact: true }))
  const back = await measure('A', strip.getByRole('button', { name: 'Claude', exact: true }))
  await button('返回内置助手').click()
  await builtin.waitFor()
  const resume = await measure('A', await menuItem('Claude'))
  assert.equal(sites.documentA(), documentA, '切回 A 时重新加载了网页')

  // A（预热页）、B 已在各自的计时文档里验证了 IPC。补齐第三页，核对三页一起关闭。
  const views = await invoke(page, 'plugin:webview|get_all_webviews')
  const retained = views.map(v => v.label).filter(label => label !== 'main')
  assert.equal(retained.length, 2)
  for (const label of retained) assert.match(label, /^assistant-web-\d+$/)
  await withAssistantPage(page, async ({ command, waitFor, expectViews }) => {
    const id = await command('open', { site: 'custom' })
    await waitFor('denied')
    await expectViews(...retained, 'assistant-web-' + id)
    await assert.rejects(command('visible', { id, show: true }), /stale web assistant/)
    await button('返回内置助手').click()
    await builtin.waitFor()
    await command('clear')
    await expectViews()
  }, undefined, retained)

  return `首次 A ${first} ms，A → B ${next} ms，B → A ${back} ms，内置 → A ${resume} ms`
}

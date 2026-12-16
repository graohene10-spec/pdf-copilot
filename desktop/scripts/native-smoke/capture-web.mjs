import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { sampleText } from './checks.mjs'
import { cropPoints, focusReader, observePaste, selectText, verifyRelease } from './paste.mjs'
import { ipcDenied, withAssistantPage } from './web-assistant.mjs'
import { checkChild, checkMount, slotGeometry, windows } from './web-layout.mjs'

const styles = ['sketch', 'glass']
const sequence = styles.flatMap(() => ['image', 'image', 'image', 'text'])

export function capturePage(marker) {
  return `<!doctype html><meta charset="utf-8">${'<br>'.repeat(12)}
    <form><input autofocus value="draft"><button></button></form>${'<br>'.repeat(150)}
    <script>
      const report = name => fetch('/${marker}/' + name, { method: 'POST' })
      const now = () => Math.round(performance.timeOrigin + performance.now())
      const input = document.querySelector('input')
      report('navigation-' + performance.timeOrigin)
      let offset
      function visibility() {
        report((document.hidden ? 'hidden-' : 'visible-') + now())
        if (!document.hidden && offset === undefined) {
          scrollTo(0, 100)
          offset = scrollY
        }
      }
      document.addEventListener('visibilitychange', visibility)
      visibility()
      document.addEventListener('paste', () => {
        if (!offset || scrollY !== offset || input.value !== 'draft') report('state-error')
      })
      ;(${observePaste})(input, ${JSON.stringify(sampleText)}, report, ${JSON.stringify(sequence)})
      ;(${ipcDenied})().then(ok => report(ok ? 'denied' : 'ipc-error'))
    </script>`
}

export function captureState(events) {
  const changes = events.filter(e => /^(visible|hidden)-/.test(e)).sort((a, b) => +a.split('-')[1] - +b.split('-')[1])
  return {
    visible: changes.at(-1)?.startsWith('visible-'),
    hidden: changes.filter(e => e.startsWith('hidden-')).length,
    navigation: events.filter(e => e.startsWith('navigation-')),
    pastes: events.filter(e => /^(image|text)-/.test(e)),
  }
}

async function sample(page, events, stage) {
  const ui = await page.evaluate(async () => {
    await new Promise(requestAnimationFrame)
    const shown = selector => [...document.querySelectorAll(selector)].some(el => el.getClientRects().length)
    return {
      ms: Math.round(performance.timeOrigin + performance.now()),
      navigations: window.nativeSmoke.navigations,
      box: shown('.page-slot .selection-box'), menu: shown('.context-menu'), bar: shown('.selection-context'),
    }
  })
  const state = captureState(events)
  console.log('capture-web', stage, JSON.stringify({ ...ui, ...state, pastes: state.pastes.length }))
  assert.equal(ui.navigations.length, 1, '网页发生了新导航')
  return ui
}

export async function checkCaptureWeb({ page, pid }, canvas, width) {
  const toggle = page.locator('.ai-toggle')
  const panel = page.locator('.ai-panel')
  const crop = page.locator('.pdf-reader:visible .crop-toggle')
  async function rightCapture(action) {
    await crop.click({ button: 'right' })
    await page.getByRole('menuitem', { name: action + '右键拖动截图', exact: true }).click()
  }
  if (await panel.isVisible()) {
    await toggle.click()
    await panel.waitFor({ state: 'detached' })
  }
  const baseline = await windows(pid)
  assert.equal(baseline.length, 1, '截图前应只有主视图')
  await rightCapture('开启')
  return withAssistantPage(page, async ({ customUrl, waitFor, events }) => {
    const saved = await page.evaluate(async url => {
      await window.nativeSmoke.watchWeb()
      window.nativeSmoke.useCustomAssistant(url)
      return localStorage.getItem('kaizhi.assistant.width')
    }, customUrl)
    let child
    async function measure() {
      const views = await windows(pid)
      const geometry = await slotGeometry(page)
      console.log('capture-web HWND', JSON.stringify(views))
      child = checkChild(views, baseline[0].hwnd, child, geometry.expected)
      checkMount(geometry, views.find(view => view.hwnd === child).edges)
      return geometry.expected
    }
    const expectedPastes = []
    async function delivered(kind) {
      const name = kind + '-' + (expectedPastes.length + 1) + '-0'
      expectedPastes.push(name)
      await waitFor(name)
      await page.locator('.selection-context, .context-menu').waitFor({ state: 'detached' })
      await sample(page, events, name)
    }
    try {
      await page.evaluate(width => localStorage.setItem('kaizhi.assistant.width', String(width)), width)
      await toggle.click()
      await page.locator('.web-pane[data-phase="ready"] .web-slot').waitFor()
      await waitFor('denied')
      await waitFor('focused')
      for (const style of styles) {
        await page.evaluate(style => window.nativeSmoke.captureStyle(style), style)
        await page.locator('html[data-style="' + style + '"]:not([data-view-switch]):not([data-theme-transition]):not([data-pane-motion]) .web-slot').waitFor()
        const initial = await measure()
        const actual = (await panel.boundingBox()).width
        const viewport = await page.evaluate(() => innerWidth)
        console.log('capture-web', style, width || 'default', actual, viewport)
        const target = width ? Math.min(width, viewport * .6) : Math.min(420, Math.max(320, viewport * .27))
        assert(Math.abs(actual - target) <= 1)
        const before = captureState(events)
        assert(before.visible)
        assert.equal(before.navigation.length, 1)
        for (const action of ['right-1', 'right-2', 'Escape', 'outside', 'small', 'tool']) {
          await focusReader(page)
          const tool = action === 'tool'
          if (tool) await crop.click()
          const { from, to } = await cropPoints(page, canvas)
          const button = tool ? 'left' : 'right'
          await page.mouse.move(...from)
          await page.mouse.down({ button })
          try {
            await sample(page, events, action + ' down')
            await page.mouse.move(...to, { steps: 8 })
            assert((await sample(page, events, action + ' drag')).box)
            if (action === 'right-1') assert.deepEqual(await measure(), initial)
            if (action === 'Escape') {
              await page.keyboard.press('Escape')
              assert(!(await sample(page, events, 'Escape cancel')).box)
              await sleep(450)
            } else if (action === 'outside') {
              const slot = await page.locator('.web-slot').boundingBox()
              await page.mouse.move(slot.x + 35, slot.y + 45)
            } else if (action === 'small') await page.mouse.move(from[0] + 3, from[1] + 3)
          } finally {
            await page.mouse.up({ button })
          }
          const up = await sample(page, events, action + ' up')
          await verifyRelease(page, action)
          assert(!up.box && !up.menu)
          if (tool) {
            const ask = page.locator('.selection-context').getByRole('button', { name: '问阅读助手' })
            await ask.waitFor()
            assert((await sample(page, events, 'tool selection')).bar)
            assert.deepEqual(captureState(events).pastes, expectedPastes)
            await ask.click()
          } else assert(!up.bar)
          if (tool || action.startsWith('right')) await delivered('image')
          else await sleep(150)
          assert.deepEqual(captureState(events), { ...before, pastes: expectedPastes })
        }
        const ask = await selectText(page, canvas)
        await ask.waitFor()
        assert((await sample(page, events, 'text menu')).menu)
        assert.deepEqual(captureState(events).pastes, expectedPastes)
        await ask.click()
        await delivered('text')
        assert.deepEqual(await measure(), initial)
        const after = captureState(events)
        assert(after.visible)
        assert.deepEqual(after.navigation, before.navigation)
        assert.deepEqual(after.pastes, expectedPastes)
      }
      await toggle.click()
      await panel.waitFor({ state: 'detached' })
    } finally {
      console.log('capture-web events', events.join(' '))
      await page.evaluate(saved => {
        window.nativeSmoke.restoreAssistant()
        window.nativeSmoke.stopWeb()
        if (saved === null) localStorage.removeItem('kaizhi.assistant.width')
        else localStorage.setItem('kaizhi.assistant.width', saved)
      }, saved)
      await page.waitForFunction(async () => (await window.__TAURI_INTERNALS__.invoke('plugin:webview|get_all_webviews')).length === 1)
      await rightCapture('关闭')
    }
  }, capturePage)
}

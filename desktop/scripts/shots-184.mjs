// npm run ui-check -- shots-184 out=../.astra/shots
// 网页助手的顶栏和细框（0.10.184 的设计稿）：五种风格 × 深浅 × 加载中 / 已显示 / 失败，主人的宽度（约 800、1100）、默认宽度、
// 最小窗口（1000×680），内置助手顶栏里的开关和菜单，设置里的「浏览器 PDF 跳转」，图标的放大图。只拍图给人看。
// 无头浏览器里没有原生网页：「已显示」那几张在网页槽的位置盖一块中性的替身页（灰条，不含任何站点的标志或名字）。
// 只拍一部分（都可以写多个，逗号分隔）：
//   SHOTS_184_STYLES=sketch,constructivist,warm,glass,crystal   SHOTS_184_THEMES=light,dark
//   SHOTS_184_SCENES=builtin,states,widths,min,icons,settings,focus
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { GPU_ARGS, launch, openSettings, closeSettings, setAppearance } from './constructivist/lib.mjs'
import { NOTES } from './constructivist/fixtures/live-data.mjs'
import { newSession, outDir, sleep, tocBook, viteOptions, vitePort } from './ui-check/lib.mjs'

const list = (name, all) => (process.env[name] || '').split(',').map(item => item.trim()).filter(Boolean).filter(item => all.includes(item))
const pick = (name, all) => { const chosen = list(name, all); return chosen.length ? chosen : all }
const STYLES = pick('SHOTS_184_STYLES', ['sketch', 'constructivist', 'warm', 'glass', 'crystal'])
const THEMES = pick('SHOTS_184_THEMES', ['light', 'dark'])
const SCENES = pick('SHOTS_184_SCENES', ['builtin', 'states', 'widths', 'min', 'icons', 'settings', 'focus'])

const out = outDir('../.astra/out/checks/shots-184')
const port = vitePort(1714), origin = 'http://127.0.0.1:' + port
const server = await createServer(viteOptions('shots-184', {
  cacheDir: join(out, 'vite'),
  resolve: { alias: { './web-assistant-bridge.ts': join(import.meta.dirname, 'fixtures/web-assistant-bridge.mjs').replaceAll('\\', '/') } },
  server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false },
}))

const tempNote = '构成与网格：一份版式笔记.md', tempPdf = '群论讲义.pdf'
const encode = ({ name, type, data }) => ({ name, type, b64: Buffer.from(data).toString('base64') })
const temporary = [{ name: tempPdf, type: 'application/pdf', data: tocBook(40) }, { name: tempNote, type: 'text/markdown', data: NOTES[tempNote] }].map(encode)

async function prepare(page, theme, style) {
  const setup = origin + '/shots-184.html'
  await page.route(setup, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>184</title>' }))
  await page.goto(setup)
  await page.evaluate(async ({ temporary, theme, style }) => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const { defaultPreferences, saveSettings } = await import('/src/settings/index.ts')
    const prefs = defaultPreferences()
    Object.assign(prefs.appearance, { theme, style, libraryView: 'list' })
    prefs.appearance.manifold.loops = ['machine']
    prefs.assistant.predictQuestions = false
    await saveSettings(prefs)
    await library.setSetting('samples-seeded', 'true')
    const decode = ({ name, type, b64 }) => new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name, { type })
    await importDroppedDocuments(temporary.map(decode))
  }, { temporary, theme, style })
  await page.goto(origin)
  // 文档库没摊开就点开（有的风格一进来就是摊开的）。
  const crumbs = page.locator('html[data-theme="' + theme + '"] .breadcrumb-toggle')
  await crumbs.waitFor()
  if (await crumbs.getAttribute('aria-pressed') === 'false') await crumbs.click()
  await page.getByRole('button', { name: '打开 ' + tempPdf, exact: true }).first().waitFor()
}

const taken = [], errors = [], blocked = [], measures = []
async function capture(page, theme) {
  const light = theme === 'light'
  const suffix = light ? '' : '-dark'
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const settle = async () => {
    await page.mouse.move(page.viewportSize().width / 2, 4)
    await sleep(850)
    await page.evaluate(() => document.fonts.ready.then(() => true))
  }
  async function save(name, clip) {
    const file = name + suffix + '.png'
    await page.screenshot({ path: join(out, file), caret: 'hide', ...(clip ? { clip } : {}) })
    taken.push(file)
    console.log('拍', file)
  }
  // 阅读助手一栏：整栏宽，往左多带一点阅读区（看清边界），从顶栏下沿往上多带一点；height 不写就到窗口底。
  async function paneClip(height, lead = 56) {
    const view = page.viewportSize()
    const box = await page.locator('.ai-panel').first().boundingBox()
    const x = Math.max(0, box.x - lead), y = Math.max(0, box.y - 10)
    return { x, y, width: Math.min(view.width - x, box.width + lead), height: Math.min(height || view.height, view.height - y) }
  }
  // 量：顶栏高度、网页槽到这张纸（.ai-pane）和这一栏（.ai-panel）四边的距离、图标格和关闭的大小、站名和主机名是否看得见。
  const measure = name => page.evaluate(name => {
    const pane = document.querySelector('.web-pane')
    if (!pane) return null
    const box = el => el.getBoundingClientRect(), n = value => Math.round(value * 100) / 100
    const p = box(pane), panel = box(pane.closest('.ai-panel')), header = box(pane.querySelector('.web-header')), slot = box(pane.querySelector('.web-slot'))
    const cells = [...pane.querySelectorAll('.segment')].map(box), close = box(pane.querySelector('.close-assistant'))
    const title = pane.querySelector('.web-title'), frame = title.getBoundingClientRect()
    const seen = el => { if (!el) return null; const r = box(el); return r.width > 1 && r.top < frame.bottom - 2 && frame.width > 1 }
    const label = pane.querySelector('.web-name'), host = pane.querySelector('.web-host')
    return {
      name, pane: n(p.width), panel: n(panel.width), header: n(header.height), top: n(slot.top - p.top),
      left: n(slot.left - p.left), right: n(p.right - slot.right), bottom: n(p.bottom - slot.bottom),
      panelLeft: n(slot.left - panel.left), panelRight: n(panel.right - slot.right), panelBottom: n(panel.bottom - slot.bottom),
      share: n(slot.width * slot.height / (panel.width * panel.height)),
      rows: new Set(cells.map(r => Math.round(r.top))).size, cells: cells.length,
      cell: [n(Math.min(...cells.map(r => r.width))), n(Math.min(...cells.map(r => r.height)))], close: [n(close.width), n(close.height)],
      inside: cells.every(r => r.left >= p.left - .5 && r.right <= close.left + .5) && close.right <= p.right + .5,
      label: seen(label), clipped: label.scrollWidth > label.clientWidth + 1, host: seen(host),
    }
  }, name)
  async function shot(name, { crop = 0, full = false, top = false, pane = true } = {}) {
    await settle()
    const measured = await measure(name + suffix)
    if (measured) { measures.push(measured); console.log('量', JSON.stringify(measured)) }
    if (full) await save(name + '-full')
    if (!pane) return
    const clip = await paneClip(crop)
    if (top) { clip.height += clip.y; clip.y = 0 }
    await save(name, clip)
  }
  const web = page.locator('.web-pane')
  // 状态发给当前这一站的那一页（同一站再打开时沿用它原来的页）。
  const mock = (phase, host) => page.evaluate(([phase, host]) => {
    const pages = window.webMock.pages, site = document.querySelector('.web-pane')?.dataset.site
    const id = Object.keys(pages).find(id => pages[id].site === site)
    window.webMock.state(phase, id ? Number(id) : undefined, host)
  }, [phase, host])
  // 原生网页的替身：中性的一页，几条灰条，正好盖住网页槽（和原生窗口一样是个直角矩形，压在所有东西上面）。
  const standIn = (on, dark = !light) => page.evaluate(({ on, dark }) => {
    document.querySelector('.native-standin')?.remove()
    if (!on) return
    const { left, top, width, height } = document.querySelector('.web-slot').getBoundingClientRect()
    const ink = dark ? '#3a3a3a' : '#e9e9e9', bg = dark ? '#212121' : '#ffffff', soft = dark ? '#2f2f2f' : '#f4f4f4'
    const node = document.createElement('div')
    node.className = 'native-standin'
    node.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px;z-index:9000;background:${bg};pointer-events:none;font:0/0 a;overflow:hidden`
    const bar = (x, y, w, h, c, r = 10) => `<i style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${c};border-radius:${r}px"></i>`
    const column = Math.min(720, width - 48), x0 = (width - column) / 2, right = x0 + column
    node.innerHTML = bar(16, 16, 26, 26, ink, 8) + bar(width - 42, 16, 26, 26, ink, 13)
      + bar(right - Math.min(260, column * .6), 96, Math.min(260, column * .6), 44, soft, 20)
      + bar(x0, 176, column * .92, 12, ink, 6) + bar(x0, 200, column * .84, 12, ink, 6) + bar(x0, 224, column * .7, 12, ink, 6)
      + bar(x0, 266, column * .88, 12, ink, 6) + bar(x0, 290, column * .5, 12, ink, 6)
      + bar(right - Math.min(190, column * .45), 356, Math.min(190, column * .45), 44, soft, 20)
      + bar(x0, 436, column * .8, 12, ink, 6) + bar(x0, 460, column * .62, 12, ink, 6)
      + bar(x0, height - 122, column, 96, soft, 26)
    document.body.append(node)
  }, { on, dark })
  // 直接改这一栏的宽度（同拖动松手后写回的数据），不必关了再开。
  const setWidth = async width => {
    await page.evaluate(width => {
      const state = document.querySelector('#app').__vue_app__._instance.setupState
      for (const panel of state.aiPanels) panel.width = width
    }, width)
    await sleep(500)
  }
  const defaultWidth = () => page.evaluate(() => Math.min(420, Math.max(320, Math.round(innerWidth * .27))))
  const toWeb = async site => {
    await switcher.click()
    await page.locator('.assistant-menu').getByRole('menuitemradio', { name: site, exact: true }).click()
    await web.waitFor()
    await sleep(120)
  }
  const shown = async (host = '') => {
    await mock('content', host)
    await page.waitForFunction(() => window.webMock.visible)
    await standIn(true)
  }

  await prepare(page, theme, STYLES[0])
  await page.evaluate(() => { window.webMock.holdReady = true })
  await page.getByRole('button', { name: '打开 ' + tempPdf, exact: true }).first().click()
  await page.locator('.page-ready').first().waitFor({ timeout: 60000 })
  await page.locator('.ai-toggle').click()
  const switcher = page.locator('.ai-pane:not(.web-pane)').getByRole('button', { name: '切换阅读助手', exact: true })
  await switcher.waitFor()

  for (const style of STYLES) {
    const tag = style === 'constructivist' ? 'cx' : style
    await setAppearance(page, { style })
    await switcher.waitFor()
    await setWidth(await defaultWidth())

    if (SCENES.includes('builtin')) {
      await shot(`${tag}-10-builtin`, { crop: 380, full: true })
      await switcher.click()
      await page.locator('.assistant-menu').getByRole('menuitemradio', { name: 'ChatGPT' }).waitFor()
      await shot(`${tag}-11-builtin-menu`, { crop: 420 })
      await page.keyboard.press('Escape')
      await page.locator('.assistant-menu').waitFor({ state: 'detached' })
    }

    if (SCENES.includes('states')) {
      // 主人的宽度（约 800）：加载中、已显示（整窗 + 一栏）、跳到别的主机、失败。
      await setWidth(800)
      await toWeb('ChatGPT')
      await mock('loading', '')
      await page.waitForFunction(() => !window.webMock.visible)
      await shot(`${tag}-20-loading-800`, { full: true })
      await shown('chatgpt.com')
      await shot(`${tag}-21-shown-800`, { full: true })
      await shot(`${tag}-21-shown-800-top`, { crop: 300 })
      await shown('auth.openai.com')
      await shot(`${tag}-22-host-800-top`, { crop: 220 })
      await standIn(false)
      await mock('failed', '')
      await page.waitForFunction(() => !window.webMock.visible)
      await shot(`${tag}-23-failed-800`)
      // 网页自己是深色（浅色应用里）或浅色（深色应用里）时。
      await shown('chatgpt.com')
      await standIn(true, light)
      await shot(`${tag}-24-shown-800-otherpage`, { crop: 520 })
      await standIn(false)
      await button(web, '返回内置助手').click()
      await switcher.waitFor()
    }

    if (SCENES.includes('widths')) {
      // 350：站名还在、主机名已经放不下（藏起来）的那一档。
      for (const [width, site] of [[1100, 'Claude'], [575, 'Gemini'], [await defaultWidth(), 'DeepSeek'], [350, 'ChatGPT'], [300, 'Claude']]) {
        await setWidth(width)
        await toWeb(site)
        await shown(width === 300 ? 'login.example.org' : width === 350 ? 'auth.openai.com' : '')
        await shot(`${tag}-30-shown-${width}`, { crop: width > 1000 ? 0 : 620, full: width === 1100 })
        if (width === 300 || width === 1100) {
          await standIn(false)
          await mock('loading', '')
          await page.waitForFunction(() => !window.webMock.visible)
          await shot(`${tag}-31-loading-${width}`, { crop: 760 })
        }
        await standIn(false)
        await button(web, '返回内置助手').click()
        await switcher.waitFor()
      }
      await setWidth(await defaultWidth())
    }

    if (SCENES.includes('focus')) {
      // 键盘：Tab 进到当前站，右键挪到下一格（提示画在栏的上方）；自定义站用主机名当名字。
      await setWidth(575)
      await toWeb('ChatGPT')
      await shown('chatgpt.com')
      await page.keyboard.press('Shift')
      await web.locator('[aria-pressed="true"]').focus()
      await page.keyboard.press('ArrowRight')
      await shot(`${tag}-40-focus-575-top`, { crop: 200, top: true })
      await web.getByRole('button', { name: 'DeepSeek', exact: true }).hover()
      await sleep(900)
      await page.screenshot({ path: join(out, `${tag}-41-hover-575-top${suffix}.png`), clip: await paneClip(200).then(clip => ({ ...clip, height: clip.height + clip.y, y: 0 })) })
      taken.push(`${tag}-41-hover-575-top${suffix}.png`)
      await standIn(false)
      await button(web, '返回内置助手').click()
      await switcher.waitFor()
      await setWidth(await defaultWidth())
    }
  }

  if (SCENES.includes('settings')) {
    for (const style of STYLES) {
      const tag = style === 'constructivist' ? 'cx' : style
      await setAppearance(page, { style })
      const dialog = await openSettings(page, '阅读')
      const row = dialog.locator('.bridge-row')
      await row.scrollIntoViewIfNeeded()
      await settle()
      const box = await dialog.boundingBox()
      await save(`${tag}-60-settings-bridge`, box)
      const install = row.getByRole('button', { name: '安装扩展', exact: true })
      if (await install.count()) {
        await install.click()
        await sleep(700)
        await row.scrollIntoViewIfNeeded()
        await settle()
        await save(`${tag}-61-settings-bridge-steps`, await dialog.boundingBox())
      }
      await closeSettings(page)
    }
  }

  if (SCENES.includes('min')) {
    // 最小窗口：阅读助手这一栏只有 290 px（铅笔草稿里内置助手的顶栏是 256 px）。
    await page.setViewportSize({ width: 1000, height: 680 })
    for (const style of STYLES) {
      const tag = style === 'constructivist' ? 'cx' : style
      await setAppearance(page, { style })
      await switcher.waitFor()
      await shot(`${tag}-50-min-builtin`, { crop: 150 })
      await toWeb('DeepSeek')
      await shown('login.example.org')
      await shot(`${tag}-51-min-shown`, { full: style === STYLES[0] })
      await standIn(false)
      await mock('failed', '')
      await page.waitForFunction(() => !window.webMock.visible)
      await shot(`${tag}-52-min-failed`)
      await button(web, '返回内置助手').click()
      await switcher.waitFor()
    }
    await page.setViewportSize({ width: 2576, height: 1378 })
  }
}

// 图标的放大图：另开一页，3 倍像素密度，只裁顶栏那一排、菜单和加载面上的大图标。
async function icons(page, theme) {
  const suffix = theme === 'light' ? '' : '-dark'
  const web = page.locator('.web-pane')
  await prepare(page, theme, STYLES[0])
  await page.evaluate(() => { window.webMock.holdReady = true })
  await page.getByRole('button', { name: '打开 ' + tempPdf, exact: true }).first().click()
  await page.locator('.page-ready').first().waitFor({ timeout: 60000 })
  await page.locator('.ai-toggle').click()
  const switcher = page.locator('.ai-pane:not(.web-pane)').getByRole('button', { name: '切换阅读助手', exact: true })
  await switcher.waitFor()
  const save = async (name, locator, pad = 10) => {
    await page.mouse.move(8, 300)
    await sleep(700)
    const box = await locator.boundingBox()
    const file = name + suffix + '.png'
    await page.screenshot({ path: join(out, file), clip: { x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 } })
    taken.push(file)
    console.log('拍', file)
  }
  for (const style of STYLES) {
    const tag = style === 'constructivist' ? 'cx' : style
    await setAppearance(page, { style })
    await switcher.click()
    const menu = page.locator('.assistant-menu')
    await menu.getByRole('menuitemradio', { name: 'ChatGPT' }).waitFor()
    await sleep(400)
    await save(`${tag}-70-icons-menu`, menu, 14)
    await menu.getByRole('menuitemradio', { name: 'Gemini', exact: true }).click()
    await web.waitFor()
    await sleep(200)
    await page.evaluate(() => {
      const pages = window.webMock.pages, id = Object.keys(pages).find(id => pages[id].site === 'gemini')
      window.webMock.state('loading', Number(id), '')
    })
    await page.waitForFunction(() => !window.webMock.visible)
    await save(`${tag}-71-icons-header`, web.locator('.web-header'), 12)
    await save(`${tag}-72-icons-placard`, web.locator('.placard'), 40)
    await web.getByRole('button', { name: '返回内置助手', exact: true }).click()
    await switcher.waitFor()
  }
}

await server.listen()
let browser
try {
  browser = await launch(GPU_ARGS)
  for (const theme of THEMES) {
    const session = await newSession(browser, { allowed: [origin], width: 2576, height: 1378, colorScheme: theme, tag: () => theme })
    try {
      await capture(session.page, theme)
    } catch (error) {
      await session.page.screenshot({ path: join(out, `failed-${theme}.png`) }).catch(() => {})
      console.error('页面报错', JSON.stringify(session.errors, null, 1))
      throw error
    } finally {
      errors.push(...session.errors)
      blocked.push(...session.blocked)
      await session.context.close()
    }
    if (!SCENES.includes('icons')) continue
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: 3, colorScheme: theme })
    await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} })
    const page = await context.newPage()
    page.setDefaultTimeout(30000)
    page.on('pageerror', error => errors.push({ scenario: theme + ' icons', kind: 'pageerror', text: String(error?.stack || error).slice(0, 600) }))
    await page.route(/^(https?|wss?):\/\//, route => route.request().url().startsWith(origin) ? route.continue() : route.abort())
    try {
      await icons(page, theme)
    } finally {
      await context.close()
    }
  }
} finally {
  writeFileSync(join(out, 'shots.json'), JSON.stringify({ taken, errors, blocked, measures }, null, 2))
  await browser?.close()
  await server.close()
}

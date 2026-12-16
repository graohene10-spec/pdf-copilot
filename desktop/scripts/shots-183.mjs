// npm run ui-check -- shots-183 out=../.astra/shots
// 阅读助手切换与网页助手的设计图：构成主义深浅两套的每个状态（2576×1378，主人的用法），外加其余几种风格各一张。
// 无头浏览器里没有原生网页：「已显示」那几张在网页槽的位置盖一块中性的替身页（灰条，不含任何站点的标志或名字）。
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { GPU_ARGS, launch, openSettings, closeSettings, setAppearance } from './constructivist/lib.mjs'
import { GROUPS, LOOSE, LONG, PROGRESS, STARRED, TAGS, libraryDocuments } from './constructivist/owner-library-data.mjs'
import { NOTES } from './constructivist/fixtures/live-data.mjs'
import { newSession, outDir, sleep, viteOptions, vitePort } from './ui-check/lib.mjs'

const out = outDir('../.astra/out/checks/shots-183')
const port = vitePort(1713), origin = 'http://127.0.0.1:' + port
const server = await createServer(viteOptions('shots-183', {
  cacheDir: join(out, 'vite'),
  resolve: { alias: { './web-assistant-bridge.ts': join(import.meta.dirname, 'fixtures/web-assistant-bridge.mjs').replaceAll('\\', '/') } },
  server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false },
}))

const groups = {
  原子物理: [...GROUPS.原子物理, 'Atomic Spectra.pdf'],
  课程资料: [...GROUPS.数据结构, ...GROUPS.课题, ...LOOSE.filter(name => name !== LONG),
    '概率论讲义 · 第二版.pdf', '实分析.pdf', '量子力学习题集.pdf', 'Lecture Notes on Optics.pdf', '数值方法.md'],
  '群论/李代数': [...GROUPS['群论/李代数'], LONG, 'Lie Groups.pdf', '表示论习题.md'],
}
const tempNote = '构成与网格：一份版式笔记.md', tempPdf = 'Fourier Analysis.pdf'
const encode = ({ name, type, data }) => ({ name, type, b64: Buffer.from(data).toString('base64') })
const files = libraryDocuments(groups, []).map(encode)
const temporary = [...libraryDocuments({}, [tempPdf]), { name: tempNote, type: 'text/markdown', data: NOTES[tempNote] }].map(encode)

async function prepare(page, theme) {
  const setup = origin + '/shots-183.html'
  await page.route(setup, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>183</title>' }))
  await page.goto(setup)
  await page.evaluate(async ({ files, temporary, groups, theme, PROGRESS, STARRED, TAGS }) => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const { createGroup, assignGroup } = await import('/src/library/groups.ts')
    const { defaultPreferences, saveSettings } = await import('/src/settings/index.ts')
    const prefs = defaultPreferences()
    Object.assign(prefs.appearance, { theme, style: 'constructivist', libraryView: 'list' })
    prefs.appearance.manifold.loops = ['machine']
    prefs.assistant.predictQuestions = false
    await saveSettings(prefs)
    await library.setSetting('samples-seeded', 'true')
    const decode = ({ name, type, b64 }) => new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name, { type })
    for (const { id, kind } of await importDroppedDocuments(temporary.map(decode), 'temporary')) {
      const position = kind === 'pdf' ? { page: 1 } : { line: 1, progress: 0 }
      await library.setSetting('bookmarks.v1.' + id, JSON.stringify([{ id, name: '书签', position, createdAt: Date.now() }]))
    }
    const docs = await importDroppedDocuments(files.map(decode))
    await library.setSetting('library.order.v1', JSON.stringify(docs.map(doc => doc.id)))
    const ids = new Map(docs.map(doc => [doc.name, doc.id]))
    for (const [name, names] of Object.entries(groups)) {
      const group = await createGroup(name)
      await assignGroup(names.map(file => ids.get(file)), group.id)
    }
    for (const [name, progress] of Object.entries(PROGRESS)) await library.update(ids.get(name), { progress })
    for (const name of STARRED) await library.update(ids.get(name), { starred: true })
    for (const [name, tags] of Object.entries(TAGS)) await library.update(ids.get(name), { tags })
  }, { files, temporary, groups, theme, PROGRESS, STARRED, TAGS })
  await page.goto(origin)
  await page.locator('html[data-cx="constructivist"][data-theme="' + theme + '"] .breadcrumb-toggle[aria-pressed="false"]').click()
  await page.getByRole('button', { name: '收起 课程资料' }).click()
  await page.getByRole('button', { name: '展开 临时' }).click()
}

const taken = [], errors = [], blocked = []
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
  // 阅读助手一栏：整栏宽、从顶栏下沿起往下 height 像素（再往左多带一点阅读区，看清边界）。
  async function paneClip(height = 560) {
    const box = await page.locator('.ai-panel').first().boundingBox()
    return { x: Math.max(0, box.x - 60), y: Math.max(0, box.y - 6), width: Math.min(2576, box.width + 60), height }
  }
  async function shot(name, { crop = 560, full = true, top = false } = {}) {
    await settle()
    if (full) await save(name)
    if (!crop) return
    const clip = await paneClip(crop)
    // top：从窗口顶上拍起（标题栏里的提示画在栏的上方）。
    if (top) { clip.height += clip.y; clip.y = 0 }
    await save(name + '-crop', clip)
  }
  const web = page.locator('.web-pane')
  const mock = (phase, host) => web.evaluate((pane, [phase, host]) => {
    const pages = window.webMock.pages
    const id = Object.keys(pages).find(id => pages[id].site === pane.dataset.site)
    window.webMock.state(phase, Number(id), host)
  }, [phase, host])
  // 原生网页的替身：中性的浅色（深色）整页、几条灰条，盖在网页槽里面（槽的边框以内）。
  const standIn = on => page.evaluate(({ on, dark }) => {
    document.querySelector('.native-standin')?.remove()
    if (!on) return
    const { left, top, width, height } = document.querySelector('.web-slot').getBoundingClientRect()
    const ink = dark ? '#3a3a3a' : '#ececec', bg = dark ? '#212121' : '#ffffff', soft = dark ? '#2f2f2f' : '#f4f4f4'
    const node = document.createElement('div')
    node.className = 'native-standin'
    node.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px;z-index:9000;background:${bg};pointer-events:none;font:0/0 a`
    const bar = (x, y, w, h, c, r = 10) => `<i style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${c};border-radius:${r}px"></i>`
    const right = width - 24
    node.innerHTML = bar(16, 18, 22, 22, ink, 6) + bar(width - 38, 18, 22, 22, ink, 11)
      + bar(right - 210, 90, 210, 40, soft, 18)
      + bar(24, 160, Math.min(330, width - 60), 12, ink, 6) + bar(24, 184, Math.min(300, width - 80), 12, ink, 6) + bar(24, 208, Math.min(250, width - 110), 12, ink, 6)
      + bar(24, 248, Math.min(320, width - 60), 12, ink, 6) + bar(24, 272, Math.min(180, width - 120), 12, ink, 6)
      + bar(right - 160, 330, 160, 40, soft, 18)
      + bar(16, height - 110, width - 32, 92, soft, 22)
    document.body.append(node)
  }, { on, dark: !light })

  await prepare(page, theme)
  // 由场景推进加载状态，避免自动 ready 覆盖正在拍摄的加载面。
  await page.evaluate(() => { window.webMock.holdReady = true })
  const note = button(page.locator('.temp-shelf'), tempNote)
  await note.click()
  await page.locator('.markdown-paper:visible').getByRole('heading', { name: '构成与网格', exact: true }).waitFor()

  // ---- 内置助手：收起的开关、打开的菜单 ----
  await page.locator('.ai-toggle').click()
  const switcher = page.locator('.ai-pane:not(.web-pane)').getByRole('button', { name: '切换阅读助手', exact: true })
  await switcher.waitFor()
  await shot('20-builtin', { crop: 360 })
  await page.keyboard.press('Shift')
  await switcher.focus()
  await shot('20-builtin-focus', { crop: 120, full: false, top: true })
  await switcher.click()
  await page.locator('.assistant-menu').getByRole('menuitemradio', { name: 'ChatGPT' }).waitFor()
  await shot('21-builtin-open', { crop: 420 })
  await page.locator('.assistant-menu').getByRole('menuitemradio', { name: 'ChatGPT' }).click()

  // ---- 网页助手：加载中、已显示、跨站主机名、失败 ----
  await web.waitFor()
  await page.waitForFunction(() => window.webMock.visible)
  await mock('loading', '')
  await page.waitForFunction(() => !window.webMock.visible)
  await shot('22-web-loading', { crop: 900 })
  await mock('content', 'chatgpt.com')
  await page.waitForFunction(() => window.webMock.visible)
  await standIn(true)
  await shot('23-web-shown', { crop: 560 })
  await mock('content', 'auth.openai.com')
  await shot('24-web-host', { crop: 240, full: !light })
  await standIn(false)
  await mock('failed', 'auth.openai.com')
  await page.waitForFunction(() => !window.webMock.visible)
  await shot('25-web-failed', { crop: 900 })

  // ---- 键盘：Tab 进到当前站，右键挪到下一格 ----
  await page.keyboard.press('Shift')
  await web.locator('[aria-pressed="true"]').focus()
  await page.keyboard.press('ArrowRight')
  await shot('26-web-focus', { crop: 240, full: false, top: true })
  await page.locator('.markdown-paper:visible p').first().click()

  // 一键换站：点 Claude（标题、方块、加载面跟着换）。
  await button(web, 'Claude').click()
  await web.locator('[aria-pressed=true] .site-mark[data-site=claude]').waitFor()
  await page.waitForFunction(() => window.webMock.visible)
  await mock('loading', '')
  await shot('27-web-switch-claude', { crop: 900, full: false })

  // ---- 拖至最窄（300px） ----
  await page.evaluate(() => localStorage.setItem('kaizhi.assistant.width', '300'))
  await button(web, '关闭阅读助手').click()
  await web.waitFor({ state: 'detached' })
  await page.locator('.ai-toggle').click()
  await web.locator('.web-frame .web-mount .web-slot').waitFor()
  await mock('content', 'login.example.org')
  await page.waitForFunction(() => window.webMock.visible)
  await standIn(true)
  await shot('28-narrow-web-host', { crop: 300, full: false })
  await standIn(false)
  await mock('loading', '')
  await shot('28-narrow-web-loading', { crop: 900 })
  await button(web, '返回内置助手').click()
  await switcher.waitFor()
  await switcher.click()
  await page.locator('.assistant-menu').waitFor()
  await shot('29-narrow-builtin-open', { crop: 420, full: false })
  await page.keyboard.press('Escape')
  await page.locator('.assistant-menu').waitFor({ state: 'detached' })
  await page.evaluate(() => localStorage.removeItem('kaizhi.assistant.width'))
  await button(page.locator('.ai-pane'), '关闭阅读助手').click()
  await page.locator('.ai-pane').waitFor({ state: 'detached' })

  // ---- 自定义站：名字用主机名 ----
  await page.evaluate(async () => {
    const { useSettings } = await import('/src/settings/index.ts')
    const s = useSettings()
    const value = JSON.parse(JSON.stringify(s.preferences.value))
    value.assistant.customUrl = 'https://chat.example.org/'
    await s.save(value)
  })
  await page.locator('.ai-toggle').click()
  await switcher.click()
  await page.locator('.assistant-menu').getByRole('menuitemradio', { name: '自定义' }).click()
  await web.waitFor()
  await page.waitForFunction(() => window.webMock.visible)
  await mock('loading', '')
  await shot('30-web-custom', { crop: 900, full: false })
  await button(web, '返回内置助手').click()
  await switcher.waitFor()

  // ---- 设置 → AI ----
  const dialog = await openSettings(page, 'AI')
  await dialog.getByLabel('默认阅读助手', { exact: true }).waitFor()
  await settle()
  await save('31-settings-ai')
  await closeSettings(page)

  // ---- 其余几种风格（浅色）：网页助手加载面 + 内置菜单 ----
  if (light) {
    for (const style of ['glass', 'crystal', 'warm', 'sketch']) {
      await setAppearance(page, { style })
      await switcher.waitFor()
      await switcher.click()
      await page.locator('.assistant-menu').waitFor()
      await shot(`40-${style}-builtin-open`, { crop: 420, full: false })
      await page.locator('.assistant-menu').getByRole('menuitemradio', { name: 'Gemini' }).click()
      await web.waitFor()
      await page.waitForFunction(() => window.webMock.visible)
      await mock('loading', '')
      await shot(`41-${style}-web-loading`, { crop: 900 })
      await mock('content', 'gemini.google.com')
      await page.waitForFunction(() => window.webMock.visible)
      await standIn(true)
      await shot(`42-${style}-web-shown`, { crop: 240, full: false })
      await standIn(false)
      await button(web, '返回内置助手').click()
    }
    await setAppearance(page, { style: 'constructivist' })
  }

  // ---- 最小窗口 ----
  await page.setViewportSize({ width: 1000, height: 680 })
  await setAppearance(page, { style: 'sketch' })
  await switcher.waitFor()
  await shot('32-minimum-builtin', { crop: 100, full: false })
  await switcher.click()
  await page.locator('.assistant-menu').getByRole('menuitemradio', { name: 'DeepSeek' }).click()
  await page.waitForFunction(() => window.webMock.visible)
  await mock('content', 'login.example.org')
  await web.locator('.web-host').waitFor()
  await shot('33-minimum-web-host', { crop: 100, full: false })
}

await server.listen()
let browser
try {
  browser = await launch(GPU_ARGS)
  for (const theme of ['light', 'dark']) {
    const session = await newSession(browser, { allowed: [origin], width: 2576, height: 1378, colorScheme: theme, tag: () => theme })
    try {
      await capture(session.page, theme)
    } finally {
      errors.push(...session.errors)
      blocked.push(...session.blocked)
      await session.context.close()
    }
  }
} finally {
  writeFileSync(join(out, 'shots.json'), JSON.stringify({ taken, errors, blocked }, null, 2))
  await browser?.close()
  await server.close()
}

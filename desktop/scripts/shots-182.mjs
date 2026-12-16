// npm run ui-check -- shots-182 out=../.astra/out/checks
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { GPU_ARGS, launch, openSettings, closeSettings, setAppearance } from './constructivist/lib.mjs'
import { GROUPS, LOOSE, LONG, PROGRESS, STARRED, TAGS, libraryDocuments } from './constructivist/owner-library-data.mjs'
import { NOTES } from './constructivist/fixtures/live-data.mjs'
import { newSession, outDir, sleep, viteOptions, vitePort } from './ui-check/lib.mjs'

const out = outDir('../.astra/out/checks/shots-182')
const port = vitePort(1712), origin = 'http://127.0.0.1:' + port
const server = await createServer(viteOptions('shots-182', {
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
  const setup = origin + '/shots-182.html'
  await page.route(setup, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>182</title>' }))
  await page.goto(setup)
  const defaultStyle = await page.evaluate(async ({ files, temporary, groups, theme, PROGRESS, STARRED, TAGS }) => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    const { createGroup, assignGroup } = await import('/src/library/groups.ts')
    const { defaultPreferences, saveSettings } = await import('/src/settings/index.ts')
    const prefs = defaultPreferences(), style = prefs.appearance.style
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
    return style
  }, { files, temporary, groups, theme, PROGRESS, STARRED, TAGS })
  await page.goto(origin)
  await page.locator('html[data-cx="constructivist"][data-theme="' + theme + '"] .breadcrumb-toggle[aria-pressed="false"]').click()
  await page.getByRole('button', { name: '收起 课程资料' }).click()
  await page.getByRole('button', { name: '展开 临时' }).click()
  return defaultStyle
}

const taken = [], errors = [], blocked = []
async function capture(page, theme) {
  const light = theme === 'light'
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  async function shot(name, ...targets) {
    await page.mouse.move(1288, 4)
    for (const target of targets) await target.waitFor()
    await sleep(850)
    await page.evaluate(() => document.fonts.ready.then(() => true))
    const file = name + (light ? '' : '-dark') + '.png'
    await page.screenshot({ path: join(out, file), caret: 'hide' })
    taken.push(file)
    console.log('拍', file)
  }

  const defaultStyle = await prepare(page, theme)
  const shelf = page.locator('.temp-shelf')
  const note = button(shelf, tempNote)
  async function libraryShot(name, view) {
    const collection = page.locator('.document-collection.' + view)
    await collection.waitFor()
    await shelf.scrollIntoViewIfNeeded()
    await shot(name, button(collection, '收起 原子物理'), button(collection, '展开 课程资料'),
      button(collection, '收起 群论/李代数'), note, button(shelf, tempPdf))
  }
  await libraryShot('01-list-groups', 'list')
  if (light) {
    await setAppearance(page, { libraryView: 'grid' })
    await libraryShot('02-cards-groups', 'grid')
    await setAppearance(page, { libraryView: 'list', style: defaultStyle })
    await libraryShot('03-list-groups-default', 'list')
    await setAppearance(page, { style: 'constructivist' })
  }

  const dialog = await openSettings(page, '阅读')
  const bridge = dialog.locator('.bridge-row')
  await bridge.scrollIntoViewIfNeeded()
  await shot('07-settings-reading', dialog.getByLabel('导入方式', { exact: true }), bridge.getByText('浏览器 PDF 跳转'))
  await button(dialog.locator('.settings-tabs'), 'AI').click()
  const clear = button(dialog, '清除网页登录')
  await shot('08-settings-ai', dialog.getByLabel('默认阅读助手', { exact: true }), dialog.getByLabel('自定义网址', { exact: true }), clear)
  if (light) {
    await clear.click()
    const pair = dialog.locator('.confirm-pair')
    await shot('09-settings-ai-confirm', button(pair, '确认清除'), button(pair, '取消'))
    await button(pair, '取消').click()
  }
  await closeSettings(page)

  await note.click()
  const paper = page.locator('.markdown-paper:visible')
  await paper.getByRole('heading', { name: '构成与网格', exact: true }).waitFor()
  const tab = page.locator('[role="tab"][aria-selected="true"][aria-description^="临时"]')
  await tab.click({ button: 'right' })
  await shot('04-temp-tab', tab.locator('svg:not(.permanent)'), page.locator('.context-menu button:first-of-type').getByText('加入文档库', { exact: true }))
  await page.keyboard.press('Escape')
  await page.locator('.context-menu').waitFor({ state: 'detached' })

  await page.locator('.ai-toggle').click()
  await button(page, '切换阅读助手').click()
  const option = name => page.locator('.assistant-menu').getByRole('menuitemradio', { name, exact: true })
  await shot('10-assistant-switch', ...['内置', 'Claude', 'ChatGPT', 'Gemini', 'DeepSeek', '自定义'].map(option))
  await option('ChatGPT').click()
  const web = page.locator('.web-pane')
  await page.waitForFunction(() => window.webMock.visible)
  await shot('11-web-pane', button(web, '返回内置助手'), web.getByRole('toolbar', { name: '切换阅读助手' }).locator('[aria-pressed="true"] .site-mark'), web.locator('.web-frame .web-mount .web-slot'))
  await button(web, '关闭阅读助手').click()
  await web.waitFor({ state: 'detached' })

  async function importShot(name, file, title, label, action) {
    const chooser = page.waitForEvent('filechooser')
    await page.locator('.import-button').click()
    await (await chooser).setFiles({ name: file, mimeType: 'text/markdown', buffer: Buffer.from(NOTES[file]) })
    const notice = page.locator('.import-notice:not(.toast-leave-active)')
    await paper.getByRole('heading', { name: title, exact: true }).waitFor()
    await shot(name, notice.getByText(label, { exact: true }), button(notice, action))
  }
  await importShot('05-import-notice-library', '线性代数复习提纲.md', '线性代数复习提纲', '已加入文档库', '临时打开')
  if (light) {
    await page.evaluate(async () => {
      const { useSettings } = await import('/src/settings/index.ts')
      const settings = useSettings()
      await settings.save({ ...settings.preferences.value, importMode: 'temporary' })
    })
    await importShot('06-import-notice-temporary', '读书会：信息论第三章.md', '信息论 · 第三章', '临时打开', '加入文档库')
  }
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

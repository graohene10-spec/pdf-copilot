// 文档库分组标题的设计图：五种风格、深浅、列表与卡片，展开 / 收起 / 悬停 / 键盘焦点 / 长组名 / 临时组 / 单组筛选。
//   npm run ui-check -- groups-design out=../.astra/shots
// 只拍一部分：在 ../.astra/design-scope.txt 写风格名（空格分隔，例如 constructivist sketch），没有这个文件就全拍。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { GPU_ARGS, launch, setAppearance } from './constructivist/lib.mjs'
import { GROUPS, LOOSE, LONG, PROGRESS, STARRED, TAGS, libraryDocuments } from './constructivist/owner-library-data.mjs'
import { NOTES } from './constructivist/fixtures/live-data.mjs'
import { newSession, outDir, sleep, viteOptions, vitePort } from './ui-check/lib.mjs'

const out = outDir('../.astra/shots/groups-design')
const port = vitePort(1712), origin = 'http://127.0.0.1:' + port
const server = await createServer(viteOptions('groups-design', {
  cacheDir: join(out, 'vite'),
  resolve: { alias: { './web-assistant-bridge.ts': join(import.meta.dirname, 'fixtures/web-assistant-bridge.mjs').replaceAll('\\', '/') } },
  server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false },
}))
const scopeFile = join(import.meta.dirname, '../../.astra/design-scope.txt')
const scope = existsSync(scopeFile) ? readFileSync(scopeFile, 'utf8').split(/\s+/).filter(Boolean) : []
const pick = list => list.some(item => scope.includes(item)) ? list.filter(item => scope.includes(item)) : list
const STYLES = pick(['constructivist', 'sketch', 'warm', 'glass', 'crystal']), THEMES = pick(['light', 'dark'])

const LONG_GROUP = '二〇二六年秋季学期 · 李群与李代数讨论班的全部讲义、习题解答与参考资料汇编'
// 顺序：不分组的在前（主人的用法），然后四个分组、一个长名字的组，最后一份不分组的接在组后面。
const groups = { 课题: GROUPS.课题, '群论/李代数': GROUPS['群论/李代数'], 数据结构: GROUPS.数据结构, 原子物理: GROUPS.原子物理, [LONG_GROUP]: ['Lie Groups.pdf', '表示论习题.md'] }
const loose = LOOSE.filter(name => name !== '周报 12 月第 1 周.md')
const tail = ['周报 12 月第 1 周.md']
const order = [...loose, ...Object.values(groups).flat(), ...tail]
const tempNote = '构成与网格：一份版式笔记.md', tempPdf = 'Fourier Analysis.pdf'
const encode = ({ name, type, data }) => ({ name, type, b64: Buffer.from(data).toString('base64') })
const files = libraryDocuments(groups, [...loose, ...tail]).map(encode)
const temporary = [...libraryDocuments({}, [tempPdf]), { name: tempNote, type: 'text/markdown', data: NOTES[tempNote] }].map(encode)

async function prepare(page, theme) {
  const setup = origin + '/groups-design.html'
  await page.route(setup, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>groups</title>' }))
  await page.goto(setup)
  await page.evaluate(async ({ files, temporary, groups, order, theme, PROGRESS, STARRED, TAGS }) => {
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
    // 临时文档要有书签才留在临时组里（没读过也没书签的启动时就清掉）。
    for (const { id, kind } of await importDroppedDocuments(temporary.map(decode), 'temporary')) {
      const position = kind === 'pdf' ? { page: 1 } : { line: 1, progress: 0 }
      await library.setSetting('bookmarks.v1.' + id, JSON.stringify([{ id, name: '书签', position, createdAt: Date.now() }]))
    }
    const docs = await importDroppedDocuments(files.map(decode))
    const ids = new Map(docs.map(doc => [doc.name, doc.id]))
    await library.setSetting('library.order.v1', JSON.stringify(order.map(name => ids.get(name))))
    for (const [name, names] of Object.entries(groups)) {
      const group = await createGroup(name)
      await assignGroup(names.map(file => ids.get(file)), group.id)
    }
    for (const [name, progress] of Object.entries(PROGRESS)) if (ids.has(name)) await library.update(ids.get(name), { progress })
    for (const name of STARRED) if (ids.has(name)) await library.update(ids.get(name), { starred: true })
    for (const [name, tags] of Object.entries(TAGS)) if (ids.has(name)) await library.update(ids.get(name), { tags })
  }, { files, temporary, groups, order, theme, PROGRESS, STARRED, TAGS })
  await page.goto(origin)
  await page.locator('html[data-theme="' + theme + '"] .breadcrumb-toggle[aria-pressed="false"]').click()
  await page.getByRole('button', { name: '收起 数据结构' }).click()
}

const taken = [], errors = [], blocked = []
async function capture(page, theme) {
  const light = theme === 'light'
  const view = () => page.locator('.library-view')
  const toggle = name => page.getByRole('button', { name, exact: true })
  async function shot(name) {
    await sleep(900)
    await page.evaluate(() => document.fonts.ready.then(() => true))
    const file = name + (light ? '' : '-dark') + '.png'
    await page.screenshot({ path: join(out, file), caret: 'hide' })
    taken.push(file)
    console.log('拍', file)
  }
  const away = () => page.mouse.move(1288, 4)
  const top = () => view().evaluate(el => { el.scrollTop = 0 })
  const bottom = () => view().evaluate(el => { el.scrollTop = el.scrollHeight })

  await prepare(page, theme)
  for (const style of STYLES) {
    const tag = style === 'constructivist' ? 'cx' : style, full = style === 'constructivist' || light
    await setAppearance(page, { style, libraryView: 'list' })
    await page.locator('.document-collection.list').waitFor()
    await away(); await top()
    if (full) await shot(`${tag}-list-top`)
    await bottom()
    await shot(`${tag}-list-bottom`)
    if (full) {
      await toggle('展开 临时').click()
      await page.locator('.temp-row').first().waitFor()
      await away(); await bottom()
      await shot(`${tag}-list-temp-open`)
      await toggle('收起 临时').click()
    }
    await setAppearance(page, { libraryView: 'grid' })
    await page.locator('.document-collection.grid').waitFor()
    await away(); await top()
    await shot(`${tag}-grid-top`)
    if (!full) continue
    await bottom()
    await shot(`${tag}-grid-bottom`)
    // 悬停在一个标题上，另一个标题有键盘焦点。
    await setAppearance(page, { libraryView: 'list' })
    await page.locator('.document-collection.list').waitFor()
    await top()
    const card = page.locator('.document-collection > .document-card[aria-label="打开 群与同态.pdf"]')
    await card.focus()
    await page.keyboard.press('Shift+Tab')
    await toggle('收起 课题').hover()
    await shot(`${tag}-list-hover-focus`)
    await away()
    await page.locator('.document-collection').evaluate(el => document.activeElement?.blur())
    // 单组筛选、组是收起的：只剩一个标题。
    await page.locator('.group-nav [data-group-id]').filter({ hasText: '数据结构' }).click()
    await toggle('展开 数据结构').waitFor()
    await shot(`${tag}-filter-collapsed`)
    await page.locator('.workspace-nav button', { hasText: '全部文档' }).click()
    await page.locator('.document-collection.list').waitFor()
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

// 文档库和阅读场景截图：文档库按主人的真实用法灌（同 constructivist/owner-setup.mjs：三十份文档、四个分组、封面、收藏、
// 标签、进度、书签），另加几份测试用的书。每套拍：文档库列表 / 卡片；放映 + 缩略图栏（再加助手正在回答）；没有书签的 PDF 的
// 「识别目录」一行和认出来的目录；助手回答下面三个按钮（很长的模型名、助手栏最窄、悬停「重试」）、双击编辑、↑ 翻历史；
// Markdown 识别后的下划线 + 悬停卡片、钉住两张；总结 / 学习的「按章节选」用认出来的目录。
//
// 用法（在 desktop 目录下）：node scripts/library-reading-shots.mjs out=<截图目录> [port=1712] [model=1713] [sets=…]
//   sets：逗号分隔，默认 cx-light,cx-dark,warm-light,cx-light-1280。1280 那套只拍第 1、2、4 项。
// 规矩同 feature-interactions-ui-check.mjs：只放行本机 Vite 和假模型；不用任何真实账号、key。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GPU_ARGS, launch, seed, setAppearance } from './constructivist/lib.mjs'
import { samplePdf } from '../../tests/fixtures/pdf.mjs'
import { startVite, startModel, newSession, sleep, tocBook, MD_SAMPLE } from './ui-check/lib.mjs'

const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
if (!args.out) { console.error('用法：node scripts/library-reading-shots.mjs out=<截图目录> [port=1712] [model=1713] [sets=cx-light,cx-dark,warm-light,cx-light-1280]'); process.exit(2) }
const out = resolve(args.out); mkdirSync(out, { recursive: true })
const SETS = { 'cx-light': { style: 'constructivist', theme: 'light', size: [2576, 1378], tag: '构成主义-浅色-2576', items: [1, 2, 3, 4, 5, 6] },
  'cx-dark': { style: 'constructivist', theme: 'dark', size: [2576, 1378], tag: '构成主义-深色-2576', items: [1, 2, 3, 4, 5, 6] },
  'warm-light': { style: 'warm', theme: 'light', size: [2576, 1378], tag: '暖色极简-浅色-2576', items: [1, 2, 3, 4, 5, 6] },
  'cx-light-1280': { style: 'constructivist', theme: 'light', size: [1280, 800], tag: '构成主义-浅色-1280', items: [1, 2, 4] } }
const wanted = (args.sets || 'cx-light,cx-dark,warm-light,cx-light-1280').split(',').map(key => { if (!SETS[key]) throw new Error(`不认识的一套：${key}`); return [key, SETS[key]] })

// ---- 主人真实用法的库（照 owner-setup.mjs） ----------------------------------------------------------
const GROUPS = {
  原子物理: ['第一章 原子的位形：卢瑟福模型.pdf', '第二章 原子的量子态：玻尔模型.pdf', '第四章 原子的精细结构.pdf', '第五章 多电子原子：泡利原理.pdf'],
  数据结构: ['线性表与链表.pdf', '栈、队列与递归.pdf', '树与二叉树.pdf', '图的遍历与最短路.pdf', '查找与排序笔记.md'],
  '群论/李代数': ['群与同态.pdf', '西罗定理.pdf', '李代数入门笔记.md'],
  课题: ['文献综述：太赫兹物理.md', '数据集、模型与划分.md', '开题报告草稿.md'],
}
const LONG = 'Introduction to Lie Algebras and Representation Theory 读书笔记与习题解答（含附录 A–F 的全部推导，2026 年秋季学期整理，第三次修订）.pdf'
const LOOSE = [LONG, '大学物理实验.pdf', '经典力学习题选.pdf', '数学物理方法.pdf', '周报 12 月第 1 周.md', '待读清单.md', '实验记录：迈克尔逊干涉.md']
const PROGRESS = { '第二章 原子的量子态：玻尔模型.pdf': .75, '第四章 原子的精细结构.pdf': .01, '线性表与链表.pdf': 1, '数据集、模型与划分.md': .13, '群与同态.pdf': .4, '经典力学习题选.pdf': .64 }
const COVERS = { '数学物理方法.pdf': 'page', '大学物理实验.pdf': 'page', '待读清单.md': 'image', '群与同态.pdf': 'page', '西罗定理.pdf': 'image', '开题报告草稿.md': 'page', '第一章 原子的位形：卢瑟福模型.pdf': 'page', '第二章 原子的量子态：玻尔模型.pdf': 'page', '树与二叉树.pdf': 'image' }
const STARRED = ['经典力学习题选.pdf', '群与同态.pdf', '周报 12 月第 1 周.md', '第四章 原子的精细结构.pdf']
const TAGS = { '数学物理方法.pdf': ['期末', '必读'], '西罗定理.pdf': ['群论', '习题', '证明', '待复习'], '文献综述：太赫兹物理.md': ['课题'], [LONG]: ['李代数', '笔记'] }
const LEARNING = { '群与同态.pdf': [3, 8], '经典力学习题选.pdf': [5, 12] }
const MARKS = { '群与同态.pdf': ['同态基本定理', '正规子群', '习题 2.14', '商群的例子', '第二同构定理'], '第二章 原子的量子态：玻尔模型.pdf': ['玻尔假设', '里德伯公式', '弗兰克-赫兹实验'], '线性表与链表.pdf': ['双向链表', '', '约瑟夫环'], '李代数入门笔记.md': ['根系', '嘉当子代数', 'sl(2) 的表示', ''], '数学物理方法.pdf': ['留数定理', '格林函数', '', '勒让德多项式', '贝塞尔函数'], '文献综述：太赫兹物理.md': ['待补的引用'] }
const TOC1 = '目录识别示例.pdf', TOC2 = '没有书签的讲义.pdf', MD = '书内链接示例.md', NOTE = '线性代数复习提纲.md', REF = 'refbook.pdf'
const LONG_MODEL = 'deepseek-v4-reasoner-long-ctx'
const extra = [...[...Object.values(GROUPS).flat(), ...LOOSE].map((name, index) => name.endsWith('.pdf')
  ? { name, type: 'application/pdf', data: samplePdf(2 + index % 5) }
  : { name, type: 'text/markdown', data: `# ${name.replace(/\.md$/, '')}\n\n${'这是一段示例正文。'.repeat(12)}\n` }),
  { name: TOC1, type: 'application/pdf', data: tocBook() }, { name: TOC2, type: 'application/pdf', data: tocBook() }, { name: MD, type: 'text/markdown', data: Buffer.from(MD_SAMPLE) }]

const port = Number(args.port || 1712), modelPort = Number(args.model || 1713)
const { server, origin } = await startVite(port)
const model = await startModel(modelPort)
const browser = await launch(GPU_ARGS)
const taken = [], problems = []
let page, session, tag = ''

const MAIN = '.ai-pane:not(.embedded):not(.translate-pane)'
const R = '.pdf-reader:visible'
const main = () => page.locator(MAIN).first()
const column = () => main().locator(':scope > .ai-columns > .ai-main')
const prompt = () => column().locator('textarea[aria-label="向 AI 提问"]')
const busy = () => column().locator('.send-button.stop').count().then(count => count > 0)
const settled = () => page.waitForFunction(() => !document.documentElement.dataset.themeTransition && !document.documentElement.dataset.viewSwitch && !document.querySelector('.view-enter-active,.view-leave-active,.pane-enter-active,.pane-leave-active,.dialog-enter-active'), null, { timeout: 8000 }).catch(() => {})
async function until(condition, label, tries = 150) { for (let i = 0; i < tries; i++) { if (await condition()) return; await sleep(100) } throw new Error(`等不到：${label}`) }
async function shot(name, clip) { const file = `${tag}-${name}.png`; await page.screenshot({ path: join(out, file), caret: 'hide', ...(clip ? { clip } : {}) }); taken.push(file); console.log('拍', file) }
async function configureAi(modelId = LONG_MODEL) {
  await page.evaluate(async ({ base, modelId }) => {
    const settings = await import('/src/ai/settings.mjs')
    await settings.saveAiSettings({ ...settings.loadAiSettings(), provider: 'deepseek', baseUrl: base, protocol: 'chat', model: modelId, effort: 'high', rememberKey: false }, 'synthetic-local-key')
  }, { base: model.origin, modelId })
}
async function toLibrary() {
  for (let i = 0; i < 6 && !(await page.locator('.document-card').count()); i++) {
    const back = page.getByRole('button', { name: '返回文档库' })
    if (await back.count()) await back.first().click().catch(() => {}); else await page.locator('.tab-library').first().click().catch(() => {})
    await sleep(700)
  }
  await page.locator('.document-card').first().waitFor(); await settled()
}
async function openDoc(name) {
  await toLibrary()
  await page.getByRole('button', { name: `打开 ${name}`, exact: true }).click()
  if (name.endsWith('.pdf')) await page.locator(`${R} .page-ready`).first().waitFor({ timeout: 60000 }); else await page.locator('.markdown-paper').first().waitFor()
  await sleep(900); await settled()
}
async function ensureOutline(open = true) {
  const has = await page.locator(`${R} .document-outline:not(.present-rail)`).count()
  if (Boolean(has) !== open) { await page.locator(`${R} .reader-tools button`, { hasText: '目录' }).first().click(); await sleep(900); await settled() }
}
async function openAssistant() { if (!(await main().count())) await page.getByRole('button', { name: '阅读助手', exact: true }).first().click(); await prompt().waitFor(); await settled(); await sleep(400) }
async function closeAssistant() { if (await main().count()) { await main().getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await main().waitFor({ state: 'detached' }); await sleep(300) } }
async function newConversation() {
  const button = main().locator('.ai-header .header-button[aria-label="新对话"]')
  if (await button.isEnabled()) await button.click()
  await sleep(300)
  const toggle = column().getByRole('switch', { name: '文档上下文', exact: true })
  if (await toggle.count() && await toggle.isChecked()) await toggle.uncheck({ force: true })
}
async function ask(text, { slow = false } = {}) {
  model.state.mode = slow ? 'slow' : 'fast'
  const before = await column().locator('.ai-message.assistant').count(), running = model.state.live.size
  await prompt().click(); await prompt().fill(text); await prompt().press('Enter')
  if (slow) { await until(() => model.state.live.size > running, '开始写'); await sleep(2500) }
  else await until(async () => await column().locator('.ai-message.assistant').count() > before && !(await busy()) && await column().locator('.ai-message.assistant').last().locator('.answer-meta').count() > 0, `${text} 答完`)
}
const rest = async () => { await page.mouse.move(page.viewportSize().width / 2, 3); await page.mouse.move(page.viewportSize().width * .55, page.viewportSize().height * .6); await sleep(500) }
async function present() {
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('F5'); await page.locator('.pdf-reader.presenting').waitFor(); await sleep(2500); await settled()
  const box = await page.locator(`${R} .pdf-viewport`).first().boundingBox(); await page.mouse.move(box.x + box.width * .5, box.y + box.height * .6); await sleep(600)
}
async function unpresent() { if (await page.locator('.pdf-reader.presenting').count()) { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('F5'); await sleep(1800); await settled() } }
async function railSettled() {
  let last = '', stable = 0
  for (let i = 0; i < 120; i++) {
    const key = await page.evaluate(() => { const rail = document.querySelector('.present-rail'); return rail ? `${rail.querySelectorAll('.rail-frame > img').length}|${rail.dataset.drawing || ''}` : 'none' })
    if (!key.endsWith('|') && key !== 'none') stable = 0; else if (key === last) { if (++stable >= 6) return } else stable = 0
    last = key; await sleep(200)
  }
}
async function typePage(number) { const input = page.locator(`${R} .reader-page-control input`).first(); await input.fill(String(number)); await input.press('Enter'); await sleep(1200); await page.evaluate(() => document.activeElement?.blur()) }
const waitIndexed = () => page.waitForFunction(() => { const button = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('.ref-button'); return button && !button.classList.contains('indexing') }, null, { timeout: 90000 })

async function prepare([width, height]) {
  session = await newSession(browser, { allowed: [origin, model.origin], width, height, tag: () => tag })
  page = session.page
  await page.goto(origin)
  await seed(page, { style: 'warm', extra })
  await page.evaluate(async ({ GROUPS, PROGRESS, STARRED, TAGS, COVERS, LEARNING, MARKS }) => {
    const { library } = await import('/src/sdk/index.ts')
    const { loadGroups, createGroup, assignGroup } = await import('/src/library/groups.ts')
    await loadGroups()
    const docs = await library.list(), id = name => docs.find(doc => doc.name === name)?.id
    for (const [name, members] of Object.entries(GROUPS)) { const group = await createGroup(name); await assignGroup(members.map(id).filter(Boolean), group.id) }
    for (const [name, progress] of Object.entries(PROGRESS)) if (id(name)) await library.update(id(name), { progress })
    for (const name of STARRED) if (id(name)) await library.update(id(name), { starred: true })
    for (const [name, tags] of Object.entries(TAGS)) if (id(name)) await library.update(id(name), { tags })
    const { setCover } = await import('/src/library/covers.ts')
    const paint = (kind, index) => {
      const canvas = document.createElement('canvas'), c = canvas.getContext('2d')
      if (kind === 'page') {
        canvas.width = 360; canvas.height = 480; c.fillStyle = '#fff'; c.fillRect(0, 0, 360, 480)
        c.fillStyle = '#222'; c.fillRect(60, 70, 240, 16); c.fillRect(100, 100, 160, 10)
        c.fillStyle = '#9a9a9a'; for (let line = 0; line < 22; line++) c.fillRect(44, 150 + line * 14, line % 6 === 5 ? 150 : 272, 4)
      } else {
        canvas.width = 480; canvas.height = 320
        const sky = c.createLinearGradient(0, 0, 0, 320); sky.addColorStop(0, `hsl(${200 + index * 37} 60% 55%)`); sky.addColorStop(1, `hsl(${30 + index * 23} 70% 70%)`)
        c.fillStyle = sky; c.fillRect(0, 0, 480, 320); c.fillStyle = `hsl(${140 + index * 31} 35% 30%)`; c.beginPath(); c.moveTo(0, 320); c.lineTo(160, 150); c.lineTo(300, 260); c.lineTo(400, 180); c.lineTo(480, 320); c.fill()
      }
      return canvas.toDataURL('image/jpeg', .85)
    }
    let index = 0
    for (const [name, kind] of Object.entries(COVERS)) if (id(name)) await setCover(id(name), { kind, image: paint(kind, index++) })
    const { noteSession } = await import('/src/ai/learning-map.ts')
    for (const [name, [passed, total]] of Object.entries(LEARNING)) if (id(name)) noteSession('release-173-' + id(name), { documentId: id(name), documentTitle: name, title: '学习', goal: '', phase: 'learn', passed, total, current: '', at: Date.now() })
    const { loadBookmarks, addBookmark, renameBookmark } = await import('/src/library/bookmarks.ts')
    for (const [name, marks] of Object.entries(MARKS)) if (id(name)) {
      await loadBookmarks(id(name))
      marks.forEach((label, at) => { const mark = addBookmark(id(name), name.endsWith('.pdf') ? { page: 1 + at, fraction: .2 + at * .13 } : { progress: (at + 1) / (marks.length + 1) }); if (mark && label) renameBookmark(id(name), mark.id, label) })
    }
    const { useSettings } = await import('/src/settings/index.ts'); const s = useSettings()
    const value = JSON.parse(JSON.stringify(s.preferences.value)); value.assistant.predictQuestions = false; value.assistant.greeting = { style: 'custom', custom: '今天想读懂哪一段？' }; await s.save(value)
    await new Promise(done => setTimeout(done, 900))
  }, { GROUPS, PROGRESS, STARRED, TAGS, COVERS, LEARNING, MARKS })
  await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(1000); await settled()
  await configureAi()
  // 认出来的目录：第一本先识别好（第二本一直留着没识别，拍「识别目录」那一行）。
  await openDoc(TOC1); await ensureOutline(true)
  if (await page.locator(`${R} .document-outline .outline-detect`).count()) { await page.locator(`${R} .document-outline .outline-detect`).click(); await waitIndexed() }
  // Markdown 识别书内链接。
  await openDoc(MD)
  if (!(await page.locator('.markdown-paper .md-ref-link').count())) { await page.locator('.reader-pane:visible .markdown-reader .ref-button').click(); await page.locator('.ref-menu').getByRole('button', { name: '识别' }).click(); await page.locator('.markdown-paper .md-ref-link').first().waitFor() }
}
// 助手栏拉到最窄（300px）。宽度跟着这一次打开的助手走，关掉再开会回到默认宽，所以每次要拍之前现拉。
async function narrowAssistant() {
  const handle = page.locator('.panel-resizer').first(), box = await handle.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 900, box.y + box.height / 2, { steps: 12 }); await page.mouse.up(); await sleep(800); await settled()
  const paneWidth = Math.round((await main().boundingBox()).width)
  console.log('助手栏宽', paneWidth)
  if (paneWidth > 310) problems.push({ tag, what: '助手栏没拉到最窄', paneWidth })
  return paneWidth
}

const errors = []
// 一项出错不连累后面的：记下来、拍一张出错时的样子，收拾好（退放映、停回答、关助手）接着拍下一项。
async function item(set, number, run) {
  if (!set.items.includes(number)) return
  try { await run() } catch (error) {
    problems.push({ tag, item: number, what: '这一项中途出错', error: String(error.message).split('\n').slice(0, 4).join(' | ') })
    console.error(tag, number, error)
    await page.screenshot({ path: join(out, `失败-${tag}-${number}.png`) }).catch(() => {})
    model.finishAll()
    await page.keyboard.press('Escape').catch(() => {}); await unpresent().catch(() => {}); await closeAssistant().catch(() => {})
  }
}

try {
  let prepared = null
  for (const [, set] of wanted) {
    const size = set.size.join('x')
    if (prepared !== size) { if (session) { errors.push(...session.errors); await session.context.close() } await prepare(set.size); prepared = size }
    tag = set.tag
    const [width, height] = set.size
    await setAppearance(page, { style: set.style, theme: set.theme, libraryView: 'list' })
    // 1. 文档库
    await item(set, 1, async () => {
      await toLibrary()
      for (const [view, label] of [['list', '列表'], ['grid', '卡片']]) {
        await setAppearance(page, { style: set.style, theme: set.theme, libraryView: view })
        await page.evaluate(() => document.querySelector('.library-view')?.scrollTo({ top: 0, behavior: 'instant' }))
        await page.mouse.move(width / 2, 8); await sleep(2500)
        await shot(`1-文档库-${label}`)
      }
    })
    // 2. 放映 + 缩略图栏；放映 + 缩略图栏 + 助手正在回答
    await item(set, 2, async () => {
      await openDoc(REF); await closeAssistant(); await ensureOutline(true); await typePage(300)
      await present(); await railSettled(); await shot('2-放映-缩略图栏')
      await unpresent()
      await openAssistant(); await newConversation(); await ask('这一页讲的是什么？', { slow: true })
      await present(); await railSettled(); await sleep(1500); await shot('2-放映-缩略图栏-助手正在回答')
      model.finishAll(); await sleep(500)
      await unpresent(); await closeAssistant()
    })
    // 3. 没有书签的 PDF：识别目录那一行；认出来的目录和当前章节
    await item(set, 3, async () => {
      await openDoc(TOC2); await closeAssistant(); await ensureOutline(true); await rest()
      await shot('3-无书签PDF-识别目录')
      await openDoc(TOC1); await closeAssistant(); await ensureOutline(true)
      await page.locator(`${R} .document-outline > button`, { hasText: '3.1 轨道' }).click(); await sleep(1500); await rest()
      await shot('3-认出来的目录-当前章节')
    })
    // 4. 助手：三个按钮 + 悬停「重试（很长的模型名）」；双击编辑；↑ 翻历史
    await item(set, 4, async () => {
      await openDoc(NOTE); await openAssistant(); await narrowAssistant(); await newConversation()
      await ask('特征值和特征向量有什么几何意义？'); await ask('能举一个二维的例子吗？')
      const retry = column().locator('.ai-message.assistant').last().locator('.answer-meta button').nth(1), tooltip = page.locator('.glass-tooltip:not([hidden])')
      for (let i = 0; i < 5; i++) {
        await page.mouse.move(5, 5); await sleep(700); await settled()
        await column().locator('.ai-message.assistant').last().hover(); await retry.hover(); await tooltip.waitFor(); await sleep(450)
        const a = await retry.boundingBox(), t = await tooltip.boundingBox()
        if (a && t && Math.min(Math.abs(t.y - a.y - a.height), Math.abs(a.y - t.y - t.height)) < 24) break
      }
      const label = await retry.getAttribute('aria-label')
      if (label !== `重试（${LONG_MODEL}）`) problems.push({ tag, what: '重试的名字不对', label })
      await shot('4-助手-三个按钮-悬停重试')
      const pane = await main().boundingBox()
      await shot('4-助手-三个按钮-悬停重试-局部', { x: Math.max(0, pane.x - 220), y: Math.max(0, pane.y), width: Math.min(width - Math.max(0, pane.x - 220), pane.width + 240), height: pane.height })
      await column().locator('.ai-message.user .user-question').last().dblclick(); await column().locator('.question-editor textarea').waitFor(); await sleep(400)
      await shot('4-助手-双击问题进编辑')
      await column().locator('.question-editor textarea').press('Escape')
      await prompt().click(); await prompt().fill('这一页的例子能再算一遍吗'); await prompt().press('Home'); await prompt().press('ArrowUp'); await page.mouse.move(5, 5); await sleep(400)
      await shot('4-助手-上键翻出历史')
      await prompt().press('ArrowDown'); await prompt().fill('')
      await closeAssistant()
    })
    // 5. Markdown：下划线 + 悬停卡片；钉住两张
    await item(set, 5, async () => {
      await openDoc(MD); await closeAssistant()
      const summary = page.locator('.markdown-paper p', { hasText: '本文的核心是' })
      await summary.evaluate(element => element.scrollIntoView({ block: 'center' })); await sleep(600)
      await page.mouse.move(5, 300); await summary.locator('.md-ref-link', { hasText: '定理 2.3' }).hover(); await page.locator('.page-peek:not(.pinned)').waitFor(); await sleep(600)
      await shot('5-Markdown-下划线和悬停卡片')
      await page.locator('.page-peek:not(.pinned) .peek-button').click(); await page.locator('.page-peek.pinned').waitFor()
      const head = await page.locator('.page-peek.pinned .peek-head').boundingBox(), card = await page.locator('.page-peek.pinned').boundingBox()
      const dx = width * .62 - card.x, dy = height * .12 - card.y
      await page.mouse.move(head.x + 120, head.y + 15); await page.mouse.down(); await page.mouse.move(head.x + 120 + dx, head.y + 15 + dy, { steps: 8 }); await page.mouse.up()
      await page.mouse.move(5, 300); await summary.locator('.md-ref-link', { hasText: '(2.4)' }).hover(); await page.locator('.page-peek:not(.pinned)').waitFor(); await sleep(400)
      await page.locator('.page-peek:not(.pinned) .peek-button').click(); await sleep(300); await page.mouse.move(5, 300); await sleep(500)
      await shot('5-Markdown-钉住两张')
      while (await page.locator('.page-peek.pinned').count()) { await page.locator('.page-peek.pinned .peek-button').first().click(); await sleep(200) }
    })
    // 6. 总结 / 学习的「按章节选」用认出来的目录
    await item(set, 6, async () => {
      await openDoc(TOC1); await ensureOutline(true); await openAssistant()
      const pane = () => page.locator('.ai-pane:not(.pane-leave-active)')
      await pane().getByRole('button', { name: '总结这份文档', exact: true }).click(); await pane().locator('.sum-card').waitFor(); await sleep(500)
      const scope = pane().locator('.sum-line', { hasText: '范围' })
      if (await scope.getAttribute('aria-expanded') !== 'true') { await scope.click(); await sleep(600) }
      await pane().getByRole('button', { name: '展开「第 3 章 群作用」的小节' }).evaluate(button => button.click()).catch(() => {}); await sleep(400)
      // 只勾一节：章的方框变成一道横杠。
      await pane().locator('.sum-chapter', { hasText: '3.1 轨道' }).first().evaluate(button => button.click()).catch(() => {}); await sleep(300)
      await pane().locator('.sum-card').evaluate(card => card.scrollIntoView({ block: 'start' })); await rest()
      await shot('6-总结-按章节选')
      await pane().locator('.sum-cancel').click(); await sleep(500)
      await pane().getByRole('button', { name: '学习这一段', exact: true }).click(); await pane().locator('.learn-card').waitFor(); await sleep(500)
      await pane().getByRole('button', { name: '展开「第 3 章 群作用」的小节' }).evaluate(button => button.click()).catch(() => {}); await sleep(400)
      await pane().locator('.learn-chapter', { hasText: '3.1 轨道' }).first().evaluate(button => button.click()).catch(() => {}); await sleep(300)
      await pane().locator('.learn-card').evaluate(card => card.scrollIntoView({ block: 'start' })); await rest(); await shot('6-学习-按章节选')
      await pane().locator('.learn-cancel').click(); await sleep(400)
      await closeAssistant()
    })
  }
} catch (error) {
  problems.push({ tag, what: '脚本中途出错', error: String(error.message).split('\n').slice(0, 4).join(' | ') })
  console.error(error)
  await page?.screenshot({ path: join(out, `失败-${tag}.png`) }).catch(() => {})
} finally {
  errors.push(...(session?.errors || []))
  writeFileSync(join(out, 'shots.json'), JSON.stringify({ taken, problems, errors, blocked: session?.blocked || [] }, null, 1))
  console.log(`拍了 ${taken.length} 张；问题 ${problems.length}；页面报错 ${errors.length}`)
  await browser.close().catch(() => {}); await model.close().catch(() => {}); await Promise.race([server.close(), sleep(3000)])
}

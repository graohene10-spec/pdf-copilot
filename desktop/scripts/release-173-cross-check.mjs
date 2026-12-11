// 0.10.173 合并后的交叉检查：几条各自测过的分支合到一起以后，单条分支的检查测不到的交叉情况。
//   A Esc 的先后（放映 + 缩略图栏 + 助手正在回答 + 各种临时的东西 / 全屏 / 没在回答 / 助手收起 / 翻译栏）
//   B 方向键（放映中焦点在助手输入框、书页、缩略图栏、改问题的编辑框里）
//   C 缩略图栏 × 认出来的目录   D 缩略图栏 × 冷跳落点   E 助手 × 书内链接（Markdown、PDF）
//   F 助手 × 文档库（多选、改名、Alt+方向键排序）   G 全程的控制台报错和未处理的 Promise 拒绝
// 每一下 Esc 之后记一行状态（放映、栏、全屏、正在生成、临时的东西、焦点），能自动判的自动判，判不了的记下两边。
//
// 用法（在 desktop 目录下）：
//   node scripts/release-173-cross-check.mjs [port=1710] [model=1711] [out=<输出目录>] [only=A1,B,...]
//   port / model  Vite 和本机假模型的端口，只用 1700–1719。
//   out           cross-check.json 和失败时的截图放这里，默认 artifacts/release-173-cross。
//   only          只跑名字以这些开头的场景（逗号分隔）。
// 规矩：页面只放行本机 Vite 和假模型，其余请求一律 abort；助手用本机假模型（慢慢吐字），假 key 只在页面内存里。不改产品代码。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch } from './constructivist/lib.mjs'
import { samplePdf } from '../../tests/fixtures/pdf.mjs'
import { startVite, startModel, newSession, sleep, tocBook, coverBook, MD_SAMPLE, TOC_EXPECTED, ROOT } from './ui-check/lib.mjs'

const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
const VITE_PORT = Number(args.port || process.env.UI_CHECK_PORT || 1710), MODEL_PORT = Number(args.model || process.env.UI_CHECK_MODEL_PORT || 1711)
const out = resolve(args.out || join(ROOT, 'artifacts', 'release-173-cross'))
const only = args.only ? args.only.split(',').map(item => item.trim()).filter(Boolean) : null
mkdirSync(out, { recursive: true })

// ---- 记结果 ------------------------------------------------------------------------------------
const report = { started: new Date().toISOString(), scenarios: {}, errors: [], noise: [], blocked: [] }
let current = 'setup'
const record = () => (report.scenarios[current] ||= { checks: [], notes: [], tables: {} })
function check(label, ok, detail) { record().checks.push({ label, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail === undefined ? '' : '  ' + JSON.stringify(detail)}`) }
function note(label, detail) { record().notes.push({ label, detail }); console.log(`NOTE  ${label}  ${JSON.stringify(detail)}`) }
function flush() { report.errors = session?.errors || []; report.noise = session?.noise || []; report.blocked = session?.blocked || []; writeFileSync(join(out, 'cross-check.json'), JSON.stringify(report, null, 1)) }

// ---- 服务、页面 ----------------------------------------------------------------------------------
const { server, origin } = await startVite(VITE_PORT)
const model = await startModel(MODEL_PORT)
const browser = await launch()
const session = await newSession(browser, { allowed: [origin, model.origin], width: 1600, height: 1000, tag: () => current })
const { page } = session

const MAIN = '.ai-pane:not(.embedded):not(.translate-pane)'
const R = '.pdf-reader:visible'
const main = () => page.locator(MAIN).first()
const column = () => main().locator(':scope > .ai-columns > .ai-main')
const prompt = () => column().locator('textarea[aria-label="向 AI 提问"]')
const busy = () => column().locator('.send-button.stop').count().then(count => count > 0)
const questions = () => column().locator('.ai-message.user .user-question')
const editor = () => column().locator('.question-editor textarea')
const live = () => model.state.live.size
const settled = () => page.waitForFunction(() => !document.documentElement.dataset.themeTransition && !document.documentElement.dataset.viewSwitch && !document.querySelector('.view-enter-active,.view-leave-active,.pane-enter-active,.pane-leave-active,.dialog-enter-active'), null, { timeout: 8000 }).catch(() => {})
async function until(condition, label, tries = 150) { for (let i = 0; i < tries; i++) { if (await condition()) return; await sleep(100) } throw new Error(`等不到：${label}`) }

const LECTURE = '放映讲义.pdf', TOC1 = '目录识别示例.pdf', TOC2 = '放映中识别目录.pdf', COLD = '冷跳示例.pdf', MD = '书内链接示例.md', SAMPLE = 'PDF 阅读示例.pdf'

async function configureAi(modelId = 'deepseek-flash') {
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
  if (name.endsWith('.pdf')) await page.locator(`${R} .page-ready`).first().waitFor({ timeout: 60000 })
  else await page.locator('.markdown-paper').first().waitFor()
  await sleep(700); await settled()
}
async function ensureOutline(open = true) {
  const has = await page.locator(`${R} .document-outline:not(.present-rail)`).count()
  if (Boolean(has) !== open) { await page.locator(`${R} .reader-tools button`, { hasText: '目录' }).first().click(); await sleep(800); await settled() }
}
async function openAssistant() {
  if (!(await main().count())) await page.getByRole('button', { name: '阅读助手', exact: true }).first().click()
  await prompt().waitFor(); await settled(); await sleep(400)
}
async function closeAssistant() {
  if (await main().count()) { await main().getByRole('button', { name: '关闭阅读助手', exact: true }).click(); await main().waitFor({ state: 'detached' }); await sleep(300) }
}
async function newConversation() {
  const button = main().locator('.ai-header .header-button[aria-label="新对话"]')
  if (await button.isEnabled()) await button.click()
  await sleep(300)
  const toggle = column().getByRole('switch', { name: '文档上下文', exact: true })
  if (await toggle.count() && await toggle.isChecked()) await toggle.uncheck({ force: true })
}
async function setPrompt(text, at = text.length) { await prompt().click(); await prompt().fill(text); await prompt().evaluate((element, at) => element.setSelectionRange(at, at), at) }
/** 发一个问题。slow：慢慢写、不收尾，等写出几个字再返回；否则等它答完。 */
async function ask(text, { slow = false } = {}) {
  model.state.mode = slow ? 'slow' : 'fast'
  const before = await column().locator('.ai-message.assistant').count(), running = live()
  await setPrompt(text); await prompt().press('Enter')
  if (slow) {
    await until(() => live() > running, `${text} 开始写`)
    await until(async () => ((await column().locator('.ai-message.assistant').last().locator('.answer-body').textContent().catch(() => '')) || '').length > 12, `${text} 写出几个字`)
  } else await until(async () => await column().locator('.ai-message.assistant').count() > before && !(await busy()) && await column().locator('.ai-message.assistant').last().locator('.answer-meta').count() > 0, `${text} 答完`)
}
/** 换个干净的开头：结束假模型的流、刷新页面（放映、全屏、临时的东西都没了）、重新配好假模型。 */
async function reset() {
  model.finishAll(); model.state.mode = 'fast'
  await page.keyboard.up('Escape').catch(() => {})
  await page.reload(); await page.locator('.app-shell').waitFor(); await sleep(900); await settled()
  await configureAi()
}
const blur = () => page.evaluate(() => document.activeElement?.blur())
async function park() {
  const box = await page.locator(`${R} .pdf-viewport`).first().boundingBox().catch(() => null)
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); else await page.mouse.move(800, 500)
  await sleep(150)
}
async function present() {
  await blur()
  await page.keyboard.press('F5'); await page.locator('.pdf-reader.presenting').waitFor(); await sleep(2000); await settled()
  await park()
}
async function unpresent() { if (await page.locator('.pdf-reader.presenting').count()) { await blur(); await page.keyboard.press('F5'); await sleep(1600); await settled() } }
const focusPage = () => page.locator(`${R} .pdf-scroll`).first().focus()
const focusRail = () => page.locator('.present-rail').focus()

/** 一行状态：放映、栏、目录面板、全屏、助手看不看得见、界面上的停止键、假模型里还在写的、各种临时的东西、焦点在哪。 */
async function snap() {
  const view = await page.evaluate(MAIN => {
    const visible = element => !!element && !!element.offsetParent
    const reader = [...document.querySelectorAll('.pdf-reader, .markdown-reader')].find(visible)
    const pane = document.querySelector(MAIN), active = document.activeElement
    const focus = !active || active === document.body ? 'body' : active.closest('.present-rail') ? 'rail' : active.closest('.question-editor') ? 'editor' : active.closest('.translate-pane') ? 'translate' : active.closest('.ai-pane') ? (active.matches('textarea') ? 'prompt' : 'assistant') : active.closest('.pdf-scroll, .markdown-scroll') ? 'page' : active.closest('.document-outline') ? 'outline' : active.closest('.reader-tools') ? 'toolbar' : `${active.tagName.toLowerCase()}.${[...active.classList].join('.')}`
    return {
      presenting: !!document.querySelector('.pdf-reader.presenting'), rail: !!document.querySelector('.present-rail'), outline: !!reader?.querySelector('.document-outline:not(.present-rail)'),
      fullscreen: !!document.fullscreenElement, assistant: visible(pane), stopKey: !!pane?.querySelector(':scope > .ai-columns > .ai-main .send-button.stop'),
      explain: document.querySelectorAll('.explain-card').length, peek: [...document.querySelectorAll('.page-peek:not(.pinned)')].filter(peek => getComputedStyle(peek).visibility !== 'hidden').length,
      pinned: document.querySelectorAll('.page-peek.pinned').length, menu: !!document.querySelector('.command-menu'), editor: !!document.querySelector('.question-editor textarea'),
      translateOpen: visible(document.querySelector('.translate-pane')), translating: !!document.querySelector('.translate-pane .tp-card.running'), tooltip: !!document.querySelector('.glass-tooltip:not([hidden])'), focus,
    }
  }, MAIN)
  return { ...view, live: live() }
}
const TEMP = ['explain', 'peek', 'menu', 'editor']
const brief = s => [s.presenting && '放映', s.rail && '栏', s.outline && '目录面板', s.fullscreen && '全屏', s.live ? `生成中×${s.live}` : '', s.stopKey && '停止键', !s.assistant && '助手不可见', s.translateOpen && '翻译栏', s.translating && '翻译中', ...TEMP.filter(key => s[key]).map(key => ({ explain: '解释卡片', peek: '预览卡片', menu: '命令菜单', editor: '编辑框' })[key]), s.pinned && `钉住×${s.pinned}`, s.tooltip && '提示', `焦点=${s.focus}`].filter(Boolean).join(' ')
const same = (a, b) => brief({ ...a, focus: '', tooltip: false }) === brief({ ...b, focus: '', tooltip: false })
/** 一下一下按 Esc，直到什么都不变（最多 max 下），每下之后记一行。hold：每一下之前不挪鼠标。 */
async function escSeq(label, { max = 5, keepMouse = false } = {}) {
  const rows = [{ press: 0, ...(await snap()) }]
  for (let i = 1; i <= max; i++) {
    if (!keepMouse) await park()
    await page.keyboard.press('Escape'); await sleep(1000)
    const row = { press: i, ...(await snap()) }
    rows.push(row)
    if (same(row, rows[i - 1])) break
  }
  record().tables[label] = rows.map(row => `${row.press}: ${brief(row)}`)
  console.log(`      ${label}\n        ${record().tables[label].join('\n        ')}`)
  return rows
}
async function scenario(name, fn) {
  if (only && !only.some(prefix => name.startsWith(prefix))) return
  current = name; console.log(`\n== ${name}`)
  try { await fn() } catch (error) {
    check(`${name}：中途出错 ${String(error.message).split('\n')[0]}`, false)
    await page.screenshot({ path: join(out, `fail-${name}.png`) }).catch(() => {})
  } finally { model.finishAll(); flush() }
}

// ---- 灌数据 ------------------------------------------------------------------------------------
try {
  await page.goto(origin); await page.locator('.app-shell').waitFor()
  await page.evaluate(async files => {
    const { importDroppedDocuments } = await import('/src/sdk/index.ts')
    const { useSettings } = await import('/src/settings/index.ts')
    const s = useSettings(); await s.load()
    const value = JSON.parse(JSON.stringify(s.preferences.value))
    Object.assign(value.appearance, { style: 'warm', theme: 'light', libraryView: 'grid' }); value.appearance.manifold.show = false
    value.assistant.predictQuestions = false
    value.assistant.greeting = { style: 'custom', custom: '今天想读懂哪一段？' }
    await s.save(value)
    const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    for (const file of files) { await importDroppedDocuments([new File([bytes(file.b64)], file.name, { type: file.type, lastModified: 1 })]); await new Promise(done => setTimeout(done, 30)) }
  }, [
    { name: LECTURE, type: 'application/pdf', b64: Buffer.from(samplePdf(30)).toString('base64') },
    { name: TOC1, type: 'application/pdf', b64: tocBook().toString('base64') },
    { name: TOC2, type: 'application/pdf', b64: tocBook().toString('base64') },
    { name: COLD, type: 'application/pdf', b64: coverBook().toString('base64') },
    { name: MD, type: 'text/markdown', b64: Buffer.from(MD_SAMPLE).toString('base64') },
  ])
  await reset()

  /** 打开讲义，目录（放映时是缩略图栏）开着，助手开着、新对话里先问过两句（翻历史、双击编辑用）。 */
  async function lectureWithAssistant({ outline = true, history = true } = {}) {
    await openDoc(LECTURE); await ensureOutline(outline)
    await openAssistant(); await newConversation()
    if (history) { await ask('特征值和特征向量有什么几何意义？'); await ask('能举一个二维的例子吗？') }
  }

  // =========================== A. Esc 的先后 ===========================
  await scenario('A1-焦点在书页', async () => {
    await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await focusPage()
    const rows = await escSeq('放映 + 栏 + 正在回答，焦点在书页')
    // 助手没有焦点：Esc 不碰回答，只做书页自己的事（和加「Esc 停回答」之前一样）
    check('A1 焦点在书页：Esc 不碰回答，第一下就退出放映，回答接着写', rows[1] && !rows[1].presenting && !rows[1].fullscreen && rows[1].live === 1, rows[1] && brief(rows[1]))
  })
  await scenario('A1-焦点在栏里', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await focusRail()
    const rows = await escSeq('放映 + 栏 + 正在回答，焦点在缩略图栏里')
    check('A1 焦点在栏里：第一下收栏、还在放映，回答接着写', rows[1] && !rows[1].rail && rows[1].presenting && rows[1].live === 1, rows[1] && brief(rows[1]))
    check('A1 焦点在栏里：第二下退出放映，回答一直在写', rows[2] && !rows[2].presenting && rows[2].live === 1, rows[2] && brief(rows[2]))
  })
  await scenario('A1-焦点在助手输入框', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await prompt().focus()
    const rows = await escSeq('放映 + 栏 + 正在回答，焦点在助手输入框')
    check('A1 焦点在输入框：第一下只停回答，栏和放映都还在', rows[1] && rows[1].live === 0 && rows[1].presenting && rows[1].rail, rows[1] && brief(rows[1]))
    note('A1 焦点在输入框：第二下', rows[2] && brief(rows[2]))
    check('A1 焦点在输入框：最后放映退出', !rows.at(-1).presenting)
  })

  // A2：临时的东西
  await scenario('A2-解释卡片', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await focusPage()
    await page.evaluate(async () => { const { runExplain } = await import('/src/ai/explain.ts'); runExplain({ term: '特征值', context: '特征值与特征向量' }, 700, 360) })
    await page.locator('.explain-card').first().waitFor(); await sleep(600)
    const rows = await escSeq('放映 + 栏 + 正在回答 + 没钉住的解释卡片，焦点在书页')
    // Esc 只归有焦点的那一块：焦点在书页，Esc 不碰卡片、也不碰回答，照书页的规矩退出放映
    check('A2 解释卡片、焦点在书页：Esc 不碰卡片，第一下退出放映，卡片留着、回答接着写', rows[1] && !rows[1].presenting && rows[1].explain === 1 && rows[1].live === 1, rows[1] && brief(rows[1]))
    // 点一下卡片（Esc 归它）再按：收起卡片
    await page.locator('.explain-card').first().click({ position: { x: 10, y: 10 } }); await page.keyboard.press('Escape'); await sleep(800)
    const after = await snap()
    check('A2 解释卡片：点一下卡片再按 Esc，收起卡片，回答接着写', after.explain === 0 && after.live === 1, brief(after))
  })
  await scenario('A2-解释卡片-焦点在栏里', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await focusRail()
    await page.evaluate(async () => { const { runExplain } = await import('/src/ai/explain.ts'); runExplain({ term: '特征值', context: '特征值与特征向量' }, 700, 360) })
    await page.locator('.explain-card').first().waitFor(); await sleep(600)
    await focusRail()
    const rows = await escSeq('放映 + 栏 + 正在回答 + 没钉住的解释卡片，焦点在缩略图栏里')
    check('A2 解释卡片、焦点在栏里：Esc 不碰卡片，第一下收栏，卡片留着、还在放映、回答接着写', rows[1] && !rows[1].rail && rows[1].presenting && rows[1].explain === 1 && rows[1].live === 1, rows[1] && brief(rows[1]))
  })
  await scenario('A2-命令菜单', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await prompt().focus(); await prompt().fill('/')
    await column().locator('.command-menu').waitFor().catch(() => {})
    const rows = await escSeq('放映 + 栏 + 正在回答 + 斜杠命令菜单，焦点在输入框')
    check('A2 命令菜单：正在回答时打 / 能叫出菜单', rows[0].menu, brief(rows[0]))
    check('A2 命令菜单：第一下先关菜单，回答接着写、栏和放映都在', rows[1] && !rows[1].menu && rows[1].live === 1 && rows[1].presenting && rows[1].rail, rows[1] && brief(rows[1]))
    check('A2 命令菜单：第二下才停回答', rows[2] && rows[2].live === 0 && rows[2].presenting, rows[2] && brief(rows[2]))
  })
  await scenario('A2-双击编辑', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await present()
    await questions().first().dblclick(); await editor().waitFor()
    const rows = await escSeq('放映 + 栏 + 正在回答 + 正在编辑更早的一问，焦点在编辑框')
    check('A2 双击编辑：第一下先取消编辑，回答接着写、栏和放映都在', rows[1] && !rows[1].editor && rows[1].live === 1 && rows[1].presenting && rows[1].rail, rows[1] && brief(rows[1]))
    check('A2 双击编辑：第二下才停回答', rows[2] && rows[2].live === 0 && rows[2].presenting, rows[2] && brief(rows[2]))
  })
  await scenario('A2-预览卡片-PDF', async () => {
    // 放映时 PDF 的预览卡片藏起来（进放映时悬停的那张直接丢掉），这一项只能在不放映时测。
    await reset(); await openDoc(SAMPLE); await ensureOutline(false); await openAssistant(); await newConversation()
    await ask('那特征值是负数时呢？', { slow: true })
    await focusPage()
    const link = page.locator(`${R} button.pdf-link`).first()
    await link.scrollIntoViewIfNeeded(); await sleep(300); await page.mouse.move(5, 300); await link.hover()
    await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(500)
    const rows = await escSeq('PDF（不放映）+ 正在回答 + 悬着一张没钉住的预览卡片，焦点在书页，鼠标停在链接上', { keepMouse: true })
    // 光是鼠标悬着不算焦点：Esc 不碰预览（焦点在书页，不放映，这一下什么都不做），回答接着写
    check('A2 PDF 预览卡片：鼠标只是悬着，Esc 不碰它，回答接着写', rows[1] && rows[1].peek === 1 && rows[1].live === 1, rows[1] && brief(rows[1]))
    await page.mouse.move(5, 300); await sleep(900)
    check('A2 PDF 预览卡片：鼠标移开，它照旧自己收起', (await snap()).peek === 0)
    await page.mouse.move(5, 300); await link.hover(); await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(400)
    // 点进预览里面（标题栏；点正文会跳过去）：Esc 归它，再按 Esc 收起它
    await page.locator('.page-peek:not(.pinned) .peek-title').click(); await page.keyboard.press('Escape'); await sleep(700)
    const clicked = await snap()
    check('A2 PDF 预览卡片：点进预览再按 Esc，收起它，回答接着写', clicked.peek === 0 && clicked.live === 1, brief(clicked))
  })
  await scenario('A2-预览卡片-点预览跳走', async () => {
    // 点预览的正文会跳到那一页、预览收掉。记下的「最近一次点的」那张预览已经不在了：下一下 Esc 不该被它白吞掉，照焦点（书页）办。
    await reset(); await openDoc(SAMPLE); await ensureOutline(false)
    await focusPage(); await page.keyboard.press('F11'); await until(() => page.evaluate(() => !!document.fullscreenElement), '进全屏'); await sleep(600)
    const link = page.locator(`${R} button.pdf-link`).first()
    await link.scrollIntoViewIfNeeded(); await sleep(300); await page.mouse.move(5, 300); await link.hover()
    await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(500)
    await page.locator('.page-peek:not(.pinned) .peek-scroll').click(); await sleep(900)
    const jumped = await snap()
    check('A2 点预览跳走：预览收掉，还在全屏', jumped.peek === 0 && jumped.fullscreen, brief(jumped))
    await page.keyboard.press('Escape'); await sleep(1000)
    const after = await snap()
    check('A2 点预览跳走：下一下 Esc 就退出全屏，不被那张已经没了的预览吞掉', !after.fullscreen, brief(after))
  })
  await scenario('A2-预览卡片-Markdown', async () => {
    await reset(); await openDoc(MD)
    const reader = page.locator('.reader-pane:visible .markdown-reader').first()
    if (!(await page.locator('.markdown-paper .md-ref-link').count())) { await reader.locator('.ref-button').click(); await page.locator('.ref-menu').getByRole('button', { name: '识别' }).click(); await page.locator('.markdown-paper .md-ref-link').first().waitFor() }
    await openAssistant(); await newConversation()
    await ask('那特征值是负数时呢？', { slow: true })
    const target = page.locator('.markdown-paper p', { hasText: '本文的核心是' }).locator('.md-ref-link', { hasText: '定理 2.3' })
    await target.scrollIntoViewIfNeeded(); await sleep(300); await page.mouse.move(5, 300); await target.hover()
    await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(400)
    await page.locator('.markdown-scroll:visible').first().focus()
    const rows = await escSeq('Markdown + 正在回答 + 悬着一张没钉住的预览卡片，焦点在正文，鼠标停在引用上', { keepMouse: true })
    // 光是鼠标悬着不算焦点：Esc 不碰预览（焦点在正文，不放映，这一下什么都不做），回答接着写
    check('A2 Markdown 预览卡片：鼠标只是悬着，Esc 不碰它，回答接着写', rows[1] && rows[1].peek === 1 && rows[1].live === 1, rows[1] && brief(rows[1]))
    await page.mouse.move(5, 300); await sleep(900)
    check('A2 Markdown 预览卡片：鼠标移开，它照旧自己收起', (await snap()).peek === 0)
    await page.mouse.move(5, 300); await target.hover(); await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(400)
    // 点进预览里面（标题栏；点正文会跳过去）：Esc 归它，再按 Esc 收起它
    await page.locator('.page-peek:not(.pinned) .peek-title').click(); await page.keyboard.press('Escape'); await sleep(700)
    const clicked = await snap()
    check('A2 Markdown 预览卡片：点进预览再按 Esc，收起它，回答接着写', clicked.peek === 0 && clicked.live === 1, brief(clicked))
  })
  await scenario('A2-预览卡片-钉住的不动', async () => {
    // 钉住一张，再悬停出另一张没钉住的：Esc 只收没钉住的那张，钉住的一直在（不在回答）。
    await reset(); await openDoc(MD)
    const reader = page.locator('.reader-pane:visible .markdown-reader').first()
    if (!(await page.locator('.markdown-paper .md-ref-link').count())) { await reader.locator('.ref-button').click(); await page.locator('.ref-menu').getByRole('button', { name: '识别' }).click(); await page.locator('.markdown-paper .md-ref-link').first().waitFor() }
    const para = page.locator('.markdown-paper p', { hasText: '本文的核心是' })
    await para.scrollIntoViewIfNeeded(); await sleep(300)
    await page.mouse.move(5, 300); await para.locator('.md-ref-link', { hasText: '定理 2.3' }).hover()
    await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(300)
    await page.locator('.page-peek:not(.pinned) [aria-label="钉住"]').click(); await page.locator('.page-peek.pinned').waitFor(); await sleep(300)
    await page.mouse.move(5, 300); await sleep(300); await para.locator('.md-ref-link', { hasText: '(2.4)' }).first().hover()
    await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(400)
    await page.locator('.markdown-scroll:visible').first().focus()
    const rows = await escSeq('Markdown（不在回答）+ 钉住一张 + 悬着一张没钉住的，焦点在正文，鼠标停在引用上', { keepMouse: true, max: 3 })
    check('A2 钉住 + 悬停：焦点在正文，Esc 两张都不碰', rows[1] && rows[1].peek === 1 && rows[1].pinned === 1, rows[1] && brief(rows[1]))
    await page.locator('.page-peek:not(.pinned) .peek-title').click(); await page.keyboard.press('Escape'); await sleep(700)
    const one = await snap()
    check('A2 钉住 + 悬停：点进没钉住的那张再按 Esc，只收它，钉住的还在', one.peek === 0 && one.pinned === 1, brief(one))
    await page.locator('.page-peek.pinned .peek-title').click(); await page.keyboard.press('Escape'); await sleep(700)
    check('A2 钉住 + 悬停：点进钉住的那张再按 Esc，它也不关', (await snap()).pinned === 1)
  })
  await scenario('A2-解释卡片-没在回答', async () => {
    // 不在回答：放映中开着栏，书页上一张没钉住的解释卡片。焦点在书页、在栏里各来一遍。
    for (const where of ['书页', '栏里']) {
      await reset(); await lectureWithAssistant({ history: false })
      await present(); if (where === '书页') await focusPage(); else await focusRail()
      await page.evaluate(async () => { const { runExplain } = await import('/src/ai/explain.ts'); runExplain({ term: '特征值', context: '特征值与特征向量' }, 700, 360) })
      await page.locator('.explain-card').first().waitFor(); model.finishAll(); await sleep(800)
      if (where === '栏里') await focusRail()
      const rows = await escSeq(`放映 + 栏 + 没钉住的解释卡片（不在回答），焦点在${where}`)
      if (where === '书页') check('A2 解释卡片、不在回答、焦点在书页：Esc 不碰卡片，第一下退出放映，卡片留着', rows[1] && !rows[1].presenting && rows[1].explain === 1, rows[1] && brief(rows[1]))
      else check('A2 解释卡片、不在回答、焦点在栏里：Esc 不碰卡片，第一下收栏，卡片留着、还在放映', rows[1] && !rows[1].rail && rows[1].presenting && rows[1].explain === 1, rows[1] && brief(rows[1]))
    }
  })

  await scenario('A4-栏里按Esc-焦点', async () => {
    await reset(); await lectureWithAssistant({ history: false })
    await present(); await focusRail()
    await page.keyboard.press('Escape'); await sleep(1200)
    const after = await page.evaluate(() => { const a = document.activeElement, tools = document.querySelector('.pdf-reader.presenting > .reader-tools'), box = tools?.getBoundingClientRect(); return { rail: !!document.querySelector('.present-rail'), presenting: !!document.querySelector('.pdf-reader.presenting'), focusAt: !a || a === document.body ? 'body' : a.closest('.reader-tools') ? `工具条上的「${a.textContent.trim()}」` : `${a.tagName.toLowerCase()}.${[...a.classList].join('.')}`, inTools: !!a?.closest('.reader-tools'), onPage: !!a?.classList.contains('pdf-scroll'), toolsBottom: box ? Math.round(box.bottom) : null, toolsShown: box ? box.bottom > 0 : null } })
    check('A4 栏里按一下 Esc：栏收起、还在放映', !after.rail && after.presenting, after)
    check('A4 栏里按一下 Esc 之后：焦点在书页（阅读区的滚动层），不在「目录」按钮上', after.onPage && !after.inTools, after.focusAt)
    check('A4 栏里按一下 Esc 之后：工具条没滑下来', after.toolsShown === false, { toolsShown: after.toolsShown, toolsBottom: after.toolsBottom })
    await page.screenshot({ path: join(out, 'A4-栏里按Esc之后.png') })
    const pageNo = () => page.evaluate(() => Number([...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('[aria-label="页码"]')?.value))
    const before = await pageNo()
    await page.keyboard.press('ArrowDown'); await sleep(900)
    const turned = { page: await pageNo(), presenting: (await snap()).presenting }
    check('A4 之后方向键照常翻页', turned.page === before + 1 && turned.presenting, { before, after: turned.page })
    await page.keyboard.press('Escape'); await sleep(1200)
    check('A4 再按 Esc 退出放映', !(await snap()).presenting)
  })

  // A3：全屏（不放映）+ 正在回答；按住 Esc
  await scenario('A3-全屏', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await focusPage(); await page.keyboard.press('F11'); await until(() => page.evaluate(() => !!document.fullscreenElement), '进全屏'); await sleep(600)
    const rows = await escSeq('全屏（不放映，目录面板开着）+ 正在回答，焦点在书页')
    check('A3 全屏（焦点在书页）：Esc 不碰回答，第一下就退出全屏，回答接着写', rows[1] && !rows[1].fullscreen && rows[1].live === 1, rows[1] && brief(rows[1]))
  })
  await scenario('A3-按住Esc', async () => {
    await reset(); await lectureWithAssistant()
    const hold = async label => {
      const pre = await snap()
      record().tables[`${label}（按之前）`] = [brief(pre)]
      // 栏在按住的这段时间里挂上、卸下了几次。
      await page.evaluate(() => { window.__railFlips = []; window.__railWatch?.disconnect(); window.__railWatch = new MutationObserver(records => { for (const r of records) { for (const n of r.addedNodes) if (n.classList?.contains('present-rail')) window.__railFlips.push('挂上'); for (const n of r.removedNodes) if (n.classList?.contains('present-rail')) window.__railFlips.push('卸下') } }); window.__railWatch.observe(document.body, { childList: true, subtree: true }) })
      await page.keyboard.down('Escape'); await sleep(250); await page.keyboard.down('Escape'); await sleep(120); await page.keyboard.down('Escape'); await sleep(120); await page.keyboard.down('Escape'); await sleep(700)
      const held = await snap(); await page.keyboard.up('Escape'); await sleep(300)
      held.railFlips = await page.evaluate(() => { window.__railWatch?.disconnect(); return window.__railFlips })
      record().tables[label] = [`按住：${brief(held)}；栏挂上 / 卸下：${held.railFlips.join('、') || '没变'}`]
      return held
    }
    await ask('那特征值是负数时呢？', { slow: true })
    await focusPage(); await page.keyboard.press('F11'); await until(() => page.evaluate(() => !!document.fullscreenElement), '进全屏'); await sleep(600); await park()
    let held = await hold('全屏 + 正在回答，按住 Esc（一下 + 三下自动重复）')
    check('A3 全屏按住 Esc（焦点在书页）：只算一下，退出全屏，回答接着写', !held.fullscreen && held.live === 1, brief(held))
    model.finishAll(); await sleep(600) // 上一段的回答没停（焦点在书页，Esc 不碰回答），先让它写完
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await focusPage()
    held = await hold('放映 + 栏 + 正在回答，焦点在书页，按住 Esc')
    check('A3 放映按住 Esc（焦点在书页）：只算一下，退出放映，回答接着写', !held.presenting && held.live === 1, brief(held))
    await unpresent(); await ensureOutline(true)
    model.finishAll(); await sleep(600) // 上一段的回答没停（焦点在书页，Esc 不碰回答），先让它写完
    await ask('那特征值是负数时呢？', { slow: true })
    await present(); await focusRail()
    held = await hold('放映 + 栏 + 正在回答，焦点在栏里，按住 Esc')
    note('A3 放映按住 Esc（焦点在栏里）', { state: brief(held), railFlips: held.railFlips })
    check('A3 放映按住 Esc（焦点在栏里）：只算一下，栏收起、还在放映，回答接着写', !held.rail && held.presenting && held.live === 1, brief(held))
    check('A3 放映按住 Esc（焦点在栏里）：栏收起以后，自动重复的那几下没有把它又打开', !held.rail && !held.railFlips.includes('挂上'), held.railFlips)
    check('A3 放映按住 Esc（焦点在栏里）：按完焦点在书页', held.focus === 'page', held.focus)
    await page.keyboard.press('Escape'); await sleep(1200)
    await unpresent(); await ensureOutline(true)
    await present(); await focusRail()
    held = await hold('放映 + 栏（不在回答），焦点在栏里，按住 Esc')
    note('A3 放映按住 Esc（焦点在栏里、不在回答）', { state: brief(held), railFlips: held.railFlips })
    check('A3 放映按住 Esc（焦点在栏里、不在回答）：栏收起以后，自动重复的那几下没有把它又打开', !held.railFlips.includes('挂上'), held.railFlips)
    check('A3 放映按住 Esc（焦点在栏里、不在回答）：按住只算一下，栏收起、还在放映', !held.rail && held.presenting, brief(held))
  })

  // A4：没有回答在生成
  await scenario('A4-没在回答', async () => {
    await reset(); await lectureWithAssistant({ history: false })
    await present(); await focusPage()
    let rows = await escSeq('放映 + 栏，没在回答，焦点在书页')
    note('A4 焦点在书页：第一下', rows[1] && brief(rows[1]))
    check('A4 焦点在书页：和合并前一样，第一下退出放映（合并前这里就不先收栏）', rows[1] && !rows[1].presenting && !rows[1].fullscreen, rows[1] && brief(rows[1]))
    check('A4 退出放映后目录面板回来', rows[1] && rows[1].outline, rows[1] && brief(rows[1]))
    await present(); await focusRail()
    rows = await escSeq('放映 + 栏，没在回答，焦点在栏里')
    check('A4 焦点在栏里：第一下收栏、还在放映', rows[1] && !rows[1].rail && rows[1].presenting, rows[1] && brief(rows[1]))
    check('A4 焦点在栏里：第二下退出放映', rows[2] && !rows[2].presenting, rows[2] && brief(rows[2]))
    await ensureOutline(true)
    await present(); await prompt().focus()
    rows = await escSeq('放映 + 栏 + 助手开着（空闲），焦点在输入框')
    note('A4 焦点在空闲的输入框：第一下', rows[1] && brief(rows[1]))
    check('A4 焦点在空闲的输入框：第一下退出放映（没有可停的）', rows[1] && !rows[1].presenting, rows[1] && brief(rows[1]))
    await focusPage(); await page.keyboard.press('F11'); await until(() => page.evaluate(() => !!document.fullscreenElement), '进全屏'); await sleep(600)
    rows = await escSeq('全屏（不放映），没在回答')
    check('A4 全屏没在回答：第一下退出全屏', rows[1] && !rows[1].fullscreen, rows[1] && brief(rows[1]))
  })

  // A5：助手收起时在后台写
  await scenario('A5-助手收起', async () => {
    await reset(); await lectureWithAssistant()
    await ask('那特征值是负数时呢？', { slow: true })
    await closeAssistant()
    await present(); await focusPage()
    const rows = await escSeq('放映 + 栏 + 助手收起、后台在写，焦点在书页')
    check('A5 助手收起：第一下直接退出放映，后台的回答不停', rows[1] && !rows[1].presenting && rows[1].live === 1, rows[1] && brief(rows[1]))
    await openAssistant()
    check('A5 重新打开助手：回答还在写', await busy() && live() === 1)
    // 看得见了也要助手有焦点才停：焦点在书页时 Esc 不碰它；点一下助手（输入框）再按才停
    await focusPage(); await park(); await page.keyboard.press('Escape'); await sleep(800)
    check('A5 打开后焦点在书页：Esc 不碰回答', live() === 1)
    await prompt().click(); await page.keyboard.press('Escape'); await sleep(800)
    check('A5 点一下助手再按 Esc：停下回答', live() === 0)
  })

  // A6：翻译栏正在翻译 + 放映
  await scenario('A6-翻译栏', async () => {
    await reset(); await lectureWithAssistant({ history: false })
    await closeAssistant()
    await page.getByRole('button', { name: '翻译', exact: true }).first().click()
    const pane = page.locator('.translate-pane'), source = pane.getByRole('textbox', { name: '要翻译的文字', exact: true })
    await source.waitFor(); await pane.getByRole('radiogroup', { name: '翻译服务', exact: true }).getByRole('radio', { name: 'AI', exact: true }).click()
    const translate = async text => { model.state.mode = 'slow'; const running = live(); await source.fill(text); await source.press('Enter'); await until(() => live() > running, '开始翻译'); await until(() => pane.locator('.tp-card.running').count().then(n => n > 0), '卡片在翻译') }
    await translate('An eigenvector keeps its direction under the map.')
    await present()
    const shown = await snap()
    note('A6 放映时翻译栏还看得见吗', brief(shown))
    if (shown.translateOpen) {
      await source.focus()
      let rows = await escSeq('放映 + 栏 + 翻译栏正在翻译，焦点在翻译栏输入框')
      check('A6 焦点在翻译栏：第一下只停翻译，翻译栏、栏、放映都在', rows[1] && !rows[1].translating && rows[1].translateOpen && rows[1].presenting && rows[1].rail, rows[1] && brief(rows[1]))
      note('A6 焦点在翻译栏：第二下', rows[2] && brief(rows[2]))
      await reset(); await openDoc(LECTURE); await ensureOutline(true); await closeAssistant()
      if (!(await pane.count())) await page.getByRole('button', { name: '翻译', exact: true }).first().click()
      await source.waitFor(); await pane.getByRole('radiogroup', { name: '翻译服务', exact: true }).getByRole('radio', { name: 'AI', exact: true }).click()
      await translate('The determinant is the product of the eigenvalues.')
      await present(); await focusPage()
      rows = await escSeq('放映 + 栏 + 翻译栏正在翻译，焦点在书页')
      check('A6 焦点在书页：Esc 不碰翻译，第一下就退出放映，翻译接着翻', rows[1] && rows[1].translating && !rows[1].presenting, rows[1] && brief(rows[1]))
    } else {
      await focusPage()
      const rows = await escSeq('放映 + 栏 + 翻译栏在翻译（看不见），焦点在书页')
      check('A6 翻译栏看不见时：第一下直接退出放映，翻译不停（看不见的不算）', rows[1] && !rows[1].presenting && live() === 1, rows[1] && brief(rows[1]))
    }
  })

  // A7：原来只读过代码、没实测的三处，照同一套规矩
  await scenario('A7-Markdown目录-卡片先关', async () => {
    await reset(); await openDoc(MD)
    const reader = page.locator('.reader-pane:visible .markdown-reader').first()
    if (!(await reader.locator('.document-outline').count())) await reader.locator('.reader-tools button', { hasText: '目录' }).first().click()
    const entry = reader.locator('.document-outline button').first(); await entry.waitFor()
    await page.evaluate(async () => { const { runExplain } = await import('/src/ai/explain.ts'); runExplain({ term: '极限', context: '数列的极限' }, 700, 360) })
    await page.locator('.explain-card').first().waitFor(); model.finishAll(); await sleep(800)
    await entry.focus()
    const rows = await escSeq('Markdown 目录面板开着 + 没钉住的解释卡片，焦点在目录里')
    check('A7 Markdown 目录：焦点在目录里，Esc 不碰卡片，第一下收目录，卡片留着', rows[1] && !rows[1].outline && rows[1].explain === 1, rows[1] && brief(rows[1]))
  })
  await scenario('A7-并排-问焦点那一侧', async () => {
    await reset(); await openDoc(LECTURE); await closeAssistant()
    await page.locator('.reader-pane:visible .pdf-scroll').first().click({ button: 'right', position: { x: 12, y: 200 } })
    await page.getByRole('menuitem', { name: /并排阅读/ }).click()
    const picker = page.getByRole('dialog', { name: '并排阅读', exact: true }); await picker.waitFor()
    await picker.getByRole('option', { name: new RegExp(SAMPLE.replace('.', '\\.')) }).first().click(); await sleep(1500)
    const right = page.locator('.reader-pane:visible').nth(1)
    check('A7 并排：两份并排，右边是新加的那份', await page.locator('.reader-pane:visible').count() === 2 && (await right.getAttribute('aria-label') || '').includes(SAMPLE))
    await right.locator('.pdf-scroll').click({ position: { x: 30, y: 120 } }); await sleep(400)
    const link = right.locator('button.pdf-link').first()
    await link.scrollIntoViewIfNeeded(); await sleep(300); await page.mouse.move(5, 300); await link.hover()
    await page.locator('.page-peek:not(.pinned)').first().waitFor(); await sleep(500)
    const rows = await escSeq('并排：焦点在右边那份的书页，右边悬着一张没钉住的预览卡片', { keepMouse: true })
    check('A7 并排：焦点在右边的书页、鼠标只是悬着，Esc 不碰右边的预览', rows[1] && rows[1].peek === 1, rows[1] && brief(rows[1]))
    await page.locator('.page-peek:not(.pinned) .peek-title').click(); await page.keyboard.press('Escape'); await sleep(700)
    check('A7 并排：点进右边的预览再按 Esc，收起它（问的是 Esc 归的那一侧）', (await snap()).peek === 0)
    for (const close of await page.getByRole('button', { name: /移出并排/ }).all()) await close.click().catch(() => {})
    await sleep(600)
  })
  await scenario('A7-划词翻译', async () => {
    // Markdown 正文是普通文字，能照读者的做法选中；PDF 的文字层在浏览器预览里不好用脚本选中，划词翻译走的是同一条路（App 的 autoTranslate）。
    await reset(); await openDoc(MD); await openAssistant(); await newConversation()
    await ask('那特征值是负数时呢？', { slow: true })
    await page.getByRole('button', { name: '翻译', exact: true }).first().click()
    const pane = page.locator('.translate-pane')
    await pane.getByRole('radiogroup', { name: '翻译服务', exact: true }).getByRole('radio', { name: 'AI', exact: true }).click()
    await pane.getByRole('button', { name: '关闭翻译栏', exact: true }).click(); await pane.waitFor({ state: 'detached' })
    await page.evaluate(async () => { const { translator } = await import('/src/ai/translate.ts'); translator.auto = true })
    // 选中正文里的一段字、松开左键：划词翻译接的是 mouseup + 当时的选区，弹出小窗
    await page.evaluate(() => {
      const paper = [...document.querySelectorAll('.markdown-paper')].find(e => e.offsetParent)
      const para = [...paper.querySelectorAll('p')].find(e => e.textContent.trim().length > 20)
      para.scrollIntoView({ block: 'center' })
      const range = document.createRange(); range.selectNodeContents(para); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range)
      const box = para.getBoundingClientRect()
      para.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: box.left + 40, clientY: box.bottom }))
    })
    await page.locator('.selection-translation').first().waitFor(); await sleep(400)
    await page.locator('.markdown-scroll:visible').first().focus()
    const rows = await escSeq('Markdown + 正在回答 + 划词翻译的小窗，焦点在正文')
    check('A7 划词翻译：焦点在正文，Esc 不碰小窗、也不碰回答', rows[1] && await page.locator('.selection-translation').count() === 1 && rows[1].stopKey, rows[1] && brief(rows[1]))
    await page.locator('.selection-translation').first().click({ position: { x: 10, y: 10 } }); await page.keyboard.press('Escape'); await sleep(700)
    check('A7 划词翻译：点一下小窗再按 Esc，收起它，回答接着写', await page.locator('.selection-translation').count() === 0 && (await snap()).stopKey)
    await page.evaluate(async () => { const { translator } = await import('/src/ai/translate.ts'); translator.auto = false })
  })

  // =========================== B. 方向键 ===========================
  await scenario('B-方向键', async () => {
    await reset(); await lectureWithAssistant()
    await present()
    await page.locator('.present-rail [role="option"][data-page="10"]').click(); await sleep(1500)
    const where = () => page.evaluate(() => {
      const reader = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent), rail = document.querySelector('.present-rail')
      const at = rail?.querySelector('[aria-selected="true"]'), box = rail?.getBoundingClientRect(), item = at?.getBoundingClientRect()
      return { page: Number(reader.querySelector('[aria-label="页码"]').value), scroll: Math.round(reader.querySelector('.pdf-scroll').scrollTop), rail: rail ? Math.round(rail.scrollTop) : null, selected: at ? Number(at.dataset.page) : null, visible: !!item && item.top >= box.top - 1 && item.bottom <= box.bottom + 1 }
    })
    const caret = () => prompt().evaluate(element => [element.value, element.selectionStart, element.selectionEnd])
    const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown', 'Home', 'End']
    // 焦点在助手输入框：一下一下按，书页、栏都不能动
    await setPrompt('')
    const moved = []
    for (const key of KEYS) {
      if (key === 'Home' || key === 'End' || key === 'ArrowLeft' || key === 'ArrowRight') await setPrompt('一二三四五', 2)
      if (key === 'Space') await setPrompt('')
      const before = await where(), field = await caret()
      await prompt().press(key); await sleep(1000)
      const after = await where(), now = await caret()
      const still = before.page === after.page && Math.abs(before.scroll - after.scroll) <= 1 && before.rail === after.rail && before.selected === after.selected
      moved.push({ key, still, before, after, field, now })
      if (key === 'ArrowDown' || key === 'Space') await prompt().fill('')
    }
    for (const item of moved) check(`B 放映中焦点在输入框按 ${item.key}：书页不翻、栏不动`, item.still, { before: item.before, after: item.after })
    const by = key => moved.find(item => item.key === key)
    check('B 输入框里 ↑：翻出最近发过的问题', by('ArrowUp').now[0] === '能举一个二维的例子吗？', by('ArrowUp').now)
    check('B 输入框里 ↓：回到空草稿', by('ArrowDown').now[0] === '', by('ArrowDown').now)
    check('B 输入框里 ← →：光标左右走一格', by('ArrowLeft').now[1] === 1 && by('ArrowRight').now[1] === 3, [by('ArrowLeft').now, by('ArrowRight').now])
    check('B 输入框里空格：打出一个空格', by('Space').now[0] === ' ', by('Space').now)
    check('B 输入框里 Home / End：光标到行首 / 行尾', by('Home').now[1] === 0 && by('End').now[1] === 5, [by('Home').now, by('End').now])
    await prompt().fill('')
    // 焦点回到书页：↑↓ 照常翻页，栏的当前页跟着走
    await focusPage(); await park()
    let before = await where()
    await page.keyboard.press('ArrowDown'); await sleep(1300)
    let after = await where()
    check('B 焦点在书页按 ↓：翻到下一页，栏的高亮跟着走、看得见', after.page === before.page + 1 && after.selected === after.page && after.visible, { before, after })
    await page.keyboard.press('ArrowUp'); await sleep(1300)
    const back = await where()
    check('B 焦点在书页按 ↑：回上一页，高亮跟着', back.page === before.page && back.selected === back.page, back)
    // 焦点在栏里：↑↓ 翻页，高亮跟着
    await focusRail(); before = await where()
    await page.keyboard.press('ArrowDown'); await sleep(1300); after = await where()
    check('B 焦点在栏里按 ↓：翻页、高亮跟着走', after.page === before.page + 1 && after.selected === after.page && after.visible, { before, after })
    await page.keyboard.press('ArrowUp'); await sleep(1300)
    check('B 焦点在栏里按 ↑：回一页', (await where()).page === before.page)
    // 双击编辑的编辑框里：方向键不翻页
    await questions().first().dblclick(); await editor().waitFor()
    const stillInEditor = []
    for (const key of KEYS) { const b = await where(); await editor().press(key); await sleep(900); const a = await where(); stillInEditor.push({ key, still: b.page === a.page && Math.abs(b.scroll - a.scroll) <= 1 && b.rail === a.rail && b.selected === a.selected, b, a }) }
    check('B 编辑框里按 ↑↓←→ 空格 PgUp PgDn Home End：书页不翻、栏不动', stillInEditor.every(item => item.still), stillInEditor.filter(item => !item.still))
    check('B 编辑框按了一圈还开着（方向键没把它关掉）', await editor().count() === 1)
    await editor().press('Escape')
  })

  // =========================== C. 缩略图栏 × 认出来的目录 ===========================
  const panel = () => page.locator(`${R} .document-outline:not(.present-rail)`)
  const entries = () => page.locator(`${R} .document-outline:not(.present-rail) > button:not(.outline-detect)`)
  const detectButton = () => page.locator(`${R} .document-outline .outline-detect`)
  const waitIndexed = (timeout = 60000) => page.waitForFunction(() => { const button = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('.ref-button'); return button && !button.classList.contains('indexing') }, null, { timeout })
  const outlineState = () => page.evaluate(() => {
    const reader = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent), aside = reader?.querySelector('.document-outline:not(.present-rail)')
    if (!aside) return { panel: false, rail: !!document.querySelector('.present-rail') }
    const current = aside.querySelector('button.current'), box = aside.getBoundingClientRect(), at = current?.getBoundingClientRect()
    return { panel: true, rail: !!document.querySelector('.present-rail'), entries: aside.querySelectorAll(':scope > button:not(.outline-detect)').length, detect: aside.querySelectorAll('.outline-detect').length, text: aside.innerText.trim().replace(/\n+/g, '\n').slice(0, 60),
      current: current?.querySelector('.outline-title')?.textContent ?? null, currentVisible: !!at && at.top >= box.top - 1 && at.bottom <= box.bottom + 1, scrollTop: Math.round(aside.scrollTop), page: Number(reader.querySelector('[aria-label="页码"]').value) }
  })
  await scenario('C1-识别目录按钮进出放映', async () => {
    await reset(); await openDoc(TOC2); await ensureOutline(true); await closeAssistant()
    await detectButton().waitFor()
    const before = await outlineState()
    check('C1 没认过：目录栏有一行「识别目录」', before.detect === 1 && before.text.startsWith('目录\n此文档没有目录。'), before)
    await present()
    const during = await outlineState()
    check('C1 进放映：出来的是缩略图栏，不是目录面板', during.rail && !during.panel, during)
    await unpresent()
    const after = await outlineState()
    check('C1 退出放映：目录面板回来，「识别目录」还在、只有一个', after.panel && !after.rail && after.detect === 1 && after.text === before.text, after)
  })
  await scenario('C2-放映中点识别', async () => {
    await reset(); await openDoc(TOC2); await ensureOutline(true); await closeAssistant()
    await present()
    const errorsBefore = session.errors.length
    await page.mouse.move(800, 4); await sleep(700)
    await page.locator(`${R} .ref-button`).click()
    await page.locator('.ref-menu').getByRole('button', { name: /^识别$/ }).click()
    await waitIndexed(); await sleep(800)
    const during = await outlineState()
    check('C2 放映中（栏开着）点工具条「识别」：识别完，栏还在、不报错', during.rail && session.errors.length === errorsBefore, { during, errors: session.errors.slice(errorsBefore) })
    // 第 1 页在第一章之前，本来就没有当前章节：在放映里翻到第 20 页再退出。
    await park()
    await page.evaluate(() => document.querySelector('.present-rail [data-page="20"]').scrollIntoView({ block: 'center' })); await sleep(400)
    await page.locator('.present-rail [role="option"][data-page="20"]').click(); await sleep(1500)
    await unpresent()
    const after = await outlineState()
    check('C2 退出放映：目录栏列出认出来的 10 条，没有「识别目录」', after.panel && after.entries === TOC_EXPECTED.length && after.detect === 0, after)
    check('C2 退出放映：停在第 20 页，当前章节是「2.2 同构定理」，在目录栏里看得见', after.page === 20 && after.current === '2.2 同构定理' && after.currentVisible, after)
  })
  await scenario('C3-认出来的目录进出放映', async () => {
    await reset(); await openDoc(TOC1); await ensureOutline(true); await closeAssistant()
    if (await detectButton().count()) { await detectButton().click(); await waitIndexed() }
    await entries().first().waitFor(); await sleep(600)
    await entries().filter({ hasText: '2.1 核与像' }).click(); await sleep(1200)
    const before = await outlineState()
    check('C3 点「2.1 核与像」：当前章节是它', before.current === '2.1 核与像', before)
    const scrollAt = () => page.evaluate(() => { const view = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)?.querySelector('.pdf-scroll'); return view ? [Math.round(view.scrollTop), Math.round(view.scrollLeft)] : null })
    const scrollBefore = await scrollAt()
    await present()
    const during = await outlineState()
    check('C3 进放映：出来的是缩略图栏', during.rail && !during.panel, during)
    const railPage = await page.evaluate(() => Number(document.querySelector('.present-rail [aria-selected="true"]')?.dataset.page))
    check('C3 栏里高亮的是第 15 页', railPage === 15, railPage)
    await unpresent()
    const after = await outlineState()
    const scrollAfter = await scrollAt()
    check('C3 一页没翻就退出：目录面板显示认出来的 10 条，当前章节还是「2.1 核与像」，看得见', after.panel && after.entries === TOC_EXPECTED.length && after.current === '2.1 核与像' && after.currentVisible, after)
    check('C3 一页没翻就退出：回到进放映之前的确切位置（差不过 2px）', scrollBefore && scrollAfter && Math.abs(scrollBefore[0] - scrollAfter[0]) <= 2 && Math.abs(scrollBefore[1] - scrollAfter[1]) <= 2, { before: scrollBefore, after: scrollAfter })
    // 放映中点缩略图跳到远处的第 33 页，退出后当前章节跟过去
    await present()
    await page.evaluate(() => document.querySelector('.present-rail [data-page="33"]').scrollIntoView({ block: 'center' })); await sleep(500)
    await page.locator('.present-rail [role="option"][data-page="33"]').click(); await sleep(1500)
    await unpresent(); await sleep(600)
    const jumped = await outlineState()
    check('C3 放映中点缩略图跳到第 33 页，退出后停在第 33 页，当前章节是「3.2 稳定子」并且看得见', jumped.page === 33 && jumped.current === '3.2 稳定子' && jumped.currentVisible, jumped)
  })

  // =========================== D. 缩略图栏 × 冷跳落点 ===========================
  const fit = target => page.evaluate(target => {
      const reader = document.querySelector('.pdf-reader.presenting') || [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent)
      const view = reader.querySelector('.pdf-viewport').getBoundingClientRect(), slot = reader.querySelector(`.page-slot[data-page="${target}"]`)?.getBoundingClientRect()
      const others = [...reader.querySelectorAll('.page-slot')].filter(element => Number(element.dataset.page) !== target).map(element => element.getBoundingClientRect()).filter(r => r.bottom > view.top + 2 && r.top < view.bottom - 2 && r.height > 0).length
      const rail = document.querySelector('.present-rail [aria-selected="true"]')
      return { input: Number(reader.querySelector('[aria-label="页码"]').value), selected: rail ? Number(rail.dataset.page) : null, ready: !!reader.querySelector(`.page-slot[data-page="${target}"].page-ready`),
        slot: slot && [Math.round(slot.top - view.top), Math.round(view.bottom - slot.bottom), Math.round(slot.left - view.left), Math.round(view.right - slot.right)], fits: !!slot && slot.top >= view.top - 1 && slot.bottom <= view.bottom + 1 && slot.left >= view.left - 1 && slot.right <= view.right + 1, othersShown: others }
  }, target)
  async function coldJumps(from) {
    for (const target of [52, 8, 41]) {
      await page.evaluate(target => document.querySelector(`.present-rail [data-page="${target}"]`).scrollIntoView({ block: 'center' }), target); await sleep(500)
      await page.locator(`.present-rail [role="option"][data-page="${target}"]`).click()
      await page.locator(`.pdf-reader.presenting .page-slot[data-page="${target}"].page-ready`).waitFor({ timeout: 20000 }).catch(() => {}); await sleep(1500)
      const state = await fit(target)
      check(`D 从第 ${from} 页进放映，点缩略图冷跳到第 ${target} 页：整页显示在一屏里、没有别的页露出来，页码框和高亮都是 ${target}`, state.ready && state.fits && state.othersShown === 0 && state.input === target && state.selected === target, state)
      if (target === 52) await page.screenshot({ path: join(out, `D-从第${from}页进放映-冷跳到52.png`) })
    }
  }
  // 封面比正文页矮的书。先从正文页（第 5 页）进放映：放映的缩放按进放映那一刻的当前页算，这样排除掉缩放的影响，只看冷跳。
  await scenario('D-冷跳-从正文页进放映', async () => {
    await reset(); await openDoc(COLD); await ensureOutline(true); await closeAssistant()
    const input = page.locator(`${R} .reader-page-control input`).first(); await input.fill('5'); await input.press('Enter'); await sleep(1200)
    await present()
    await coldJumps(5)
    await unpresent(); await sleep(800)
    const after = await page.evaluate(() => { const reader = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent), scroll = reader.querySelector('.pdf-scroll').getBoundingClientRect(), slot = reader.querySelector('.page-slot[data-page="41"]')?.getBoundingClientRect(); return { input: Number(reader.querySelector('[aria-label="页码"]').value), slotTop: slot ? Math.round(slot.top - scroll.top) : null } })
    check('D 退出放映后停在第 41 页（页码框 41，第 41 页的上沿在阅读区上方附近）', after.input === 41 && after.slotTop !== null && after.slotTop <= 40 && after.slotTop > -200, after)
  })
  // 再从封面（第 1 页，比正文页矮）进放映：冷跳和用 ↓ 一页一页翻各量一次，分清是不是缩略图栏的事。
  await scenario('D-冷跳-从封面进放映', async () => {
    await reset(); await openDoc(COLD); await ensureOutline(true); await closeAssistant()
    const input = page.locator(`${R} .reader-page-control input`).first(); await input.fill('1'); await input.press('Enter'); await sleep(1200)
    await present()
    await focusPage(); await page.keyboard.press('ArrowDown'); await sleep(1500)
    const byKey = await fit(2)
    note('D 从封面进放映、用 ↓ 翻到第 2 页（不经过缩略图栏）', byKey)
    await page.screenshot({ path: join(out, 'D-从封面进放映-下键翻到第2页.png') })
    await coldJumps(1)
    await unpresent(); await sleep(800)
    const after = await page.evaluate(() => { const reader = [...document.querySelectorAll('.pdf-reader')].find(e => e.offsetParent), scroll = reader.querySelector('.pdf-scroll').getBoundingClientRect(), slot = reader.querySelector('.page-slot[data-page="41"]')?.getBoundingClientRect(); return { input: Number(reader.querySelector('[aria-label="页码"]').value), slotTop: slot ? Math.round(slot.top - scroll.top) : null } })
    check('D 退出放映后停在第 41 页（页码框 41，第 41 页的上沿在阅读区上方附近）', after.input === 41 && after.slotTop !== null && after.slotTop <= 40 && after.slotTop > -200, after)
  })

  // =========================== E. 助手 × 书内链接 ===========================
  const pinnedBox = () => page.locator('.page-peek.pinned').first().boundingBox().then(box => box && { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width) })
  async function peekWithAssistant(kind) {
    const boxes = {}
    boxes.pinned = await pinnedBox()
    await openAssistant(); await newConversation(); await sleep(600)
    boxes.assistantOpen = await pinnedBox()
    await ask('特征值和特征向量有什么几何意义？'); boxes.asked = await pinnedBox()
    await ask('能举一个二维的例子吗？')
    await questions().first().dblclick(); await editor().waitFor(); boxes.editing = await pinnedBox()
    await editor().press('Escape'); await sleep(300); boxes.editCancelled = await pinnedBox()
    await prompt().focus(); await prompt().press('ArrowUp'); await sleep(200); await prompt().press('ArrowUp'); await sleep(200); await prompt().press('ArrowDown'); await prompt().press('ArrowDown'); await sleep(300)
    boxes.history = await pinnedBox()
    await prompt().press('Escape'); await sleep(600); boxes.escapeIdle = await pinnedBox()
    const count = await page.locator('.page-peek.pinned').count()
    await ask('那特征值是负数时呢？', { slow: true })
    await prompt().focus(); await page.keyboard.press('Escape'); await sleep(800)
    boxes.escapeStop = await pinnedBox()
    const stopped = live() === 0
    note(`E ${kind}：钉住的卡片在各步之后的位置`, boxes)
    const keys = ['asked', 'editing', 'editCancelled', 'history', 'escapeIdle', 'escapeStop']
    check(`E ${kind}：提问、双击编辑、↑↓ 翻历史、输入框里 Esc 之后钉住的卡片一直在`, keys.every(key => boxes[key]) && count === 1, { count })
    check(`E ${kind}：打开助手以后，提问 / 编辑 / 翻历史 / Esc 这几步卡片没挪（±2px）`, keys.every(key => boxes[key] && Math.abs(boxes[key].x - boxes.assistantOpen.x) <= 2 && Math.abs(boxes[key].y - boxes.assistantOpen.y) <= 2), boxes)
    check(`E ${kind}：没在回答时输入框里按 Esc 不关钉住的卡片；正在回答时 Esc 停回答、卡片还在`, !!boxes.escapeIdle && !!boxes.escapeStop && stopped)
  }
  await scenario('E-Markdown', async () => {
    await reset(); await openDoc(MD); await closeAssistant()
    const reader = page.locator('.reader-pane:visible .markdown-reader').first()
    if (!(await page.locator('.markdown-paper .md-ref-link').count())) { await reader.locator('.ref-button').click(); await page.locator('.ref-menu').getByRole('button', { name: '识别' }).click(); await page.locator('.markdown-paper .md-ref-link').first().waitFor() }
    const target = page.locator('.markdown-paper p', { hasText: '本文的核心是' }).locator('.md-ref-link', { hasText: '定理 2.3' })
    await target.scrollIntoViewIfNeeded(); await sleep(300); await page.mouse.move(5, 300); await target.hover()
    await page.locator('.page-peek:not(.pinned) .peek-button').click(); await page.locator('.page-peek.pinned').waitFor(); await page.mouse.move(5, 300); await sleep(300)
    await peekWithAssistant('Markdown')
  })
  await scenario('E-PDF', async () => {
    await reset(); await openDoc(SAMPLE); await ensureOutline(false); await closeAssistant()
    const link = page.locator(`${R} button.pdf-link`).first()
    await link.scrollIntoViewIfNeeded(); await sleep(300); await page.mouse.move(5, 300); await link.hover()
    await page.locator('.page-peek canvas').first().waitFor(); await sleep(500)
    await page.locator('.page-peek:not(.pinned) .peek-button').click(); await page.locator('.page-peek.pinned').waitFor(); await page.mouse.move(5, 300); await sleep(300)
    await peekWithAssistant('PDF')
  })

  // =========================== F. 助手 × 文档库 ===========================
  await scenario('F-文档库', async () => {
    await reset(); await openDoc(LECTURE); await openAssistant(); await newConversation()
    await ask('那特征值是负数时呢？', { slow: true })
    await toLibrary(); await sleep(600)
    const card = name => page.locator('.document-card', { has: page.locator('h3', { hasText: name.replace(/\.(pdf|md)$/, '') }) }).first()
    const picked = () => page.locator('.document-card.picked').count()
    await card(TOC1).click({ modifiers: ['Control'], position: { x: 40, y: 40 } }); await card(COLD).click({ modifiers: ['Control'], position: { x: 40, y: 40 } })
    await page.mouse.move(800, 8); await sleep(400)
    const pickedBefore = await picked()
    await page.keyboard.press('Escape'); await sleep(500)
    check('F 文档库（后台有回答在写）：多选两份后按 Esc 清空选择，回答不停', pickedBefore === 2 && await picked() === 0 && live() === 1, { pickedBefore, after: await picked(), live: live() })
    await card(MD).focus(); await page.keyboard.press('F2'); await sleep(400)
    const rename = page.locator('.card-rename')
    const renaming = await rename.count()
    if (renaming) { await rename.fill('改了一半的名字'); await rename.press('Escape'); await sleep(400) }
    check('F 文档库：F2 改名中按 Esc 取消，名字不变，回答不停', renaming === 1 && await page.locator('.card-rename').count() === 0 && await card(MD).count() === 1 && live() === 1, { renaming, live: live() })
    // 方向键：Alt+↓ 把聚焦的卡片往后挪；普通 ↓ 不改顺序
    const order = () => page.locator('.document-collection > .document-card h3').allTextContents()
    const before = await order()
    await card(MD).focus(); await page.keyboard.press('ArrowDown'); await sleep(500)
    const plain = await order()
    check('F 文档库：普通 ↓ 不改卡片顺序（也不翻到助手的历史）', JSON.stringify(plain) === JSON.stringify(before))
    await card(MD).focus(); await page.keyboard.press('Alt+ArrowDown'); await sleep(900)
    const moved = await order()
    check('F 文档库：Alt+↓ 照旧把聚焦的卡片往后挪', JSON.stringify(moved) !== JSON.stringify(before) && moved.indexOf(before.find(name => name.includes('书内链接示例'))) > before.findIndex(name => name.includes('书内链接示例')), { before: before.slice(0, 8), after: moved.slice(0, 8) })
    check('F 文档库：一路下来后台的回答都没被停', live() === 1)
    await page.keyboard.press('Escape'); await sleep(400)
    check('F 文档库：什么都没选时再按 Esc，后台的回答也不停（助手看不见）', live() === 1)
  })

  // =========================== G. 报错 ===========================
  current = 'G-报错'
  check('G 全程没有页面报错 / 控制台报错 / 未处理的 Promise 拒绝', session.errors.length === 0, session.errors.slice(0, 20))
  note('G 自己拦掉的外部请求', session.blocked.slice(0, 20))
  note('G 控制台里拦请求留下的「Failed to load resource」', session.noise.length)
} catch (error) {
  check(`脚本中途出错：${error.message}`, false)
} finally {
  flush()
  const all = Object.values(report.scenarios).flatMap(item => item.checks)
  console.log(`\n${all.filter(item => item.ok).length}/${all.length} 项通过；页面报错 ${session.errors.length} 条；拦下的外部请求 ${session.blocked.length} 个`)
  await browser.close().catch(() => {}); await model.close().catch(() => {}); await Promise.race([server.close(), sleep(3000)])
  process.exitCode = all.some(item => !item.ok) ? 1 : 0
}

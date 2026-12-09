// 按真实用法截图：很大的窗口、列表和卡片两种视图、分了组的二十多份文档、浅色和深色。
// 发任何外观改动前跑一遍，自己看图：小窗口、几份样例文档上好看，不等于这里好看。
// node scripts/constructivist/owner-setup.mjs <输出目录> [端口] [风格,风格…] [宽x高] [另加的样式文件]
// 最后一项：比较几种做法时用，把一个样式文件临时加到页面上再截图。
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GPU_ARGS, launch, newPage, seed, setAppearance, settled, sleep, startVite, toLibrary } from './lib.mjs'
import { samplePdf } from '../../../tests/fixtures/pdf.mjs'

const [out = 'artifacts/constructivist/owner-setup', port = '1501', styles = 'constructivist', size = '2576x1378', variant = ''] = process.argv.slice(2)
const [width, height] = size.split('x').map(Number)
mkdirSync(resolve(out), { recursive: true })

// 四个分组，每组几份；剩下的不分组。名字是编的。
const GROUPS = {
  原子物理: ['第一章 原子的位形：卢瑟福模型.pdf', '第二章 原子的量子态：玻尔模型.pdf', '第四章 原子的精细结构.pdf', '第五章 多电子原子：泡利原理.pdf'],
  数据结构: ['线性表与链表.pdf', '栈、队列与递归.pdf', '树与二叉树.pdf', '图的遍历与最短路.pdf', '查找与排序笔记.md'],
  '群论/李代数': ['群与同态.pdf', '西罗定理.pdf', '李代数入门笔记.md'],
  课题: ['文献综述：太赫兹物理.md', '数据集、模型与划分.md', '开题报告草稿.md'],
}
const LONG = 'Introduction to Lie Algebras and Representation Theory 读书笔记与习题解答（含附录 A–F 的全部推导，2026 年秋季学期整理，第三次修订）.pdf'
const LOOSE = [LONG, '大学物理实验.pdf', '经典力学习题选.pdf', '数学物理方法.pdf', '周报 12 月第 1 周.md', '待读清单.md', '实验记录：迈克尔逊干涉.md']
const PROGRESS = { '第二章 原子的量子态：玻尔模型.pdf': .75, '第四章 原子的精细结构.pdf': .01, '线性表与链表.pdf': 1, '数据集、模型与划分.md': .13, '群与同态.pdf': .4, '经典力学习题选.pdf': .64 }
// 真实的文档库里有的东西：首页预览和自选图片做的封面、收藏、标签、学习进度、很多书签。
const COVERS = { '数学物理方法.pdf': 'page', '大学物理实验.pdf': 'page', '待读清单.md': 'image', '群与同态.pdf': 'page', '西罗定理.pdf': 'image', '开题报告草稿.md': 'page', '第一章 原子的位形：卢瑟福模型.pdf': 'page', '第二章 原子的量子态：玻尔模型.pdf': 'page', '树与二叉树.pdf': 'image' }
const STARRED = ['经典力学习题选.pdf', '群与同态.pdf', '周报 12 月第 1 周.md', '第四章 原子的精细结构.pdf']
const TAGS = { '数学物理方法.pdf': ['期末', '必读'], '西罗定理.pdf': ['群论', '习题', '证明', '待复习'], '文献综述：太赫兹物理.md': ['课题'], [LONG]: ['李代数', '笔记'] }
const LEARNING = { '群与同态.pdf': [3, 8], '经典力学习题选.pdf': [5, 12] }
const MARKS = { '群与同态.pdf': ['同态基本定理', '正规子群', '习题 2.14', '商群的例子', '第二同构定理'], '第二章 原子的量子态：玻尔模型.pdf': ['玻尔假设', '里德伯公式', '弗兰克-赫兹实验'], '线性表与链表.pdf': ['双向链表', '', '约瑟夫环'], '李代数入门笔记.md': ['根系', '嘉当子代数', 'sl(2) 的表示', ''], '数学物理方法.pdf': ['留数定理', '格林函数', '', '勒让德多项式', '贝塞尔函数'], '文献综述：太赫兹物理.md': ['待补的引用'] }
const names = [...Object.values(GROUPS).flat(), ...LOOSE]
const extra = names.map((name, index) => name.endsWith('.pdf')
  ? { name, type: 'application/pdf', data: samplePdf(2 + index % 5) }
  : { name, type: 'text/markdown', data: `# ${name.replace(/\.md$/, '')}\n\n${'这是一段示例正文。'.repeat(12)}\n` })

const { server, origin } = await startVite(+port)
const browser = await launch(GPU_ARGS)
try {
  const { page, errors } = await newPage(browser, { origin, width, height })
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
    // 封面：一张画出来的「首页」（白纸、标题、几行字），或一张彩色图片。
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
    for (const [name, [passed, total]] of Object.entries(LEARNING)) if (id(name)) noteSession('owner-setup-' + id(name), { documentId: id(name), documentTitle: name, title: '学习', goal: '', phase: 'learn', passed, total, current: '', at: Date.now() })
    const { loadBookmarks, addBookmark, renameBookmark } = await import('/src/library/bookmarks.ts')
    for (const [name, marks] of Object.entries(MARKS)) if (id(name)) {
      await loadBookmarks(id(name))
      marks.forEach((label, at) => { const mark = addBookmark(id(name), name.endsWith('.pdf') ? { page: 1 + at, fraction: .2 + at * .13 } : { progress: (at + 1) / (marks.length + 1) }); if (mark && label) renameBookmark(id(name), mark.id, label) })
    }
    await new Promise(done => setTimeout(done, 900)) // 等延迟的保存写完
  }, { GROUPS, PROGRESS, STARRED, TAGS, COVERS, LEARNING, MARKS })
  // 先不关教程小窗：隔几秒拍一次右下角，看它是不是一直有画面。
  await page.reload(); await page.locator('.app-shell').waitFor(); await toLibrary(page)
  await setAppearance(page, { style: styles.split(',')[0], theme: 'light', libraryView: 'list' })
  for (let shot = 1; shot <= 4; shot++) {
    await sleep(2600)
    const box = await page.locator('.tour.mini .tour-dialog').boundingBox().catch(() => null)
    if (box) await page.screenshot({ path: join(resolve(out), `教程小窗-${shot}.png`), clip: box })
  }
  await page.evaluate(() => localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })))
  await page.reload(); await page.locator('.app-shell').waitFor(); await toLibrary(page)
  if (variant) await page.addStyleTag({ content: readFileSync(variant, 'utf8') })
  for (const style of styles.split(',')) for (const theme of ['light', 'dark']) for (const view of ['list', 'grid']) {
    await setAppearance(page, { style, theme, libraryView: view })
    await settled(page); await sleep(2500)
    await page.screenshot({ path: join(resolve(out), `${style}-${theme === 'light' ? '浅色' : '深色'}-${view === 'list' ? '列表' : '卡片'}.png`) })
  }
  // 细节：整屏截图看不清 1–4 像素的东西，下面按原大小截局部，再量几样东西。只看第一种风格。
  const first = styles.split(',')[0], shot = (name, clip) => page.screenshot({ path: join(resolve(out), name), clip })
  const card = name => page.locator('.document-card', { has: page.locator('h3', { hasText: name }) }).first()
  for (const theme of ['light', 'dark']) {
    const tone = theme === 'light' ? '浅色' : '深色'
    await setAppearance(page, { style: first, theme, libraryView: 'list' }); await settled(page); await sleep(1500)
    await shot(`细节-${tone}-列表-左.png`, { x: 232, y: 216, width: 1180, height: 640 })
    await shot(`细节-${tone}-列表-右.png`, { x: width - 1000, y: 216, width: 1000, height: 640 })
    await card('经典力学习题选').hover(); await sleep(500)
    await shot(`细节-${tone}-列表-悬停-左.png`, { x: 232, y: 216, width: 1180, height: 640 })
    await shot(`细节-${tone}-列表-悬停-右.png`, { x: width - 1000, y: 216, width: 1000, height: 640 })
    await page.mouse.move(width / 2, 8)
    if (theme === 'light') {
      console.log('列表各行：' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.document-collection.list > .document-card')].slice(0, 14).map(row => {
        const box = row.getBoundingClientRect(), star = row.querySelector('.card-star'), at = star.getBoundingClientRect(), cover = row.querySelector('.document-cover').getBoundingClientRect(), bin = row.querySelector('.card-remove').getBoundingClientRect()
        return { 名: row.querySelector('h3')?.textContent.slice(0, 8), 行高: Math.round(box.height), 封面: [Math.round(cover.width), Math.round(cover.height)], 图: !!row.querySelector('.cover-image'), 星离行右: Math.round(box.right - at.right), 星离行顶: Math.round(at.top - box.top), 星宽: Math.round(at.width), 星显: getComputedStyle(star).opacity, 星点得到: star.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)), 删离行右: Math.round(box.right - bin.right) }
      })), null, 0))
      await card('数学物理方法').click({ modifiers: ['Control'] }); await card('大学物理实验').click({ modifiers: ['Control'] }); await page.mouse.move(width / 2, 8); await sleep(500)
      await shot(`细节-${tone}-列表-选中.png`, { x: 232, y: 216, width: 1180, height: 640 })
      await page.keyboard.press('Escape'); await sleep(300)
      await card('待读清单').focus(); await page.keyboard.press('F2'); await sleep(500)
      await shot(`细节-${tone}-列表-改名.png`, { x: 232, y: 216, width: 1180, height: 400 })
      await page.keyboard.press('Escape'); await sleep(300)
    }
    await setAppearance(page, { style: first, theme, libraryView: 'grid' }); await settled(page); await sleep(1500)
    await shot(`细节-${tone}-卡片.png`, { x: 232, y: 200, width: 1500, height: 700 })
    await shot(`细节-${tone}-卡片-右.png`, { x: width - 1200, y: 200, width: 1200, height: 700 })
    if (theme === 'light') console.log('卡片视图的组名：' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.document-collection.grid .group-chip')].map(chip => {
      // 组名不接收鼠标，elementFromPoint 点不到它；看得见与否按「有没有被会裁切的祖先裁掉」算。
      const box = chip.getBoundingClientRect(); let shown = true
      for (let up = chip.parentElement; up && shown; up = up.parentElement) { const clip = getComputedStyle(up).overflow !== 'visible', area = up.getBoundingClientRect(); if (clip && (box.top < area.top - .5 || box.left < area.left - .5 || box.bottom > area.bottom + .5 || box.right > area.right + .5)) shown = false }
      return { 名: chip.textContent, 位置: [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)], 没被裁: shown }
    }))))
  }
  await shot('侧栏.png', { x: 0, y: 0, width: 232, height })
  if (errors.length) console.log('页面报错：\n' + [...new Set(errors)].slice(0, 8).join('\n'))
  console.log('截图在', out)
} finally { await browser.close(); await server.close() }

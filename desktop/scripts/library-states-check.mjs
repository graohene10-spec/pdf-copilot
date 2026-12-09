// 文档库的几种状态逐个风格量一遍、截一遍：列表行尾的收藏星标和移除按钮、卡片视图里分组的组名。
// 数据按主人的真实用法灌（三十份文档、几个分组、换过封面、收藏、标签、学习进度、书签），另加一个很长的组名。
// node scripts/library-states-check.mjs <输出目录> [端口] [风格,风格…] [宽x高]
// 输出：每种风格 × 浅深 × 列表 / 卡片的整屏截图，列表前几行左右两半、悬停、选中、改名、拖动提起、卡片视图分组开头的 1:1 局部，
// 以及量测结果 measure.json（控制台里的中文在 PowerShell 下会乱码，以 JSON 为准）。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GPU_ARGS, launch, newPage, seed, setAppearance, settled, sleep, startVite, toLibrary } from './constructivist/lib.mjs'
import { samplePdf } from '../../tests/fixtures/pdf.mjs'

const [out = 'artifacts/library-states', port = '1660', styles = 'glass,crystal,warm,sketch,constructivist', size = '2576x1378'] = process.argv.slice(2)
const [width, height] = size.split('x').map(Number)
const dir = resolve(out)
mkdirSync(dir, { recursive: true })

// 名字是编的。最后一组的名字故意很长（分组名最多 40 个字）。
const LONG_GROUP = '秋季学期理论物理与数学方法读书会第三组共享的往年习题讲义与参考资料汇编整理版本'.slice(0, 40)
const GROUPS = {
  原子物理: ['第一章 原子的位形：卢瑟福模型.pdf', '第二章 原子的量子态：玻尔模型.pdf', '第四章 原子的精细结构.pdf', '第五章 多电子原子：泡利原理.pdf'],
  数据结构: ['线性表与链表.pdf', '栈、队列与递归.pdf', '树与二叉树.pdf', '图的遍历与最短路.pdf', '查找与排序笔记.md'],
  '群论/李代数': ['群与同态.pdf', '西罗定理.pdf', '李代数入门笔记.md'],
  课题: ['文献综述：太赫兹物理.md', '数据集、模型与划分.md', '开题报告草稿.md'],
  [LONG_GROUP]: ['实验记录：迈克尔逊干涉.md', '周报 12 月第 1 周.md'],
}
const LONG = 'Introduction to Lie Algebras and Representation Theory 读书笔记与习题解答（含附录 A–F 的全部推导，2026 年秋季学期整理，第三次修订）.pdf'
const LOOSE = [LONG, '大学物理实验.pdf', '经典力学习题选.pdf', '数学物理方法.pdf', '待读清单.md']
const PROGRESS = { '第二章 原子的量子态：玻尔模型.pdf': .75, '第四章 原子的精细结构.pdf': .01, '线性表与链表.pdf': 1, '数据集、模型与划分.md': .13, '群与同态.pdf': .4, '经典力学习题选.pdf': .64 }
const COVERS = { '数学物理方法.pdf': 'page', '大学物理实验.pdf': 'page', '待读清单.md': 'image', '群与同态.pdf': 'page', '西罗定理.pdf': 'image', '开题报告草稿.md': 'page', '第一章 原子的位形：卢瑟福模型.pdf': 'page', '第二章 原子的量子态：玻尔模型.pdf': 'page', '树与二叉树.pdf': 'image' }
const STARRED = ['经典力学习题选.pdf', '群与同态.pdf', '周报 12 月第 1 周.md', '第四章 原子的精细结构.pdf']
const TAGS = { '数学物理方法.pdf': ['期末', '必读'], '西罗定理.pdf': ['群论', '习题', '证明', '待复习'], '文献综述：太赫兹物理.md': ['课题'], [LONG]: ['李代数', '笔记'] }
const LEARNING = { '群与同态.pdf': [3, 8], '经典力学习题选.pdf': [5, 12] }
const MARKS = { '群与同态.pdf': ['同态基本定理', '正规子群', '习题 2.14', '商群的例子', '第二同构定理'], '第二章 原子的量子态：玻尔模型.pdf': ['玻尔假设', '里德伯公式', '弗兰克-赫兹实验'], '线性表与链表.pdf': ['双向链表', '', '约瑟夫环'], '李代数入门笔记.md': ['根系', '嘉当子代数', 'sl(2) 的表示', ''], '数学物理方法.pdf': ['留数定理', '格林函数', '', '勒让德多项式', '贝塞尔函数'], '文献综述：太赫兹物理.md': ['待补的引用'] }
const names = [...Object.values(GROUPS).flat(), ...LOOSE]
const extra = names.map((name, index) => name.endsWith('.pdf')
  ? { name, type: 'application/pdf', data: samplePdf(2 + index % 5) }
  : { name, type: 'text/markdown', data: `# ${name.replace(/\.md$/, '')}\n\n${'这是一段示例正文。'.repeat(12)}\n` })

const TONE = { light: '浅色', dark: '深色' }
const result = { size, styles: {} }

// 列表：每一行的星标、移除按钮相对行的位置，看不看得见，点不点得到。量之前把那一行滚到视口中间。
const measureList = page => page.evaluate(() => {
  const round = value => Math.round(value * 10) / 10
  return [...document.querySelectorAll('.document-collection.list > .document-card')].map(row => {
    row.scrollIntoView({ block: 'center', behavior: 'instant' })
    const box = row.getBoundingClientRect(), star = row.querySelector('.card-star'), bin = row.querySelector('.card-remove')
    const at = star.getBoundingClientRect(), del = bin.getBoundingClientRect(), cover = row.querySelector('.document-cover').getBoundingClientRect()
    const hit = (el, r) => el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    const mid = box.top + box.height / 2
    return {
      名: row.querySelector('h3')?.textContent.slice(0, 10), 行高: round(box.height), 封面: [round(cover.width), round(cover.height)], 图: !!row.querySelector('.cover-image'),
      已收藏: star.classList.contains('is-starred'), 星离行右: round(box.right - at.right), 星宽高: [round(at.width), round(at.height)], 星中心偏行中心: round(at.top + at.height / 2 - mid),
      星不透明度: +getComputedStyle(star).opacity, 星点得到: hit(star, at), 星在桶左: at.right <= del.left + .5,
      删离行右: round(box.right - del.right), 删中心偏行中心: round(del.top + del.height / 2 - mid), 删点得到: hit(bin, del),
      星底色: getComputedStyle(star).backgroundColor,
    }
  })
})

// 组名 / 细线有没有被会裁切的祖先裁掉（组名不接收鼠标，elementFromPoint 点不到它）；组名有没有压到别的卡片、被别的卡片盖住。
const measureGroups = (page, view) => page.evaluate(view => {
  const round = value => Math.round(value)
  const clipped = el => {
    const box = el.getBoundingClientRect()
    for (let up = el.parentElement; up; up = up.parentElement) {
      const style = getComputedStyle(up), area = up.getBoundingClientRect()
      const clipX = style.overflowX !== 'visible', clipY = style.overflowY !== 'visible'
      if ((clipX && (box.left < area.left - .5 || box.right > area.right + .5)) || (clipY && (box.top < area.top - .5 || box.bottom > area.bottom + .5))) return up.className.toString().split(' ')[0] || up.tagName
    }
    return ''
  }
  const cards = [...document.querySelectorAll(`.document-collection.${view} > .document-card`)]
  return [...document.querySelectorAll(`.document-collection.${view} .group-chip`)].map(chip => {
    const own = chip.parentElement
    own.scrollIntoView({ block: 'center', behavior: 'instant' })
    const box = chip.getBoundingClientRect(), thread = own.querySelector('.group-thread')
    const overlaps = cards.filter(card => card !== own).filter(card => { const r = card.getBoundingClientRect(); return r.left < box.right - .5 && r.right > box.left + .5 && r.top < box.bottom - .5 && r.bottom > box.top + .5 }).map(card => card.querySelector('h3')?.textContent.slice(0, 8))
    const above = [...document.querySelectorAll('.library-summary, .library-list-heading, .library-header')].filter(el => { const r = el.getBoundingClientRect(); return r.width && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top }).map(el => el.className)
    const under = [box.left + 2, box.left + box.width / 2, box.right - 2].map(x => document.elementFromPoint(x, box.top + box.height / 2)?.closest('.document-card')).filter(card => card && card !== own).map(card => card.querySelector('h3')?.textContent.slice(0, 8))
    const card = own.getBoundingClientRect()
    return { 组名: chip.textContent.slice(0, 12), 字数: chip.textContent.length, 位置: [round(box.left), round(box.top), round(box.width), round(box.height)], 离卡片顶: round(card.top - box.bottom), 卡片宽: round(card.width), 被谁裁: clipped(chip), 压到的卡片: overlaps, 压到的上方元素: above, 组名下面是别的卡片: under, 细线被谁裁: thread ? clipped(thread) : '无', 卡片overflow: [getComputedStyle(own).overflowX, getComputedStyle(own).overflowY] }
  })
}, view)

const top = page => page.evaluate(() => document.querySelector('.library-view')?.scrollTo({ top: 0, behavior: 'instant' }))
// 取消选择：用批量条上的按钮（指针停在带提示的元素上时 Esc 先被提示收走，选中会留到下一张图里）。
const unpick = async page => { const button = page.getByRole('button', { name: '取消选择', exact: true }); if (await button.count()) await button.click(); await page.mouse.move(width / 2, 8); await sleep(400) }
const rect = (page, selector) => page.evaluate(selector => { const r = document.querySelector(selector)?.getBoundingClientRect(); return r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }, selector)
const clamp = ({ x, y, width: w, height: h }) => { x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y)); return { x, y, width: Math.min(Math.round(w), width - x), height: Math.min(Math.round(h), height - y) } }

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
    for (const [name, [passed, total]] of Object.entries(LEARNING)) if (id(name)) noteSession('library-states-' + id(name), { documentId: id(name), documentTitle: name, title: '学习', goal: '', phase: 'learn', passed, total, current: '', at: Date.now() })
    const { loadBookmarks, addBookmark, renameBookmark } = await import('/src/library/bookmarks.ts')
    for (const [name, marks] of Object.entries(MARKS)) if (id(name)) {
      await loadBookmarks(id(name))
      marks.forEach((label, at) => { const mark = addBookmark(id(name), name.endsWith('.pdf') ? { page: 1 + at, fraction: .2 + at * .13 } : { progress: (at + 1) / (marks.length + 1) }); if (mark && label) renameBookmark(id(name), mark.id, label) })
    }
    localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true }))
    await new Promise(done => setTimeout(done, 900)) // 等延迟的保存写完
  }, { GROUPS, PROGRESS, STARRED, TAGS, COVERS, LEARNING, MARKS })
  await page.reload(); await page.locator('.app-shell').waitFor(); await toLibrary(page)

  const shot = (name, clip) => page.screenshot({ path: join(dir, name), ...(clip ? { clip: clamp(clip) } : {}) })
  const card = name => page.locator('.document-card', { has: page.locator('h3', { hasText: name }) }).first()
  const cropWidth = Math.min(1180, Math.round(width * .46))
  for (const style of styles.split(',')) {
    const record = result.styles[style] = {}
    for (const theme of ['light', 'dark']) {
      const tone = TONE[theme], data = record[theme] = {}
      // 整屏
      for (const view of ['list', 'grid']) {
        await setAppearance(page, { style, theme, libraryView: view })
        await settled(page); await top(page); await page.mouse.move(width / 2, 8); await sleep(2200)
        await shot(`${style}-${tone}-${view === 'list' ? '列表' : '卡片'}.png`)
      }
      data.整屏时选中的卡片数 = await page.evaluate(() => document.querySelectorAll('.document-card.picked').length)
      // 列表：1:1 局部（前几行左半、右半；悬停一行），再量
      await setAppearance(page, { style, theme, libraryView: 'list' }); await settled(page); await top(page); await sleep(1500)
      const list = await rect(page, '.document-collection.list')
      const left = { x: list.left - 16, y: list.top - 34, width: cropWidth, height: 560 }, right = { x: list.right + 16 - cropWidth, y: list.top - 34, width: cropWidth, height: 560 }
      await shot(`${style}-${tone}-列表-左.png`, left); await shot(`${style}-${tone}-列表-右.png`, right)
      await card('经典力学习题选').hover({ position: { x: 300, y: 20 } }); await sleep(600)
      await shot(`${style}-${tone}-列表-悬停-左.png`, left); await shot(`${style}-${tone}-列表-悬停-右.png`, right)
      await page.mouse.move(width / 2, 8); await sleep(400)
      data.列表 = await measureList(page); await top(page)
      data.列表组名 = await measureGroups(page, 'list'); await top(page)
      // 悬停一行没收藏的：星标出现；点星标：真的切换收藏、不打开文档；再点一次复原
      const target = card('数学物理方法')
      await target.scrollIntoViewIfNeeded(); await target.hover({ position: { x: 300, y: 20 } }); await sleep(500)
      const hover = await target.evaluate(row => ({ 星不透明度: +getComputedStyle(row.querySelector('.card-star')).opacity, 桶不透明度: +getComputedStyle(row.querySelector('.card-remove')).opacity }))
      const starBox = await target.locator('.card-star').boundingBox()
      await page.mouse.click(starBox.x + starBox.width / 2, starBox.y + starBox.height / 2); await sleep(700)
      const afterClick = await target.evaluate(row => ({ 已收藏: row.querySelector('.card-star').classList.contains('is-starred'), 还在文档库: !!document.querySelector('.library-view') && !document.querySelector('.reading-workspace:not([style*="display: none"])') }))
      await page.mouse.click(starBox.x + starBox.width / 2, starBox.y + starBox.height / 2); await sleep(700)
      const restored = await target.evaluate(row => !row.querySelector('.card-star').classList.contains('is-starred'))
      await page.mouse.move(width / 2, 8); await sleep(400)
      await target.focus(); await sleep(400)
      const focus = await target.evaluate(row => +getComputedStyle(row.querySelector('.card-star')).opacity)
      await page.evaluate(() => document.activeElement?.blur()); await sleep(300)
      data.列表交互 = { 悬停: hover, 点星标后: afterClick, 再点复原: restored, 键盘聚焦时星不透明度: focus }
      await top(page); await sleep(300)
      // 选中两行（Ctrl+点）、改名（F2）
      await card('数学物理方法').click({ modifiers: ['Control'], position: { x: 300, y: 20 } }); await card('大学物理实验').click({ modifiers: ['Control'], position: { x: 300, y: 20 } }); await page.mouse.move(width / 2, 8); await sleep(600)
      await top(page); await shot(`${style}-${tone}-列表-选中-左.png`, left); await shot(`${style}-${tone}-列表-选中-右.png`, right)
      await unpick(page)
      await card('待读清单').focus(); await page.keyboard.press('F2'); await sleep(500)
      const renameRow = await rect(page, '.document-collection.list > .document-card:has(.card-rename)')
      if (renameRow) await shot(`${style}-${tone}-列表-改名.png`, { x: renameRow.left - 16, y: renameRow.top - 30, width: renameRow.width + 32, height: renameRow.height + 60 })
      await page.keyboard.press('Escape'); await page.evaluate(() => document.activeElement?.blur()); await sleep(400)
      // 卡片视图：组名
      await setAppearance(page, { style, theme, libraryView: 'grid' }); await settled(page); await top(page); await sleep(1500)
      data.卡片组名 = await measureGroups(page, 'grid'); await top(page); await sleep(400)
      const starts = await page.evaluate(() => [...document.querySelectorAll('.document-collection.grid > .document-card.group-start')].map(card => { const r = card.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height, name: card.querySelector('.group-chip')?.textContent } }))
      for (const [index, start] of starts.entries()) {
        await page.evaluate(index => document.querySelectorAll('.document-collection.grid > .document-card.group-start')[index].scrollIntoView({ block: 'center', behavior: 'instant' }), index); await sleep(300)
        const r = await page.evaluate(index => { const b = document.querySelectorAll('.document-collection.grid > .document-card.group-start')[index].getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height } }, index)
        await shot(`${style}-${tone}-卡片-组${index + 1}.png`, { x: r.left - 60, y: r.top - 60, width: r.width * 2 + 140, height: r.height + 90 })
      }
      // 卡片视图里换过封面的卡、选中勾、悬停
      await top(page); await sleep(300)
      await card('群与同态').scrollIntoViewIfNeeded(); await card('群与同态').click({ modifiers: ['Control'], position: { x: 60, y: 200 } }); await card('西罗定理').hover({ position: { x: 60, y: 200 } }); await sleep(700)
      const gc = await card('群与同态').evaluate(card => { const r = card.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } })
      await shot(`${style}-${tone}-卡片-选中悬停.png`, { x: gc.left - 60, y: gc.top - 60, width: gc.width * 3 + 160, height: gc.height + 90 })
      await unpick(page); await page.evaluate(() => document.activeElement?.blur())
    }
  }
  // 拖动排序提起（最后做：松手会把当前顺序存成手动顺序，顶栏多出「恢复按最近阅读排列」）
  for (const style of styles.split(',')) for (const theme of ['light', 'dark']) {
    await setAppearance(page, { style, theme, libraryView: 'list' }); await settled(page); await top(page); await sleep(1200)
    const row = card('数学物理方法'); await row.scrollIntoViewIfNeeded()
    const box = await row.boundingBox(), list = await rect(page, '.document-collection.list')
    await page.mouse.move(box.x + 300, box.y + 20); await page.mouse.down(); await page.mouse.move(box.x + 300, box.y + 40, { steps: 4 }); await page.mouse.move(box.x + 300, box.y + 60, { steps: 4 }); await sleep(700)
    await shot(`${style}-${TONE[theme]}-列表-拖动.png`, { x: list.left - 16, y: box.y - 120, width: cropWidth, height: 320 })
    await shot(`${style}-${TONE[theme]}-列表-拖动-右.png`, { x: list.right + 16 - cropWidth, y: box.y - 120, width: cropWidth, height: 320 })
    await page.mouse.move(box.x + 300, box.y + 20, { steps: 6 }); await sleep(300); await page.mouse.up(); await page.mouse.move(width / 2, 8); await sleep(900)
  }
  result.errors = [...new Set(errors)].slice(0, 12)
  writeFileSync(join(dir, 'measure.json'), JSON.stringify(result, null, 1))
  console.log('done', dir)
} finally { await browser.close(); await server.close() }

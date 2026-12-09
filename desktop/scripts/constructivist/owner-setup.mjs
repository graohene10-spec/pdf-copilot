// 按真实用法截图：很大的窗口、列表和卡片两种视图、分了组的二十多份文档、浅色和深色。
// 发任何外观改动前跑一遍，自己看图：小窗口、几份样例文档上好看，不等于这里好看。
// node scripts/constructivist/owner-setup.mjs <输出目录> [端口] [风格,风格…] [宽x高]
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GPU_ARGS, launch, newPage, seed, setAppearance, settled, sleep, startVite, toLibrary } from './lib.mjs'
import { samplePdf } from '../../../tests/fixtures/pdf.mjs'

const [out = 'artifacts/constructivist/owner-setup', port = '1501', styles = 'constructivist', size = '2576x1378'] = process.argv.slice(2)
const [width, height] = size.split('x').map(Number)
mkdirSync(resolve(out), { recursive: true })

// 四个分组，每组几份；剩下的不分组。名字是编的。
const GROUPS = {
  原子物理: ['第一章 原子的位形：卢瑟福模型.pdf', '第二章 原子的量子态：玻尔模型.pdf', '第四章 原子的精细结构.pdf', '第五章 多电子原子：泡利原理.pdf'],
  数据结构: ['线性表与链表.pdf', '栈、队列与递归.pdf', '树与二叉树.pdf', '图的遍历与最短路.pdf', '查找与排序笔记.md'],
  '群论/李代数': ['群与同态.pdf', '西罗定理.pdf', '李代数入门笔记.md'],
  课题: ['文献综述：太赫兹物理.md', '数据集、模型与划分.md', '开题报告草稿.md'],
}
const LOOSE = ['大学物理实验.pdf', '经典力学习题选.pdf', '数学物理方法.pdf', '周报 12 月第 1 周.md', '待读清单.md', '实验记录：迈克尔逊干涉.md']
const PROGRESS = { '第二章 原子的量子态：玻尔模型.pdf': .75, '第四章 原子的精细结构.pdf': .01, '线性表与链表.pdf': 1, '数据集、模型与划分.md': .13, '群与同态.pdf': .4, '经典力学习题选.pdf': .64 }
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
  await page.evaluate(async ({ GROUPS, PROGRESS }) => {
    const { library } = await import('/src/sdk/index.ts')
    const { loadGroups, createGroup, assignGroup } = await import('/src/library/groups.ts')
    await loadGroups()
    const docs = await library.list(), id = name => docs.find(doc => doc.name === name)?.id
    for (const [name, members] of Object.entries(GROUPS)) { const group = await createGroup(name); await assignGroup(members.map(id).filter(Boolean), group.id) }
    for (const [name, progress] of Object.entries(PROGRESS)) if (id(name)) await library.update(id(name), { progress })
  }, { GROUPS, PROGRESS })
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
  for (const style of styles.split(',')) for (const theme of ['light', 'dark']) for (const view of ['list', 'grid']) {
    await setAppearance(page, { style, theme, libraryView: view })
    await settled(page); await sleep(2500)
    await page.screenshot({ path: join(resolve(out), `${style}-${theme === 'light' ? '浅色' : '深色'}-${view === 'list' ? '列表' : '卡片'}.png`) })
  }
  if (errors.length) console.log('页面报错：\n' + [...new Set(errors)].slice(0, 8).join('\n'))
  console.log('截图在', out)
} finally { await browser.close(); await server.close() }

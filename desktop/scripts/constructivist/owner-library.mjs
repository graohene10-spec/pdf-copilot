// 「主人的真实用法」那套样例文档库：分了四组的二十多份文档，带封面、收藏、标签、进度、书签。名字是编的。
// owner-setup.mjs（整库截图）和 cx-loops-ui-check.mjs（背景画面）都用它。
import { seed } from './lib.mjs'
import { samplePdf } from '../../../tests/fixtures/pdf.mjs'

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

/** 往一张刚打开的页面里灌这套文档库（灌完停在暖色极简、卡片视图，页面没有刷新过第二遍）。 */
export async function seedOwnerLibrary(page) {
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
}

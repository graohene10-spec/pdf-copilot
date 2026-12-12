import { samplePdf } from '../../../tests/fixtures/pdf.mjs'

// 四个分组，每组几份；剩下的不分组。名字是编的。
export const GROUPS = {
  原子物理: ['第一章 原子的位形：卢瑟福模型.pdf', '第二章 原子的量子态：玻尔模型.pdf', '第四章 原子的精细结构.pdf', '第五章 多电子原子：泡利原理.pdf'],
  数据结构: ['线性表与链表.pdf', '栈、队列与递归.pdf', '树与二叉树.pdf', '图的遍历与最短路.pdf', '查找与排序笔记.md'],
  '群论/李代数': ['群与同态.pdf', '西罗定理.pdf', '李代数入门笔记.md'],
  课题: ['文献综述：太赫兹物理.md', '数据集、模型与划分.md', '开题报告草稿.md'],
}
export const LONG = 'Introduction to Lie Algebras and Representation Theory 读书笔记与习题解答（含附录 A–F 的全部推导，2026 年秋季学期整理，第三次修订）.pdf'
export const LOOSE = [LONG, '大学物理实验.pdf', '经典力学习题选.pdf', '数学物理方法.pdf', '周报 12 月第 1 周.md', '待读清单.md', '实验记录：迈克尔逊干涉.md']
export const PROGRESS = { '第二章 原子的量子态：玻尔模型.pdf': .75, '第四章 原子的精细结构.pdf': .01, '线性表与链表.pdf': 1, '数据集、模型与划分.md': .13, '群与同态.pdf': .4, '经典力学习题选.pdf': .64 }
// 真实的文档库里有的东西：首页预览和自选图片做的封面、收藏、标签、学习进度、很多书签。
export const COVERS = { '数学物理方法.pdf': 'page', '大学物理实验.pdf': 'page', '待读清单.md': 'image', '群与同态.pdf': 'page', '西罗定理.pdf': 'image', '开题报告草稿.md': 'page', '第一章 原子的位形：卢瑟福模型.pdf': 'page', '第二章 原子的量子态：玻尔模型.pdf': 'page', '树与二叉树.pdf': 'image' }
export const STARRED = ['经典力学习题选.pdf', '群与同态.pdf', '周报 12 月第 1 周.md', '第四章 原子的精细结构.pdf']
export const TAGS = { '数学物理方法.pdf': ['期末', '必读'], '西罗定理.pdf': ['群论', '习题', '证明', '待复习'], '文献综述：太赫兹物理.md': ['课题'], [LONG]: ['李代数', '笔记'] }
export const LEARNING = { '群与同态.pdf': [3, 8], '经典力学习题选.pdf': [5, 12] }
export const MARKS = { '群与同态.pdf': ['同态基本定理', '正规子群', '习题 2.14', '商群的例子', '第二同构定理'], '第二章 原子的量子态：玻尔模型.pdf': ['玻尔假设', '里德伯公式', '弗兰克-赫兹实验'], '线性表与链表.pdf': ['双向链表', '', '约瑟夫环'], '李代数入门笔记.md': ['根系', '嘉当子代数', 'sl(2) 的表示', ''], '数学物理方法.pdf': ['留数定理', '格林函数', '', '勒让德多项式', '贝塞尔函数'], '文献综述：太赫兹物理.md': ['待补的引用'] }

export function libraryDocuments(groups, loose) {
  const names = [...Object.values(groups).flat(), ...loose]
  return names.map((name, index) => name.endsWith('.pdf')
    ? { name, type: 'application/pdf', data: samplePdf(2 + index % 5) }
    : { name, type: 'text/markdown', data: `# ${name.replace(/\.md$/, '')}\n\n${'这是一段示例正文。'.repeat(12)}\n` })
}

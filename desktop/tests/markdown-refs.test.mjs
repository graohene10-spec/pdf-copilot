import test from 'node:test'
import assert from 'node:assert/strict'
import { MARK, markdownReferences } from '../src/reader/markdown-refs.ts'

// 合成的 Markdown 文档：一块一项，runs 是这一块的文字节点（行内公式、行内代码是 MARK）。
const run = (text, bold = false) => ({ text, bold })
const b = text => run(text, true)
const p = (...parts) => ({ runs: parts.map(part => typeof part === 'string' ? run(part) : part) })
const h = (level, text) => ({ heading: level, runs: [run(text)] })
const eq = tag => ({ runs: [], tag })

/** 每条引用：链接上的原文（跨段的拼起来）、在第几块、指向第几块和目标的标签。 */
function links(blocks) {
  const { links, count } = markdownReferences(blocks)
  const grouped = new Map()
  for (const link of links) {
    const text = blocks[link.block].runs[link.run].text.slice(link.start, link.end)
    const entry = grouped.get(link.link)
    if (entry) { assert.equal(entry.block, link.block); entry.text += text; continue }
    grouped.set(link.link, { text, block: link.block, target: link.target.block, label: link.target.label })
  }
  assert.equal(grouped.size, count)
  return [...grouped.values()]
}

test('中文的定义、引理、定理：粗体标签认作被引的那一处，正文里的引用指过去', () => {
  const doc = [
    h(1, '第一章 函数的极限'),
    p(b('定义 1.1'), ' 设 f 在点 a 附近有定义……'),
    p(b('引理 1.2'), '（极限唯一）若极限存在，则唯一。'),
    p(b('定理 1.3'), ' 设 f 在 [a, b] 上连续，则 f 有界。'),
    p('由定义 1.1 和引理 1.2 可知定理 1.3 成立。'),
  ]
  assert.deepEqual(links(doc), [
    { text: '定义 1.1', block: 4, target: 1, label: '定义 1.1' },
    { text: '引理 1.2', block: 4, target: 2, label: '引理 1.2' },
    { text: '定理 1.3', block: 4, target: 3, label: '定理 1.3' },
  ])
})

test('英文的 Definition / Lemma / Theorem', () => {
  const doc = [
    h(2, 'Limits'),
    p(b('Definition 2.1.'), ' A sequence converges if its terms get arbitrarily close to a number.'),
    p(b('Lemma 2.2'), ' (Uniqueness). Limits are unique.'),
    p(b('Theorem 2.3.'), ' Every bounded monotone sequence converges.'),
    p('By Lemma 2.2 and Definition 2.1, Theorem 2.3 follows.'),
  ]
  assert.deepEqual(links(doc), [
    { text: 'Lemma 2.2', block: 4, target: 2, label: 'Lemma 2.2' },
    { text: 'Definition 2.1', block: 4, target: 1, label: 'Definition 2.1' },
    { text: 'Theorem 2.3', block: 4, target: 3, label: 'Theorem 2.3' },
  ])
})

test('标题里的标签也是被引的那一处；粗体标签和后面的字分在两段也认', () => {
  const doc = [
    h(2, '3 微分中值定理'),
    h(3, '定理 3.4（Rolle）'),
    p('设 f 在 [a, b] 上连续……'),
    h(2, '4 应用'),
    p('由', b('定理'), ' 3.4 可知存在一点 ξ。'),
    p(b('推论 4.1'), ' 若 f′ 恒为零，则 f 是常数。'),
    p('这是推论 4.1 的直接结果，也用到了 Theorem 3.4。'),
  ]
  assert.deepEqual(links(doc), [
    { text: '定理 3.4', block: 4, target: 1, label: '定理 3.4' },
    { text: '推论 4.1', block: 6, target: 5, label: '推论 4.1' },
    { text: 'Theorem 3.4', block: 6, target: 1, label: '定理 3.4' },
  ])
  // 跨两段的那条：粗体「定理」一段、后面的「 3.4」一段。
  const parts = markdownReferences(doc).links.filter(link => link.block === 4)
  assert.deepEqual(parts.map(({ run, start, end }) => ({ run, start, end })), [{ run: 1, start: 0, end: 2 }, { run: 2, start: 0, end: 4 }])
})

test('带式号的独立公式：「式 (2.4)」和「代入 (2.4)」都指向那个公式（链接只铺在式号上，和 PDF 一样）', () => {
  const doc = [
    h(2, '2 级数'),
    p('考虑幂级数'),
    eq('(2.4)'),
    p('由式 (2.4) 得收敛半径。'),
    p('代入 (2.4) 可得 x 的范围。'),
    p('这里的 (2.4) 只是一个括号。'),
  ]
  assert.deepEqual(links(doc), [
    { text: '(2.4)', block: 3, target: 2, label: '(2.4)' },
    { text: '(2.4)', block: 4, target: 2, label: '(2.4)' },
  ])
})

test('一节里几乎全是公式、式号长短不一，照样认得出', () => {
  const tags = ['(6.1)', '(6.2)', '(6.3)', '(6.4)', '(6.5)', '(6.6)', '(6.7)', '(6.8)', '(6.9)', '(6.10)', '(6.11)', '(6.12a)']
  const doc = [h(2, '6 公式表'), ...tags.map(eq), h(2, '7 用法'), p('见式 (6.12a) 与式 (6.3)。')]
  assert.deepEqual(links(doc), [
    { text: '(6.12a)', block: 14, target: 12, label: '(6.12a)' },
    { text: '(6.3)', block: 14, target: 3, label: '(6.3)' },
  ])
})

test('图和表：图题、表题是被引的那一处', () => {
  const doc = [
    h(2, '实验'),
    p('图 3.1 两种算法的运行时间'),
    p('表 2 实验数据'),
    p('如图 3.1 所示，表 2 列出了全部数据；Figure 3.1 shows the same trend.'),
  ]
  assert.deepEqual(links(doc), [
    { text: '图 3.1', block: 3, target: 1, label: '图 3.1' },
    { text: '表 2', block: 3, target: 2, label: '表 2' },
    { text: 'Figure 3.1', block: 3, target: 1, label: '图 3.1' },
  ])
})

test('引用写在定义前面也认', () => {
  const doc = [
    h(2, '5 积分'),
    p('下面的定理 5.2 是本节的核心，引理 3 在它之后证明。'),
    p(b('定理 5.2'), ' 连续函数可积。'),
    p(b('引理 3'), ' 闭区间上的连续函数一致连续。'),
  ]
  assert.deepEqual(links(doc), [
    { text: '定理 5.2', block: 1, target: 2, label: '定理 5.2' },
    { text: '引理 3', block: 1, target: 3, label: '引理 3' },
  ])
})

test('各小节里重新从 1 编号的简单编号：引用指向本节的那一条', () => {
  const doc = [
    h(2, '第一节 数列'),
    p(b('定理 1'), ' 单调有界数列收敛。'),
    p('由定理 1 可知数列收敛。'),
    h(2, '第二节 级数'),
    p(b('定理 1'), ' 正项级数收敛当且仅当部分和有界。'),
    p('由定理 1 可知级数收敛。'),
  ]
  assert.deepEqual(links(doc), [
    { text: '定理 1', block: 2, target: 1, label: '定理 1' },
    { text: '定理 1', block: 5, target: 4, label: '定理 1' },
  ])
})

test('每个标题自成一个编号范围：标题本身是「定理 1」、或从下一级小节里引简单编号时连不上（按规格如此）', () => {
  const doc = [
    h(2, '第一节'),
    h(3, '定理 1'),
    p('单调有界数列收敛。'),
    h(3, '证明'),
    p('由定理 1 的条件……'),
  ]
  assert.deepEqual(links(doc), [])
  // 带点的编号不受影响。
  doc[1] = h(3, '定理 1.1'); doc[4] = p('由定理 1.1 的条件……')
  assert.deepEqual(links(doc), [{ text: '定理 1.1', block: 4, target: 1, label: '定理 1.1' }])
})

test('不带点的编号（引理 4、表 2）只在同一个标题下面连得上：写在正文粗体里也一样，跨到别的标题下就不连（按规格如此）', () => {
  const doc = [
    h(1, '书名'),
    p('引理 4 和表 2 在第一节里。'),
    h(2, '1 第一节'),
    p(b('引理 4'), ' 收敛数列有界。'),
    p(b('表 2'), ' 常见的极限'),
    p('由引理 4，见表 2。'),
    h(2, '2 第二节'),
    p('再用一次引理 4 和表 2。'),
  ]
  // 只有第一节里自己的那一句连上了；书名下的导语、第二节里的都不连。
  assert.deepEqual(links(doc), [
    { text: '引理 4', block: 5, target: 3, label: '引理 4' },
    { text: '表 2', block: 5, target: 4, label: '表 2' },
  ])
  // 带点的编号跨标题照样连。
  doc[3] = p(b('引理 1.4'), ' 收敛数列有界。'); doc[5] = p('由引理 1.4。'); doc[7] = p('再用一次引理 1.4。')
  assert.deepEqual(links(doc).map(link => link.block), [5, 7])
})

test('行内代码、行内公式当一个占位字：里面不认，前后也不会拼成引用', () => {
  const doc = [
    h(2, '代码'),
    p(b('定理 2.1'), ' 设 ', MARK, ' 连续。'),
    p('调用 ', MARK, ' 之前先看定理', MARK, '2.1。'),
  ]
  assert.deepEqual(links(doc), [])
  doc[2] = p('调用 ', MARK, ' 之前先看定理 2.1。')
  assert.deepEqual(links(doc), [{ text: '定理 2.1', block: 2, target: 1, label: '定理 2.1' }])
})

test('段落里的软换行（定理\\n3.2）照样认，位置落回原文', () => {
  const doc = [p(b('定理 3.2'), ' 甲。'), p('由定理\n3.2 可知。')]
  assert.deepEqual(links(doc), [{ text: '定理\n3.2', block: 1, target: 0, label: '定理 3.2' }])
})

test('认不出时为空：没有编号、只有引用没有被引的那一处', () => {
  assert.deepEqual(markdownReferences([]), { links: [], count: 0 })
  assert.deepEqual(markdownReferences([h(1, '说明'), p('普通的一段话，没有编号。'), p('由定理 9.9 可知。')]), { links: [], count: 0 })
})

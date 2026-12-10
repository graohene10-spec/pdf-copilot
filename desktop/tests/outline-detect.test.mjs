import test from 'node:test'
import assert from 'node:assert/strict'
import { createOutlineDetector } from '../src/reader/outline-detect.ts'
import { layout } from '../src/reader/references.ts'

function line(str, y, height = 12, fontName = 'Body', x = 60) {
  return { str, transform: [height, 0, 0, height, x, y], width: str.length * height / 2, height, fontName }
}
const page = (n, ...items) => ({ page: n, items, view: [0, 0, 600, 800] })
const head = (s, y = 650) => line(s, y, 18, 'Bold')
const prose = [line('正文第一行。', 400), line('正文第二行。', 384), line('正文第三行。', 368)]
const entry = (title, page, y, depth) => ({ title, page, y, depth })
function detect(...pages) {
  const d = createOutlineDetector()
  for (const p of pages) d.addPage(p)
  return d.finish()
}

test('中文章、节、小节保留编号，跳过空页，坐标取行顶', () => {
  const pages = [
    page(2, head('第三章 线性代数'), head('§3.1 向量', 590), head('3.1.1 基', 510), ...prose),
    page(3), page(7, head('3.1.2 维数'), head('§3.2 特征值与特征向量', 550), ...prose),
    page(9, head('第四章 微积分'), ...prose),
  ]
  const expected = [entry('第三章 线性代数', 2, 668, 0), entry('§3.1 向量', 2, 608, 1),
    entry('3.1.1 基', 2, 528, 2), entry('3.1.2 维数', 7, 668, 2),
    entry('§3.2 特征值与特征向量', 7, 568, 1), entry('第四章 微积分', 9, 668, 0)]
  assert.deepEqual(detect(...pages), expected)
  const shared = createOutlineDetector()
  pages.forEach(p => shared.addPage(p, layout(p)))
  assert.deepEqual(shared.finish(), expected)
})

test('英文正文章号单占一行，同字号的下一行补成章名', () => {
  const book = [page(4, head('Chapter 1'), head('Vectors', 610), ...prose),
    page(11, head('Chapter 2'), head('Matrices', 610), ...prose)]
  assert.deepEqual(detect(...book), [entry('Chapter 1 Vectors', 4, 668, 0), entry('Chapter 2 Matrices', 11, 668, 0)])
})

test('只有印刷目录提供标题，分别用罗马和阿拉伯页码定位，空白目标页也可用', () => {
  const toc = page(4, head('目 录'), line('序言 …… ii', 610), line('1 向量      1', 590), line('2 矩阵  · · ·  3', 570),
    line('3 行列式 ...... 4', 550), line('4 越界 …… 80', 530))
  assert.deepEqual(detect(page(2, line('ii', 32)), toc, page(8, line('1', 32)), page(10, line('3', 32)), page(11)), [
    entry('序言', 2, 800, 0), entry('1 向量', 8, 800, 0), entry('2 矩阵', 10, 800, 0), entry('3 行列式', 11, 800, 0)])
  assert.deepEqual(detect(toc), [])
})

test('印刷目录跨页，正文锚点优先于过时的印刷页码；同页可有两节', () => {
  const out = detect(page(1, head('Table of Contents'), line('1 Algebra .... 1', 500), line('1.1 Rings .... 1', 470)),
    page(2, line('1.2 Fields .... 1', 600), line('2 Geometry .... 3', 550)),
    page(5, head('1 Algebra'), head('1.1 Rings', 560), head('1.2 Fields', 500), ...prose, line('1', 30)),
    page(7, line('3', 30)), page(9, head('2 Geometry'), ...prose))
  assert.deepEqual(out, [entry('1 Algebra', 5, 668, 0), entry('1.1 Rings', 5, 578, 1),
    entry('1.2 Fields', 5, 518, 1), entry('2 Geometry', 9, 668, 0)])
})

test('排除重复页眉页脚，编号不连续的孤项不进入目录', () => {
  const pages = [1, 2, 3].map((n, i) => page(n, head('Chapter 5 Notes — ' + n, 764),
    head(['5.1 Groups', '5.2 Rings', '5.8 Lists'][i]), ...prose, head('Section 9.1 Index', 32)))
  assert.deepEqual(detect(...pages), [entry('5.1 Groups', 1, 668, 1), entry('5.2 Rings', 2, 668, 1)])
})

test('正文中的定理、图表、式号、编号列表以及习题题头都不算', () => {
  assert.deepEqual(detect(page(1, head('Theorem 1.1'), head('Figure 1', 600), head('表 1', 550), ...prose),
    page(2, head('(1.1)'), head('1. Bread', 620), head('2. Milk', 600), head('3. Eggs', 580), ...prose),
    page(3, head('Exercises'), head('2.1 Inverse matrices', 550), head('2.2 Inner products', 490), ...prose),
    page(4, head('3.1 定理 2'), head('3.2 习题 1', 510), ...prose)), [])
})

test('没有可定位的标题或只有不相邻的章号，交还空目录', () => {
  assert.deepEqual(detect(page(1), page(4, ...prose)), [])
  assert.deepEqual(detect(page(1, head('Chapter 3 Rings'), ...prose), page(7, head('Chapter 9 Fields'), ...prose)), [])
})

test('残缺的印刷目录没有可用目标，仍保留可信的正文章名', () => {
  assert.deepEqual(detect(page(1, head('Contents'), line('Preface ... iv', 550), line('Index ... x', 500)),
    page(5, head('1 Vectors'), ...prose), page(9, head('2 Matrices'), ...prose)),
  [entry('1 Vectors', 5, 668, 0), entry('2 Matrices', 9, 668, 0)])
})

test('无编号的章首页需要相同版式在不同页重现', () => {
  const pages = ['向量空间', '线性变换', '特征值'].map((s, i) => page(2 * i + 1, head(s), ...prose))
  assert.deepEqual(detect(...pages), pages.map(p => entry(p.items[0].str, p.page, 668, 0)))
})

test('同名的小节各自定位，不能共用唯一一次排成粗体的标题', () => {
  const toc = page(1, head('Contents'), line('1 Groups .... 1', 610), line('Review .... 2', 570, 12, 'Body', 80),
    line('2 Fields .... 3', 530), line('Review .... 4', 490, 12, 'Body', 80))
  const out = detect(toc, page(3, head('1 Groups'), ...prose), page(4, head('Review'), ...prose),
    page(5, head('2 Fields'), ...prose), page(6, line('Review', 560), ...prose))
  assert.deepEqual(out.filter(h => h.title === 'Review'), [entry('Review', 4, 668, 1), entry('Review', 6, 572, 1)])
})

test('扫描目录漏掉页码十位，不往前面同号的正文页跳', () => {
  const out = detect(page(1, head('Contents'), line('1 Groups .... 61', 610), line('2 Rings .... 07', 570), line('3 Fields .... 69', 530)),
    page(8, line('7', 30)), page(62, head('1 Groups'), ...prose, line('61', 30)),
    page(70, head('3 Fields'), ...prose, line('69', 30)))
  assert.deepEqual(out, [entry('1 Groups', 62, 668, 0), entry('3 Fields', 70, 668, 0)])
})

test('两章分别在多页页眉重复，页边换页码也不能凑成正文连号', () => {
  const pages = [1, 2, 3, 4].map(n => page(n, head((n < 3 ? 'Chapter 1 Vectors' : 'Chapter 2 Matrices') + ' — ' + n, 760), ...prose))
  assert.deepEqual(detect(...pages), [])
})

test('双栏页先读完左栏；字体代号不含 Bold 时结合留白判别', () => {
  const items = []
  for (const [x, text, y] of [[50, '3.1 Metric spaces', 510], [335, '3.2 Open sets', 640]]) {
    items.push(line('正文排满这一栏的宽度以形成栏缝和行。', 690, 12, 'f1', x),
      line(text, y, 12, 'f2', x), line('正文排满这一栏的宽度以形成栏缝和行。', 470, 12, 'f1', x),
      line('接下来正文第二行的文字占据同一栏宽。', 452, 12, 'f1', x))
  }
  const p = page(1, ...items)
  assert.equal(layout(p).columns.length, 2)
  assert.deepEqual(detect(p), [entry('3.1 Metric spaces', 1, 522, 1), entry('3.2 Open sets', 1, 652, 1)])
})

const listing = (n, ...rows) => page(n, ...rows.map((s, i) => line(s, 740 - i * 19)))

test('分册目录和带罗马页码的续页定位到正文，预告与带页码的章眉不参与', () => {
  const out = detect(listing(1, '中册目 录', '第七章 曲面上的距离 …… 1', '§7.1 路径的长度 …… 2'),
    listing(2, '中册目录  ·viii·', '§7.2 曲线的变分 …… 4', '习题 …… 6'),
    listing(3, '下册目录预告', '（篇目暂定）', '第八章 概率的公理', '§8.1 条件概率'),
    page(10, line('第七章 曲面上的距离', 630), ...prose, line('1', 30)),
    page(11, line('§7.1 路 径 的 长 度', 530), ...prose),
    page(13, line('第七章 曲面上的距离 ·4·', 760), line('S7.2 曲线 的 变分', 510), ...prose),
    page(15, line('6', 30)))
  assert.deepEqual(out, [entry('第七章 曲面上的距离', 10, 642, 0), entry('§7.1 路径的长度', 11, 542, 1),
    entry('§7.2 曲线的变分', 13, 522, 1), entry('习题', 15, 800, 0)])
})

test('同章递增的节号容许点号、字母和空格噪声，缺页码须核对正文', () => {
  const out = detect(listing(2, '目 录', '笫 0 章 曲线初步 ． ． ．', '0. 0 曲线参数 ．． ．',
    'o. 1 弧长公试 · · ·  3', '0. 2 坐标变换 ．．', 'o. 3 不存在的题名 ．．', '0· 4 曲率函数 ． ． 9',
    '第 1 章 曲面初步 ．． 12', '1.0 切平面 ．． 12', 'I. 2 主曲率 · · 14', 'l . 4 局部标架 ．． 16',
    '第 2 章 空间曲线 ．． 19', '2. I 平行标架 .••.• 19', '2. 2 标架方程 ．． 20', 'o. 8 不属于本章 ．． 21'),
    page(10, line('第 0 章 曲线初步', 650), line('0.0 曲线参数', 590), ...prose),
    page(12, line('0.1 弧长公式', 530), ...prose, line('3', 30)), page(14, line('0. 2 坐标变换', 480), ...prose),
    page(18, line('9', 30)), page(21), page(23), page(25), page(28), page(29), page(30))
  assert.deepEqual(out, [entry('笫 0 章 曲线初步', 10, 662, 0), entry('0. 0 曲线参数', 10, 602, 1),
    entry('o. 1 弧长公试', 12, 542, 1), entry('0. 2 坐标变换', 14, 492, 1), entry('0· 4 曲率函数', 18, 800, 1),
    entry('第 1 章 曲面初步', 21, 800, 0), entry('1.0 切平面', 21, 800, 1), entry('I. 2 主曲率', 23, 800, 1),
    entry('l . 4 局部标架', 25, 800, 1), entry('第 2 章 空间曲线', 28, 800, 0),
    entry('2. I 平行标架', 28, 800, 1), entry('2. 2 标架方程', 29, 800, 1)])
})

test('第十六章后的附录 I 保留字母节号并定位到正文标题', () => {
  const out = detect(listing(1, '下册目录', '第16章 拼图 ⋯⋯20', '附录H 边界 ⋯⋯21', 'SH.1 边的方向 ⋯⋯21',
    '附录1 着色 ⋯⋯22', 'SI.1 节点配色 ⋯⋯22', 'I.1.1 相邻节点 ⋯⋯22', 'SI.2 面的配色 ⋯⋯23',
    '附录J 计数 ⋯⋯24', 'SJ.1 排列 ⋯⋯24'),
    page(30, line('20', 30)), page(31), page(32, line('§1.1 节点配色', 670), line('§I.1 节点配色', 580),
      line('I.1.1 相邻节点', 510), ...prose), page(33, line('SI.2 面的配色', 540), ...prose), page(34, line('24', 30)))
  assert.deepEqual(out, [entry('第16章 拼图', 30, 800, 0), entry('附录H 边界', 31, 800, 0),
    entry('SH.1 边的方向', 31, 800, 1), entry('附录1 着色', 32, 800, 0), entry('SI.1 节点配色', 32, 592, 1),
    entry('I.1.1 相邻节点', 32, 522, 2), entry('SI.2 面的配色', 33, 552, 1),
    entry('附录J 计数', 34, 800, 0), entry('SJ.1 排列', 34, 800, 1)])
})

test('章号符合当前章或同级节的下一章时采用 OCR 数字修复', () => {
  for (const titles of [
    [['第0章 准备'], ['SO.1 空串', '0.1 空串'], ['0.2 字母表'],
      ['第1章 编码'], ['Sl.1 定长码', '1.1 定长码'], ['Sl.2 前缀码', '1.2 前缀码'],
      ['第2章 译码'], ['2. I 译码表', '2.1 译码表'], ['2.2 译码树'],
      ['第10章 传输'], ['10.2 速率上界'], ['S10.3 信道容量', '10.3 信道容量']],
    [['9.4 校验位'], ['SlO.1 传输率', '10.1 传输率']],
  ]) {
    const toc = listing(1, '目录', ...titles.map(([s], i) => s + ' ⋯⋯' + (i + 1)))
    const pages = titles.map(([s, body = s], i) => page(i + 11, line(body, 520), ...prose))
    assert.deepEqual(detect(toc, ...pages), titles.map(([s], i) => entry(s, i + 11, 532, s.startsWith('第') ? 0 : 1)))
  }
})

test('同栏的页码、续题、后置节号和前置引导点各自归位', () => {
  const out = detect(listing(1, '目录', '第 4 章 多项式的', '代数性质 ． ． ．', '4. 1 系数比较 ．．', '72',
    '4.2 根的排列 ….  8 6', '根的 分布 ． ．  1 0 2', '4. 3', '4.4 次数估计 ．． 108',
    '... .. 119', '4. 5 整除关系', '4.6 分式展开 ．． 129'),
    page(80, line('第4章 多项式的代数性质', 610), ...prose), page(81, line('72', 30)),
    page(95), page(111), page(117), page(128), page(138, line('129', 30)))
  assert.deepEqual(out, [entry('第 4 章 多项式的代数性质', 80, 622, 0), entry('4. 1 系数比较', 81, 800, 1),
    entry('4.2 根的排列', 95, 800, 1), entry('4. 3 根的 分布', 111, 800, 1), entry('4.4 次数估计', 117, 800, 1),
    entry('4. 5 整除关系', 128, 800, 1), entry('4.6 分式展开', 138, 800, 1)])
})

test('残笔前缀只取区间内唯一的页码，两种都可能时须在区间内找到同号标题', () => {
  const out = detect(listing(2, '目录', '3.1 连续映射 …… 21', '3.2 闭集判别 ．． ］ 33', '3.3 开集判别 ．． ］ 44',
    '3.4 紧集判别 …… 152', '3.5 局部紧性 ．． ］ 61', '3.6 闭包运算 …… 172'),
    page(23, line('21', 30)), page(35), page(40, line('3.2 闭集判别', 560), ...prose),
    page(46), page(135), page(146), page(154, line('152', 30)), page(163), page(174),
    page(177, head('3.3 开集判别'), ...prose))
  assert.deepEqual(out, [entry('3.1 连续映射', 23, 800, 1), entry('3.2 闭集判别', 40, 572, 1),
    entry('3.4 紧集判别', 154, 800, 1), entry('3.5 局部紧性', 163, 800, 1), entry('3.6 闭包运算', 174, 800, 1)])
})

test('英文跨行目录按连号核对行内标题，失真的印刷页码不参与跳转', () => {
  const out = detect(listing(1, 'CONTENTS', 'CHAPTER IV', 'FINITE GROUP ACTIONS',
    '8 Counting the orbits of a finite', 'group  21', '{) Fixed points . . 25', '10. Cycle lengths  . . 27',
    '11. Stable subsets  . . 25', '12. Orbit partitions .... 32', 'CHAPTER V', 'PRODUCTS AND QUOTIENTS',
    'IS, Product actions .... 85', '14. Quotient actions .... SO', '15. Normal coverings  .... 88',
    '10. Lifting paths .... 89', '17. Covering groups .... 42'),
    page(31, line('CHAPTER I*', 690), line('FINITE GROUP ACTIONS', 650),
      line('8. Counting the orbits of a finite group. Let us begin.', 530), ...prose, line('21', 30)),
    page(35, line('9, Fixed points. Consider the following set.', 550), ...prose),
    page(37, line('10 . Cycle lengths. The next result gives a bound.', 540), ...prose),
    page(39, line('11. Stable subsets. Suppose the action is transitive.', 570), ...prose),
    page(42, line('* 12. Orbit partitions. Each part is finite.', 510), ...prose),
    page(44, line('13. Product actlons. The product set is finite.', 490), ...prose),
    page(46, line('14. Quotient actions. Consider a normal subgroup.', 480), ...prose),
    page(48, line('15. Normal coverings. Fix a base point.', 470), ...prose),
    page(49, line('16. Lifting paths. Choose any interval.', 460), ...prose),
    page(52, line('17. Covering groups. We now turn to examples.', 450), ...prose, line('42', 30)),
    page(95), page(98), page(99), page(103, line('14. Quotient actions. Another occurrence.', 510), ...prose))
  assert.deepEqual(out, [entry('CHAPTER IV FINITE GROUP ACTIONS', 31, 702, 0),
    entry('8 Counting the orbits of a finite group', 31, 542, 1), entry('{) Fixed points', 35, 562, 1),
    entry('10. Cycle lengths', 37, 552, 1), entry('11. Stable subsets', 39, 582, 1),
    entry('12. Orbit partitions', 42, 522, 1), entry('CHAPTER V PRODUCTS AND QUOTIENTS', 44, 800, 0),
    entry('IS, Product actions', 44, 502, 1), entry('14. Quotient actions', 46, 492, 1),
    entry('15. Normal coverings', 48, 482, 1), entry('10. Lifting paths', 49, 472, 1), entry('17. Covering groups', 52, 462, 1)])
})

test('正文回退排除分册预告、未完长句和以标点收尾的章节引用', () => {
  assert.deepEqual(detect(listing(1, '上册目录预告', '第八章 误差传播', '§8.1 有效位数'),
    listing(2, '第 3 章讲述随机样本的构造方式，在实际计算中通常还需要进一步考虑',
      '样本的相关性和方差。', '第 4 章将分析这个问题．', '第 5 章的证明分两步，'),
    page(8, head('第六章 均值与方差'), ...prose), page(10, head('第七章 点估计，区间估计'), ...prose)),
  [entry('第六章 均值与方差', 8, 668, 0), entry('第七章 点估计，区间估计', 10, 668, 0)])
})

test('整段页码跳大时用正文夹住范围，缺少同号标题的习题和页眉不能补位', () => {
  const out = detect(listing(1, 'Contents', 'CHAPTER III', 'EXTENSIONS OF MAPS',
    'I Partial maps  4', '2. Restrictions ... 61', '3. Composition ... 62',
    '4. Extension criteria ... 63', '5. Boundary values ... SO', '6. Compact domains ... 16'),
    page(14, line('1. Partial maps. We begin with an interval.', 560), ...prose, line('4', 30)),
    page(18, line('2. Restrictions. Fix a subspace.', 520), ...prose),
    page(19, line('3. Prove that composition is associative.', 510), line('4. Show that every map extends.', 480), ...prose),
    page(20, line('5  BOUNDARY VALUES  [CHAP. III', 760), ...prose),
    page(22, line('4, Extension criteria. The proof follows.', 550), ...prose),
    page(26, line('6. Compact domains. Consider a closed set.', 530), ...prose, line('16', 30)),
    page(71), page(72), page(73))
  assert.deepEqual(out, [entry('CHAPTER III EXTENSIONS OF MAPS', 14, 800, 0), entry('I Partial maps', 14, 572, 1),
    entry('2. Restrictions', 18, 532, 1), entry('4. Extension criteria', 22, 562, 1), entry('6. Compact domains', 26, 542, 1)])
})

test('游离页码两侧都有缺页条目时不分配，同一区间有两处同号标题时放弃', () => {
  const out = detect(listing(1, '下册目录', '6.1 样本均值 …… 20', '6.2 样本方差', '... .. 23',
    '6.3 样本偏度', '6.4 样本峰度 ……', '6.5 阶次统计量 …… 30'),
    page(24, line('20', 30)), page(27), page(28, line('6.4 样本峰度', 520), ...prose),
    page(30, line('6.4 样本峰度', 500), ...prose), page(34, line('30', 30)), page(40, head('6.3 样本偏度'), ...prose))
  assert.deepEqual(out, [entry('6.1 样本均值', 24, 800, 1), entry('6.5 阶次统计量', 34, 800, 1)])
})

test('不能推出统一偏移时仍可用两端正文标题夹住缺页的节', () => {
  assert.deepEqual(detect(listing(1, '目录', '7.1 数据编码 …… 12', '7.2 码字长度 … …', '7.3 编码效率 …… 15'),
    page(21, head('7.1 数据编码'), ...prose), page(25, line('7.2 码字长度', 520), ...prose),
    page(32, head('7.3 编码效率'), ...prose)),
  [entry('7.1 数据编码', 21, 668, 1), entry('7.2 码字长度', 25, 532, 1), entry('7.3 编码效率', 32, 668, 1)])
})

test('章名在首节前一页时取章行坐标，末项错号缺右邻时不补', () => {
  assert.deepEqual(detect(listing(1, 'Contents', 'CHAPTER II', 'POLYNOMIAL FILTERS', '21. Finite support ... 41',
    '22. Zero phase ... 43', '10. Linear phase ... 45'),
    page(50, line('CHAPTER II', 650), line('POLYNOMIAL FILTERS', 620), ...prose),
    page(51, line('21. Finite support. The sum is finite.', 560), ...prose, line('41', 30)),
    page(53, line('22. Zero phase. A symmetry is required.', 540), ...prose, line('43', 30)), page(55)),
  [entry('CHAPTER II POLYNOMIAL FILTERS', 50, 662, 0), entry('21. Finite support', 51, 572, 1), entry('22. Zero phase', 53, 552, 1)])
})

test('两个缺页条目在同一区间内对到倒序的正文行时都不补', () => {
  assert.deepEqual(detect(listing(1, '目 录', '8.1 最小割 …… 11', '8.2 可行流 ……', '8.3 残余图 ……', '8.4 增广路 …… 18'),
    page(14, line('11', 30)), page(16, line('8.3 残余图', 510), ...prose),
    page(19, line('8.2 可行流', 520), ...prose), page(21, line('18', 30))),
  [entry('8.1 最小割', 14, 800, 1), entry('8.4 增广路', 21, 800, 1)])
})

test('疑似续行本身有独立正文标题时保留原有无编号条目及缩进', () => {
  const toc = page(1, head('目录'), line('第六章 递推方法', 610), line('补充材料 …… 12', 590, 12, 'Body', 80),
    line('6.1 生成函数 …… 14', 570))
  assert.deepEqual(detect(toc, page(13, head('第六章 递推方法'), ...prose),
    page(15, line('补充材料', 530), ...prose, line('12', 30)), page(17, line('14', 30))),
  [entry('第六章 递推方法', 13, 668, 0), entry('补充材料', 15, 542, 1), entry('6.1 生成函数', 17, 800, 1)])
})

test('单调页码固定目标页，异页的短标题、页眉和粗体完全匹配都不能挪页', () => {
  for (const damaged of [[], ['4.5 Absent leaf ....']]) {
    const out = detect(listing(1, 'Contents', '4.1 Ring maps ... 11', '4.2 Quiet paths ... 13',
      '4.3 Kernel laws ... 14', '4.4 Last step ... 17', ...damaged),
      page(20, line('4.1 Ring maps', 580), ...prose, line('11', 30)),
      page(22, line('4.2 Quiet paths across the grid', 490), ...prose),
      page(23, head('4.2. QUIET PATHS', 750), head('4.3 Equivalent criteria for kernels', 520), ...prose),
      page(24, head('4.2 Quiet paths'), head('4.4 Last step', 510), ...prose),
      page(26, ...prose, line('17', 30)))
    assert.deepEqual(out, [entry('4.1 Ring maps', 20, 592, 1), entry('4.2 Quiet paths', 22, 502, 1),
      entry('4.3 Kernel laws', 23, 538, 1), entry('4.4 Last step', 26, 800, 1)])
  }
})

test('册目录内的预告可定位；续页无目录字样或前置罗马页码都接着读', () => {
  for (const header of [[], ['·vi·  中册目录']]) {
    assert.deepEqual(detect(listing(2, '中册前言', '这里说明本册的安排。'),
      listing(4, '中册目录', '中册前言', '下册目录预告', '第8章 曲面的边界 ⋯⋯1', '§8.1 边界曲线 ⋯⋯1'),
      listing(5, ...header, '8.1.1 定向曲线 ⋯⋯', '8.1.2 拼接法 ⋯⋯4'),
      listing(6, '中册目录  ·vii·', '§8.2 边界算子 ⋯⋯5'),
      listing(8, '下册目录预告', '（暂定）', '第9章 流形上的积分', '§9.1 体积元'),
      page(10, line('1', 30)), page(12, line('8.1.1 定向曲线', 580), ...prose), page(13), page(14, line('5', 30))),
    [entry('中册前言', 2, 752, 0), entry('下册目录预告', 8, 752, 0), entry('第8章 曲面的边界', 10, 800, 0),
      entry('§8.1 边界曲线', 10, 800, 1), entry('8.1.1 定向曲线', 12, 592, 2),
      entry('8.1.2 拼接法', 13, 800, 2), entry('§8.2 边界算子', 14, 800, 1)])
  }
})

test('罗马章、连续节和带逗号的小节；同页页眉与异页页脚都不能定位', () => {
  const out = detect(listing(1, 'Contents', 'I.  BOUNDED REGIONS.1', '1. Initial tiles ... 1', '1.1 The outer rim ... 2',
    'IL SHAPE CHANGES.6', '2. Local bends ... 6', '2.1 Inner corners ... 7', '2.2 Smooth arcs ... 8'),
    page(11, line('Chapter I', 680), line('Bounded Regions', 645), line('1. Initial tiles', 520), ...prose, line('1', 30)),
    page(12, head('2  Bounded Regions', 760), line('1,1, The outer rim', 715), ...prose),
    page(13, head('1.1. The outer rim  ] 3', 760), ...prose),
    page(16, line('Chapter II', 675), line('Shape Changes', 640), line('2. Local bends', 550), ...prose),
    page(17, head('2.1. Inner corners  Ill', 754), line('2,1, Inner corners', 480), ...prose),
    page(18, ...prose, head('2.2 Smooth arcs  8', 30)), page(19, line('9', 30)))
  assert.deepEqual(out, [entry('I. BOUNDED REGIONS', 11, 692, 0), entry('1. Initial tiles', 11, 532, 1),
    entry('1.1 The outer rim', 12, 727, 2), entry('IL SHAPE CHANGES', 16, 687, 0), entry('2. Local bends', 16, 562, 1),
    entry('2.1 Inner corners', 17, 492, 2), entry('2.2 Smooth arcs', 18, 800, 2)])
})

test('带部号的章和插曲同级，前后附文的缩进不增加层级', () => {
  const toc = page(3, head('Contents'), line('Preface  ix', 600, 12, 'Body', 110),
    line('II Part II: Broken Symmetries', 570), line('II.1 Twisted strips  21', 540, 12, 'Body', 100),
    line('II.i1 A Paper Model  22', 510, 12, 'Body', 110), line('IV Part IV: Finite Tilings', 480),
    line('IV.5 Polygonal cells  31', 450, 12, 'Body', 110), line('Index  32', 420, 12, 'Body', 110))
  assert.deepEqual(detect(toc, page(9, head('Preface'), ...prose, line('ix', 30)), page(24, head('Part II Broken Symmetries'), ...prose),
    page(26, line('21', 30)), page(27), page(35, head('Part IV Finite Tilings'), ...prose), page(36), page(37, line('32', 30))),
  [entry('Preface', 9, 668, 0), entry('II Part II: Broken Symmetries', 24, 668, 0), entry('II.1 Twisted strips', 26, 800, 1),
    entry('II.i1 A Paper Model', 27, 800, 1), entry('IV Part IV: Finite Tilings', 35, 668, 0),
    entry('IV.5 Polygonal cells', 36, 800, 1), entry('Index', 37, 800, 0)])
})

test('无编号条目的页码倒退时可用区间内的真标题补回', () => {
  const book = [listing(1, 'Contents', '1 Modules ... 18', 'Aut(n, R) ... 15', '2 Duality ... 25'),
    page(20, head('1 Modules'), ...prose, line('18', 30)), page(27, head('2 Duality'), ...prose, line('25', 30))]
  for (const body of [[], [head('Aut(n, R)', 310)]]) {
    const out = detect(...book.slice(0, 2), page(24, head('Aut(n, R)  22', 760), ...prose, ...body), book[2])
    assert.deepEqual(out.filter(r => r.title === 'Aut(n, R)'), body.length ? [entry('Aut(n, R)', 24, 328, 0)] : [])
  }
})

test('行内标题优先非页边行，两个正文候选取在前的一行', () => {
  const toc = listing(1, 'Contents', '8. Flat folds ... 9', '9. Mixed folds ... 10', '10. Loose folds ... 11')
  assert.deepEqual(detect(toc, page(15, line('8. Flat folds. Some notes.', 750), line('8. Flat folds. A sheet is given.', 490),
    ...prose, line('9', 30)), page(16, line('9. Mixed folds. Consider a triangle.', 550), line('9. Mixed folds. Another case.', 480), ...prose),
    page(17, line('10. Loose folds. Consider a square.', 660), ...prose, line('11', 30))),
  [entry('8. Flat folds', 15, 502, 0), entry('9. Mixed folds', 16, 562, 0), entry('10. Loose folds', 17, 672, 0)])
})

test('正文回退排除只出现一次的带页码页眉页脚，保留同页正文', () => {
  assert.deepEqual(detect(page(1, head('Chapter 1 Waterways  ] 7', 760), head('Chapter 3 Desert trails'), ...prose),
    page(2, head('Chapter 4 Forest trails'), ...prose, head('Chapter 2 Crossings  Ill', 28))),
  [entry('Chapter 3 Desert trails', 1, 668, 0), entry('Chapter 4 Forest trails', 2, 668, 0)])
})

test('独立页脚和印刷目录整段相差两页时，偏移须能解释目录与正文的对应', () => {
  const titles = ['1.1 Spiral tiling', '1.2 Curved tiles', '1.3 Mirror pairs']
  const pages = titles.flatMap((title, i) => [page(12 + 4 * i, ...prose, line(String(12 + 4 * i), 30)),
    page(14 + 4 * i, head(title), ...prose)])
  assert.deepEqual(detect(listing(1, 'Contents', ...titles.map((title, i) => title + ' ... ' + (12 + 4 * i))), ...pages),
    titles.map((title, i) => entry(title, 14 + 4 * i, 668, 1)))
})

const atTop = (s, y, h = 11, font = 'Body', x) => line(s, y - h, h, font, x)
const sheet = (n, ...items) => ({ ...page(n, ...items), view: [0, 0, 600, 720] })

test('页眉下的标题仍在边带内；同名同样式时取首次出现，醒目标题优先', () => {
  const toc = page(1, head('Contents'), line('Ternary words ... 1', 600, 11, 'Body', 100),
    line('Deductions ... 2', 570), line('Parallel forms ... 3', 540), line('Motivation ... 4', 510))
  const header = atTop('3.4 Counting rules  7', 694, 8)
  const text = atTop('Each word has a finite length.', 500)
  assert.deepEqual(detect(toc,
    sheet(2, header, atTop('Ternary words', 667, 12, 'Body', 260),
      ...Array.from({ length: 8 }, (_, i) => atTop('Read the symbols in order.', 646 - i * 15)), atTop('Ternary words.', 521), text),
    sheet(3, header, atTop('Deductions', 667, 12), atTop('Deductions.', 640), text),
    sheet(4, text, atTop('Parallel forms', 429, 12, 'Bold'), atTop('Count the pairs.', 350),
      atTop('Parallel forms.', 231, 11, 'Bold'), atTop('Now compare their lengths.', 190)),
    sheet(5, atTop('Motivation', 641, 24.8), text, atTop('Motivation', 222))),
  [entry('Ternary words', 2, 667, 2), entry('Deductions', 3, 667, 0),
    entry('Parallel forms', 4, 429, 0), entry('Motivation', 5, 641, 0)])
})

test('章和同页小节同名时各取自己的编号行', () => {
  const toc = listing(1, 'Contents', '16 Lattices ... 189', '16.1 Lattices ... 189')
  for (const mention of [[], [atTop('lattices.', 235)]]) {
    assert.deepEqual(detect(toc, sheet(2, atTop('16', 715, 24.8), atTop('Lattices', 670, 24.8),
      atTop('16.1 Lattices', 431, 14, 'Bold'), ...prose, ...mention)),
    [entry('16 Lattices', 2, 715, 0), entry('16.1 Lattices', 2, 431, 1)])
  }
})

test('重复章眉、独立部号和全大写章名均定位到章题第一行', () => {
  const toc = listing(1, 'Contents', '第 2 章 曲面分类 …… 57', 'I Ordered Families ... 58', 'I. LOCAL COORDINATES ... 59')
  const header = atTop('第 2 章', 802, 10.9)
  assert.deepEqual(detect(toc,
    { ...page(2, header, atTop('第 2 章', 738, 21.9), atTop('曲面分类', 681, 25.9), ...prose), view: [0, 20, 600, 812] },
    { ...page(3, header, ...prose), view: [0, 20, 600, 812] },
    page(4, atTop('Part I', 498, 17.2), atTop('Ordered Families', 455, 20.7)),
    page(5, atTop('CHAPTER I', 499, 13), atTop('LOCAL COORDINATES', 475, 9), ...prose)),
  [entry('第 2 章 曲面分类', 2, 738, 0), entry('I Ordered Families', 4, 498, 0), entry('I. LOCAL COORDINATES', 5, 499, 0)])
})

test('同号页眉只出现一次也优先选正文；跨匹配来源按先左栏后右栏选行', () => {
  const toc = listing(1, 'Contents', '4.2 Narrow channels ... 12', '4.3 Twin rays ... 13')
  const columns = [60, 335].flatMap(x => [
    atTop('An interval with fixed endpoints.', 680, 11, 'Body', x),
    atTop('Each ray meets the outer circle.', 350, 11, 'Body', x)])
  const facing = sheet(3, ...columns, atTop('4.3 Twin rays in the plane', 451),
    atTop('4.3 Twin rays', 582, 11, 'Body', 335))
  assert.equal(layout(facing).columns.length, 2)
  assert.deepEqual(detect(toc, sheet(2, atTop('4.2 Narrow channels', 700), atTop('4.2 Narrow channels along the coast', 487), ...prose), facing),
  [entry('4.2 Narrow channels', 2, 487, 1), entry('4.3 Twin rays', 3, 451, 1)])
})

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

import test from 'node:test'
import assert from 'node:assert/strict'
import { createReferenceIndex } from '../src/reader/references.ts'
import { FORMAT, deserializeReferences, packReferences, referenceIdentity, serializeReferences, unpackReferences } from '../src/reader/reference-cache.ts'

function item(str, x, y, width = str.length * 6, height = 12, fontName = 'Body') {
  return { str, transform: [height, 0, 0, height, x, y], width, height, fontName }
}
const page = (n, ...items) => ({ page: n, items, view: [0, 0, 600, 800] })
const BOOK = JSON.stringify([['fixture', null], 1, 2, 'hash'])
function read(pages, options) {
  const index = createReferenceIndex(options)
  for (const page of pages) index.addPage(page)
  const result = index.finish()
  const raw = serializeReferences(result.links, BOOK, '6.4')
  assert.deepEqual(deserializeReferences(raw, BOOK, '6.4', Math.max(...pages.map(p => p.page))).links, result.links)
  return result
}

test('换了文件或缓存版本高于当前版本时索引作废，换了 PDF.js 版本只标为过期', async () => {
  const pdf = { fingerprints: ['original', null], numPages: 2 }
  const bytes = Uint8Array.of(7, 9)
  const identity = await referenceIdentity(pdf, bytes)
  const raw = serializeReferences(new Map(), identity, '6.4')
  assert.deepEqual(deserializeReferences(raw, identity, '6.4', 2), { links: new Map(), stale: false, textless: false })
  assert.equal(deserializeReferences(raw, identity, '6.5', 2).stale, true)
  const future = JSON.parse(raw)
  future[0] = FORMAT + 1
  assert.equal(deserializeReferences(JSON.stringify(future), identity, '6.4', 2), null)
  for (const changed of [
    referenceIdentity({ ...pdf, fingerprints: ['other', null] }, bytes),
    referenceIdentity({ ...pdf, fingerprints: ['original', 'updated'] }, bytes),
    referenceIdentity({ ...pdf, numPages: 3 }, bytes),
    referenceIdentity(pdf, Uint8Array.of(7)),
    referenceIdentity(pdf, Uint8Array.of(9, 7)),
  ]) assert.equal(deserializeReferences(raw, await changed, '6.4', 2), null)
})

test('0.10.165～0.10.168 自动建好的缓存（签名是 [PDF.js 版本, 指纹, 页数, 字节数, SHA-256]）按已识别读出', async () => {
  const pdf = { fingerprints: ['abc', null], numPages: 2 }
  const bytes = Uint8Array.of(1, 2, 3)
  const identity = await referenceIdentity(pdf, bytes)
  const [, , , hash] = JSON.parse(identity)
  // 0.10.168 的 referenceSignature 写法。
  const signature = JSON.stringify(['6.4.299', pdf.fingerprints, pdf.numPages, bytes.byteLength, hash])
  const definition = ['theorem', '1.2', 'Theorem 1.2', 2, 40, 600, 40, 560]
  for (let format = 1; format <= FORMAT; format++) {
    const stored = deserializeReferences(JSON.stringify([format, signature, [definition], [[1, [[0, 0, 0, 4, 16]]]]]), identity, '6.4.299', 2)
    assert.equal(stored.stale, format !== FORMAT)
    assert.equal(stored.links.get(1)[0].target.label, 'Theorem 1.2')
    assert.deepEqual(stored.links.get(1)[0].segments, [{ item: 0, start: 4, end: 16 }])
  }
})

test('损坏的设置值、目标或文字区间可安全回退', () => {
  const { links } = read([page(1, item('Lemma 2.1. A bound.', 45, 680), item('See Lemma 2.1.', 45, 600))])
  const raw = serializeReferences(links, BOOK, '6.4')
  for (const invalid of [null, '', '[', '{}', JSON.stringify([3, 'not json', [], []])]) assert.equal(deserializeReferences(invalid, BOOK, '6.4', 1), null)
  for (const damage of [
    value => { value[2][0][3] = 0 },
    value => { value[2][0][6] = null },
    value => { value[3][0][1][0][0] = 99 },
    value => { value[3][0][1][0][3] = -1 },
    value => { value[3][0][1][0].pop() },
  ]) {
    const value = JSON.parse(raw)
    damage(value)
    assert.equal(deserializeReferences(JSON.stringify(value), BOOK, '6.4', 1), null)
  }
})

test('小索引直接入库，超出 1 MiB 的 UTF-8 值压缩后仍可无损读回', async () => {
  const raw = serializeReferences(new Map(), BOOK, '6.4')
  assert.equal(await packReferences(raw), raw)
  assert.equal(await unpackReferences(raw), raw)
  const large = JSON.stringify('定理'.repeat(180_000))
  const compressed = await packReferences(large)
  assert.ok(compressed.startsWith('gz:') && Buffer.byteLength(compressed) <= 1024 * 1024)
  assert.equal(await unpackReferences(compressed), large)
  await assert.rejects(unpackReferences('gz:!'))
})

test('视觉行复原后仍返回原始 item 下标和 UTF-16 偏移', () => {
  const def = page(4, item('  定理', 40, 620, 32, 13, 'Bold'), item('６．２·１２a', 75, 621), item('（标题）设……', 122, 620))
  const ref = page(1, item('理', 62, 511, 10), item('', 0, 0), item('𝑋见定', 41, 510, 19),
    item('6 . 2 · 1', 75, 510, 46), item('2a，即得。', 123, 509))
  const { definitions, links } = read([def, ref])
  assert.deepEqual(definitions, [{ kind: 'theorem', number: '6.2.12a', label: '定理 ６．２·１２a', page: 4, x: 56, y: 633, column: [40, 164] }])
  assert.deepEqual(links.get(1), [{
    label: '定理 6 . 2 · 12a', target: definitions[0], segments: [
      { item: 2, start: 3, end: 4 }, { item: 0, start: 0, end: 1 }, { item: 3, start: 0, end: 9 }, { item: 4, start: 0, end: 2 },
    ]
  }])
  assert.equal(links.has(4), false)
})

test('中英文标签、缩写、全角编号及印刷空格', () => {
  const names = [
    ['theorem', '定理', 'Thm.'], ['lemma', '引理', 'Lem.'], ['proposition', '命题', 'Prop.'],
    ['corollary', '推论', 'Cor.'], ['definition', '定义', 'Def.'], ['example', '例题', 'Ex.'],
    ['exercise', '习题', 'Exercise'], ['remark', '注记', 'Rem.'], ['axiom', '公理', 'Axiom'],
    ['property', '性质', 'Property'], ['figure', '图', 'Fig.'], ['table', '表', 'Table'], ['algorithm', '算法', 'Algorithm'],
  ]
  const defs = names.map(([, , en], i) => item(en + ' 3.' + (i + 1) + '. Statement.', 45, 710 - 26 * i))
  const refs = names.map(([, zh], i) => item('这里见' + zh + ' 3.' + (i + 1) + '。', 45, 710 - 26 * i))
  const { links, definitions } = read([page(2, ...refs), page(1, ...defs)])
  assert.deepEqual(definitions.map(d => d.kind), names.map(([kind]) => kind))
  assert.deepEqual(links.get(2).map(l => l.target), definitions)
  const { links: spaces } = read([page(1, item('例 4.8 （标题）', 40, 600), item('参见例题', 40, 550, 42),
    { ...item(' ', 82, 550, 3), height: 0 }, item('４．８。', 85, 550))])
  assert.deepEqual(spaces.get(1)[0].segments, [{ item: 1, start: 2, end: 4 }, { item: 2, start: 0, end: 1 }, { item: 3, start: 0, end: 3 }])
})

test('并列编号继承类型，精确类型优先，共用计数器只接受唯一目标', () => {
  const defs = page(7, item('Lemma 2.1. A bound.', 40, 680), item('Theorem 2.3. A limit.', 40, 650),
    item('Lemma 2.3. Another bound.', 40, 620), item('Proposition 3.2. A sum.', 40, 590),
    item('Definition 3.4. A map.', 40, 560))
  const refs = page(1, item('By Lemmas 2.1 and 2.3.', 40, 680), item('见引理 2.1、2.3 和 3.2。', 40, 640),
    item('由定理 3.2 和 3.4 可知。', 40, 600), item('See Cor. 2.3 and Fig. 3.2.', 40, 560))
  const { links } = read([refs, defs])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target.kind]), [
    ['Lemmas 2.1', 'lemma'], ['2.3', 'lemma'], ['引理 2.1', 'lemma'], ['2.3', 'lemma'], ['3.2', 'proposition'], ['定理 3.2', 'proposition'],
  ])
})

test('公式号与正文括号、小数、撇号及字母后缀区分', () => {
  const defs = page(1, item('x = 1', 220, 680), item('(2-2-3)', 512, 680), item('y = 2', 220, 640),
    item("（2-2-3′）", 506, 640), item('z = 3', 220, 600), item('(2-2-3a)', 506, 600))
  const refs = page(2, item("公式 （２．２．３） 和 (2-2-3') 均成立。", 40, 680),
    item('由 (2.2.3a) 得，可写作 (2-2-3)式。', 40, 640),
    item('Compare (2.2.3)–(2.2.3a).', 40, 600), item('Use Eq. 2.2.3 and 方程(2-2-3b).', 40, 560),
    item('The reported mass was (2.2.3).', 40, 520))
  const { definitions, links } = read([refs, defs])
  assert.deepEqual(definitions.map(d => [d.number, d.x, d.y]), [['2.2.3', 512, 692], ["2.2.3'", 506, 652], ['2.2.3a', 506, 612]])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target.number]), [
    ['（２．２．３）', '2.2.3'], ["(2-2-3')", "2.2.3'"], ['(2.2.3a)', '2.2.3a'], ['(2-2-3)', '2.2.3'],
    ['(2.2.3)', '2.2.3'], ['(2.2.3a)', '2.2.3a'], ['Eq. 2.2.3', '2.2.3'],
  ])
  assert.equal(links.has(1), false)
})

test('靠右的坐标、分母和函数自变量不当式号', () => {
  const p = page(1, item('A mark on the rim', 40, 700), item('Q=(210)', 470, 700, 70),
    item('v = a + b + c /', 80, 670, 390), item('（１－ ｏ）', 475, 670, 65),
    item('w = a + b + h′(6)', 40, 640, 500),
    item('r = a + b + c(1.5)', 40, 610, 500),
    item('z = f(u) + g(u) (9 - 2).', 40, 580, 500),
    item('p = a + b + c(0)', 40, 550, 500))
  assert.deepEqual(read([p]).definitions, [])
})

test('行尾减法不抢同号真式号，也不反过来链接到它', () => {
  const calc = page(1, item('u = (a + b)(a - b)(3-4)', 40, 680, 500),
    item('v = 2 + 3 + 4 ± （５ − ６）', 40, 650, 500))
  const defs = page(2, item('m = u + v', 85, 680), item('(3-4)', 490, 680, 50),
    item('n = u - v', 85, 650), item('(5 - 6)', 470, 650, 70))
  const refs = page(3, item('对照式 (3-4) 和 (5-6)。', 40, 680))
  const { definitions, links } = read([refs, defs, calc])
  assert.deepEqual(definitions.map(d => [d.number, d.page]), [['3.4', 2], ['5.6', 2]])
  assert.deepEqual([...links.keys()], [3])
  assert.deepEqual(links.get(3).map(l => l.target), definitions)
})

test('隔开、带标点或多段的真式号仍能与长算式同排', () => {
  const p = page(1, item('t = x + y + z (3-1)', 40, 700, 500),
    item('s = x + y + z, (3 - 2)', 40, 670, 500),
    item('r = a + b + c ··· (3-3)', 40, 640, 500),
    item('k = a + b + c·(4-2-6)', 40, 610, 500),
    item('n = a + b + c (8)', 40, 580, 500),
    item('p = a + b + c', 80, 550), item('(4- 3)', 480, 550, 60),
    item('w = (a + b)(c + d)    (4 - 4)', 40, 520, 500),
    item('u=v+w (其中w是每盒的余量)(4-5)', 40, 490, 500))
  assert.deepEqual(read([p]).definitions.map(d => d.number), ['3.1', '3.2', '3.3', '4.2.6', '8', '4.3', '4.4', '4.5'])
})

test('跳过破损编号与外部文献，双撇和单撇各自匹配', () => {
  const p = page(1, item('定理3（甲）', 40, 700), item('定理3.2（乙）', 40, 660),
    item("定理3.2''（丙）", 40, 620), item('由定理3..2或定理3/2得。', 40, 570),
    item('参见文献[12]中的定理3.2。', 40, 530), item('By Theorem 3.2 of [9].', 40, 500),
    item('由定理3.2″得，定理3.2′另有含义。', 40, 470))
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target.number]), [['定理3.2″', "3.2''"]])
})

test('同页换节以标题行分界，跨页沿用，乱序加入也能前引', () => {
  const pages = [
    page(1, item('第三章线性代数', 45, 690), item('定义1 设 V 为向量空间。', 45, 650)),
    page(2, item('先用定义1。', 45, 700), item('§3.2　对偶空间', 80, 620), item('下文见定义1。', 45, 540), item('定义1 设 W 为对偶空间。', 45, 480)),
    page(3, item('由定义1可知。', 45, 700), item('3.3 节', 45, 640), item('同样记作定义1。', 45, 590)),
  ]
  const { links } = read(pages.reverse(), { outline: [{ title: '第三章', page: 1, depth: 0 }, { title: '对偶空间', page: 2, depth: 1 }] })
  assert.deepEqual(links.get(2).map(l => l.target.page), [1, 2])
  assert.deepEqual(links.get(3).map(l => l.target.page), [2])
})

test('目录边界、无作用域重号、同节最近前项及跨节限定', () => {
  const a = page(1, item('定义1 第一种构造。', 40, 680), item('按定义1。', 40, 650))
  const b = page(3, item('按定义1。', 40, 700), item('定义1 第二种构造。', 40, 670),
    item('再按定义1。', 40, 630), item('定义1 第三种构造。', 40, 590), item('按定义1。', 40, 550), item('另见 §1.1 定义1。', 40, 510))
  assert.equal(read([a, b]).links.size, 0)
  const outline = [{ title: '构造', page: 1, depth: 0 }, { title: '变体', page: 2, depth: 0 }, { title: '附录', page: null, depth: 0 }]
  const { links } = read([b, a], { outline })
  assert.deepEqual(links.get(3).map(l => l.target.y), [682, 602])
  assert.equal(links.get(1)[0].target.page, 1)
  assert.equal(read([a]).links.get(1)[0].target.page, 1)
})

test('双栏同基线独立找栏首、栏尾与跨行关键词', () => {
  const p = page(1, item('Theorem 1.1. A left statement.', 36, 680, 190), item('Lemma 1.2. A right statement.', 316, 680, 188),
    item('This is the left column of the article.', 36, 655, 225), item('This is the right column of the article.', 316, 655, 230),
    item('Apply Lemma 1.2 and then use Thm.', 36, 621, 210), item('Theorem 1.1 implies the bound.', 316, 620, 193),
    item('1.1 here.', 36, 604), item('x = u', 110, 560), item('(1.3)', 245, 560),
    item('y = v', 396, 560), item('(1.4)', 530, 560), item('See Eqs. (1.3)–(1.4).', 316, 515))
  const { links, definitions } = read([p])
  assert.deepEqual(definitions.map(d => [d.number, d.x]), [['1.1', 36], ['1.3', 245], ['1.2', 316], ['1.4', 530]])
  const ll = links.get(1)
  assert.deepEqual(ll.map(l => l.label), ['Lemma 1.2', 'Thm. 1.1', 'Theorem 1.1', '(1.3)', '(1.4)'])
  assert.deepEqual(ll[1].segments, [{ item: 4, start: p.items[4].str.indexOf('Thm.'), end: p.items[4].str.length }, { item: 6, start: 0, end: 3 }])
})

test('双字标签可在字间换行，点击范围仍对应两行原文，不跨大段空白', () => {
  const defs = page(1, item('定理 2.3 设有一列实数。', 40, 660), item('习题', 40, 620),
    item('1 .8 计算三角形的面积。', 40, 600), item('1 .9 求正方形的面积。', 40, 580),
    item('1 .10 求圆的面积。', 40, 560))
  const refs = page(2, item('利用前面的结论（见习', 40, 650), item('题1 .9），可得结果。', 40, 631),
    item('再由定 ', 40, 600), item(' 理２．３可知。', 40, 581),
    item('参见习', 40, 540), item('题1.8。', 40, 490))
  const found = read([defs, refs]).links.get(2)
  assert.deepEqual(found.map(r => [r.target.kind, r.target.number]), [['exercise', '1.9'], ['theorem', '2.3']])
  assert.deepEqual(found.map(r => r.segments.map(s => refs.items[s.item].str.slice(s.start, s.end))),
    [['习', '题1 .9'], ['定 ', ' 理２．３']])
})

test('OCR 上标使括号内的编号独占一行时按位置复原，排除邻行和括号外的数字', () => {
  const defs = page(1, item('v = at', 120, 620), item('(10.2)', 510, 620))
  const refs = page(2, item('与方程（', 40, 600, 44), item('）完全一致', 110, 600), item('指数²', 220, 604.3),
    item('10.2', 85, 599.4, 24), item('由式（', 40, 560, 44), item('）可得', 110, 560),
    item('10.2', 85, 544, 24), item('方程（', 40, 500, 44), item('）可得', 110, 500),
    item('指数²', 220, 504.3), item('10.2', 160, 499.4, 24))
  const found = read([defs, refs]).links.get(2)
  assert.deepEqual(found.map(r => [r.target.page, r.target.kind, r.target.number]), [[1, 'equation', '10.2']])
  assert.deepEqual(found[0].segments, [
    { item: 0, start: 3, end: 4 }, { item: 3, start: 0, end: 4 }, { item: 1, start: 0, end: 1 },
  ])
})

test('行末完整西文标签后的句点截断跨行引用，同行的句点仍可接编号', () => {
  const defs = page(1, item('Theorem 3. Each tray holds an even number of cups.', 40, 680),
    item('c = 2r', 120, 650), item('(14)', 510, 650), item('Property 5. The trays stack evenly.', 40, 620))
  const refs = page(2, item('Both counts follow from packing theorems.', 40, 680), item('3. Show that each cup fits.', 40, 660),
    item('The tray count satisfies a balance equation.', 40, 630), item('14. See the packing notes for details.', 40, 610),
    item('The taller trays have similar properties.', 40, 580), item('5 List the sizes of the trays.', 40, 560),
    item('Compare Theorem. 3 with Eq. 14 and Property 5.', 40, 530))
  const { links } = read([defs, refs])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target.label]), [
    ['Theorem. 3', 'Theorem 3'], ['Eq. 14', '(14)'], ['Property 5', 'Property 5'],
  ])
})

test('带点缩写、无句点的完整词和中文标签仍可接下一行的编号', () => {
  const defs = page(1, item('Figure 3. The upper hinge', 40, 680), item('Figure 2. The lower hinge', 40, 650),
    item('Theorem 21. Both hinges carry the same load.', 40, 620))
  const refs = page(2, item('Locate the upper pin in Fig.', 40, 680), item('3 before lifting the lid.', 40, 660),
    item('For the base, see figure', 40, 630), item('2. Mark its outline.', 40, 610),
    item('By Theorem', 40, 580), item('21 the lid stays level.', 40, 560),
    item('两处销钉的位置见图', 40, 530), item('3 的上半部分。', 40, 510))
  const { links } = read([defs, refs])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target.label]), [
    ['Fig. 3', 'Figure 3'], ['figure 2', 'Figure 2'], ['Theorem 21', 'Theorem 21'], ['图 3', 'Figure 3'],
  ])
  for (const { label, segments } of links.get(2)) {
    assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join(''), label.replace(/ /g, ''))
  }
})

test('目标带上所在那一栏的横向范围：双栏以栏缝为界，单栏是整页的字', () => {
  const two = page(1, item('Theorem 1.1. A left statement.', 36, 680, 190), item('Lemma 1.2. A right statement.', 316, 680, 188),
    item('This is the left column of the article.', 36, 655, 225), item('This is the right column of the article.', 316, 655, 230),
    item('x = u', 110, 560), item('(1.3)', 245, 560), item('y = v', 396, 560), item('(1.4)', 530, 560))
  const one = page(2, item('Some text that runs across the whole page width here.', 40, 700, 500),
    item('z = w', 250, 660), item('(2.1)', 520, 660), item('More text that runs across the whole page width.', 40, 620, 480))
  const columns = Object.fromEntries(read([two, one]).definitions.map(d => [d.number, d.column]))
  const [left, right] = [columns['1.3'], columns['1.4']]
  assert.deepEqual(columns['1.1'], left)
  assert.deepEqual(columns['1.2'], right)
  assert.deepEqual([left[0], right[1]], [36, 560])
  // 栏缝在左栏最右的字（编号 (1.3) 到 275）和右栏栏首（316）之间，两栏在这里交接。
  assert.equal(left[1], right[0])
  assert.ok(left[1] > 275 && left[1] < 316, String(left[1]))
  assert.deepEqual(columns['2.1'], [40, 550])
})

test('跨页书眉、页脚、图注续行均不得成为伪目标', () => {
  const running = n => [item('Limits | see Lemma 2.1 | ' + n, 45, 768), item(n + ' · See Lemma 2.1', 45, 22)]
  const p = page(1, ...running(1), item('Lemma 2.1. A limit.', 45, 680), item('参见', 45, 600), item('图6-1(a)，于是得到。', 45, 582))
  const q = page(2, ...running(2), item('图6-1 曲线随时间的变化', 45, 640), item('另见图6-1。', 45, 600))
  const { links, definitions } = read([p, q])
  assert.deepEqual(definitions.map(d => [d.kind, d.page]), [['lemma', 1], ['figure', 2]])
  assert.deepEqual([...links.values()].map(ll => ll.map(l => l.label)), [['图6-1'], ['图6-1']])
})

test('同页多个目录目标缺少行位置时不猜测重号', () => {
  const p = page(2, item('Definition 1. A norm.', 45, 640), item('See Definition 1.', 45, 590),
    item('Definition 1. An inner product.', 45, 500))
  const outline = ['Norms', 'Inner products'].map(title => ({ title, page: 2, depth: 1 }))
  assert.equal(read([p], { outline }).links.size, 0)
})

test('finish 可重复调用，更多页面造成歧义时撤回旧链接', () => {
  const ix = createReferenceIndex()
  const ref = page(1, item('由定理 1.2 可知。', 40, 650))
  ix.addPage(ref)
  ref.items.length = 0
  assert.equal(ix.finish().links.size, 0)
  ix.addPage(page(5, item('定理 1.2（收敛）', 40, 650)))
  const first = ix.finish()
  assert.equal(first.links.get(1)[0].target.page, 5)
  assert.deepEqual(ix.finish(), first)
  ix.addPage(page(4, item('定理 1.2（连续）', 40, 650)))
  assert.equal(ix.finish().links.size, 0)
  ix.addPage(page(4))
  assert.deepEqual(ix.finish(), first)
})

// 下面的 f1、f2… 仿 PDF.js 的字体名（g_d0_f1 之类），名字里看不出粗细。
const font = name => (str, x, y, width = str.length * 6) => item(str, x, y, width, 12, name)
const linked = (links, page) => (links.get(page) || []).map(l => [l.segments[0].item, l.target]).sort((a, b) => a[0] - b[0])

test('折到行首的引用不和真定义抢编号：汉字旁数字换字体不算醒目，同号时字体醒目的胜出', () => {
  const [boldHan, boldDigit, han, digit] = ['f1', 'f2', 'f3', 'f4'].map(font)
  const p = page(1,
    boldHan('定理', 40, 700, 24), boldDigit('1.5', 64, 700, 18), han('（性质）设 X 为度量空间，则结论成立。', 86, 700, 200),
    han('这一步的细节可参看', 40, 680),
    han('定理', 40, 660, 24), digit('1.5', 64, 660, 18), han('。于是结论成立，', 82, 660),
    han('再往下一行仍是正文，后面接着', 40, 640),
    han('定理', 40, 620, 24), digit('1.5', 64, 620, 18), han('由此即得所需估计。', 90, 620),
    han('最后再由定理', 40, 600, 72), digit('1.5', 112, 600, 18), han('可知估计一致。', 130, 600),
    han('定理', 40, 580, 24), digit('1.5', 64, 580, 18), han('，即得所需估计。', 82, 580))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => [d.label, d.y]), [['定理1.5', 712]])
  // 第 660、580 行编号后直接是中文句号、逗号，按引用；第 620 行后有空格，先认作定义，再因字体落选，降为引用。
  assert.deepEqual(linked(links, 1), [4, 8, 11, 14].map(item => [item, definitions[0]]))
})

test('同号几处都像标题时，粗体的定义胜过正文字体的行首引用，跨种类也按字体', () => {
  const [plain, bold] = ['f1', 'f2'].map(font)
  const p = page(1,
    bold('Theorem 2.2.', 40, 700), plain('Every bounded sequence has a limit point.', 116, 700),
    plain('The proof of the next result uses an estimate stated in', 40, 680),
    plain('Theorem 2.3.', 40, 660), plain('Hence the bound is uniform on compact sets.', 116, 660),
    bold('Theorem 2.3.', 40, 640), plain('The grid sums converge.', 116, 640),
    bold('Theorem 2.4.', 40, 620), plain('Compact sets are closed.', 116, 620),
    plain('By Theorem 2.3 the series converges, as the estimate in', 40, 600),
    plain('Lemma 2.3.', 40, 580), plain('Thus the limit exists.', 104, 580))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => [d.label, d.y]), [['Theorem 2.2', 712], ['Theorem 2.3', 652], ['Theorem 2.4', 632]])
  const real = definitions[1]
  assert.deepEqual(linked(links, 1), [[3, real], [9, real], [10, real]])
})

test('字体和标签后文都分不出时，按编号次序：夹在 n−1 与 n+1 之间的是定义', () => {
  const p = page(1, item('Theorem 2.2. Every bounded sequence has a limit point.', 40, 700),
    item('Theorem 2.3. The grid sums converge.', 40, 680), item('Theorem 2.4. Compact sets are closed.', 40, 660),
    item('Proof. The estimate in the second step was obtained in', 40, 640),
    item('Theorem 2.3. Hence the bound is uniform.', 40, 620), item('By Theorem 2.3 the series converges.', 40, 600))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => [d.label, d.y]), [['Theorem 2.2', 712], ['Theorem 2.3', 692], ['Theorem 2.4', 672]])
  assert.deepEqual(linked(links, 1), [[4, definitions[1]], [5, definitions[1]]])
})

test('分类编号的不同种类可以同号，标签独占一行无从比字体，简单编号可在没认出的新一节里重来，均不裁掉', () => {
  const [plain, bold] = ['f1', 'f2'].map(font)
  const kinds = page(1, bold('Theorem 2.5.', 40, 700), plain('The grid sums converge.', 116, 700),
    bold('Lemma 2.5', 40, 680), plain('Let f be continuous on X.', 104, 680),
    bold('Proposition 2.5', 40, 660), plain('The grid has a unique centre.', 40, 640),
    plain('By Lemma 2.5 and Theorem 2.5 the claim follows, and so does Proposition 2.5.', 40, 620))
  const { definitions, links } = read([kinds])
  assert.deepEqual(definitions.map(d => d.label), ['Theorem 2.5', 'Lemma 2.5', 'Proposition 2.5'])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]),
    [['Lemma 2.5', definitions[1]], ['Theorem 2.5', definitions[0]], ['Proposition 2.5', definitions[2]]])
  const restart = page(1, item('定义1 设 V 为向量空间。', 45, 700), item('定义2 设 W 为子空间。', 45, 670), item('定义3 设 U 为商空间。', 45, 640),
    item('定义1 线性映射是保持运算的映射。', 45, 600), item('定义2 核是映到零的向量全体。', 45, 570), item('由定义1可知。', 45, 540))
  const result = read([restart], { outline: [{ title: '线性代数', page: 1, depth: 0 }] })
  assert.equal(result.definitions.length, 5)
  assert.equal(result.links.get(1)[0].target.y, 612)
})

test('习题小节里只印编号的题头认作习题；小节外、不连号、章标题之后的不算；乱序加入结果相同', () => {
  const pages = [
    page(1, item('Theorem 2.1. Every group has exactly one identity.', 40, 650),
      item('2.5. This line of prose happens to start with a number.', 40, 630),
      item('Exercises', 40, 610), item('2.1. Prove that inverses are unique.', 40, 590), item('2.2. Show that G is abelian if g² = 1.', 40, 570)),
    page(2, item('2.3. Prove that subgroups of cyclic groups are cyclic.', 40, 650), item('7.9. A stray number does not break the run.', 40, 630),
      item('2.4. Use Exercise 2.2 to show that G is abelian.', 40, 610), item('CHAPTER 3', 40, 590),
      item('3.1. After the chapter heading this is not an exercise.', 40, 570)),
    page(3, item('By Exercise 2.3 and Exercise 2.1, the claim follows; compare Exercise 3.1.', 40, 650)),
  ]
  const forward = read(pages)
  const exercises = forward.definitions.filter(d => d.kind === 'exercise')
  assert.deepEqual(exercises.map(d => [d.label, d.page]), [['2.1', 1], ['2.2', 1], ['2.3', 2], ['2.4', 2]])
  assert.deepEqual(forward.links.get(2).map(l => [l.label, l.target]), [['Exercise 2.2', exercises[1]]])
  assert.deepEqual(forward.links.get(3).map(l => [l.label, l.target]), [['Exercise 2.3', exercises[2]], ['Exercise 2.1', exercises[0]]])
  assert.deepEqual(read([pages[2], pages[1], pages[0]]), forward)
  const zh = read([page(1, item('习 题', 40, 650), item('1.1 证明单位元唯一。', 40, 630), item('1.2 证明逆元唯一。', 40, 610),
    item('由习题 1.2 可知结论成立。', 40, 590))])
  assert.deepEqual(zh.definitions.map(d => d.label), ['1.1', '1.2'])
  assert.deepEqual(zh.links.get(1).map(l => [l.label, l.target]), [['习题 1.2', zh.definitions[1]]])
})

test('西文行首标签后接 , ; ) 或小写词、或上一行以 by、in 这类词收尾，是折到行首的引用', () => {
  const p = page(1,
    item('Theorem 4.2. Both series have the same sum.', 40, 650),
    item('Lemma 4.3. The blue terms cancel in pairs.', 40, 630),
    item('The two series are compared according to', 40, 610), item('Theorem 4.2, the two series are equivalent.', 40, 590),
    item('The proof is the same as before (compare', 40, 570), item('Lemma 4.3), and the claim follows.', 40, 550),
    item('Both arguments are standard; see the remark after', 40, 530), item('Theorem 4.2; both use induction.', 40, 510),
    item('The transgression is injective, by', 40, 490), item('Lemma 4.7. But the group is finite.', 40, 470),
    item('This settles the remaining case.', 40, 450), item('Corollary 4.8 completes the proof.', 40, 430))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => d.label), ['Theorem 4.2', 'Lemma 4.3'])
  assert.deepEqual(linked(links, 1), [[3, definitions[0]], [5, definitions[1]], [7, definitions[0]]])
})

test('附录以罗马数字作章号：Theorem VI.21 与 Theorem VI. 21 同号，小写 v.2 不算', () => {
  const { definitions, links } = read([page(1, item('Theorem VI.21. The latch fits both lids.', 40, 650),
    item('Example v.2. A loose latch.', 40, 630),
    item('By Theorem VI. 21 either lid fits. See Example v.2 for a sketch.', 40, 610))])
  assert.deepEqual(definitions.map(d => [d.label, d.number]), [['Theorem VI.21', 'VI.21']])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]), [['Theorem VI. 21', definitions[0]]])
})

test('OCR 弄坏的题头：关键词错字、编号里或编号后的逗号、编号里的 l 与 O，只认行首标题式写法', () => {
  const p = page(1,
    item('Lemoia 1.5. If we flip a tile, its mark moves left.', 40, 650),
    item('Lemma 7,64. Let U be the top row of tiles.', 40, 630),
    item('Theorem 2.21, If two tiles overlap, both marks vanish.', 40, 610),
    item('Theorem VI.IO. A row of tiles has two ends.', 40, 590),
    item('Theorem 9.28, G marks the last tile.', 40, 570),
    item('Hence (Lemma 1.5) and Lemma 7.64 give the bound, by Theorem 2.21 and Theorem VI. 10.', 40, 550))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => [d.kind, d.number, d.label]),
    [['lemma', '1.5', 'Lemoia 1.5'], ['lemma', '7.64', 'Lemma 7,64'], ['theorem', '2.21', 'Theorem 2.21'], ['theorem', 'VI.10', 'Theorem VI.IO']])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]),
    [['Lemma 1.5', definitions[0]], ['Lemma 7.64', definitions[1]], ['Theorem 2.21', definitions[2]], ['Theorem VI. 10', definitions[3]]])
})

test('OCR 中文书：编号带空格、中文标签缩进两字、公式认成汉字或式号框偏窄仍认式号、行末「形式」不接下一题', () => {
  const p = page(1,
    item('这一行是正文，写满整栏，用来确定栏的左右两沿，没有任何编号。', 40, 700, 500),
    item('例1 .1 一阶泛函导数', 70, 680),
    item('Theorem 5.1 (Lagrange) The order of a subgroup divides the order.', 70, 660),
    item('三叼拼夕 d砂d扩', 100, 640), item('(3 .22 )', 490, 640),
    item('g 夕。b', 100, 620), item('(3 .23 )', 472, 620),
    item('当 x = 1 时这个关系仍然成立，正文里提到的编号是', 40, 600, 452), item('(3.5)', 495, 600, 30),
    item('习  题', 40, 580),
    item('2 .1 画出纸盒的展开图。', 40, 560),
    item('2 .2 把3次折叠写成表格形式', 40, 540),
    item('2 .3 算出盒底的面积。', 40, 520))
  const refs = page(2, item('由例1 .1 中的结论、习题2 .3 以及式（3 .22 ）和式（3 .23 ）可得。', 40, 650))
  const { definitions, links } = read([p, refs])
  assert.deepEqual(definitions.map(d => [d.kind, d.number]),
    [['example', '1.1'], ['equation', '3.22'], ['equation', '3.23'], ['exercise', '2.1'], ['exercise', '2.2'], ['exercise', '2.3']])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]),
    [['例1 .1', definitions[0]], ['习题2 .3', definitions[5]], ['（3 .22 ）', definitions[1]], ['（3 .23 ）', definitions[2]]])
  assert.equal(links.has(1), false)
})

test('多段编号内修复形近数字，跨文本项的链接仍切回原文', () => {
  const defs = page(1, item('推论 6 . l. 6 设 n 为正整数。', 40, 700), item('推论 3 . l. 21 设 b 为常数。', 40, 670),
    item('lu+vl ~ lul + Ivl ~ 2 max 对所有 u, v E Cn', 80, 640), item('(5. 7. lla)', 472, 640, 68),
    item('{; : ;]', 80, 610), item('(6 . 4. l l a)', 460, 610, 80),
    item('x = y', 80, 580), item('(3. 0. 0)', 480, 580, 60), item('z = w', 80, 550), item('(0. 8. 5. 13)', 460, 550, 80))
  const refs = page(2, item('𝑋见推论', 40, 680, 34), item(' ', 74, 680, 3), item('６', 77, 680, 6),
    item(' ', 83, 680, 3), item('.', 86, 680, 3), item(' ', 89, 680, 3), item('l. ６。', 92, 680),
    item('由 (3. O. 0) 立得，参见 （ o. 8. 5. 13) 的推导。', 40, 650),
    item('利用 (5.7.11a) 及 (6.4.11a)，再用推论3.1.21。', 40, 620),
    item('下面列举 (3. O. 0)、(0.8.5.13)。', 40, 590))
  const { definitions, links } = read([refs, defs])
  assert.deepEqual(definitions.map(d => [d.label, d.number]), [
    ['推论 6 . l. 6', '6.1.6'], ['推论 3 . l. 21', '3.1.21'], ['(5. 7. lla)', '5.7.11a'],
    ['(6 . 4. l l a)', '6.4.11a'], ['(3. 0. 0)', '3.0.0'], ['(0. 8. 5. 13)', '0.8.5.13'],
  ])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [
    ['推论 ６ . l. ６', definitions[0]], ['(3. O. 0)', definitions[4]], ['（ o. 8. 5. 13)', definitions[5]],
    ['(5.7.11a)', definitions[2]], ['(6.4.11a)', definitions[3]], ['推论3.1.21', definitions[1]],
  ])
  for (const { label, segments } of links.get(2)) {
    const raw = segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join('')
    assert.equal(raw.replace(/\s/g, ''), label.replace(/\s/g, ''))
  }
})

test('正文首字母、编号后缀和括号外孤立的末段字母沿用原读法', () => {
  const { definitions } = read([page(1, item('Theorem 2. If n is an odd integer, then …', 40, 680),
    item('Lemma 3. Of the two roots, one is real …', 40, 650), item('定理 5 设 O 为原点。', 40, 620),
    item('定理 3. l 设 …', 40, 590), item('例 1.2l 设 …', 40, 560), item('例 4.1O.2 设 …', 40, 530))])
  assert.deepEqual(definitions.map(d => [d.kind, d.number]), [['theorem', '2'], ['lemma', '3'], ['theorem', '5'],
    ['theorem', '3'], ['example', '1.2l'], ['example', '4.10.2']])
})

test('只拼有分隔依据的段内数字，点全丢的题头也不留下简单编号', () => {
  const defs = page(1, item('定理 7 . 4 . 1 1. 1 设 f 是奇函数。', 40, 700), item('推论 3 设 S 有上界。', 40, 670),
    item('推论 3 4 1 8 如果 n 是奇数。', 40, 640), item('图11-17 4个顶点都在圆上的四边形及其对角线', 40, 610),
    item('图11-20 2条直线相交所成的角和', 40, 580), item('例 1 2 个偶数之和是偶数', 40, 550),
    item('x = y', 80, 520), item('(1. 2. 15)', 472, 520, 68), item('b = 0', 80, 490), item('(3. 3. 1 0)', 472, 490, 68),
    item('z = w', 80, 460), item('(1.5, 2)', 472, 460, 68), item('z = v', 80, 430), item('(0.5 1.5)', 472, 430, 68),
    item('z = t', 80, 400), item('(1.5 2)', 472, 400, 68))
  const refs = page(2, item('利用 (1.2.1 5) 以及 (3.3.1 0)，见定理7.4.11.1。', 40, 620))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => d.number), ['7.4.11.1', '3', '11.17', '11.20', '1', '1.2.15', '3.3.10'])
  assert.equal(links.has(1), false)
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [
    ['(1.2.1 5)', definitions[5]], ['(3.3.1 0)', definitions[6]], ['定理7.4.11.1', definitions[0]],
  ])
})

test('分开的双字关键词只在栏首多段编号的定义位置生效', () => {
  const p = page(1, item('  推 论 2 . 4 . 4. 2 设 g 为奇函数且连续。', 40, 700),
    item('定 理 8 . 4. 4 ( 闭区间上连续函数) 如果 f 在 [a,b] 上连续', 40, 670), item('句中见推 论 2.4.4.2。', 40, 640),
    item('定  理 3.1 设 …', 40, 610), item('定 理 3 设 …', 40, 580), item('定 理 3.1 设 …', 220, 550),
    item('推 论 2.4.4.2 表明 …', 40, 520), item('由推论2.4.4.2和定理8.4.4可知。', 40, 490))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => [d.kind, d.label, d.number]), [
    ['corollary', '推 论 2 . 4 . 4. 2', '2.4.4.2'], ['theorem', '定 理 8 . 4. 4', '8.4.4'],
  ])
  assert.deepEqual(links.get(1).map(l => l.label), ['推论2.4.4.2', '定理8.4.4'])
})

test('三段以上的结论归入命题，修复编号时保留跨项的引用原文', () => {
  const defs = page(1, item('结论 8 . 2. 4 两列木箱的总数相等。', 40, 680),
    item('结论 8-2-5a 设每只木箱都有盖子。', 40, 650), item('结 论 8 . l. 2 . 6 若箱盖合拢，边角便对齐。', 64, 620))
  const refs = page(2, item('证明 结论 ８ .', 40, 680, 60), item(' ２. ４ 时先数左列。', 100, 680),
    item('由结论 8.2.5a 可知箱盖的数量。', 40, 650), item('另见结论 ８-l-２-６。', 40, 620),
    item('再按引理 8.1.2.6 核对。', 40, 590), item('结论 8.2.4 表明两列可以配对。', 40, 560))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => [d.kind, d.number, d.label]), [
    ['proposition', '8.2.4', '结论 8 . 2. 4'], ['proposition', '8.2.5a', '结论 8-2-5a'],
    ['proposition', '8.1.2.6', '结 论 8 . l. 2 . 6'],
  ])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [
    ['结论 ８ . ２. ４', definitions[0]], ['结论 8.2.5a', definitions[1]], ['结论 ８-l-２-６', definitions[2]],
    ['引理 8.1.2.6', definitions[2]], ['结论 8.2.4', definitions[0]],
  ])
  for (const { label, segments } of links.get(2)) {
    assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join(''), label)
  }
})

test('结论的短号和普通用法不建定义或链接，拆字只在栏首定义位置生效', () => {
  const defs = page(1, item('命题 2 设每行有空格。', 40, 680), item('命题 3.2 设格子等宽。', 40, 650),
    item('命题 3.2.4 设每列等高。', 40, 620))
  const lines = ['整理后得到结论 2：空格均在右侧。', '结论 2 是对表格的说明。', '前面的结论 3.2 节已讨论。',
    '结论：空格应当保留。', '结论 3. 2 倍的宽度足够。', '结论 是从表中读出的。', '结 论 3.2 设两列等宽。',
    '读表时可用结 论 3.2.4。', '结 论 3.2.4 表明列数固定。', '结论 3·2.4 设每格着色。', '由结论', '3.2.4 可算出格数。']
  const refs = page(2, ...lines.map((s, i) => item(s, 40, 680 - i * 18)))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => d.label), ['命题 2', '命题 3.2', '命题 3.2.4'])
  assert.equal(links.size, 0)
})

test('同行大间距后的结论仍是引用，并列的短号不继承结论关键词', () => {
  const defs = page(1, item('命题 4.6.8 设长边涂红。', 40, 680), item('命题 4.6 设短边涂蓝。', 40, 650))
  const refs = page(2, item('由', 40, 680, 6), item('结论 4.6.8 设定颜色。', 68, 680),
    item('对照结论 4.6.8 和 4.6 厘米的刻线。', 40, 650))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => d.label), ['命题 4.6.8', '命题 4.6'])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), Array(2).fill(['结论 4.6.8', definitions[0]]))
})

test('右端多段式号可带孤立方框杂字或句点，标签止于右括号', () => {
  const marks = ['国', '匡', '口', '◄']
  const defs = page(1, ...marks.flatMap((mark, i) => [
    item('e0 十 b人 夕＝ kg', 90, 690 - i * 30), item(`(6. 4. ${10 + i})`, 450, 690 - i * 30, 70), item(mark, 526, 690 - i * 30),
  ]), item('P(l)+Q = R3 (O) (0. 3. 3).', 155, 550, 385),
    item('7:= qJdk,', 100, 520), item('(10-3-11)。', 472, 520, 68),
    item('这个数列的前几项列在 (2.3.4) 里面。', 40, 490, 500), item('若 n=1 则由 (6.4.10) 式立得', 40, 460, 500))
  const { definitions, links } = read([defs])
  assert.deepEqual(definitions.map(d => d.label), ['(6. 4. 10)', '(6. 4. 11)', '(6. 4. 12)', '(6. 4. 13)', '(0. 3. 3)', '(10-3-11)'])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]), [['(6.4.10)', definitions[0]]])
})

test('式号并入带说明的算式时保留定义，排满一行的正文和列举不抢号', () => {
  const p = page(1, item('z2=-w2+k2(t)[sin2t+cos2t(a+tan2t·b2)] [其中t≠0,1], (10-1-23a)', 85, 700, 455),
    item('y=ln(a+s),z=-ln(a-s),(从而当0<s<a时有y>0,z>0) (13-1-7a)', 90, 670, 450),
    item('B:={xER2 l x与中心O的距离都小于给定的半径r，r>0,r∈Q},(1-2-1)', 40, 640, 500),
    item('V=4(r+h)2-(s+;)rh+cosh uv/3+w2t-p2q). (8-3-16)', 80, 610, 460),
    item('Ia+bl 2~ 2(a：十 bb)(z· 1z) ,', 85, 580, 207), item('对所有实数 p， qE R"', 295, 580, 158), item('(7. 4. 12. 2)', 457, 580, 83),
    item('F = 2 卜 m(t)·g(u) ＋ 夕 （ uv － 1 ） ( 2. 4. 8. 9)', 90, 550, 450),
    item('项的和式，可见这个级数是绝对收敛的.但是，式(8-3-16)', 40, 520, 500),
    item('对每个 n 都是有界的．与 (2.4.8.8) 相比只多出一个常数项 (2. 4. 8. 9)', 40, 490, 500),
    item('下面分三步证明：(1) n=1； (2) n>1； (3)', 40, 460, 500), item('由 (2.4.8.9) 可知。', 40, 430))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => d.number), ['10.1.23a', '13.1.7a', '1.2.1', '8.3.16', '7.4.12.2', '2.4.8.9'])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]), [['(8-3-16)', definitions[3]], ['(2.4.8.9)', definitions[5]]])
})

test('同一行的独立图注、连号图注和居中宽图注可以成为目标', () => {
  const p = page(1, item('再加上初始位移量，因此式(7-4-8)左边最后一项+Bb', 255, 700, 1388, 74),
    item('图7-5 P沿圆周运动时的速度', 1716, 700, 799, 74),
    item('图9-17 用Oxyz坐标画出旋转抛物面及其对称轴', 229, 560, 1113, 69), item('图9-18 用极坐标画出心形线的上下两半.若', 1413, 560, 1113, 69),
    item('图11-18 过ab-(q) 图11-19 过P点的切线与法线l 图11-20 2条直线相交所成的角和', 224, 420, 2297, 74),
    item('图11-27 区间[a,b]上的函数(连续)一定能取到最大值和最小值', 577, 280, 1576, 81))
  const refs = page(2, item('另见图7-5、图9-17、图9-18、图11-18、图11-19、图11-20和图11-27。', 40, 650))
  const { definitions, links } = read([p, refs])
  assert.deepEqual(definitions.map(d => d.number), ['7.5', '9.17', '9.18', '11.18', '11.19', '11.20', '11.27'])
  assert.equal(links.has(1), false)
  assert.deepEqual(links.get(2).map(l => l.target), definitions)
})

test('句中提图、细间距的字体切换和图注里提及别图仍是引用', () => {
  const nums = ['6-6', '6-5', '3-2', '4-5']
  const defs = page(1, ...nums.map((n, i) => item('图 ' + n + ' 单位圆', 40, 650 - i * 30)))
  const refs = page(2, item("取哪条边作底边都可以.比如，若取边a'为底边，所得三角形的高就如图 6-6,", 40, 650),
    item('把图6-5中的曲线向右平移两个单位.', 40, 620), item('由', 40, 590, 10), item('图 3-2', 53, 590, 30), item(' 可见 …', 84, 590),
    item('图 4-1 与图 4-5 的对比', 40, 560), item('图 4-2 抛物线及切线 图 4-5 左端放大', 40, 530))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => [d.number, d.page]), [['6.6', 1], ['6.5', 1], ['3.2', 1], ['4.5', 1], ['4.2', 2]])
  assert.deepEqual(links.get(2).map(l => l.target), [...definitions.slice(0, 4), definitions[3]])
})

test('单一字体的句首引用由谓语搭配辨认，定义中的可微、常数、确定照收', () => {
  const p = page(1, item('定理 7.6 . 6 函数 g (t)= t ln t 在正半轴上是凸的。', 40, 700),
    item('定理 4.3.17 设 r 为正有理数。', 40, 670), item('例 5 设 k 是奇数。', 40, 640), item('定理 4.3.21 设 b 为负数。', 40, 610),
    item('定理 7. 6. 6 常常以反证法来证明，先假设结论不成立再看 (7 . 6. 7) 会导出什么矛盾．', 40, 580),
    item('定理 4. 3. 17 可以从前面的结论直接推出，只要令 x=0 …', 40, 550),
    item('例 5 展现了换元积分法的用法，计算时 …', 40, 520), item('定理 4. 3. 21 确保存在唯一的交点，且它落在 …', 40, 490),
    item('定理 2.1 可微曲线都可求长', 40, 460), item('定理 3 常数列一定是收敛的', 40, 430), item('例 2 确定下列各数列的极限', 40, 400))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => d.number), ['7.6.6', '4.3.17', '5', '4.3.21', '2.1', '3', '2'])
  assert.deepEqual(links.get(1).map(l => l.target), definitions.slice(0, 4))
})

test('简单编号的误拼英文题头限于栏首全大写词，编号后须接句首大写词', () => {
  const p = page(1, item('THEOEEM 19 A bounded monotone sequence of real numbers is conver-', 40, 700),
    item('THEOKEM 7. If m, n, k are three odd integers then', 40, 670), item('THEOREM 8. Every line is closed.', 40, 640),
    item('Examine 3 The remaining terms …', 40, 610), item('OOEOLLAEY 1. Every bounded set has', 40, 580),
    item('THEOKEM 9. suppose that n', 40, 550), item('THEOKEM 10. Let n be odd', 220, 520),
    item('See THEOKEM 11. Let n be even', 40, 490), item('By Theorem 19 and Theorem 7, we are done.', 40, 460))
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => [d.kind, d.number, d.label]), [
    ['theorem', '19', 'THEOEEM 19'], ['theorem', '7', 'THEOKEM 7'], ['theorem', '8', 'THEOREM 8'],
  ])
  assert.deepEqual(links.get(1).map(l => l.target), definitions.slice(0, 2))
})

test('合并式号与清晰式号重号时保留清晰目标，落选处没有提示词就不连', () => {
  const merged = page(1, item('y=g(t)，这里 t 取自区间 (0,2), (4.2.8)', 80, 660, 460),
    item('由 (4.2.8) 即得所需的估计。', 40, 620, 500))
  const clear = page(2, item('f = g', 80, 660), item('(4.2.8)', 490, 660, 50))
  assert.deepEqual(read([merged]).definitions.map(d => d.number), ['4.2.8'])
  const { definitions, links } = read([clear, merged])
  assert.deepEqual(definitions.map(d => [d.number, d.page]), [['4.2.8', 2]])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.target]), [[1, definitions[0]]])
})

test('栏首书眉和栏末页脚上的独立页码，包括破损页码，不能起号、续号或为首题作证', () => {
  const intro = page(1, item('Exercises', 40, 640), item('1. Count the tiles.', 40, 610), item('2. Colour one tile.', 40, 580))
  const top = [item('6.7. Ribbon patterns', 40, 760), item('] 8', 530, 760)]
  const bottom = [item('6.10. Woven borders', 40, 48), item('86', 530, 48)]
  const body = page(2, ...top, item('6.8. Prove that each row has a blue tile.', 40, 630),
    item('6.9. Show that two tiles share an edge.', 40, 600), ...bottom)
  const refs = page(3, item('87', 40, 760), item('Ribbon patterns', 360, 760),
    item('Compare Exercises 6.7, 6.8, 6.9 and 6.10.', 40, 640))
  const { definitions, links } = read([refs, body, intro])
  assert.deepEqual(definitions.map(d => d.label), ['6.8', '6.9'])
  assert.deepEqual(links.get(3).map(l => l.target), definitions)
  assert.deepEqual(read([intro, page(2, item('6.9. Striped panels', 40, 630), ...bottom)]).definitions, [])
  assert.deepEqual(read([page(1, item('Exercises', 40, 650), item('6.6. Paper braids', 40, 620)),
    page(2, item('6.7. Ribbon patterns ] 8', 40, 760)), page(3, ...top)]).definitions, [])
})

test('首题和后继各可跨一页，确认后仍可隔页续号；正文里的行末数字不拦题头', () => {
  const { definitions } = read([page(1, item('Exercises', 40, 150)),
    page(2, item('2.17. Prove that the number of seats is', 40, 540), item('24', 530, 540)),
    page(3, item('2.20. Show that the rows can be paired.', 40, 625)),
    page(6, item('2.21. Count the seats along the aisle.', 40, 610))])
  assert.deepEqual(definitions.map(d => [d.label, d.page]), [['2.17', 2], ['2.20', 3], ['2.21', 6]])
})

test('孤立的小节标题不能起号，后继须在时限内、同章同节且位于栏首', () => {
  const intro = page(1, item('Exercises', 40, 650)), title = item('8.4. Folded paper grids', 40, 620)
  const first = page(2, title), next = item('8.5. List the creases.', 40, 580)
  for (const pages of [
    [first], [page(3, title, next)], [first, page(4, next)],
    [first, page(3, item('9.5. Number the corners.', 40, 600), item('8.8. Mark the centre.', 40, 580))],
    [first, page(3, item('Compare the two grids.', 40, 610), item('8.5. List the corners.', 160, 580))],
    [first, page(3, item('Chapter 9', 40, 610), next)], [first, page(3, item('Exercises', 40, 610), next)],
  ]) assert.deepEqual(read([intro, ...pages]).definitions, [])
})

test('连号的小节标题不能起号，也不能为前面的孤题作证', () => {
  const intro = page(1, item('Exercises', 40, 640), item('7.1. Find the missing tile.', 40, 610))
  const titles = page(2, item('7.2. Showing the corners', 40, 650), item('7.3. Paper models. Overview', 40, 590),
    item('7.4. 折纸的边角（方形）', 40, 530), item('Each sheet has the same size.', 40, 500, 500),
    item('We mark both sides of the paper.', 40, 470, 500))
  assert.deepEqual(read([titles, intro]).definitions, [])
})

test('已起号的连号里标题样的短行照旧收下，题目起手词、分款和句读不受影响', () => {
  const p = page(1, item('Exercises', 40, 680), item('5.1. Prove that the last two paths meet at the', 40, 655, 500),
    item('same gate before noon.', 40, 635), item('5.2. SHOW that', 40, 610), item('a + b = s', 245, 590),
    item('5.3. Compute the fare.', 40, 565), item('5.4. (i) If both gates close', 40, 540),
    item('5.5. Paths beside the canal', 40, 515, 425), item('5.6. Two paths meet beside the', 40, 490, 426),
    item('west gate in the evening.', 40, 470, 500), item('5.7. 求两地间的路程', 40, 445),
    item('5.8. Both gates are open?', 40, 420), item('5.9. walk along the canal', 40, 395))
  assert.deepEqual(read([p]).definitions.map(d => d.number), ['5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9'])
})

test('行首编号或分款之后多出的右括号属于引用，成对的标题括号和分款仍属定义', () => {
  const defs = page(1, item('Exercise 4.6. Count the parcels.', 40, 680), item('Exercise 6.8. Sort the tickets.', 40, 650),
    item('Lemma 5.7B. Each parcel has a stamp.', 40, 620), item('Theorem 2.4 (Ticket colours). Each roll is blue.', 40, 590),
    item('Lemma 8.2. (a) Suppose the shelf is empty.', 40, 560), item('Definition 3.5 (continued).', 40, 530),
    item('定理 3.9（余量）设箱内有两枚筹码。', 40, 500))
  const refs = page(2, item('The second count agrees [compare', 40, 680), item('Exercise', 40, 660), item(' 4.6.]', 88, 660),
    item('The ticket colours agree (compare', 40, 630), item('Exercise 6.8.)', 40, 610),
    item('The same stamp appears twice (compare', 40, 580), item('Lemma ５.７B(c)). Count the blue marks.', 40, 560),
    item('Lemma 5.7B(ii)]', 40, 530))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => [d.label, d.page]), ['Exercise 4.6', 'Exercise 6.8', 'Lemma 5.7B',
    'Theorem 2.4', 'Lemma 8.2', 'Definition 3.5', '定理 3.9'].map(label => [label, 1]))
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [
    ['Exercise 4.6', definitions[0]], ['Exercise 6.8', definitions[1]], ['Lemma ５.７B', definitions[2]], ['Lemma 5.7B', definitions[2]],
  ])
  for (const { label, segments } of links.get(2)) {
    assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join(''), label)
  }
})

test('上一行以整词 cf、to、via 收尾时接成引用，普通句号、into 和 onto 后仍可起定义', () => {
  const def = page(1, item('Theorem 6.3. Each bin holds a pair.', 40, 650), item('Exercise 8. Label the bins.', 40, 620))
  const ref = page(2, item('For the number of bins turn to', 40, 680), item('Theorem 6.3. A second count agrees.', 40, 660),
    item('We get the same count via', 40, 630), item('Theorem 6.3. Both lists agree.', 40, 610),
    item('There is another count, cf.', 40, 580), item('Exercise 8. (Mark both ends.)', 40, 560),
    item('The marks occur in pairs (cf', 40, 530), item('Exercise 8.', 40, 510),
    item('The bins have matching lids [Cf.', 40, 480), item('Exercise 8.', 40, 460))
  const fresh = page(3, item('The labels are dry.', 40, 680), item('Theorem 6.4. Let each bin be red.', 40, 660),
    item('The next entry ends with into', 40, 630), item('Theorem 6.5. Let each lid be blue.', 40, 610),
    item('The last entry ends with onto', 40, 580), item('Theorem 6.6. Let each tag be green.', 40, 560),
    item('The route is marked via', 40, 520, 250), item('图 2-1 箱盖上的标记', 302, 520, 238))
  const { definitions, links } = read([def, ref, fresh])
  assert.deepEqual(definitions.map(d => [d.number, d.page]), [['6.3', 1], ['8', 1], ['6.4', 3], ['6.5', 3], ['6.6', 3], ['2.1', 3]])
  assert.deepEqual(links.get(2).map(l => l.target), [definitions[0], definitions[0], definitions[1], definitions[1], definitions[1]])
})

test('附录题头和图注按大写章号匹配，撇号和跨文本项的原文各自保留', () => {
  const defs = page(1, item('定理H-2-7 设每排有六盏灯。', 40, 680), item('定理 H-2-7′', 40, 650),
    item('(a) 第一排从左边点亮。', 40, 630), item('命题D-1 设盒内有两组卡片。', 40, 600),
    item('图C-3 窗格的排列', 40, 570), item('Theorem A.3. Each rack holds four trays.', 40, 540),
    item('Lemma B.2.1. Both trays have handles.', 40, 510))
  const refs = page(2, item('𝑋（试与定理Ｈ', 40, 680, 65), item('·２ － ７比较），再见定理H-2-7\'。', 105, 680),
    item('由命题D-1可核对总数，位置见图C-3。', 40, 650), item('Apply Theorem A.3 and Lemma B.2.1 to the spare rack.', 40, 620))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => [d.kind, d.number, d.label]), [
    ['theorem', 'H.2.7', '定理H-2-7'], ['theorem', "H.2.7'", '定理 H-2-7′'], ['proposition', 'D.1', '命题D-1'],
    ['figure', 'C.3', '图C-3'], ['theorem', 'A.3', 'Theorem A.3'], ['lemma', 'B.2.1', 'Lemma B.2.1'],
  ])
  assert.deepEqual(links.get(2).map(l => l.target), definitions)
  assert.equal(links.get(2)[0].label, '定理Ｈ·２ － ７')
  for (const { segments, label } of links.get(2)) {
    assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join(''), label)
  }
})

test('右端附录式号按提示词或并列链接，数字段的形近字可修复', () => {
  const defs = page(1, item('s = n + 4', 85, 680), item('(C-2-3)', 485, 680, 55),
    item('t = n + 5', 85, 650), item('(C-2-4c)', 480, 650, 60), item('u = s + t', 85, 620), item('(A.1)', 500, 620, 40),
    item('v = 2u', 85, 590), item('(Q-7-l2)', 480, 590, 60), item('Lemma B.2. All rows have equal length.', 40, 560))
  const refs = page(2, item('把式（Ｃ·２ - ３）、(C-2-4c) 相加，再用 (Q.7.12) 换算。', 40, 680),
    item('The row count follows by Lemma B.2 and (A.1).', 40, 650), item('也可由方程(C-2-3)算出总数。', 40, 620),
    item('由热传导方程(C-2-3)得出温差。', 40, 590), item('若向量 P(A-1)B 非零，取它的第一项。', 40, 560),
    item('两处温差分别记在 (C-2-3) 和 (C-2-4c)。', 40, 530), item('Near Lemma B.2, (A-1)B denotes a product.', 40, 500))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => [d.kind, d.number]), [
    ['equation', 'C.2.3'], ['equation', 'C.2.4c'], ['equation', 'A.1'], ['equation', 'Q.7.12'], ['lemma', 'B.2'],
  ])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [
    ['（Ｃ·２ - ３）', definitions[0]], ['(C-2-4c)', definitions[1]], ['(Q.7.12)', definitions[3]],
    ['Lemma B.2', definitions[4]], ['(A.1)', definitions[2]], ['(C-2-3)', definitions[0]],
    ['(C-2-3)', definitions[0]], ['(C-2-4c)', definitions[1]], ['Lemma B.2', definitions[4]],
  ])
})

test('裸编号、作者缩写、小写及多字母前缀不作附录编号，罗马章号沿用原读法', () => {
  const defs = page(1, item('Theorem VI.8. Each bead has a mark.', 40, 680), item('Theorem 4.3. Both strings are taut.', 40, 650),
    item('q = r + s', 80, 620), item('(J.3)', 500, 620, 40), item('图 T-3 带刻度的尺子', 40, 590))
  const lines = ['定理 A 设刻度等距。', 'Lemma Q.', 'Corollary C of Theorem 4.3 gives the length.', '图 K', '表 B 列出刻度。',
    '定理 g-2 设端点固定。', '定理 CO-2 设标记为蓝色。', 'Lemma X-4. Both ends are smooth.', 'Lemma V·2. Each end is flat.',
    '尺子上印着 T-3 和 CO-2。', 'F-5 对称性决定折痕的方向。', 'M-4 类零件单独装盒。', '装配图在第 A-3 页（见 p. A-3）。', '署名 (J. 3) 旁有日期。',
    '落款 (J. 3)，4 张样稿共用。', '编号 (B10) 及 (A) 另存。', '记号 H-2-7 也刻在背面。', 'By Theorem VI. 8 the marks agree.']
  const { definitions, links } = read([defs, page(2, ...lines.map((s, i) => item(s, 40, 690 - 30 * i)))])
  assert.deepEqual(definitions.map(d => d.number), ['VI.8', '4.3', 'J.3', 'T.3'])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [['Theorem 4.3', definitions[1]], ['Theorem VI. 8', definitions[0]]])
})

test('右端式号开头的 O 修复为零，数字和字母写法都链接到原式', () => {
  const def = page(1, item('m = 3n + 2', 95, 650), item('(O. 3. 1. 1)', 475, 650))
  const refs = page(2, item('由 (0.', 40, 650, 30), item(' 3. 1. 1) 算出余量。', 70, 650),
    item('代入 (o. 3. 1. 1) 可求出格数。', 40, 620), item('再用 (O.3.1.1) 核对总数。', 40, 590))
  const { definitions, links } = read([def, refs])
  assert.deepEqual(definitions.map(d => [d.kind, d.number, d.label]), [['equation', '0.3.1.1', '(O. 3. 1. 1)']])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), ['(0. 3. 1. 1)', '(o. 3. 1. 1)', '(O.3.1.1)'].map(s => [s, definitions[0]]))
  for (const { segments, label } of links.get(2)) {
    assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join(''), label)
  }
})

test('附录编号的首个分隔符两侧须紧贴，后续分隔符仍可带空格', () => {
  const defs = page(1, item('Lemma A. 8 = 2 × 4 counts the tiles.', 40, 680), item('Lemma A .8 = 4 + 4.', 40, 650),
    item('定理 G-4-5 设方格边长相等。', 40, 620), item('Theorem A.3. Each tile has four corners.', 40, 590),
    item('p = 4s', 95, 560), item('(A.1)', 500, 560))
  const refs = page(2, item('见定理 G - 4-5，再由定理 G-4- 5 得出周长。', 40, 650),
    item('Apply Theorem A.3 to the last tile.', 40, 620), item('比较 (A. 1) 后代入 (A.1) 核对。', 40, 590))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => [d.label, d.number]), [['定理 G-4-5', 'G.4.5'], ['Theorem A.3', 'A.3'], ['(A.1)', 'A.1']])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [['定理 G-4- 5', definitions[0]], ['Theorem A.3', definitions[1]], ['(A.1)', definitions[2]]])
})

test('同页连号中，公式前的标题样短行仍是可引用的题头', () => {
  const p = page(1, item('Exercises', 40, 680), item('11.9. Show that two trays hold the same number of beads.', 40, 650, 480),
    item('11.10. The total weight is given by', 40, 620), item('w = 3r + b.', 247, 595),
    item('11.11. Find the weight when each tray holds six blue beads.', 40, 565, 480))
  const refs = page(2, item('Compare Exercise １１.', 40, 640, 120), item('１０ with your estimate.', 160, 640))
  const { definitions, links } = read([p, refs])
  assert.deepEqual(definitions.map(d => d.label), ['11.9', '11.10', '11.11'])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [['Exercise １１.１０', definitions[1]]])
  const [{ label, segments }] = links.get(2)
  assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join(''), label)
})

test('习题小节里的三个标题样短行不能互相佐证起号', () => {
  const p = page(1, item('Each card carries a letter on the front.', 40, 720, 480),
    item('The back of each card has a coloured dot.', 40, 695, 480), item('Exercises', 40, 670),
    item('2.1. Paper cards', 40, 640), item('2.2. Letters and colours', 40, 610), item('2.3. Sorting trays', 40, 580))
  assert.deepEqual(read([p]).definitions, [])
  assert.deepEqual(read([p, page(2, item('2.4. List the red cards.', 40, 650))]).definitions, [])
})

test('已起号的习题不能接到隔页另一章的小节标题', () => {
  const p = page(1, item('Exercises', 40, 660), item('2.17. Prove that every shelf has a spare slot.', 40, 630),
    item('2.18. Show that the last box fits.', 40, 600))
  const titles = page(3, item('3.1. Wooden shelves', 40, 650), item('3.19. Taller boxes', 40, 620),
    item('Each shelf now holds two boxes.', 40, 590, 480), item('All boxes have the same height.', 40, 560, 480))
  assert.deepEqual(read([p, titles]).definitions.map(d => d.number), ['2.17', '2.18'])
})

const series = (prefix, count, first = 1) => Array.from({ length: count }, (_, i) => prefix + (first + i))
const equationPage = (n, numbers) => page(n, ...numbers.flatMap((s, i) => [
  item('r = u + v', 85, 680 - i * 11), item('(' + s + ')', 460, 680 - i * 11, 80),
]))

test('两段弱引用须有二十条同段式号，前后十五页的同章旁证含边界', () => {
  const defs = equationPage(1, series('8.', 19)), ref = n => page(n, item('The tally matches (8.4) exactly.', 40, 650))
  assert.equal(read([defs, ref(2), equationPage(3, ['8.2.1'])]).links.size, 0)
  const { links } = read([ref(51), ref(50), ref(20), defs, equationPage(35, ['8.20']), equationPage(51, ['9.1'])])
  assert.deepEqual([...links].map(([p, [l]]) => [p, l.label, l.target.page]), [[20, '(8.4)', 1], [50, '(8.4)', 1]])
})

test('两段弱引用排除紧贴、括号内空格、算式和卷期，保留原有提示词', () => {
  for (const sep of ['.', '-']) {
    const tag = '(6' + sep + '8)', spaced = '(6 ' + sep + ' 8)', defs = equationPage(1, series('6' + sep, 20))
    const lines = ['The pattern matches ' + tag, '余量， ' + tag + ' 仍相符。', 'by' + tag + ' we finish.',
      'u' + tag + 'v', 'The ratio is 7' + spaced + ' = 9.', 't /' + spaced + ' = s.', 'Gazette 42' + tag + ': 57–60',
      'q = ' + tag + ' units', 'x) ' + tag + ' units', 'count 7 ' + tag + ' units', 'count ' + tag + '=r',
      'count ' + tag + '2', 'count ' + tag + 'v', 'count ' + tag + '(x)', '  ' + tag + ' labels remain.',
      'count ' + spaced + ' tiles', 'count ' + tag.replace(')', ' )') + ' tiles', 'count (6,8) tiles',
      'count (6 8) tiles', 'count (6' + sep + 'I) tiles', 'count (6' + sep + '8, 4) tiles']
    const { links } = read([defs, page(2, ...lines.map((s, i) => item(s, 40, 660 - 16 * i)))])
    assert.deepEqual(links.get(2).map(l => [l.segments[0].item, l.target.number]), [[0, '6.8'], [1, '6.8'], [2, '6.8']])
  }
})

test('多段弱引用按段数辨认多数分隔符，保留跨项的形近字、字母后缀和撇号', () => {
  const numbers = ["2.0.11a'", '2.0.2', '2.0.3', '2-0-4', '2.0.5']
  const refs = page(80, item('𝑡的余量 （２ .', 40, 670, 85), item(' Ｏ . l l a′） 稍有变化。', 125, 670),
    item('The tray holds (2.0.3).', 40, 640), item('The lid holds (2-0-4).', 40, 610),
    item('Mixed (2.0-2) and mixed again (2·0.2) stay open.', 40, 580),
    item('Marks u(2.0.2) or marks (2.0.3)v remain.', 40, 550), item('  (2.0.2) stays open.', 40, 520),
    item('The count (2.0.9) varies.', 40, 490))
  assert.equal(read([equationPage(1, [...numbers.slice(0, 4), '2.0.5.1']), refs]).links.size, 0)
  const { definitions, links } = read([refs, equationPage(1, numbers)])
  assert.deepEqual(links.get(80).map(l => [l.label, l.target]), [['（２ . Ｏ . l l a′）', definitions[0]], ['(2.0.3)', definitions[2]]])
  for (const { segments, label } of links.get(80)) {
    assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join('').replace(/\s/g, ''), label.replace(/\s/g, ''))
  }
  const split = equationPage(1, [...numbers, '2-0-6', '2-0-7', '2-0-8'])
  assert.equal(read([split, refs]).links.size, 0)
})

test('非公式弱目标须三段以上、双方各满三十条、撞号不超过较少一方的百分之二', () => {
  const check = (eq, non) => {
    const prefix = '4.7.', defs = equationPage(1, series(prefix, eq))
    const entries = page(2, ...non.map((n, i) => item('Lemma ' + prefix + n + '. Each tray holds a tile.', 40, 680 - i * 11)))
    const refs = page(3, item('The tally matches (4.7.60) exactly.', 40, 640), item('The rearrangement preserves (4.7.1).', 40, 610))
    return read([refs, entries, defs]).links.get(3).map(l => l.target.kind)
  }
  const non = count => series('', count, 60)
  assert.deepEqual(check(30, non(30)), ['lemma', 'equation'])
  assert.deepEqual(check(29, non(30)), ['equation'])
  assert.deepEqual(check(30, non(29)), ['equation'])
  assert.deepEqual(check(50, [...non(49), 1]), ['lemma', 'equation'])
  assert.deepEqual(check(49, [...non(49), 1]), ['equation'])
  assert.deepEqual(check(50, [...non(48), 1, 2]), ['equation'])
  assert.deepEqual(read([equationPage(1, series('4.', 30)),
    page(2, ...non(30).map((n, i) => item('Lemma 4.' + n + '. Each pin is brass.', 40, 680 - i * 11))),
    page(3, item('The rim matches (4.60) exactly.', 40, 630))]).links.size, 0)
})

test('弱引用遇到同号多个公式或多个非公式均不连，有唯一公式时优先', () => {
  const eqs = equationPage(1, [...series('3-6-', 50), "3-8-2'", "3-8-2'"])
  const defs = page(2, ...series('3.9.', 50).map((n, i) => item('Lemma ' + n + '. Both edges are smooth.', 40, 680 - i * 11)),
    item('Example 3.9.1. The tiles form a ring.', 40, 115), item("Lemma 3.8.2'. Each edge is marked.", 40, 100))
  const refs = page(3, item("The grid preserves (3-8-2') exactly.", 40, 650), item('The radius satisfies (3-9-1).', 40, 620),
    item('The tally matches (3-9-2) again.', 40, 590), item('The rim satisfies (3-6-1).', 40, 560),
    item('The rim satisfies (3.6.1).', 40, 530))
  const { links } = read([eqs, defs, refs])
  assert.deepEqual(links.get(3).map(l => [l.label, l.target.kind]), [['(3-9-2)', 'lemma'], ['(3-6-1)', 'equation']])
})

test('页边新增的弱候选不能遮掉另一页原有的右端式号', () => {
  const defs = equationPage(1, series('5.6.', 4)), label = '(5.6.5)'
  const printed = page(2, item('Tile count', 40, 736), item(label, 480, 736, 60))
  const header = page(3, item('Tile count ' + label, 40, 736))
  const refs = page(4, item('The tally matches ' + label + ' exactly.', 40, 640))
  const { definitions, links } = read([defs, printed, header, refs])
  assert.equal(definitions.length, 5)
  assert.deepEqual([...links].map(([p, [l]]) => [p, l.target.page]), [[4, 2]])
})

test('章节点号后的 P 题取最早的栏首为定义，书末提示和三种引用都保留原文', () => {
  const defs = page(3, item('纸片的颜色有如下约定。', 40, 680),
    item('9.6.P2 量出纸片的边长。', 40, 650), item('9.6.P9 把纸片分成两组。', 40, 620),
    item('9. 6. Pll 证明每种颜色都出现两次。', 40, 590), item('9.6.PI4 给纸片的角标号。', 40, 560),
    item('９ . ６. Ｐl6 设纸片沿对角线对折。', 64, 530), item('9.6.P17 描出最短的折痕。', 40, 500),
    item('9.6.P 2O (a) 数出折痕的交点。', 40, 470), item('8.3.P1 剪出一个圆。', 40, 440))
  const refs = page(1, item('𝑋的折法（ ９ .', 40, 680, 72), item('６. Ｐ １６ ）写在背面。', 115, 680),
    item('问题 9.6.P20 与问题9 . 6 . P ll 都用方纸。', 40, 650),
    item('剪法见 9. 6.P14，折法见 (9.6.Pl6)。', 40, 620), item('问题 9.6.P99 留待下次讨论。', 40, 590))
  const hints = page(7, item('9.6.P16 (b) 先把相对的角涂黑。', 40, 650, 220, 12, 'Bold'),
    item('9.6.P 20 从最长的折痕开始计数。', 40, 620))
  const { definitions, links } = read([hints, defs, refs])
  assert.deepEqual(definitions.map(d => [d.kind, d.number, d.label, d.page]), [
    ['exercise', '9.6.P2', '9.6.P2', 3], ['exercise', '9.6.P9', '9.6.P9', 3],
    ['exercise', '9.6.P11', '9. 6. Pll', 3], ['exercise', '9.6.P14', '9.6.PI4', 3],
    ['exercise', '9.6.P16', '９ . ６. Ｐl6', 3], ['exercise', '9.6.P17', '9.6.P17', 3],
    ['exercise', '9.6.P20', '9.6.P 2O', 3], ['exercise', '8.3.P1', '8.3.P1', 3],
  ])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]), [
    ['（ ９ . ６. Ｐ １６ ）', definitions[4]], ['问题 9.6.P20', definitions[6]], ['问题9 . 6 . P ll', definitions[2]],
    ['9. 6.P14', definitions[3]], ['(9.6.Pl6)', definitions[4]],
  ])
  assert.deepEqual(links.get(7).map(l => [l.label, l.target]), [['9.6.P16', definitions[4]], ['9.6.P 20', definitions[6]]])
  for (const p of [refs, hints]) for (const { label, segments } of links.get(p.page)) {
    assert.equal(segments.map(s => p.items[s.item].str.slice(s.start, s.end)).join('').replace(/\s/g, ''), label.replace(/\s/g, ''))
  }
})

test('P 题不截取残号、型号或多余分段，栏中裸号与普通问题不连', () => {
  const defs = page(1, item('7.3.P1 标出较长的一支。', 40, 650), item('7.3.P6 数一数盒里的粉笔。', 40, 620),
    item('习题 7.3 记录盒子的宽度。', 40, 590), item('习题 6 记录盒子的颜色。', 40, 560))
  const lines = ['P6 粉笔的长度', '7.P6 粉笔的颜色', '第 7.3 节 P6 页列出了种类。', '另取 (7.3.p6) 作记号。',
    '问题 6 已经答完。', '问题 7.3 节里谈过。', 'A.3.P6 粉笔架', '7.3.PX 是盒底的型号。', '7.3.PO 剩半盒。',
    '7.3.PlO 两端有刻线。', '7.3.P6a 属于同一批。', '7.3.P6.2 另装一盒。', '粉笔盒上刻有 7.3.P6。',
    '见 9.7.3.P6、问题 A.7.3.P6、问题 7.3.P6X 或见 7.3.P6 . 4。', '外盒印有 (7.3.P6 色) 和 (7.3.PlO)。']
  const refs = page(2, ...lines.map((s, i) => item(s, 40, 680 - 20 * i)),
    item('7.3.P6 短支另放。', 65, 360), item('提示见', 40, 335, 36), item('7.3.P6', 110, 335))
  const { definitions, links } = read([defs, refs])
  assert.deepEqual(definitions.map(d => d.label), ['7.3.P1', '7.3.P6', '习题 7.3', '习题 6'])
  assert.equal(links.size, 0)
})

test('P 题头不被上一行的关键词吞掉，也不给普通题号的连号与弱引用凑数', () => {
  const p = page(2, item('下文沿用原来的定义', 40, 680), item('4.8.P3 给空桶编号。', 40, 662),
    item('习题', 40, 630), item('4.9. P3 量出桶底的周长。', 40, 610), item('4.10. 写下周长。', 40, 590))
  const others = page(3, ...series('6.8.', 29).map((n, i) => item('Lemma ' + n + '. Each bucket has a lid.', 40, 680 - 12 * i)))
  const refs = page(4, item('The count matches (6.8.1) exactly.', 40, 650), item('问题 4.8.P3 要用空桶。', 40, 620))
  const { definitions, links } = read([p, others, equationPage(1, series('5.2.', 30)), refs])
  assert.deepEqual(definitions.filter(d => d.page === 2).map(d => d.number), ['4.8.P3', '4.9.P3'])
  assert.deepEqual(links.get(4).map(l => l.target.number), ['4.8.P3'])
})

test('连号辨认题头的形近字和拆开的两位数，定义保留选中读法的原文', () => {
  const first = ['P1', 'P4', 'PS', 'P7', 'PB', 'pg', 'PlO']
  const a = page(1, ...first.map((s, i) => item('3.1.' + s + ' 将木珠排成一行。', 40, 680 - 22 * i)))
  const b = page(2, item('３．１．Ｐl', 40, 680, 48), item('１ 将左端木珠涂白。', 94, 680),
    item('3.1.P1 2把木珠移到右端。', 40, 655), item('3.1.P16 留出两个空位。', 40, 630),
    item('3.1.PlB 交换相邻的木珠。', 40, 605), item('3.1.P1 9（甲）数出蓝珠。', 40, 580),
    item('3.2.P3 分别摆出两排木珠。', 40, 555), item('3.2.P7 两排各取一颗。', 40, 530),
    item('3.2.PS 比较余下的颗数。', 40, 505), item('3.2.P l O 留出中间的位置。', 40, 480))
  const { definitions, links } = read([b, a])
  assert.deepEqual(definitions.map(d => d.number), [
    ...[1, 4, 5, 7, 8, 9, 10, 11, 12, 16, 18, 19].map(n => '3.1.P' + n),
    ...[3, 7, 8, 10].map(n => '3.2.P' + n),
  ])
  assert.deepEqual(definitions.map(d => d.label), [...first.map(s => '3.1.' + s), '３．１．Ｐl １', '3.1.P1 2',
    '3.1.P16', '3.1.PlB', '3.1.P1 9', '3.2.P3', '3.2.P7', '3.2.PS', '3.2.P l O'])
  assert.equal(links.size, 0)
})

test('括号题号可夹单个空格和一个分款字母，链接完整切回原项', () => {
  const nums = [1, 5, 8, 9, 10, 11, 12, 21, 54, 102]
  const defs = page(1, ...nums.map((n, i) => item('9.4.P' + n + ' 依次给棋格着色。', 40, 680 - 20 * i)))
  const refs = page(2, item('𝑋栏记着（９．４．Ｐ１', 40, 680, 88), item('２），旁边是 (9.4.PlO) 和 (9.4.P5b)。', 134, 680),
    item('顺次核对 (9.4.Pll)、(9.4.Pl)、(9.4.PI O) 与 (9.4.P2lf)。', 40, 650),
    item('另有 (9.4.P54b) 和 (9.4.P1 O 2 k) 两种铺法。', 40, 620),
    item('红格的位置见 9.4.P1 2 个蓝格另记。', 40, 590))
  const { links } = read([refs, defs])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target.number]), [
    ['（９．４．Ｐ１ ２）', 12], ['(9.4.PlO)', 10], ['(9.4.P5b)', 5], ['(9.4.Pll)', 11], ['(9.4.Pl)', 1],
    ['(9.4.PI O)', 10], ['(9.4.P2lf)', 21], ['(9.4.P54b)', 54], ['(9.4.P1 O 2 k)', 102], ['9.4.P1', 1],
  ].map(([s, n]) => [s, '9.4.P' + n]))
  for (const { segments, label } of links.get(2)) {
    assert.equal(segments.map(s => refs.items[s.item].str.slice(s.start, s.end)).join('').replace(/\s/g, ''), label.replace(/\s/g, ''))
  }
  const invalid = ['(9.4.PB)', '(9.4.PS)', '(9.4.pg)', '(9.4.P1  2)', '(9.4.P5ab)', '(9.4.P5m)',
    '(9.4.P1020)', '(9.4.P5 ~ P8)', '见 9.4.PB', '见 9.4.PlO', '见 9.4.P5b']
  assert.equal(read([defs, page(2, item(invalid.join('、'), 40, 650))]).links.size, 0)
})

test('节首和可疑跳号须过门槛，拆开的题号不抢短号或退回短号引用', () => {
  const rows = ['6.3.P28 整理空盘。', '6.3.Pl 1 标出盘底。', '6.3.P1 写下盘数。', '6.3.P2 按颜色分组。',
    '6.3.PB 把深盘放在左边。', '6.3.P8 数出白盘。', '6.3.P10 记录各盘的直径。', '6.3.P1 23 只盘子分两摞。',
    '6.3.Pl 1 交换两个盘子。', '6.4.P2 3 只浅盘叠放。', '6.3.Pl 1 盘底朝上放置。', '6.3.PS 各取一个盘子。']
  const { definitions, links } = read([page(1, ...rows.map((s, i) => item(s, 40, 680 - 20 * i)))])
  assert.deepEqual(definitions.map(d => d.label), ['6.3.P1', '6.3.P2', '6.3.P8', '6.3.P10', '6.3.Pl 1', '6.4.P2'])
  assert.equal(links.size, 0)
})

test('书末同号题头只回指别节的原题，折行提示不能抢在原题前建定义', () => {
  const a = page(1, item('边框的宽度见问题', 40, 680), item('8.4.P2 以及后面的说明。', 40, 660),
    item('问题', 40, 630), item('8.4.P2 给长边描线。', 40, 610), item('8.4.P4 量出短边。', 40, 580),
    item('8.4.P2 这次换一把尺。', 40, 550), item('8.5.P1 剪下边角。', 40, 520))
  const hints = page(8, item('８．４．Ｐ', 40, 680, 48), item('２ 先对齐两端。', 92, 680),
    item('8.4.P3 从左边量起。', 40, 650), item('8.4.P4 尺子贴紧纸边。', 40, 620),
    item('这个尺寸也可参照', 40, 590), item('8.4.P6 的画法。', 40, 570))
  const b = page(4, item('8.4.P6 把纸边折出直角。', 40, 650))
  const { definitions, links } = read([b, hints, a])
  assert.deepEqual(definitions.map(d => [d.number, d.page, d.y]), [
    ['8.4.P2', 1, 622], ['8.4.P4', 1, 592], ['8.5.P1', 1, 532], ['8.4.P6', 4, 662],
  ])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]), [['8.4.P2', definitions[0]]])
  assert.deepEqual(links.get(8).map(l => [l.label, l.target]), [
    ['８．４．Ｐ ２', definitions[0]], ['8.4.P4', definitions[1]], ['8.4.P6', definitions[3]],
  ])
  const { segments, label } = links.get(8)[0]
  assert.equal(segments.map(s => hints.items[s.item].str.slice(s.start, s.end)).join(''), label.replace(/ /g, ''))
})

test('双栏题头先走完左栏，折行提示只在本栏紧邻行生效', () => {
  const p = page(1, item('5.3.P2 把彩旗排开。', 40, 680, 210), item('5.3.pg 找到最后一面旗。', 320, 680, 205),
    item('5.3.P7 折起蓝色的旗。', 40, 650, 210), item('5.3.PIO 数出白旗。', 320, 650, 205),
    item('两组旗子的颜色可以比较', 40, 620, 210), item('5.3.Pl l 交换最外侧的两面旗。', 320, 620, 205))
  const { definitions } = read([p])
  assert.deepEqual(definitions.map(d => [d.number, d.x]), [
    ['5.3.P2', 40], ['5.3.P7', 40], ['5.3.P9', 320], ['5.3.P10', 320], ['5.3.P11', 320],
  ])
})

test('P 题头与本节上一处定义最多相隔三页，别节起号不续算页距', () => {
  const start = page(8, item('2.5.P2 量出木板的宽度。', 40, 650))
  const body = page(11, item('2.5.P3 沿长边画一条线。', 40, 650))
  for (const gap of [1, 3, 4, 100]) {
    const next = page(body.page + gap, item('2.6.P1 取一块方木板。', 40, 650), item('2.5.P4 (a) 标出木板的中心。', 40, 620))
    const { definitions, links } = read([next, body, start])
    const expected = ['2.5.P2', '2.5.P3', '2.6.P1']
    if (gap <= 3) expected.push('2.5.P4')
    assert.deepEqual(definitions.map(d => d.number), expected)
    assert.equal(links.size, 0)
  }
})

test('末节重印的 P2 在本节最后一道题三页内跳过，从第四页起连回原题', () => {
  const first = page(1, item('4.7.P1 画出三角形。', 40, 650), item('4.7.P2 标出三边的中点。', 40, 620))
  const last = page(3, item('4.7.P3 连接相邻的中点。', 40, 650), item('4.7.P2 换一种颜色标记。', 40, 620))
  const hint = n => page(n, item('4.7.P2 先把最长边对折。', 40, 650))
  const { definitions, links } = read([first, last, hint(6), hint(7), hint(24)])
  assert.deepEqual(definitions.map(d => d.number), ['4.7.P1', '4.7.P2', '4.7.P3'])
  assert.deepEqual([...links.keys()], [7, 24])
  for (const n of [7, 24]) assert.deepEqual(links.get(n), [
    { label: '4.7.P2', segments: [{ item: 0, start: 0, end: 6 }], target: definitions[1] },
  ])
})

const chapterRows = (n, ...rows) => page(n, ...rows.map((s, i) => item(s, 40, 680 - 26 * i)))
const resetEntries = ['THEOREM 1. Each notch holds a pin.', 'Theorem 2. Both pins fit the groove.',
  'Theorem 3. The latch covers the slot.']

test('从正文最后一个第一章起按行分章，前引、缺号和跨项标签各归其位', () => {
  const contents = chapterRows(1, 'CHAPTER I', 'CHAPTER II', 'CHAPTER III', 'Compare Example 4 in the notes.')
  const a = chapterRows(2, 'CHAPTER I', ...resetEntries, 'Example 4. The long pin has a cap.',
    'Apply Theorem 2 to the lower notch.', 'Chapter II. A Sketch of Theorem 2', 'Now use Theorem 2 on the lid.')
  const b = chapterRows(3, ...resetEntries, 'Chapter VI of the handbook describes the lock.',
    'The spare key is drawn in Chapter IX.', '82  METAL FITTINGS  [CHAP VIII', 'Apply Theorem 2 to the cap.',
    'CHAPTER III*', resetEntries[0], 'Compare Theorem 2 and Example 4 for the longer pin.')
  b.items.push(item('𝑋 uses Theorem', 40, 410, 84), item('１ for the latch.', 128, 410))
  const { definitions, links } = read([b, contents, a], { outline: [] })
  assert.deepEqual(definitions.map(d => [d.number, d.page]), [
    ['1', 2], ['2', 2], ['3', 2], ['4', 2], ['1', 3], ['2', 3], ['3', 3], ['1', 3],
  ])
  assert.equal(links.has(1), false)
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [['Theorem 2', definitions[1]], ['Theorem 2', definitions[5]]])
  assert.deepEqual(links.get(3).map(l => [l.label, l.target]), [['Theorem 2', definitions[5]], ['Theorem １', definitions[7]]])
  const { label, segments } = links.get(3)[1]
  assert.equal(segments.map(s => b.items[s.item].str.slice(s.start, s.end)).join('').replace(/\s/g, ''), label.replace(/\s/g, ''))
})

test('孤立的坏章号可由两邻章或末章位置补出，重复调用仍能撤回章界', () => {
  const ix = createReferenceIndex()
  for (const [i, title] of ['Chapter I.', 'CHAPTER Il', 'CHAPTER III', 'CHAPTER IV', 'CHAPTER YI'].entries()) {
    ix.addPage(chapterRows(i + 1, title, ...resetEntries, 'Use Theorem 1 to align the pins.'))
  }
  const result = ix.finish()
  assert.deepEqual([...result.links].map(([p, [l]]) => [p, l.target.page]), [1, 2, 3, 4, 5].map(n => [n, n]))
  assert.deepEqual(ix.finish(), result)
  ix.addPage(chapterRows(6, 'CHAPTER VII'))
  assert.equal(ix.finish().links.size, 0)
})

test('单章、缺章、重章、倒序和无法夹定的坏章号都保留原来的全书匹配', () => {
  for (const titles of [['I'], ['II', 'III'], ['I', 'II', 'IV'], ['I', 'II', 'II'], ['I', 'III', 'II'],
    ['I', 'Il', 'IV'], ['I', 'Il', 'YI'], ['I', 'ABCDEZ', 'III']]) {
    const a = chapterRows(1, 'CHAPTER ' + titles[0], ...resetEntries, 'Example 7. One pin carries two rings.')
    const b = chapterRows(2, ...titles.slice(1).map(s => 'CHAPTER ' + s), ...resetEntries,
      'Try Theorem 2 and then consult Ex. 7, Chap. I.')
    const { links } = read([a, b])
    assert.deepEqual(links.get(2).map(l => [l.label, l.target.page]), [['Ex. 7', 1]], titles.join(' '))
  }
})

test('至少三组简单编号在不同章重用才分章，共用计数器按同一组计', () => {
  const a = chapterRows(1, 'Chapter I', ...resetEntries, 'Corollary 1. A short pin fits.',
    'Theorem 2.3. The cord reaches the pin.', 'Example 8. The left pin bears a stripe.')
  const b = (...defs) => chapterRows(2, 'CHAPTER II.', ...defs, 'Theorem 2.3. A longer cord also fits.',
    'Check Ex. 8 against the diagram.')
  const two = ['Lemma 1. Both cords reach the bar.', 'Corollary 1. Each cord has a loop.', resetEntries[2]]
  for (const p of [b('Theorem 3. Each clip holds a cord.'), b(...two, resetEntries[2])]) {
    assert.deepEqual(read([a, p]).links.get(2).map(l => l.target.page), [1])
  }
  assert.equal(read([a, b(...two, 'Lemma 2. The hook holds both loops.')]).links.size, 0)
})

test('后置章号限定同串的定理，不混入推论、疑似范围或同句中的独立引用', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries, 'Theorem 4.6. The short pin fits the latch.')
  const b = chapterRows(2, 'CHAPTER II', ...resetEntries, 'Corollary 3. Both slots are open.',
    'Compare Theorem 2, Chap. I.', 'See (Theorem 1, Cor. 3, Chap. I) for the hinge.',
    'Compare Theorems 4-6, Chap. I.', 'Try Ex. 1, Chap. I before closing the lid.',
    'Theorem 1 of Chapter I gives the width.', 'Use Theorems 1 and 2, Chap. I.',
    'Use Theorem 1 here, then check Ex. 1, Chap. I and apply Cor. 3.',
    'Use Theorem 4.6 for the new latch.', 'Example 1. A brass pin fills the slot.')
  const { definitions, links } = read([a, b])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [
    ['Theorem 2', definitions[1]], ['Theorem 1', definitions[0]], ['Theorems 1', definitions[0]], ['2', definitions[1]],
    ['Theorem 1', definitions[4]], ['Cor. 3', definitions[7]], ['Theorem 4.6', definitions[3]],
  ])
})

test('无号书签沿用已有章界，阿拉伯数字章标题可供罗马数字引文定位', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries, 'Example 5. A pin holds the rim.')
  const b = chapterRows(2, 'CHAPTER II', ...resetEntries, 'See Theorem 1 and compare Ex. 5, Chap. I.')
  for (const start of [1, null]) {
    const { links } = read([a, b], { outline: [{ title: 'Fittings', page: start, depth: 0 }] })
    assert.deepEqual(links.get(2).map(l => [l.label, l.target.page]), start === null ?
      [['Ex. 5', 1]] : [['Theorem 1', 2], ['Ex. 5', 1]])
  }
  assert.equal(read([chapterRows(1, 'Chapter 1', ...resetEntries), chapterRows(2, 'CHAPTER 2', ...resetEntries,
    'Use Theorem 1, Chap. I.')]).links.get(2)[0].target.page, 1)
})

test('明写章号的前引不需要三组重号，替换页后重算目标', () => {
  const ix = createReferenceIndex()
  const a = chapterRows(1, 'Chapter I', 'Theorem 1. A petal unfolds.', 'See Theorem 1, Chap. II.')
  const b = chapterRows(2, 'CHAPTER II', 'Theorem 1. Two petals overlap.', 'Use Chapter I, Theorem 1.')
  ix.addPage(b)
  ix.addPage(a)
  assert.deepEqual([...ix.finish().links].map(([p, ll]) => [p, ll.map(l => l.target.page)]), [[1, [2]], [2, [1]]])
  ix.addPage(chapterRows(2, 'CHAPTER II', 'Lemma 1. Both tips meet.'))
  assert.equal(ix.finish().links.size, 0)
})

test('同页换章按行定位，书签下跨节同号、重章、缺章和同号异类都不猜', () => {
  const a = chapterRows(1, '第一章纸灯', '定理1 灯架稳定。', '第一节 灯罩', '定义2 设有一张纸。')
  const b = chapterRows(2, '第二节 光源', '定义2 设有一盏灯。', '引理3 两端重合。', '第2章 纸船',
    '定理1 船身稳定。', '另见第一章的定理１与引理3。', '按第１章定理１。再见第1章引理3。',
    '再看第1章定义2、第1章定理3和第3章定理1。')
  const outline = [{ title: '第一章 纸灯', page: 1, depth: 0 }, { title: '第2章 纸船', page: 2, depth: 0 }]
  const { links } = read([b, a], { outline })
  assert.deepEqual(links.get(2).map(l => [l.label, l.target.page, l.target.label]), [
    ['定理１', 1, '定理1'], ['引理3', 2, '引理3'],
  ])
  assert.equal(read([a, b, chapterRows(3, '第一章 纸花')], { outline }).links.size, 0)
})

test('没有正文标题时按明确章书签定位，子书签不断章，附录和同页多章不可借号', () => {
  const a = chapterRows(1, 'Theorem 1. A strip is wide.')
  const b = chapterRows(2, 'Theorem 2. The ends meet.')
  const c = chapterRows(3, 'Theorem 3. The ends curl.')
  const d = chapterRows(4, 'See Chapter 4, Theorems 1, 3, and 2.')
  const outline = [{ title: 'Chapter IV', page: 1, depth: 0 }, { title: 'Corners', page: 2, depth: 1 },
    { title: 'Appendix A', page: 3, depth: 0 }]
  assert.deepEqual(read([a, b, c, d], { outline }).links.get(4).map(l => l.target.page), [1, 2])
  outline.push({ title: 'Chapter V', page: 1, depth: 0 })
  assert.equal(read([a, b, c, d], { outline }).links.size, 0)
})

test('章号前后相邻的引文各用各的章号，普通叙述、数量和句号不限定下一条', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries)
  const b = chapterRows(2, 'CHAPTER II', ...resetEntries,
    'In Chapter I, see Theorem 1 and 2 mm of tape.',
    'See Theorem 1 of Chapter 1, Theorem 2 of Chapter 2.',
    'Use Theorem 3(a) of Ch. I. Compare Theorem 2.',
    'Read this chapter before Theorem 3.', 'Use Theorem 1', 'of Chapter I.',
    'Use Theorems 1 or 2, Chap. I.', '见第1章定理1和２个例子。')
  assert.deepEqual(read([a, b]).links.get(2).map(l => [l.segments[0].item, l.target.page, l.target.number]), [
    [4, 1, '1'], [5, 1, '1'], [5, 2, '2'], [6, 1, '3'], [6, 2, '2'], [7, 2, '3'], [8, 1, '1'],
    [10, 1, '1'], [10, 1, '2'], [11, 1, '1'],
  ])
})

test('指定章与外部文献、页码或推论连用时，不落到本章或被引用章的同号条目', () => {
  const a = chapterRows(1, 'Chapter 1', ...resetEntries, 'Corollary 1. The rim fits.')
  const b = page(2, ...['Chapter 2', ...resetEntries, 'Corollary 1. The rim opens.',
    'See [7, Theorem 2, Chap. I].', 'See Theorem 1, Chap. I of [8].', 'See Vol. II, Chapter 1, Theorem 1.',
    'See Theorem 2, Chap. I, p. 34.', 'See Chapter II, Theorem 1 of Chapter I.',
    'See Theorem 2, Cor., Chap. I.', 'See Theorem 2,', 'Cor. 1, Chap. I.',
    'Use Cor. 1 of Theorem 2, Chap. I.', 'See Theorem 2, Chap. I, Cor. 1.', 'See Theorem 3, Chap. I.3.',
    'See Theorem 2 in Section 3 of Chapter I.', 'See Chapter I, §3, Theorem 1.', '见第1章定理1的推论1。',
    'See Theorem 1 in Chapter I of Gray (1982).', 'See [Gray, 1999, Theorem 2, Chap. I].',
    'See Chapters I and II, Theorem 1.'].map((s, i) => item(s, 40, 680 - i * 20)))
  assert.equal(read([a, b]).links.size, 0)
})

const withCorollaries = n => ['Theorem ' + n + '. Both doors close.',
  'Corollary 1. The inner bolt fits.', 'Corollary 2. The outer bolt fits.']
const repeatedCorollaries = () => chapterRows(1, 'Chapter 1', ...withCorollaries(1), ...withCorollaries(2))

test('同章推论在各定理下重新编号，两个标签分别指向定理和它自己的推论', () => {
  const b = chapterRows(2, 'Use Theorem 1, Cor. 2. Then see Corollary 1 of Theorem 2.',
    'Check Thm. 2, Cors. 1, 2.', 'Compare Cor. 2, Theorem 1.', 'Try Cor. 1 alone.',
    'For the hinge use Theorem 1, Cor. 1 of Theorem 2.')
  const { definitions, links } = read([b, repeatedCorollaries()])
  assert.deepEqual(links.get(2).map(l => [l.label, definitions.indexOf(l.target)]), [
    ['Theorem 1', 0], ['Cor. 2', 2], ['Corollary 1', 4], ['Theorem 2', 3],
    ['Thm. 2', 3], ['Cors. 1', 4], ['2', 5], ['Cor. 2', 2], ['Theorem 1', 0],
    ['Theorem 1', 0], ['Cor. 1', 4], ['Theorem 2', 3],
  ])
})

test('推论跟随前置、后置和折行章号，随后独立的定理仍按本章查找', () => {
  const b = page(2, ...['Chapter 2', ...withCorollaries(1), ...withCorollaries(2),
    'Check Theorem 1,', 'Cor. 2, Chap. I. Use Theorem 1.', '见第一章定理２的推论１。',
    'Use Cor. 1 of Theorem 1,', 'Chap. I.', 'Check Theorem 2, Cor. 1 and Theorem 1, Cor. 2, Chap. I.',
  ].map((s, i) => item(s, 40, 700 - 18 * i)))
  const { definitions, links } = read([repeatedCorollaries(), b])
  assert.deepEqual(links.get(2).map(l => [l.segments[0].item, l.label, definitions.indexOf(l.target)]), [
    [7, 'Theorem 1', 0], [8, 'Cor. 2', 2], [8, 'Theorem 1', 6], [9, '定理２', 3], [9, '推论１', 4],
    [10, 'Cor. 1', 1], [10, 'Theorem 1', 0], [12, 'Theorem 2', 3], [12, 'Cor. 1', 4],
    [12, 'Theorem 1', 0], [12, 'Cor. 2', 2],
  ])
})

test('母定理或推论编号不唯一、缺号或分组被截断时，整串不猜', () => {
  const [parent, one, two] = withCorollaries(3)
  for (const rows of [[parent, one], [parent, one, two, one], [parent, one, 'Corollary 3. A nut fits.'],
    [parent, one, two, parent], [parent, 'Section 4: Hinges', one, two], [parent, 'Exercises', one, two],
    [parent, 'THEOREM ? A screw turns.', one, two], [parent, 'Lemma. The handle turns.', one, two]]) {
    const b = chapterRows(2, ...rows, 'Fit the latch using Theorem 3, Cor. 1.')
    assert.equal(read([repeatedCorollaries(), b]).links.size, 0, rows.join(' / '))
  }
  const missing = chapterRows(2, 'Check Theorem 1, Corollaries 1 and 3.', 'Use Cor. 2 of Theorem 4.')
  assert.equal(read([repeatedCorollaries(), missing]).links.size, 0)
  const section = chapterRows(1, 'Section 1', ...withCorollaries(1), ...withCorollaries(2), 'Test the latch with Theorem 1, Cor. 1.')
  assert.equal(read([section]).links.size, 0)
})

test('同章有重起证据才补连，换页补入和替换推论后重新配对', () => {
  const ix = createReferenceIndex()
  const [parent, one, two] = withCorollaries(2)
  ix.addPage(chapterRows(4, 'Chapter 2', ...withCorollaries(1), parent, one,
    'Try Theorem 1, Cor. 1, Chap. I.', 'For the latch use Theorem 2, Cor. 2.'))
  ix.addPage(chapterRows(1, 'Chapter 1', ...withCorollaries(1)))
  assert.equal(ix.finish().links.size, 0)
  ix.addPage(chapterRows(3, two))
  ix.addPage(chapterRows(2, parent, one))
  assert.deepEqual(ix.finish().links.get(4).map(l => l.target.page), [1, 1])
  ix.addPage(chapterRows(3, 'Chapter 3', two))
  assert.equal(ix.finish().links.size, 0)
})

test('逗号结尾的大写推论题头须有同组连号佐证，不能自己变成引用', () => {
  const a = chapterRows(1, 'Chapter 1', ...withCorollaries(1), 'Theorem 2. Both keys fit.',
    '• COROLLARY 1, The red key turns.', 'Corollary 2. The blue key turns.',
    'COROLLARY 3, If both turn the lid opens.', 'THEOREM $ The handle turns.', 'COROLLARY 4, The lid closes.')
  const b = chapterRows(2, 'Use Theorem 2, Cor, 3.', 'See Theorem 2, Cor. 4.',
    'Compare Corollary 1.', 'Try Corollary 1, Chap. I.')
  const { definitions, links } = read([a, b])
  assert.equal(links.has(1), false)
  assert.deepEqual(definitions.filter(d => d.label.startsWith('COROLLARY')).map(d => d.number), ['1', '3'])
  assert.deepEqual(links.get(2).map(l => [l.label, l.target.label]), [['Theorem 2', 'Theorem 2'], ['Cor, 3', 'COROLLARY 3']])
})

test('文献、页码、混合章号和未读完的范围挡住两级补连，普通数量不扩成推论串', () => {
  const b = chapterRows(2, 'See [7, Theorem 1, Cor. 2].', 'See Theorem 2, Cor. 1 of [8].',
    'Page 8, Theorem 1, Cor. 1.', 'See Theorem 1, Cor. 1, Chap. I, p. 7.',
    'See Vol. II, Corollary 1 of Theorem 1.', 'Use Chapter 1, Theorem 2, Cor. 2, Chap. II.',
    'Use Theorem 1, Cor. 1–2, Chap. II.', 'See Theorem 1, Cor. 1, Chap. I and II.',
    'Use Theorem 2, Cor. 1 and 2, Chap. II.', 'See Theorem 2, Cor. 1 and 2 rows of pins.',
    'Use Theorem 1, Cors. 1 and 2 spare keys.')
  const { links } = read([repeatedCorollaries(), b])
  assert.deepEqual(links.get(2).map(l => [l.segments[0].item, l.label]), [[9, 'Theorem 2'], [9, 'Cor. 1']])
})

test('页末推论越过小字脚注和带页码的书眉，只拦页首所指的母定理', () => {
  const a = chapterRows(1, 'Chapter 1', ...resetEntries)
  const b = page(2, item('Chapter 2', 40, 670), item('The knot holds by the corollary of', 40, 160),
    item('* For cotton thread,', 50, 130, 90, 9), item('use a small loop.', 40, 116, 80, 9))
  const c = page(3, item('KNOTS', 240, 750), item('25', 510, 750),
    item('Theorem 2, Chap. I. Compare Theorem 2, Chap. I.', 40, 710))
  const { links } = read([c, a, b])
  assert.deepEqual(links.get(3).map(l => l.segments[0].start), [c.items[2].str.lastIndexOf('Theorem')])
})

test('跨页推论只管相邻正文开头的一串引用，补页与替换页后重算', () => {
  const ix = createReferenceIndex()
  ix.addPage(chapterRows(1, 'Chapter 1', ...resetEntries))
  const lead = 'Apply Cor. 2 to'
  ix.addPage(chapterRows(2, 'Chapter 2', lead))
  ix.addPage(chapterRows(4, 'Theorems 1 and 2 of Chapter 1.'))
  const linked = () => ix.finish().links.get(4)?.map(l => l.target.number) ?? []
  assert.deepEqual(linked(), ['1', '2'])
  ix.addPage(chapterRows(3, lead))
  assert.deepEqual(linked(), [])
  ix.addPage(chapterRows(3, lead, 'the preceding lemma.'))
  assert.deepEqual(linked(), ['1', '2'])
  ix.addPage(chapterRows(3, lead))
  ix.addPage(chapterRows(4, 'the preceding lemma.', 'Theorem 1 of Chapter 1 is also useful.'))
  assert.deepEqual(linked(), ['1'])
  ix.addPage(chapterRows(4, 'the preceding lemma. See Theorem 2 of Chapter 1.'))
  assert.deepEqual(linked(), ['2'])
})

test('推论跨页可略过独立页码，不能越过恢复正文字号的行或把数字开头的句子当书眉', () => {
  const a = chapterRows(1, 'Chapter 1', ...resetEntries)
  const lead = item('Use the corollary of', 40, 160)
  const note = item('† Use a spare pin.', 50, 130, 90, 9)
  const b = page(2, item('Chapter 2', 40, 660), lead, note, item('26', 280, 40))
  const cite = item('Theorem 1 of Chapter I.', 40, 680)
  const c = page(3, item('HINGES  27', 250, 740), cite)
  assert.equal(read([a, b, c]).links.size, 0)
  const resumed = item('the preceding result.', 40, 100)
  for (const [prev, next] of [
    [page(2, lead, note, resumed), c],
    [page(2, resumed, item('* See the corollary of', 50, 70, 90, 9)), c],
    [b, page(3, item('3 earlier results.', 40, 740), cite)],
  ]) assert.deepEqual(read([a, prev, next]).links.get(3).map(l => l.target.page), [1])
})

test('指定章的序号题须有唯一题组，外册、作者年份和文献号不能借用书内题号', () => {
  const group = ['习题', '1. 画一支笔。', '2. 求笔长。', '3. 画出笔帽。']
  const b = chapterRows(2, '第十二章 纸盒', '参看第十一章习题2(a)。', '在第11章中，习题1和3给出画法。',
    '见上册第11章习题1。', '见文献 2 的第11章习题1。', '参见[3]第11章习题2。',
    '参见River(1999)第11章习题2。', ...group)
  const a = chapterRows(1, '第11章 纸笔', ...group)
  assert.deepEqual(read([a, b]).links.get(2).map(l => [l.label, l.target.page, l.target.number]), [
    ['习题2', 1, '2'], ['习题1', 1, '1'], ['3', 1, '3'],
  ])
  for (const second of [['习题'], group]) {
    assert.equal(read([chapterRows(1, '第11章 纸笔', ...group, ...second), b]).links.size, 0)
  }
})

test('折行的引导词可带章号，普通段落不划章，题干不跳回自己', () => {
  const a = chapterRows(1, 'Chapter 1', 'Theorem 1. A wheel rolls.', 'Exercises', '1. Draw a cart.', '2. Find its width.')
  const b = page(2, ...['Chapter 2', 'Chapter 1 gives another method.', 'Theorem 1. An axle turns.',
    'In Chapter 1,', 'see Theorem 1.', 'See Theorem 1, Chap. I of Green [7].',
    'Exercises', '1. Apply Exercise 1 of Chapter 2.', '2. Try Exercise 2 of Chapter 1.']
    .map((s, i) => item(s, 40, 680 - i * 20)))
  assert.deepEqual(read([a, b]).links.get(2).map(l => [l.segments[0].item, l.target.page]), [[4, 1], [8, 1]])
})

test('目录与正文同高的章名仍能起章，重复书眉须有独立的正文章界印证', () => {
  const top = title => item(title, 220, 752)
  const contents = page(1, top('CHAPTER I'), item('CHAPTER II', 220, 620))
  const a = chapterRows(2, ...resetEntries)
  a.items.push(top('CHAPTER I'))
  const b = chapterRows(3, 'Chapter II. Hinge Pins', ...resetEntries)
  const notes = (n, title) => page(n, top(title), item('Use Theorem 2 for the small hinge.', 40, 640))
  const book = [contents, a, b]
  const result = read([...book, notes(4, 'CHAPTER II'), notes(5, 'CHAPTER II')])
  for (const n of [4, 5]) assert.deepEqual(result.links.get(n).map(l => l.target.page), [3])
  assert.equal(read([...book, notes(4, 'CHAPTER III'), notes(5, 'CHAPTER III')]).links.size, 0)
})

test('末章正文标题与下一页书眉同形同高时，全书退回原有匹配', () => {
  const top = () => item('CHAPTER III', 220, 752)
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries, 'Example 8. Two screws hold the plate.')
  const b = chapterRows(2, 'CHAPTER II', ...resetEntries)
  const c = chapterRows(3, ...resetEntries)
  c.items.push(top())
  const notes = page(4, top(), item('Use Theorem 2 and compare Ex. 8 for the base plate.', 40, 650))
  assert.deepEqual(read([a, b, c, notes]).links.get(4).map(l => [l.label, l.target.page]), [['Ex. 8', 1]])
})

test('三章各有两节重印图一和表一，另有两章重印表二，跨计数器不凑数', () => {
  const section = ['Figure 1. The track', 'Table 1. Rail lengths']
  const book = ['I', 'II', 'III'].map((s, i) => chapterRows(i + 1, 'CHAPTER ' + s,
    'Straight rails', ...section, 'Curved rails', ...section, ...(i < 2 ? ['Table 2. Rail widths'] : []),
    'Compare Figure 1 with Table 1 and Table 2.'))
  const { definitions, links } = read(book)
  assert.equal(definitions.length, 14)
  assert.equal(links.size, 0)
})

test('按整章核对同种同号定义，两节各有一条推论时不连，唯一的定理可前引', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries)
  const b = chapterRows(2, 'CHAPTER II', 'Section 1', 'Corollary 1. The blue panel fits.',
    'Try Cor. 1 on the blue panel, then use Theorem 2.', 'Section 2', ...resetEntries,
    'Corollary 1. The red panel fits.', 'Check Cor. 1 on the red panel.')
  const c = chapterRows(3, 'CHAPTER III', ...resetEntries)
  const { definitions, links } = read([a, b, c])
  assert.equal(definitions.filter(d => d.kind === 'corollary').length, 2)
  assert.deepEqual(links.get(2).map(l => [l.label, l.target.page]), [['Theorem 2', 2]])
})

test('漏点的章限定仍可连，坏章号和前后页码只拦所限定的引用', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries)
  const b = chapterRows(2, 'CHAPTER II', ...resetEntries, 'Corollary 1. The dial turns freely.',
    'Check the rim (Theorem 1, Chap II), then apply Theorem 2.',
    'Check the pin (Theorem 2, Cor. 1, Chap III).',
    'Try Theorem 3, Chap. Ill on the outer dial.',
    'Theorem 1 of chapter Two gives the radius.',
    'Theorem 3, p. 47 gives the diameter.',
    'Compare COR 1, p. 25 and Cor. 1, pp. 30, 31.',
    'Page 47, Theorem 3. The rim also fits by Theorem 2.',
    'Pages 320, 321, Theorem 1 gives the depth.',
    'Page 47, the scale follows from Theorem 2.',
    'Use Theorem 1, Chap.',
    'Page 53, Theorems 1 and 3. Use Theorem 2 for the dial.',
    'Compare Theorem 1, Cor. 1, pp. 14, 15 for the outer rim.')
  const { links } = read([a, b])
  assert.deepEqual(links.get(2).map(l => [l.segments[0].item, l.label, l.target.page]), [
    [5, 'Theorem 1', 2], [5, 'Theorem 2', 2], [11, 'Theorem 2', 2], [13, 'Theorem 2', 2], [14, 'Theorem 1', 2], [15, 'Theorem 2', 2],
  ])
  for (const result of [read([b]), read([a, b], { outline: [{ title: 'Dials', page: 1, depth: 0 }] })]) {
    assert.deepEqual(result.links.get(2).map(l => l.segments[0].item), [
      5, 5, 6, 6, 7, 8, 9, 10, 10, 11, 11, 12, 13, 14, 15, 15, 15, 16, 16,
    ])
  }
})

test('章前的图注可在导言内前引，重号和仅在正文章内出现的条目不连', () => {
  const contents = chapterRows(1, 'CHAPTER I', 'CHAPTER II', 'The first proof uses Theorem 1.')
  const intro = chapterRows(2, 'The shaded bed (fig. 2) lies beside the wall.', 'Figure 2. A plan of the beds.',
    'Table 1. Seeds for spring', 'Table 1. Seeds for autumn', 'The packet counts appear in Table 1.',
    'CHAPTER I', ...resetEntries, 'Figure 2. A map of the paths.', 'Mark the turn shown in Figure 2.')
  const { links, definitions } = read([contents, intro, chapterRows(3, 'CHAPTER II', ...resetEntries)])
  assert.equal(links.has(1), false)
  assert.deepEqual(links.get(2).map(l => [l.label, l.target]), [
    ['fig. 2', definitions[0]], ['Figure 2', definitions[6]],
  ])
  const [{ label, segments }] = links.get(2)
  assert.equal(segments.map(s => intro.items[s.item].str.slice(s.start, s.end)).join(''), label)
})

test('行末逗号可接同栏下一行章号，章字首损坏或只有页码时不猜', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries)
  const b = chapterRows(2, 'CHAPTER II', ...resetEntries,
    'The row has a spare seat (Theorem 2,', 'Chap. II). Place a bag there.',
    'The last row has two seats (Theorem 2,', 'Ohap. II).',
    'The seats come in pairs (Theorem 2, Ghap. II).',
    'Use Theorem 3 first, then compare Theorems 1 and 2,', '0hap II).',
    'Count the seats by Theorem 2,', 'and mark the aisle in chalk.',
    'Count rows by Theorem 2,', 'p. 37 of the notes.',
    'Count aisles by Theorem 1, Theorem 3,', 'pp. 41, 42 of the notes.',
    'Repeat the count with Theorem 2.', 'Chapter Two gives another count.',
    'Use Theorem 2, then count again,', 'Chapter Two gives the totals.',
    'The last pair is marked (Theorem 2,', 'Chapter Two).')
  const { links } = read([a, b])
  assert.deepEqual(links.get(2).map(l => [l.segments[0].item, l.label, l.target.page]), [
    [4, 'Theorem 2', 2], [9, 'Theorem 3', 2], [11, 'Theorem 2', 2], [17, 'Theorem 2', 2], [19, 'Theorem 2', 2],
  ])
})

test('折行限定不能借用另一栏、下一页或栏中另起的文字', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries), b = chapterRows(2, 'CHAPTER II', ...resetEntries)
  const cols = page(3, item('Count the blue tiles.', 40, 680, 200), item('Chap. II lists the sizes.', 320, 680, 210),
    item('Now apply Theorem 2,', 40, 650, 200), item('The tiles are square.', 320, 650, 210))
  const p = page(4, item('Try Theorem 1,', 40, 680), item('Chap. II', 190, 656), item('Apply Theorem 3,', 40, 630))
  const { links } = read([a, b, cols, p, chapterRows(5, 'Chap. II gives the lengths.')])
  assert.deepEqual([3, 4].map(n => links.get(n).map(l => l.label)), [['Theorem 2'], ['Theorem 1', 'Theorem 3']])
})

test('末章后件从独占一行的大写标题起截断简单引用，带点编号可跨页照常连', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries, 'INDEX', 'Use Theorem 1 to count the drawers.',
    'Lemma 3.4. Each drawer takes one tray.')
  for (const title of ['INDEX', 'ERRATA', 'CORRIGENDA', 'CORRECTIONS', 'DIAGRAM AND LABEL CORRECTIONS', 'Appendix A']) {
    const b = chapterRows(2, 'CHAPTER II', ...resetEntries, 'Example 1. A tray with dividers.',
      'THE INDEX OF A FORM', 'INDEX OF A FORM', 'The index counts the long dividers.', 'Minor CORRECTIONS',
      'Check Ex. 1 for the spacing.', title, 'Example 1. Drawer labels', 'Drawer widths, 52, Ex. 1, 214')
    const c = chapterRows(3, 'Page 93. The sketch for Theorem 2 needs a wider tray.', 'Check Lemma 3.4 for the width.')
    const { links } = read([c, a, b])
    assert.deepEqual([...links].map(([n, ll]) => [n, ll.map(l => [l.label, l.target.page])]), [
      [1, [['Theorem 1', 1]]], [2, [['Ex. 1', 2]]], [3, [['Lemma 3.4', 1]]],
    ], title)
  }
})

test('非空目录或未启用罗马章界时折行限定和后件标题沿用原有匹配', () => {
  const a = chapterRows(1, 'CHAPTER I', ...resetEntries)
  const b = chapterRows(2, 'CHAPTER II', ...resetEntries, 'Example 1. A tray with a handle.',
    'Find the handle in Ex. 1,', 'Ohap. II.', 'INDEX', 'Tray handles, 63, Ex. 1, 97')
  for (const result of [read([b]), read([a, b], { outline: [{ title: 'Trays', page: 1, depth: 0 }] })]) {
    assert.deepEqual(result.links.get(2).map(l => [l.label, l.target.page]), [['Ex. 1', 2], ['Ex. 1', 2]])
  }
})

test('章末序号从 1、2 起号，跨页可漏题；保留星标后的数字位置、全角标签和同章前文的引用', () => {
  const a = page(1, item('第一章 纸盒', 40, 650), item('参见习题１和习题4。', 40, 610),
    item('§1.2 折边', 40, 580), item('习 题', 230, 540), item('*~１．设纸盒有盖。', 40, 510))
  const b = page(2, item('２．求折边的长度。', 40, 650), item('4.用习题２的办法折出另一条边。', 40, 610))
  const c = page(3, item('第二章 丝带', 40, 650), item('再看习题1和习题4。', 40, 610),
    item('练习', 40, 580), item('1.画出绳结。', 40, 550), item('2.找出交点。', 40, 520))
  const options = { outline: [{ title: '纸盒', page: 1, depth: 0 }, { title: '丝带', page: 3, depth: 0 }] }
  const { definitions, links } = read([c, b, a], options)
  assert.deepEqual(definitions.map(d => [d.kind, d.number, d.label, d.page]), [
    ['exercise', '1', '１', 1], ['exercise', '2', '２', 2], ['exercise', '4', '4', 2],
    ['exercise', '1', '1', 3], ['exercise', '2', '2', 3],
  ])
  assert.equal(definitions[0].x, 52)
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]), [['习题１', definitions[0]], ['习题4', definitions[2]]])
  assert.deepEqual(links.get(2).map(l => l.target), [definitions[1]])
  assert.deepEqual(links.get(3).map(l => l.target), [definitions[3]])
})

test('同章多组简单题号只在组内回指，缩写和并列项不借别组的号', () => {
  const p = chapterRows(1, 'Chapter 3', 'For the red cord, compare Exercise 1.',
    'Exercises', '1. Show that the cord fits.', '2. Apply Ex. 1 to a knot.', '3. Repeat Exs. 1 and 2.',
    'EXERCISES *', '1 Prove the bound using Ex. 3.', '2 Give another proof of Exercise 1.', '3 Check the blue knot.')
  const { definitions, links } = read([p])
  assert.deepEqual(definitions.map(d => d.label), ['1', '2', '3', '1', '2', '3'])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target]), [
    ['Ex. 1', definitions[0]], ['Exs. 1', definitions[0]], ['2', definitions[1]], ['Exercise 1', definitions[3]],
  ])
})

test('简单题号的并列和范围不延伸到新分句或数量', () => {
  for (const [text, expected] of [
    ['By Exercise 1, 2 is the width of the rim.', ['1']],
    ['由习题2，1 + 1 正好是边长。', ['2']],
    ['由习题1，2 是底面直径。', ['1']],
    ['Compare Exercises 1, 2 and 3.', ['1', '2', '3']],
    ['Try Exercise 1 and 2.', ['1', '2']],
    ['再看习题1、2。', ['1', '2']],
    ['比较习题1，2和3。', ['1', '2', '3']],
    ['Redo Exs. 1, 2, using a shorter cup.', ['1', '2']],
    ['Using Exercises 1, 2, 3 ≥ r.', ['1', '2']],
    ['Extend Exercise 1 to 3 dimensions.', ['1']],
    ['Apply Exercises 1 and 2 to 3 × 3 grids.', ['1', '2']],
    ['Compare Exercises 1 to 3.', ['1', '3']],
    ['Use Exercise 1 and 2 cm of tape.', ['1']],
    ['用习题1和2阶方阵举例。', ['1']],
    ['对照习题1与2元方程。', ['1']],
    ['由习题1与2推出边长。', ['1', '2']],
  ]) {
    const p = chapterRows(1, 'Chapter 2', text, 'Exercises', '1. Draw a cup.', '2. Find its height.', '3. Mark the rim.')
    assert.deepEqual(read([p]).links.get(1).map(l => l.target.number), expected, text)
  }
})

test('并列数字在行尾时看同栏下一行的量词，折行的真正并列仍可点', () => {
  const p = chapterRows(1, 'Chapter 2', 'Use Exercise 1 and 2', '× 2 tiles.',
    '比较习题1和2', '阶方阵的画法。', 'Use Exercises 1 and 2', 'to mark the tiles.',
    'Exercises', '1. Draw a tile.', '2. Find its width.', '3. Add a border.',
    '4. For the border in Exercises 1 and 2, 3', 'rows will cover the sheet.')
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.label]),
    [[1, 'Exercise 1'], [3, '习题1'], [5, 'Exercises 1'], [5, '2'], [11, 'Exercises 1'], [11, '2']])
})

test('独立的节标题隔开同页题组，正文不跨节借号；题干末尾的章号不是新章', () => {
  const p = page(1, item('1. Coloured cards', 160, 670), item('For cards try Exercise 2.', 40, 640),
    item('Exercises', 40, 610), item('1. Show that the colours match (see', 40, 580), item('Chapter II).', 40, 560),
    item('2. Find a blue pair.', 40, 530), item('2. Paper rings', 160, 500), item('For rings try Exercise 2.', 40, 470),
    item('Exercises', 40, 440), item('1. Draw a ring.', 40, 410), item('2. Cut the ring.', 40, 380))
  const { links, definitions } = read([p])
  assert.deepEqual(links.get(1).map(l => l.target), [definitions[1], definitions[3]])
})

test('简单题号不接章页限定、折行的限定、索引和非本组的例题，已有例题匹配优先', () => {
  const p = page(1, item('Chapter 4', 40, 675), item('Example 1. A red knot.', 40, 650),
    item('见第3章习题2和第1章', 40, 620), item('习题2)。', 40, 600),
    item('Compare Exercises 1 and 2, Chap. III.', 40, 570), item('See Ex. 2, p. 17.', 40, 540),
    item('Compare Example 2 and Ex. 1.', 40, 480),
    item('Exercises', 40, 450), item('1. Find a long cord.', 40, 420), item('2. Use Exercise 1 to tie it.', 40, 390),
    item('INDEX', 40, 350), item('Paper knots, Exercise 1', 40, 320))
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.label, l.target.label]), [['Ex. 1', 'Example 1'], ['Exercise 1', '1']])
})

test('没有题组证据的序号、标题、算式、跳号和过远的续号不产生定义或链接', () => {
  for (const rows of [
    ['1. Show the pattern.', '2. Repeat Exercise 1.'],
    ['Exercises', '1. Show the pattern.', 'Section 2', '2. Use Exercise 1 for the beads.'],
    ['Exercises', '1.5 + 2 = x', '2.0 + 3 = y', '3. Show the sum.'],
    ['Exercises', '1. Silver beads', '2. Red beads', '3. Wooden beads'],
    ['Exercises', '1. Find the thread.', '3. Use Exercise 1 for the beads.'],
    ['Exercises', '1. Find the thread.', 'Notes', '2. Use Exercise 1 for the beads.'],
  ]) assert.deepEqual(read([chapterRows(1, ...rows)]), { definitions: [], links: new Map() }, rows.join(' / '))
  const result = read([chapterRows(1, 'Exercises', '1. Show the pattern.', '2. Find a matching bead.'),
    chapterRows(4, '3. Repeat Exercise 1.')])
  assert.deepEqual(result.definitions.map(d => d.number), ['1', '2'])
  assert.equal(result.links.size, 0)
})

test('无题号标点的题组只认组内回指，不能从前文或下一章跳入', () => {
  const p = chapterRows(1, 'Chapter 1', 'For the red bead see Exercise 2.', 'Exercises',
    '1 Prove this using Exercise 2.', '2 Show the converse of Exercise 1.',
    'Chapter 2', 'For the clasp use Exercise 1.')
  const { links, definitions } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.target]), [[4, definitions[0]]])
})

test('章末简单题号的节、页限定管到整串，句界之后仍可引用本章习题', () => {
  const p = chapterRows(1, 'Chapter 4', 'See §3, Exercise 1 and Exercise 2.',
    'Try Exercises 1 through 2 of Section 3.',
    'See Exercise 2 on page 12.', 'Try Exs. 1 and 2,', 'Sec. 3.',
    '参见第9页习题1和2。再看上节的习题1。', '见第2章的习题2。再看习题1。',
    'In Exercise 1, the cup is blue. Try Exercise 2 of Chapter 5.',
    'Exercises', '1. Cut a strip.', '2. Find the strip length.')
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.label]), [[7, '习题1'], [8, 'Exercise 1']])
})

test('章末题号的限定可在并列末项、括号或下一行，指定章无例题时不借用本章例题', () => {
  const a = chapterRows(1, 'Chapter 1', 'Exercises', '1. Draw a star.', '2. Find a point.', '3. Mark the centre.')
  const b = chapterRows(2, 'Chapter 2', 'See Exercises 1, 2, and 3 of Chapter 1.',
    'Try Exercises 1, 2 and 3 of Chapter 1.', 'Try Exercise 2 (Chapter 1). See Exercise 2.',
    'Fold the tile as in Exercise 2', 'of Chapter 1.', 'For the edge compare Ex 3', 'p. 47.',
    'Try Exercises 1 and', '2, Sec. 3.', '参见习题1、2（见第9页）。',
    'Example 1. A red tile.', 'See Ex. 1 (Chapter 1).',
    'Exercises', '1. Draw a tile.', '2. Find its area.', '3. Mark a corner.')
  const { links } = read([a, b])
  assert.deepEqual(links.get(2).map(l => [l.segments[0].item, l.segments[0].start, l.target.page, l.target.label]), [
    [1, 4, 1, '1'], [1, 17, 1, '2'], [1, 24, 1, '3'],
    [2, 4, 1, '1'], [2, 17, 1, '2'], [2, 23, 1, '3'],
    [3, 4, 1, '2'], [3, b.items[3].str.lastIndexOf('Exercise'), 2, '2'], [4, 20, 1, '2'],
  ])
})

test('分题和外层括号不隔断整串题号的章限定，无限定的分题仍连到本章题头', () => {
  const p = chapterRows(1, 'Chapter 2', 'See Exercise 2(a) of Chapter 1. Try Exercise 3.',
    'Compare Exercises 1 and 2(ii) of Chapter 1.', '参见习题2（a）（第1章）。',
    'See Chapter 1 (Exercise 2).', 'Try (Exercise 2(b)) of Chapter 1.',
    'For the dial see Exercise 2(a).', 'See Exercise 2(a) and (b) of Chapter 1.',
    'Exercises', '1. Draw a clock.', '2. Find the angle between its hands.', '3. Mark noon.')
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.label, l.target.label]), [
    [1, 'Exercise 3', '3'], [6, 'Exercise 2', '2'],
  ])
})

test('章末位置或括号内的参见也能限定题号，不越过另一处独立引用', () => {
  const p = chapterRows(1, 'Chapter 3', 'Use Exercises 1 and 2 at the end of Chapter II.',
    '参见第1章末的习题2。另见本章末的习题1。', 'See Exercise 2(a) (see Chapter 1).',
    'Compare Exercise 1 with Exercise 2 (cf. Chap. II).', '参照习题2（参见第1章）。',
    'Exercises', '1. Draw a fan.', '2. Find the angle of a fold.')
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.label]), [[2, '习题1'], [4, 'Exercise 1']])
})

test('Ch. 和相对章号限定整串序号题，保留同一句中的独立本章引用', () => {
  const p = chapterRows(1, 'Chapter 2', 'See Ch. 1, Exercise 2.',
    'Compare Exercises 1 & 2 of Ch. I.', '参见习题1和2（上章），再看习题1（本章）。',
    '见习题2（参见前一节）。', 'In the previous chapter, see Exercises 1 and 2.',
    'See Exercise 2 (preceding section). Try Exercise 1 (this chapter).',
    '参见习题2（上一小节）。', 'Exercises', '1. Draw a spoon.', '2. Find the handle length.')
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.segments[0].start, l.label]),
    [[3, p.items[3].str.lastIndexOf('习题'), '习题1'], [6, p.items[6].str.lastIndexOf('Exercise'), 'Exercise 1']])
})

test('外章、附录和外册限定阻止本地补连，参见词不隔断限定，句号隔断', () => {
  const p = chapterRows(1, 'Chapter 2', 'In Chapter I, see Exercise 2. Try Exercise 1.',
    'See Exercises 1 and 2 of Appendix A.', 'See Appendix A, Exercise 2.',
    'Try Exercise 2 (Appendix B).', 'For hinges see §A.1, Exercise 2.',
    'For locks see Vol. III, Ex. 2.', '见附录Ａ的习题2。另见习题1（附录B）。',
    '参见上册习题2和3。再看本册习题1。', 'See Chapter 1. See Exercise 3.',
    'Exercises', '1. Draw a lid.', '2. Find a hinge.', '3. Choose a lock.')
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.label]), [
    [1, 'Exercise 1'], [8, '习题1'], [9, 'Exercise 3'],
  ])
})

test('独立章标题不限定下一行的参见，折行的外章引文仍有限定', () => {
  const p = page(1, item('Chapter 3', 40, 680), item('See Exercise 1 for the red loop.', 40, 660),
    item('For the blue loop in Chapter 2,', 40, 640), item('see Exercise 2 on knots.', 40, 620),
    item('Exercises', 40, 600), item('1. Draw a loop.', 40, 580), item('2. Measure the blue loop.', 40, 560))
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.label]), [[1, 'Exercise 1']])
})

test('文献号限定整串简单题号，方括号外的本章习题和同号例题仍可点', () => {
  const p = chapterRows(1, 'Chapter 2', 'Example 1. A blue dial.',
    'See Exercises 1 and 2 of [7].', 'Compare Exs. 1, 2(a) in Ref. [9].',
    'See [7, Exercise 2]. Try Exercise 1.', 'See [8, Ex. 1].', 'Compare Exercise 2 in [7, p. 56].',
    'Exercises', '1. Find the hour.', '2. Draw the hands.')
  const { links } = read([p])
  assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.label, l.target.label]), [
    [3, 'Exs. 1', 'Example 1'], [4, 'Exercise 1', '1'], [5, 'Ex. 1', 'Example 1'],
  ])
})

test('卷级书签下中英文章节标题隔开题组，同章多段节号共用章末题', () => {
  const options = { outline: [{ title: 'Folding', page: 1, depth: 0 }] }
  for (const [first, second, same] of [
    ['§1.1 Walls', '§1.2 Roofs', true],
    ['§1.1 Walls', '§2.1 Boats', false],
    ['Chapter 1. Walls', 'Section 2.1 Boats', false],
    ['Chapter 1 Walls', 'Chapter 2: Boats', false],
    ['Chapter I: Walls', 'Chapter II: Boats', false],
    ['Chapter I: Walls', '§1.2 Roofs', true],
    ['§1.1纸墙', '§1.2屋顶', true],
    ['第十一章 纸墙', '§11.2 屋顶', true],
    ['第一章 纸桥', '第二章纸船', false],
    ['第一章 纸桥', '第二节纸船', false],
  ]) {
    const a = chapterRows(1, first, 'For walls try Exercise 1.')
    const b = chapterRows(2, second, 'For folds try Exercise 2.', 'Exercises', '1. Draw a fold.', '2. Find the crease length.')
    const { links } = read([a, b], options)
    assert.deepEqual([...links].map(([page, ls]) => [page, ls.map(l => l.target.number)]),
      same ? [[1, ['1']], [2, ['2']]] : [[2, ['2']]], first + ' / ' + second)
  }
})

test('正文缺章标题时用书签章号核对首个多段节号，归属不明的上文不借题号', () => {
  const a = chapterRows(1, 'For boxes try Exercise 1.')
  const b = chapterRows(2, '§2.1 Lids', 'For lids try Exercise 2.', 'Exercises', '1. Draw a lid.', '2. Find its area.')
  for (const [title, same] of [['Chapter 1 Boxes', false], ['Chapter 2 Boxes', true], ['第二章纸盒', true],
    ['Chapter II: Boxes', true], ['Volume 1', false]]) {
    const { links } = read([a, b], { outline: [{ page: 1, title, depth: 0 }] })
    assert.deepEqual([...links].map(([p, ls]) => [p, ls.map(l => l.target.number)]),
      same ? [[1, ['1']], [2, ['2']]] : [[2, ['2']]], title)
  }
})

test('书签指向页中的新章时，以首个节标题分界，页首上文不能借新章的题', () => {
  const a = chapterRows(1, '第一章 纸灯', '习题', '1. 画出灯架。', '2. 求灯罩面积。')
  const b = chapterRows(2, '灯罩面积见习题2。', '§2.1 纸船', '船底见习题1。', '§2.2 船舷',
    '船舷见习题2。', '习题', '1. 画出船底。', '2. 计算船舷高度。')
  const outline = [{ page: 1, title: '第一章 纸灯', depth: 0 }, { page: 2, title: '第二章 纸船', depth: 1 }]
  const { links } = read([a, b], { outline })
  assert.deepEqual(links.get(2).map(l => [l.segments[0].item, l.target.page, l.target.number]),
    [[2, 2, '1'], [4, 2, '2']])
})

test('同章换节时结束上组回指，只有一组章末题时保留跨节前引', () => {
  const outline = [{ page: 1, title: '第一章 纸艺', depth: 0 }]
  const start = ['第一章 纸艺', '§1.1 纸扇']
  const end = ['习题', '1. 画出船底。', '2. 用习题1的图求面积。']
  for (const title of ['§1.2纸船', '1.2.1 纸船的折法与装饰', '1.2', '1.2: 纸船', '§1.2：纸船',
    'Section 1.2: Boats', 'Section 1.2. Boats', '§1.2. Boats']) {
    const p = chapterRows(1, ...start, '习题', '1. 画出扇面。', '2. 求扇面面积。', title, '船底见习题1。', ...end)
    const { links, definitions } = read([p], { outline })
    assert.deepEqual(links.get(1).map(l => [l.segments[0].item, l.target]), [[9, definitions[2]]], title)
  }
  const one = chapterRows(1, ...start, '画法见习题1。', '§1.2纸船', ...end)
  const { links, definitions } = read([one], { outline })
  assert.deepEqual(links.get(1).map(l => l.target), [definitions[0], definitions[0]])
})

test('正文回顾中紧贴汉字的节号不划分题组', () => {
  const p = chapterRows(1, '§3.1 木箱', '参见习题1。', '§2.1介绍过的榫头，在这里也可使用',
    '§1.2关于箱底的说明同样适用.', '习题', '1. 画出木箱。', '2. 求箱盖面积。')
  const { links } = read([p], { outline: [{ page: 1, title: '木工', depth: 0 }] })
  assert.deepEqual(links.get(1).map(l => l.label), ['习题1'])
})

test('正文缩进的段首节号不换章，同样缩进的居中节标题仍能换章', () => {
  for (const [title, expected] of [['§3.2 木桌', ['1', '2']], ['§4.1 木桌', ['2']]]) {
    const p = page(1, item('§3.1 木板', 40, 670), item('木板长度的算法和图解见习题1。', 40, 640, 168),
      item('§1.2 给出了另一种算法', 64, 610), item('若将木板拼成方桌就要另算面积', 40, 580, 168),
      item(title, 64, 550, 120), item('桌面面积见习题2。', 40, 520), item('习题', 40, 490),
      item('1. 求木板长度。', 40, 460), item('2. 计算桌面面积。', 40, 430))
    const { links } = read([p], { outline: [{ title: '木工', page: 1, depth: 0 }] })
    assert.deepEqual(links.get(1).map(l => l.target.number), expected)
  }
})

test('中文段首排满一行或折行引文以句点收尾时，行首章号不截断本章习题', () => {
  const a = page(1, item('第三章纸灯', 40, 670), item('灯罩见习题2。', 40, 640),
    item('第一章介绍了怎样从方纸中剪出一个圆形', 64, 610, 216),
    item('这里把圆形折成灯罩（也可参见另一本书的', 40, 590, 240),
    item('第五章前两节).', 40, 570), item('习题', 40, 540),
    item('1. 画出灯架。', 40, 510), item('2. 求灯罩半径。', 40, 480))
  const { links } = read([a], { outline: [{ title: '纸艺', page: 1, depth: 0 }] })
  assert.deepEqual(links.get(1).map(l => l.label), ['习题2'])
})

test('题内不跳回本题，附录不续号，无标题重新起号时也不从前文猜题组', () => {
  const rows = ['Chapter 4', 'For cups try Exercise 2.', 'Exercises', '1. Draw a cup.',
    '2. Compare Exercise 1 and 2.', 'Use Exercise 2 for the rim.', 'Table 4.1. Data for Exercise 2.']
  const appendix = read([chapterRows(1, ...rows, 'Appendix B', '3. Use Exercise 2 for the lid.')])
  assert.deepEqual(appendix.definitions.filter(d => d.kind === 'exercise').map(d => d.number), ['1', '2'])
  assert.deepEqual(appendix.links.get(1).map(l => [l.segments[0].item, l.target.number]), [[1, '2'], [4, '1'], [6, '2']])
  const restart = read([chapterRows(1, ...rows, '1. Find a lid.', '2. Draw a rim.')])
  assert.deepEqual(restart.links.get(1).map(l => l.target.number), ['1', '2'])
})

test('有书签时独立节号仍分组，单独的习题书签不能给同页上文划章', () => {
  const tail = ['Exercises', '1. Draw a box.', '2. Measure the base.']
  const p = chapterRows(1, 'Chapter 4', 'Section 1', 'For lids use Exercise 2.', 'Section 2', 'For boxes try Exercise 1.', ...tail)
  const { links } = read([p], { outline: [{ title: 'Chapter 4', page: 1, depth: 0 }] })
  assert.deepEqual(links.get(1).map(l => l.label), ['Exercise 1'])
  const unknown = read([chapterRows(1, 'For lids try Exercise 2.', ...tail)], { outline: [{ title: 'Exercises', page: 1, depth: 1 }] })
  assert.equal(unknown.links.size, 0)
})

// 三节都能从引用找到唯一的无号陈述和序号题，另用第 4 节检查歧义。
const sectionPages = () => [1, 2, 3].map(n => chapterRows(n, 'Section ' + n, n + '.1. Folding',
  'Theorem. A folded strip fits.', 'Exercises', '1. Draw a strip.', '2. Find the width.'))
const sectionCites = () => chapterRows(5, ...[1, 2, 3].map(n => 'For tabs use Theorem ' + n + '.1 and for folds try Exercise ' + n + '.2.'))

test('按小节号找唯一的同类无号陈述，按节号和题序找题头，两种读法可同号', () => {
  const main = page(4, item('4. Paper shapes', 180, 660), item('4,1, Creases', 40, 620),
    item('Lemma. The crease is straight.', 56, 590), item('4.2. Pockets', 40, 550),
    item('Theorem (Pocket). Each fold makes a pocket.', 56, 520), item('Lemma. Pockets nest.', 56, 490),
    item('1, 2, or 3 folds suffice.', 40, 470), item('Exercises', 180, 450),
    item('1. Fold a sheet.', 40, 430), item('2. Find the pocket depth.', 40, 410))
  const refs = page(6, item('By Lemma 4.1, see Theorem', 40, 660), item('4.2(c).', 40, 643),
    item('See Lemma 4.2 and Exercise 4.2.', 40, 590), item('For tabs see Proposition 4.2 and (4.2).', 40, 550))
  const { links, definitions } = read([refs, sectionCites(), main, ...sectionPages().reverse()])
  assert.deepEqual(links.get(6).map(l => [l.label, l.target.kind, l.target.number, l.target.page, l.target.y]), [
    ['Lemma 4.1', 'lemma', '4.1', 4, 602], ['Theorem 4.2', 'theorem', '4.2', 4, 532],
    ['Lemma 4.2', 'lemma', '4.2', 4, 502], ['Exercise 4.2', 'exercise', '2', 4, 422],
  ])
  assert.equal(links.get(6)[1].segments.length, 2)
  assert.equal(links.get(6)[1].target.label, 'Theorem (Pocket)')
  assert.ok(links.get(6).every(l => definitions.includes(l.target)))
  assert.equal(definitions.filter(d => d.page === 4 && d.kind === 'exercise').length, 2)
  assert.deepEqual(links.get(5).map(l => l.target.page), [1, 1, 2, 2, 3, 3])
})

test('分开核对两种编号习惯，少于三节有印证时不借号；有明印的编号走原规则', () => {
  const pages = sectionPages()
  const sparse = chapterRows(6, 'See Theorem 1.1, Theorem 2.1 and Theorem 1.1.', 'Use Exercise 3.2 twice.')
  assert.equal(read([...pages, sparse]).links.size, 0)
  const refs = chapterRows(6, 'By Theorem 1.1, Theorem 2.1 and Theorem 3.1.', 'For tabs try Exercise 1.2.')
  assert.deepEqual(read([...pages, refs]).links.get(6).map(l => l.target.kind), ['theorem', 'theorem', 'theorem'])
  const explicit = chapterRows(4, 'Theorem 1.1. Only circles fit.', 'Exercise 2.2. Find the area.')
  const { links } = read([...pages, explicit, sectionCites()])
  assert.deepEqual(links.get(5).map(l => [l.label, l.target.page]), [['Theorem 1.1', 4], ['Exercise 2.2', 4]])
})

test('重复的节号、小节号、同类陈述和题组不选其一，其他节仍可点', () => {
  const refs = chapterRows(6, 'See Theorem 4.1 and Lemma 4.1.', 'For loops use Exercise 4.2.')
  const head = ['§4 Weaving', '4.1. Knots', 'Theorem. The knot holds.', 'Lemma. A loop fits.']
  const tail = ['Exercises', '1. Draw a knot.', '2. Find another knot.']
  for (const [more, expected] of [
    [['Theorem. The knot slips.', 'Lemma A. A loop turns.'], undefined],
    [['4.1. Other knots'], undefined],
    [[...tail, ...tail], ['Theorem 4.1', 'Lemma 4.1']],
    [[...tail, '1. Make a second loop.'], ['Theorem 4.1', 'Lemma 4.1']],
    [[...tail, '§4 Ropes'], undefined],
  ]) {
    const { links } = read([...sectionPages(), chapterRows(4, ...head, ...more), sectionCites(), refs])
    assert.deepEqual(links.get(6)?.map(l => l.label), expected)
  }
})

test('前引可跨页，书眉和目录行不是小节，章界、附录、题组与坏节号截断陈述的归属', () => {
  const refs = chapterRows(4, 'By Theorem 4.1, use Lemma 4.2.', 'See Proposition 4.2 and Lemma 4.1.')
  const a = chapterRows(6, 'Section 4', '4.1. Boats', 'Theorem. The boat floats.')
  const b = page(7, item('11', 40, 770), item('Short Theorems', 180, 770), item('4.2. Hulls', 40, 749),
    item('Lemma. The hull is dry.', 40, 710), item('Appendix', 120, 670), item('Proposition. Try a sail.', 40, 630))
  const { links } = read([...sectionPages(), refs, sectionCites(), a, b])
  assert.deepEqual(links.get(4).map(l => [l.label, l.target.page]), [['Theorem 4.1', 6], ['Lemma 4.2', 7]])
  assert.equal(links.has(7), false)
  for (const boundary of ['Chapter V', 'Exercises', '5.2. Stars', '4.2. sails', '4.2. Hulls.', 'Notes']) {
    const rows = chapterRows(6, 'Section 4', '4.1. Boats ..... 20', '4.2. Hulls 21', 'Theorem. A test.',
      '4.1. Boats', boundary, 'Lemma. Another test.')
    assert.equal(read([...sectionPages(), refs, sectionCites(), rows]).links.has(4), false, boundary)
  }
  const next = chapterRows(7, 'Lemma. A mast fits.', 'Exercises', '1. Draw a mast.', '2. Find its height.')
  const bookmark = { outline: [{ title: 'Chapter 5', page: 7, depth: 0 }] }
  const cross = chapterRows(8, 'For hulls see Theorem 4.1.', 'For sails use Lemma 4.1 and Exercise 4.2.')
  const result = read([...sectionPages(), sectionCites(), a, next, cross], bookmark)
  assert.deepEqual(result.links.get(8).map(l => l.label), ['Theorem 4.1'])
})

test('按节号补连不接外部限定、字母尾号、范围、普通小数和修复号', () => {
  const refs = chapterRows(6, 'See [7, Theorem 1.1] and Exercise 2.2 of [9].', 'Use Theorem 3.1(a), Chap. IV.',
    'See Theorem 1.1A, Theorem 1.1 A, and Theorem 1-1.', 'Use Exercises 1.2–2.2.',
    'See (1.1), Figure 2.1, Theorem 2.l and Example 2.2.', 'Use Exercise 1.2 in Appendix B.',
    'See Theorem 3.1 of Reed [6].', 'Use Theorem 2.1 and Theorem 1.1 of Chapter IV.',
    'For kites see Theorem 1.1(a) to 2.1.',
    'By Theorem 2.1(b) we obtain a square. 见习题３．２。')
  const { links } = read([...sectionPages(), sectionCites(), refs])
  assert.deepEqual(links.get(6).map(l => l.label), ['Theorem 2.1', '习题３．２'])
})

test('推论按小节号明引才补连，指向某条定理的推论不改连定理本身', () => {
  const main = chapterRows(4, '第4节 纸艺', '§4.1 盒盖', '定理：纸盒可以合上。', '推论：两边等长。',
    '§4.2', 'PROPOSITION. A square is enough.')
  const refs = chapterRows(6, '由定理4.1的推论可知。另见推论4.1。', 'Use Corollary B of Theorem 1.1.',
    'See Corollaries A, B of Theorem 2.1.', 'Apply the Corollary to the Proposition 4.2.',
    'For the corners see Theorem 3.1, Corollary B.',
    'Compare Proposition 4.2 with 定理４．１。')
  const { links } = read([...sectionPages(), main, sectionCites(), refs])
  assert.deepEqual(links.get(6).map(l => [l.label, l.target.label, l.target.y]), [
    ['推论4.1', '推论', 614], ['Proposition 4.2', 'PROPOSITION', 562], ['定理４．１', '定理', 640],
  ])
})

test('节号引用不跳回题头或陈述自身，同一行提到的其他节仍可点', () => {
  const main = chapterRows(4, '§4 Lanterns', '4.1. Panels', 'Lemma. Compare Lemma 4.1 with Theorem 2.1.',
    'Exercises', '1. Compare Exercise 4.1 with Exercise 3.2.', '2. For panels use Exercise 4.1.')
  const { links } = read([...sectionPages(), main, sectionCites(), chapterRows(6, 'See Lemma 4.1.')])
  assert.deepEqual(links.get(4).map(l => [l.segments[0].item, l.label]), [
    [2, 'Theorem 2.1'], [4, 'Exercise 3.2'], [5, 'Exercise 4.1'],
  ])
  assert.equal(links.get(6)[0].target.page, 4)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createReferenceIndex } from '../src/reader/references.ts'
import { deserializeReferences, packReferences, referenceSignature, serializeReferences, unpackReferences } from '../src/reader/reference-cache.ts'

function item(str, x, y, width = str.length * 6, height = 12, fontName = 'Body') {
  return { str, transform: [height, 0, 0, height, x, y], width, height, fontName }
}
const page = (n, ...items) => ({ page: n, items, view: [0, 0, 600, 800] })
function read(pages, options) {
  const index = createReferenceIndex(options)
  for (const page of pages) index.addPage(page)
  const result = index.finish()
  const raw = serializeReferences(result.links, 'fixture')
  assert.deepEqual(deserializeReferences(raw, 'fixture', Math.max(...pages.map(p => p.page))), result.links)
  return result
}

test('索引格式、PDF.js 版本、文件指纹、页数或实际内容变化均触发缓存未命中', async () => {
  const pdf = { fingerprints: ['original', null], numPages: 2 }
  const bytes = Uint8Array.of(7, 9)
  const signature = await referenceSignature(pdf, '6.4', bytes)
  const raw = serializeReferences(new Map(), signature)
  assert.deepEqual(deserializeReferences(raw, signature, 2), new Map())
  const older = JSON.parse(raw)
  older[0]--
  assert.equal(deserializeReferences(JSON.stringify(older), signature, 2), null)
  for (const changed of [
    referenceSignature(pdf, '6.5', bytes),
    referenceSignature({ ...pdf, fingerprints: ['other', null] }, '6.4', bytes),
    referenceSignature({ ...pdf, fingerprints: ['original', 'updated'] }, '6.4', bytes),
    referenceSignature({ ...pdf, numPages: 3 }, '6.4', bytes),
    referenceSignature(pdf, '6.4', Uint8Array.of(7)),
    referenceSignature(pdf, '6.4', Uint8Array.of(9, 7)),
  ]) assert.equal(deserializeReferences(raw, await changed, 2), null)
})

test('损坏的设置值、目标或文字区间可安全回退', () => {
  const { links } = read([page(1, item('Lemma 2.1. A bound.', 45, 680), item('See Lemma 2.1.', 45, 600))])
  const raw = serializeReferences(links, 'fixture')
  for (const invalid of [null, '', '[', '{}']) assert.equal(deserializeReferences(invalid, 'fixture', 1), null)
  for (const damage of [
    value => { value[2][0][3] = 0 },
    value => { value[2][0][6] = null },
    value => { value[3][0][1][0][0] = 99 },
    value => { value[3][0][1][0][3] = -1 },
    value => { value[3][0][1][0].pop() },
  ]) {
    const value = JSON.parse(raw)
    damage(value)
    assert.equal(deserializeReferences(JSON.stringify(value), 'fixture', 1), null)
  }
})

test('小索引直接入库，超出 1 MiB 的 UTF-8 值压缩后仍可无损读回', async () => {
  const raw = serializeReferences(new Map(), 'fixture')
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

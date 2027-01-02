import test from 'node:test'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { writePdf } from '../scripts/ui-check/lib.mjs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { buildReferenceIndex } from '../src/reader/ref-links.ts'
import { extract } from '../src/reader/mathlink/extract.ts'
import { resolve } from '../src/reader/mathlink/resolve.ts'
import { predict } from '../src/reader/mathlink/trees.ts'
import { createJob, supplement } from '../src/reader/mathlink/client.ts'
import { deserializeReferences, serializeReferences } from '../src/reader/reference-cache.ts'

const item = (str, x, y, fontName) => ({ str, width: str.length * 9, height: 12, transform: [12, 0, 0, 12, x, y], fontName })
const page = (page, ...items) => ({ page, items, view: [0, 0, 600, 800] })

test('十一组树在相同 float32 输入上与 LightGBM 4.7.0 原始推理值一致', () => {
  // 由原推理包的 Booster.predict 对同一非恒定向量算出，独立于树导出和 JS 实现。
  for (const [name, width, ...expected] of [
    ['role', 76, 0.8526655334593592, 0.13450169625812114, 0.01283277028251948],
    ['pair', 72, 0.24511681438924912],
    ['order', 59, 0.9871363471781569],
    ['verify', 164, 0.6779466282518469],
    ['winner', 120, 0.24905347244271642],
    ['scan', 126, 0.01042192305601198],
    ['brackets', 103, 0.6246639090793628],
    ['recovery', 150, 0.16503764559514333],
    ['clauses', 157, 0.0630604865496532],
    ['pairing', 113, 0.09005817088280296],
    ['slides', 74, 0.01800757636366032],
  ]) {
    const actual = predict(
      name,
      Array.from({ length: width }, (_, i) => (((i * 7) % 19) - 5) / 7)
    )
    assert.equal(actual.length, expected.length)
    actual.forEach((p, i) => assert.ok(Math.abs(p - expected[i]) < 1e-12, name))
  }
})

test('实际 PDF.js 文字项，模型补出上一定理，已有定理引用不变且不污染图谱', async () => {
  const lines = [
    '定理 1.1 有限个有限集的并是有限集。',
    '证明  利用数学归纳法可得。',
    '由上一定理可知，此集合是有限集。',
    '再由定理 1.1 可知，所求结论成立。',
  ]
  const data = new Uint8Array(writePdf([lines.map((text, i) => ({ text, size: 13, x: 52, y: 635 - i * 35 }))]))
  const task = getDocument({
    data,
    verbosity: 0,
    cMapPacked: true,
    cMapUrl: fileURLToPath(new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url)).replaceAll('\\', '/'),
  })
  try {
    const rows = []
    const rules = await buildReferenceIndex(
      await task.promise,
      [],
      () => false,
      () => {},
      (page, arranged) => rows.push(...extract(page, arranged))
    )
    const before = rules.links.get(1)
    assert.equal(before.length, 1)
    const additions = resolve(rows)
    const { links, count, delta } = supplement(rules.links, additions)
    assert.equal(count, 1)
    assert.equal(before.length, 1)
    assert.equal(links.get(1)[0], before[0])
    assert.equal(links.get(1)[1].label, '上一定理')
    assert.equal(links.get(1)[1].target.number, '1.1')
    const id = JSON.stringify([['test'], 1, 10, 'aaa'])
    assert.equal(delta.get(1).length, 1)
    const raw = serializeReferences(rules, id, '6.4', false, undefined, delta)
    const graph = deserializeReferences(raw, id, '6.4', 1)
    assert.equal(graph.model, undefined)
    assert.deepEqual(graph.links, rules.links)
    const stored = deserializeReferences(raw, id, '6.4', 1, true)
    assert.equal(supplement(stored.links, stored.model).count, 1)
    assert.equal(deserializeReferences(raw, id, '6.4|ocr:zh', 1, true), null)
    const old = JSON.parse(raw)
    old[6][0] = 'older'
    const stale = deserializeReferences(JSON.stringify(old), id, '6.4', 1, true)
    assert.equal(stale.stale, true)
    assert.equal(stale.model, undefined)
    assert.deepEqual(stale.links, rules.links)
  } finally {
    await task.destroy()
  }
})

test('图注不吞掉下一道题的编号，正文里的跨行引用保留两行位置', () => {
  const hits = extract(page(1, item('图 1.10 题 1.8 用图', 180, 700), item('1.9 求速度。', 40, 682),
    item('与前文一致（见习', 40, 610), item('题1.9）。', 40, 592)))
  assert.deepEqual(hits.filter(x => x.num === '1.9').map(x => [x.form, x.kind, x.segments.map(s => s.item)]), [
    ['bare', 'unknown', [1]], ['explicit', 'exercise', [2, 3]],
  ])
})

test('多块 OCR 和全角括号保持 PDF.js 原始文字偏移，不把函数参数当引用', () => {
  const rows = extract(
    page(
      1,
      item('（1.2）', 502, 710, 'ocr'),
      item('由（ 1', 45, 635, 'ocr'),
      item('.2 ）可得', 81, 635, 'ocr'),
      item('f(3)', 45, 520, 'ocr'),
      item('(3)', 502, 440, 'ocr')
    )
  )
  assert.ok(rows.every((x) => x.scan))
  const link = resolve(rows)
    .get(1)
    .find((x) => x.target.number === '1.2')
  assert.deepEqual(link.segments, [
    { item: 1, start: 1, end: 4 },
    { item: 2, start: 0, end: 4 },
  ])
  assert.equal(link.target.x, 502)
  assert.equal(
    resolve(rows)
      .get(1)
      .some((x) => x.segments[0].item === 3),
    false
  )
})

test('跨页具名引用保留实际目标页和栏，未指定方向的模糊表达不参与', () => {
  const rows = [
    ...extract(page(1, item('Theorem 1.1 (Mean Value Theorem). Suppose f is continuous.', 50, 660))),
    ...extract(page(2, item('By the Mean Value Theorem, we have this identity.', 50, 610), item('由这个结论可知。', 40, 500))),
  ]
  const [link] = resolve(rows).get(2)
  assert.equal(link.target.page, 1)
  assert.equal(link.target.column[0], 50)
  assert.equal(link.label, 'Mean Value Theorem')
  assert.ok(!rows.some((r) => r.text.includes('这个结论')))
})

test('模型只填未占用的字区间，重叠时保留规则原目标并拒绝重复候选', () => {
  const hit = (start, end, page) => ({ segments: [{ item: 1, start, end }], target: { page } })
  const rules = new Map([[1, [hit(1, 6, 2)]]])
  const { links, count } = supplement(rules, new Map([[1, [hit(4, 7, 3), hit(6, 9, 4), hit(6, 9, 4)]]]))
  assert.equal(count, 1)
  assert.deepEqual(
    links.get(1).map((x) => x.target.page),
    [2, 4]
  )
  assert.equal(rules.get(1).length, 1)
})

test('扩展候选保留原文并处理中文数词、罗马数字、边栏代码与 OCR 混淆', () => {
  for (const [title, mention, label] of [
    ['定理十二 设向量空间为有限维。', '由定理十二可知该命题成立。', '定理十二'],
    ['Proposition XV. Let a be a real number.', 'Apply Proposition XV to this example.', 'Proposition XV'],
    ['Satz IV. Es sei x positiv.', 'Es folgt nun aus Satz IV.', 'Satz IV'],
    ['Théorème 3.2. Soit X un espace.', 'D’après le Théorème 3.2, on a donc ce cas.', 'Théorème 3.2'],
    ['07AZ Lemma 6.4. Let X be normal.', 'The bound follows from Lemma 6.4.', 'Lemma 6.4'],
    ['定理 1.2 设集合非空', '根据定理 l.2 即可得到以下结论。', '定理 l.2'],
  ]) {
    const result = resolve([...extract(page(1, item(title, 55, 675))), ...extract(page(2, item(mention, 55, 620)))])
    const refs = result.get(2) ?? []
    assert.equal(refs.length, 1, title)
    assert.equal(refs[0].target.page, 1)
    assert.equal(refs[0].label, label)
    assert.equal(refs[0].segments.map((s) => mention.slice(s.start, s.end)).join(''), label)
  }
})

test('明确章号时按章区分同号定理，缺章时放弃，文献引用不补', () => {
  const run = (text) =>
    resolve([
      ...extract(page(1, item('第1章 子空间', 55, 675), item('定理二 设 K 是子空间。', 55, 629))),
      ...extract(page(2, item('第2章 向量', 55, 675), item('定理二 设 a 是一个向量。', 55, 629), item(text, 55, 583))),
    ]).get(2) ?? []
  assert.equal(run('依据第一章的定理二可知。')[0]?.target.page, 1)
  assert.equal(run('依据第2章的定理二可知。')[0]?.target.page, 2)
  assert.deepEqual(run('依据第3章的定理二可知。'), [])
  assert.deepEqual(run('请见文献[8]中的定理二。'), [])
  const titles = extract(page(1, item('定理一  两数乘积的上界', 45, 601), item('计算不等式两边的差。', 45, 560)))
  assert.deepEqual(
    titles.filter((t) => t.num).map((t) => t.text),
    ['定理一']
  )
})

test('等价证明中两个方向都回到分项标题，跳过函数参数与置换', () => {
  const body = [
    '命题 2.1 下列条件等价。',
    '(1) 此空间是紧的。',
    '(2) 每个开覆盖有有限子覆盖。',
    '证明 (1) ⇒ (2)。',
    '(2) ⇒ (1) 显然。',
    '函数 f(1) = g(2)。',
    '置换 (12)(3) 作用于集合。',
  ]
  const refs = resolve(extract(page(1, ...body.map((s, i) => item(s, 55, 720 - i * 30, 'ocr'))))).get(1)
  assert.deepEqual(refs.map((r) => [r.segments[0].item, r.label, r.target.y]).sort(), [
    [3, '(1)', 702],
    [3, '(2)', 672],
    [4, '(1)', 702],
    [4, '(2)', 672],
  ])
})

test('编号在标题之前的扫描件，漏掉小数点时需要唯一对应标题', () => {
  const scan = (...body) =>
    (resolve(extract(page(1, ...body.map((s, i) => item(s, 55, 720 - i * 30, 'ocr'))))).get(1) ?? []).filter(
      (r) => r.segments[0].item === body.length - 1
    )
  const headings = ['4.13 定义 设集合非空。', '4.14 定理 设集合紧。', '4.15 定理 每个连续函数有界。']
  const mention = '证 根据定理 4 15,所求结论成立。'
  assert.equal(scan(...headings, mention)[0]?.target.number, '4.15')
  assert.deepEqual(scan(...headings, headings[2], mention), [])
  assert.deepEqual(scan(...headings, '证 根据定理 4 19,所求结论成立。'), [])
})

test('取消或 Worker 出错都会结束等待并释放线程', async () => {
  const original = globalThis.Worker
  let worker
  globalThis.Worker = class {
    constructor() {
      worker = this
    }
    postMessage() {}
    terminate() {
      this.terminated = true
    }
  }
  try {
    for (const cause of ['cancel', 'error']) {
      const controller = new AbortController()
      const job = createJob(controller.signal)
      const pending = job.result()
      if (cause === 'cancel') controller.abort()
      else worker.onerror(new Error())
      assert.equal(await pending, null)
      assert.ok(worker.terminated)
    }
  } finally {
    if (original === undefined) delete globalThis.Worker
    else globalThis.Worker = original
  }
})

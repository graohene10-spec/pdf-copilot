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

test('八组树在相同 float32 输入上与 LightGBM 4.7.0 原始推理值一致', () => {
  // 由原推理包的 Booster.predict 对同一非恒定向量算出，独立于树导出和 JS 实现。
  for (const [name, width, ...expected] of [
    ['role', 76, 0.8526655334593592, 0.13450169625812114, 0.01283277028251948],
    ['pair', 72, 0.24511681438924912],
    ['order', 59, 0.9871363471781569],
    ['verify', 164, 0.6779466282518469],
    ['winner', 120, 0.24905347244271642],
    ['scan', 126, 0.01042192305601198],
    ['brackets', 103, 0.6246639090793628],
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

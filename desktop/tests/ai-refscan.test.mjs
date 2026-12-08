import test from 'node:test'
import assert from 'node:assert/strict'
import { CHUNK_PAGES, anchorPage, bookOf, chunkOf, deserializeChunk, deserializeManifest, estimateTokens, mergeLinks, numberKey, pagePrompt, parseMentions, reanchorPage, scannedLinks, serializeChunk, serializeManifest, textSize, tokenText, unreachable } from '../src/reader/ai-refscan.ts'

// 合成的书页：每个文字项一段字，宽度按字数算（汉字宽一倍），同一行的 y 相同。
function item(str, x, y, width = [...str].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? 12 : 6), 0), height = 12) {
  return { str, transform: [height, 0, 0, height, x, y], width, height, fontName: 'Body' }
}
const page = (n, ...items) => ({ page: n, items, view: [0, 0, 600, 800] })
/** 一行一项，从上往下排。 */
const lines = (n, ...texts) => page(n, ...texts.map((text, i) => item(text, 60, 700 - i * 20)))
const mention = (line, kind, number, text, role = 'citation') => ({ line, kind, number, text, role })
const spanText = (p, segments) => segments.map(s => p.items[s.item].str.slice(s.start, s.end)).join('|')

test('行号：先左栏后右栏、自上而下从 1 数，制表换成两个空格；没有字的页是空串', () => {
  const left = ['Theorem 2.1. Let X be a', 'compact space and f a', 'continuous map on it.', 'Then f attains its max.', 'Proof. Apply Lemma 1.3', 'to the cover by balls.']
  const right = ['By Theorem 2.1 the image', 'of a compact set is closed', 'and bounded; see also', 'Exercise 2.4 for the', 'converse in metric spaces', 'with the usual distance.']
  const p = page(3, ...left.map((t, i) => item(t, 50, 700 - i * 16, 230)), ...right.map((t, i) => item(t, 320, 700 - i * 16, 230)),
    item('x + y = z', 120, 580, 54), item('(2.1)', 520, 580, 30))
  const prompt = pagePrompt(p).split('\n')
  assert.equal(prompt[0], 'Page 3:')
  assert.deepEqual(prompt.slice(1, 7), left.map((t, i) => `${i + 1}: ${t}`))
  assert.equal(prompt[7], '7: x + y = z')
  assert.equal(prompt[8], '8: By Theorem 2.1 the image')
  assert.equal(prompt.length, 1 + 13 + 1)
  assert.equal(prompt.at(-1), '14: (2.1)')
  const single = pagePrompt(page(4, item('x + y = z', 60, 600, 54), item('(2.1)', 520, 600, 30)))
  assert.equal(single, 'Page 4:\n1: x + y = z  (2.1)')
  assert.equal(pagePrompt(page(5, item('  ', 60, 600))), '')
  assert.deepEqual(textSize('第 1 章 Groups（一）'), [15, 5])
})

test('回答：取最外层的 {...}，编号是数字也收，字段不全的条目丢掉，不是 JSON 就算没答上', () => {
  const content = '好的：\n```json\n{"mentions":[{"line":3,"kind":"theorem","number":2.7,"text":"Theorem 2.7","role":"citation"},{"line":"4","kind":"lemma","number":"1","text":"Lemma 1","role":"citation"},{"line":5,"kind":"equation"}]}\n```'
  assert.deepEqual(parseMentions(content), [mention(3, 'theorem', '2.7', 'Theorem 2.7')])
  assert.deepEqual(parseMentions('{"mentions": []}'), [])
  assert.equal(parseMentions('{"mentions": [{"line": 1, '), null)
  assert.equal(parseMentions('{"items": []}'), null)
  assert.equal(parseMentions('没有找到'), null)
})

test('落点：所说那一行、上下一行、折开的两行里按原文找，规整空白和全角；同行重复的依次落下，找不到的丢掉', () => {
  const p = lines(9,
    '由定理 2.1 可知距离函数连续。',        // 1
    'Combining this with Theorem',          // 2
    '2.29 we get (2.3) and again (2.3).',   // 3
    '再由式 (1 .2) 与（３．１）得',           // 4
    'Lemma 4.2. Every bounded set',         // 5
    'Chapter 3 begins here.')               // 6
  const mentions = [
    mention(1, 'theorem', '2.1', '定理 2.1'),
    mention(2, 'theorem', '2.29', 'Theorem 2.29'),
    mention(3, 'equation', '2.3', '(2.3)'),
    mention(3, 'equation', '2.3', '(2.3)'),
    mention(3, 'equation', '1.2', '(1.2)'),          // 实在第 4 行：上下一行里找到
    mention(4, 'equation', '3.1', '(3.1)'),
    mention(5, 'lemma', '4.2', 'Lemma 4.2', 'statement'),
    mention(6, 'chapter', '3', 'Chapter 3'),
    mention(6, 'theorem', '9.9', 'Theorem 9.9'),     // 原文里没有：丢掉
    mention(1, 'theorem', '2.1', '2.1', 'other'),
  ]
  const record = anchorPage(p, mentions)
  assert.deepEqual(record.anchors.map(a => [a.mention, a.row, spanText(p, a.segments)]), [
    [0, 0, '定理 2.1'], [1, 1, 'Theorem|2.29'], [2, 2, '(2.3)'], [3, 2, '(2.3)'], [4, 3, '(1 .2)'], [5, 3, '（３．１）'], [6, 4, 'Lemma 4.2'],
  ])
  const [first, second] = record.anchors.filter(a => a.mention === 2 || a.mention === 3)
  assert.ok(first.segments[0].start < second.segments[0].start)
  assert.deepEqual(record.anchors[6].spot, { x: 60, y: 700 - 4 * 20 + 12, column: [60, Math.max(...p.items.map(i => i.transform[4] + i.width))] })
  assert.ok(record.anchors.slice(0, 6).every(a => !a.spot))
  // 只记条目所在的行，外加这一页的行数。
  assert.equal(record.count, 6)
  assert.deepEqual([...record.lines.keys()].sort(), [1, 2, 3, 4, 5])
  assert.equal(record.lines.get(4), p.items[3].str)
})

test('重新落点：pdf.js 换版本后行号、文字项都变了，按存下的行原文找回，不用再问模型', () => {
  const before = lines(2, '第一行没有引用', '由定理 2.1 可知', 'see (2.3) below', '定理 2.1 设 X 紧')
  const record = anchorPage(before, [mention(2, 'theorem', '2.1', '定理 2.1'), mention(3, 'equation', '2.3', '(2.3)'), mention(4, 'theorem', '2.1', '定理 2.1', 'statement')])
  // 新版本：页顶多认出一行页眉，文字项的次序也变了。
  const after = page(2, item('第 2 页', 60, 740), ...before.items.slice().reverse())
  const moved = reanchorPage(after, deserializeChunk(serializeChunk('b', [[2, record]]), 'b').get(2))
  assert.deepEqual(moved.anchors.map(a => [a.mention, a.row, spanText(after, a.segments)]), [[0, 2, '定理 2.1'], [1, 3, '(2.3)'], [2, 4, '定理 2.1']])
  assert.deepEqual(moved.lines, record.lines)
  assert.deepEqual(moved.mentions, record.mentions)
  assert.equal(moved.anchors[2].segments[0].item, 1)
})

test('编号键：去空白括号、点号统一，OCR 认错的字母改回数字，撇号从原文补', () => {
  assert.equal(numberKey('2.7', 'Theorem 2.7'), '2.7')
  assert.equal(numberKey('1 .2', '(1 .2)'), '1.2')
  assert.equal(numberKey('３．１', '（３．１）'), '3.1')
  assert.equal(numberKey('7,64', '(7,64)'), '7.64')
  assert.equal(numberKey('4.1 l', 'Theorem 4.1 l'), '4.11')
  assert.equal(numberKey('II.l', 'Lemma II.l'), 'II.1')
  assert.equal(numberKey('2-3', 'Figure 2-3'), '2.3')
  assert.equal(numberKey('3.4', "Examples 3.4'"), "3.4'")
  assert.equal(numberKey('3.4', 'Example 3.4″'), "3.4''")
  assert.equal(numberKey("3.3'", "3.3'"), "3.3'")
  assert.equal(numberKey('2.1', '2.1.'), '2.1')
})

/** 一页扫描结果：每条 [行, 种类, 编号, 原文, 角色]，每条各占一行。 */
function scan(n, ...rows) {
  const p = lines(n, ...rows.map(([, , , text, role]) => role === 'statement' ? `${text} 正文` : `见 ${text} 可知`))
  return [n, anchorPage(p, rows.map(([, kind, number, text, role], i) => mention(i + 1, kind, number, text, role)))]
}
const ruleTarget = (page, kind, number) => ({ kind, number, label: `${kind} ${number}`, page, x: 60, y: 600, column: [60, 500] })
const targets = links => [...links].flatMap(([page, list]) => list.map(link => `${page}:${link.label}→${link.target.page}/${link.target.kind} ${link.target.number}`))

test('配目标：AI 标的定义加未扫页上规则链接的目标；共用编号（只限定理类）、同号取最早、不带点只认前后两页、指回自己那行的不算', () => {
  const rule = new Map([[30, [{ label: 'Theorem 5.1', segments: [{ item: 0, start: 0, end: 11 }], target: ruleTarget(31, 'theorem', '5.1') }, { label: 'Lemma 1.1', segments: [{ item: 1, start: 0, end: 9 }], target: ruleTarget(10, 'lemma', '1.1') }]]])
  const scanned = new Map([
    scan(10, [0, 'lemma', '1.1', 'Lemma 1.1', 'statement'], [0, 'theorem', '2.3', 'Theorem 2.3', 'statement'], [0, 'equation', '2', '(2)', 'statement']),
    scan(12, [0, 'theorem', '2.3', 'Theorem 2.3', 'statement'], [0, 'equation', '2', '(2)', 'statement'], [0, 'example', '3.4', "Example 3.4'", 'statement']),
    scan(13, [0, 'lemma', '2.3', 'Lemma 2.3'], [0, 'equation', '2', '(2)'], [0, 'theorem', '5.1', 'Theorem 5.1'], [0, 'example', '3.4', "Examples 3.4'"], [0, 'theorem', '9.9', 'Theorem 9.9'], [0, 'exercise', '2.3', 'Exercise 2.3']),
    scan(16, [0, 'equation', '2', '(2)']),
    scan(17, [0, 'equation', '7', '(7)'], [0, 'equation', '7', '(7)', 'statement']),
    scan(18, [0, 'equation', '8', '(8)', 'statement'], [0, 'equation', '8', '式 (8)']),
  ])
  // 第 13 页的 Exercise 2.3 不配 Theorem 2.3：习题不跟定理共用编号。第 17 页：引用在定义上面一行，往后找唯一的一处；第 18 页同一行既是定义又是引用的情形见下。
  assert.deepEqual(targets(scannedLinks(scanned, rule)), [
    '13:Lemma 2.3→10/theorem 2.3',
    '13:(2)→12/equation 2',
    '13:Theorem 5.1→31/theorem 5.1',
    "13:Examples 3.4'→12/example 3.4'",
    '17:(7)→17/equation 7',
    '18:式 (8)→18/equation 8',
  ])
  assert.deepEqual([...scannedLinks(scanned, rule).keys()], [10, 12, 13, 16, 17, 18])
  // 引用和它配上的定义落在同一行：不算。
  const p = lines(20, '(4) 由 (4) 得')
  const self = new Map([[20, anchorPage(p, [mention(1, 'equation', '4', '(4)', 'statement'), mention(1, 'equation', '4', '(4)')])]])
  assert.deepEqual(targets(scannedLinks(self, null)), [])
})

test('合并：规则链接全留，同一处 AI 也认出就用 AI 的目标，AI 多认出的补上，没扫的页不动', () => {
  const t = (page, number) => ruleTarget(page, 'theorem', number)
  const link = (item, start, end, target) => ({ label: 'x', segments: [{ item, start, end }], target })
  const rule = new Map([[5, [link(0, 0, 10, t(1, '1.1')), link(1, 0, 8, t(2, '2.2'))]], [6, [link(0, 0, 5, t(3, '3.3'))]]])
  const ai = new Map([[5, [link(0, 4, 12, t(9, '1.1')), link(2, 0, 4, t(4, '4.4'))]], [7, []]])
  const merged = mergeLinks(rule, ai)
  assert.deepEqual([...merged.keys()], [5, 6, 7])
  assert.deepEqual(merged.get(5).map(l => [l.segments[0].item, l.target.page]), [[0, 9], [1, 2], [2, 4]])
  assert.equal(merged.get(6), rule.get(6))
  assert.deepEqual(merged.get(7), [])
  assert.deepEqual([...mergeLinks(null, ai)].map(([page, list]) => [page, list.length]), [[5, 2], [7, 0]])
})

test('存储：清单和分块原样读回，书变了不认；16 页一块，每页都写满引用的中文页也在 1 MiB 以内', () => {
  const book = bookOf(JSON.stringify(['6.4.299', ['a', null], 40, 1234, 'hash']))
  assert.equal(book, JSON.stringify([['a', null], 40, 1234, 'hash']))
  const manifest = { pdfjs: '6.4.299', textPages: [[1, 300, 0], [2, 1500, 600]], chunks: [0] }
  assert.deepEqual(deserializeManifest(serializeManifest(book, manifest), book), manifest)
  assert.equal(deserializeManifest(serializeManifest(book, manifest), 'other'), null)
  assert.equal(deserializeManifest(null, book), null)
  const records = [scan(1, [0, 'theorem', '2.1', '定理 2.1', 'statement'], [0, 'equation', '3', '(3)']), scan(2, [0, 'lemma', '1.1', 'Lemma 1.1'])]
  assert.deepEqual(deserializeChunk(serializeChunk(book, records), book), new Map(records))
  assert.equal(deserializeChunk(serializeChunk(book, records), 'other'), null)
  assert.deepEqual([chunkOf(1), chunkOf(16), chunkOf(17)], [0, 0, 1])
  // 最坏的情形：60 行、每行 40 个汉字，200 条引用，每行都有。
  const dense = n => {
    const rows = Array.from({ length: 60 }, (_, i) => `由定理 ${n}.${i} 与式 (${n}.${i}) 可知` + '这一段是填充用的正文'.repeat(3))
    const p = lines(n, ...rows)
    const mentions = rows.flatMap((_, i) => [mention(i + 1, 'theorem', `${n}.${i}`, `定理 ${n}.${i}`), mention(i + 1, 'equation', `${n}.${i}`, `(${n}.${i})`), ...(i < 40 ? [mention(i + 1, 'equation', `${n}.${i}`, `(${n}.${i})`, 'other')] : [])])
    return [n, anchorPage(p, mentions)]
  }
  const chunk = Array.from({ length: CHUNK_PAGES }, (_, i) => dense(i + 1))
  assert.equal(chunk[0][1].mentions.length, 120 + 40)
  assert.equal(chunk[0][1].anchors.length, 120)
  assert.ok(Buffer.byteLength(serializeChunk(book, chunk)) < 1024 * 1024)
})

test('估算：系统提示 + 字数 × 每字 token + 每页输出，中文为主的页另算；不是最低强度按思考的输出算', () => {
  assert.equal(estimateTokens([[1, 3000, 0]], true), Math.round(700 + 3000 * .33 + 250))
  assert.equal(estimateTokens([[2, 1500, 600]], true), Math.round(700 + 1500 * .65 + 400))
  assert.equal(estimateTokens([[1, 3000, 0], [2, 1500, 600]], false), Math.round(700 + 3000 * .33 + 2000 + 700 + 1500 * .65 + 3100))
  assert.equal(estimateTokens([], true), 0)
  assert.deepEqual([40, 8040, 35_000, 1_204_000].map(tokenText), ['100', '8000', '3.5 万', '120 万'])
})

test('连不上：浏览器 fetch 的 TypeError 和桌面端传输层的两句算，HTTP 错误、回答不完整、不是 JSON 不算', () => {
  assert.ok(unreachable(new TypeError('Failed to fetch')))
  assert.ok(unreachable(new Error('网络请求未能完成，请检查接口与连接')))
  assert.ok(unreachable(new Error('读取接口响应失败，请检查连接')))
  assert.ok(!unreachable(Object.assign(new Error('服务返回 HTTP 503：Server is busy'), { status: 503 })))
  assert.ok(!unreachable(new Error('回答未完整结束（length），请缩小上下文或重试。')))
  assert.ok(!unreachable(new Error('模型的回答不是 JSON。')))
  assert.ok(!unreachable(undefined))
})

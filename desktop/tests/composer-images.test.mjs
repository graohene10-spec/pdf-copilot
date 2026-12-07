import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

// workspace.ts 的相对导入不带扩展名、还有目录导入（交给 Vite 解析）：这里补上再找一次。
const hook = `export async function resolve(specifier, context, next) {
  try { return await next(specifier, context) } catch (error) {
    if (!/^\\.\\.?\\//.test(specifier)) throw error
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return next(specifier + '/index.ts', context)
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    return next(specifier + '.ts', context)
  }
}`
register('data:text/javascript,' + encodeURIComponent(hook))
// 浏览器里才有的几样：够 workspace 跑一问就行。
globalThis.window ??= globalThis
// workspace 里有几个晚些才跑的后台计时（整理记忆、存盘）：不让它们拖住测试进程。
const timer = globalThis.setTimeout
globalThis.setTimeout = (...args) => timer(...args).unref()
const wait = ms => new Promise(resolve => timer(resolve, ms))
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
const stored = new Map()
globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: key => stored.delete(key) }
// 假的模型接口：记下每次发出去的请求，回一句「好」。
const sent = []
globalThis.fetch = async (_url, options) => {
  sent.push(JSON.parse(options.body))
  return new Response('data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })
}
const { saveAiSettings, loadAiSettings } = await import('../src/ai/settings.mjs')
await saveAiSettings({ ...loadAiSettings(), provider: 'custom', baseUrl: 'http://127.0.0.1:9/v1', protocol: 'chat', model: 'mock-vision' }, '')
const ws = await import('../src/ai/workspace.ts')

const KEPT = 'data:image/png;base64,KEPT', PASTED = 'data:image/png;base64,PASTED', SHOT = 'data:image/png;base64,SHOT', PAGE = 'data:image/png;base64,PAGE'
/** 最后一次请求里用户那一问：文字和图（按次序）。 */
function lastAsk() {
  const parts = sent.at(-1).messages.at(-1).content
  return { text: parts.filter(part => part.type === 'text').map(part => part.text).join('\n'), images: parts.filter(part => part.type === 'image_url').map(part => part.image_url.url) }
}

test('images go out in the composer order: kept and pasted first, the fresh capture last', () => {
  assert.deepEqual(ws.orderImages([{ image: KEPT, framed: true }, { image: PASTED }], SHOT), { images: [KEPT, PASTED, SHOT], from: ['framed', 'own', 'framed'] })
  assert.deepEqual(ws.orderImages([{ image: PASTED }]), { images: [PASTED], from: ['own'] })
  // 同一块地方截了两遍：只发一次，留在前面那张的位置。
  assert.deepEqual(ws.orderImages([{ image: SHOT, framed: true }], SHOT), { images: [SHOT], from: ['framed'] })
})

test('the wire note labels every image by where it came from, not by position', () => {
  assert.equal(ws.imagesNote([], false), '')
  assert.equal(ws.imagesNote(['framed'], true), '\n\n[附图是用户在文档里框选的区域，问题针对它]')
  assert.equal(ws.imagesNote(['framed'], false), '\n\n[附图是用户在文档里框选的区域]')
  assert.equal(ws.imagesNote(['own'], false), '\n\n[用户附上了 1 张图片]')
  assert.equal(ws.imagesNote(['own', 'own'], true), '\n\n[用户附上了 2 张图片]')
  assert.equal(ws.imagesNote(['framed', 'own', 'framed'], false), '\n\n[共 3 张图：第 1、3 张是用户在文档里框选的区域；第 2 张是用户自己粘贴或添加的图片]')
  assert.equal(ws.imagesNote(['own', 'framed'], false), '\n\n[共 2 张图：第 2 张是用户在文档里框选的区域；第 1 张是用户自己粘贴或添加的图片]')
  assert.match(ws.imagesNote(['framed', 'framed'], false), /共 2 张图，都是用户在文档里框选的区域/)
})

test('a kept capture counts as framed and the composer holds at most six', () => {
  const kept = ws.keepImage('k', KEPT, 'id-1')
  assert.equal(kept.id, 'id-1'); assert.equal(kept.framed, true)
  assert.equal(ws.keepImage('k', KEPT), undefined, 'Already kept.')
  for (let i = 0; i < 5; i++) assert.ok(ws.keepImage('k', `data:image/png;base64,${i}`))
  assert.equal(ws.keepImage('k', 'data:image/png;base64,more'), undefined)
  assert.equal(ws.pendingImages('k').length, ws.MAX_ATTACHMENTS)
  ws.setPendingImages('k', [])
})

test('re-sending keeps each image\'s provenance and fetches the page again', () => {
  const message = { id: 'm', role: 'user', content: '问', sources: [], images: [KEPT, PASTED, SHOT], imageFrom: ['framed', 'own', 'framed'] }
  assert.deepEqual(ws.resentImages(message), [{ image: KEPT, framed: true }, { image: PASTED, framed: false }, { image: SHOT, framed: true }])
  assert.deepEqual(ws.resentImages({ ...message, images: [PAGE], imageFrom: ['page'] }), [])
})

test('sending and regenerating send the same images, in the same order, with the same labels', async () => {
  const doc = { id: 'book', title: '书', kind: 'pdf' }
  await ws.sendChat(doc, { page: 2, selection: { image: SHOT, page: 2 } }, () => {}, undefined, '这是什么？', { includeDocument: false, includeSelection: true, attachments: [{ image: KEPT, framed: true }, { image: PASTED }] })
  const state = ws.chatState('book')
  assert.equal(state.error, false, state.status)
  const first = lastAsk()
  assert.deepEqual(first.images, [KEPT, PASTED, SHOT])
  assert.match(first.text, /\[共 3 张图：第 1、3 张是用户在文档里框选的区域；第 2 张是用户自己粘贴或添加的图片\]/)
  const asked = state.messages.find(message => message.role === 'user')
  assert.deepEqual(asked.images, [KEPT, PASTED, SHOT]); assert.deepEqual(asked.imageFrom, ['framed', 'own', 'framed'])

  ws.resendQuestion(doc, state.id, asked.id, '这是什么？', () => {})
  for (let i = 0; i < 50 && (sent.length < 2 || state.request); i++) await wait(10)
  assert.equal(sent.length, 2)
  assert.deepEqual(lastAsk(), first)
})

test('a quick question on a capture alone still says the question is about it', async () => {
  const doc = { id: 'quick', title: '书', kind: 'pdf' }
  await ws.sendChat(doc, { page: 1, selection: { image: SHOT, page: 1 } }, () => {}, undefined, '为什么？', { includeDocument: false, includeSelection: true, selectionOnly: true })
  assert.deepEqual(lastAsk().images, [SHOT])
  assert.match(lastAsk().text, /\[附图是用户在文档里框选的区域，问题针对它\]$/)
})

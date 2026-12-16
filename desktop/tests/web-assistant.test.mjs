import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assistantHostLabel, assistantName, assistantOnOpen, assistantToPreload, isCurrentWebAction, offerWebSelection, rememberWebSite, routeAssistant, selectAssistant } from '../src/ai/web-assistant.ts'

test('网页标题和分段提示仅在自定义站已配置时用主机名', () => {
  assert.equal(assistantName('custom', ''), '自定义')
  assert.equal(assistantName('custom', 'chat.example.org'), 'chat.example.org')
  assert.equal(assistantName('gemini', 'chat.example.org'), 'Gemini')
})

test('助手顶栏只显示与所选站点不同的主机名，自定义地址忽略端口和路径', () => {
  for (const [site, host] of Object.entries({
    claude: 'claude.ai', chatgpt: 'chatgpt.com', gemini: 'gemini.google.com', deepseek: 'chat.deepseek.com',
  })) {
    assert.equal(assistantHostLabel(site, '', host), '')
    assert.equal(assistantHostLabel(site, '', 'login.' + host), 'login.' + host)
    assert.equal(assistantHostLabel(site, '', host + '.example.org'), host + '.example.org')
  }
  const custom = 'https://Chat.Example.org:8443/app'
  assert.equal(assistantHostLabel('custom', custom, 'chat.example.org'), '')
  assert.equal(assistantHostLabel('custom', custom, 'example.org'), 'example.org')
  assert.equal(assistantHostLabel('custom', custom, ''), '')
})

test('the first open uses the saved default, then reopens keep the session choice until the default changes', () => {
  const saved = { defaultAssistant: 'claude', customUrl: '' }
  assert.equal(assistantOnOpen(saved), 'claude')
  const previous = { defaultAssistant: 'claude', mode: 'chatgpt' }
  assert.equal(assistantOnOpen(saved, previous), 'chatgpt')
  assert.equal(assistantOnOpen(saved, { ...previous, mode: 'builtin' }), 'builtin')
  assert.equal(assistantOnOpen({ ...saved, defaultAssistant: 'gemini' }, previous), 'gemini')
})

test('selecting an unconfigured custom site goes to settings and clearing its URL prevents reopening it', () => {
  assert.equal(selectAssistant('custom', ''), 'settings')
  assert.equal(selectAssistant('custom', 'https://chat.example.org'), 'custom')
  assert.equal(selectAssistant('deepseek', ''), 'deepseek')
  const previous = { defaultAssistant: 'builtin', mode: 'custom' }
  assert.equal(assistantOnOpen({ defaultAssistant: 'builtin', customUrl: '' }, previous), 'builtin')
})

test('预加载优先用默认网页，内置和未配置的自定义站回退到上次选用的网页', t => {
  const stored = new Map()
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) }
  t.after(() => { delete globalThis.localStorage })
  const pick = (defaultAssistant, customUrl = '') => assistantToPreload({ defaultAssistant, customUrl })
  assert.equal(pick('builtin'), null)
  rememberWebSite('gemini')
  assert.equal(stored.get('kaizhi.assistant.last-site'), 'gemini')
  assert.equal(pick('claude'), 'claude')
  assert.equal(pick('custom', 'https://chat.example.org'), 'custom')
  assert.equal(pick('custom'), 'gemini')
  assert.equal(pick('builtin'), 'gemini')
})

test('上次站点必须是合法网页，自定义站还要有可用网址', t => {
  let last
  globalThis.localStorage = { getItem: () => last }
  t.after(() => { delete globalThis.localStorage })
  for (last of ['unknown', 'builtin', 'custom']) {
    assert.equal(assistantToPreload({ defaultAssistant: 'builtin', customUrl: '' }), null)
  }
  last = 'custom'
  assert.equal(assistantToPreload({ defaultAssistant: 'builtin', customUrl: 'https://chat.example.org' }), 'custom')
})

const pinned = { key: 'ai:1', doc: 'book', width: 360, conversation: 'saved' }
const following = { key: 'ai:2', doc: null, width: 380 }

test('only builtin can fall back to the active tab’s pinned panel, and pin requests always use builtin', () => {
  assert.deepEqual(routeAssistant([pinned], 'book', 'builtin'), { kind: 'reuse', panel: pinned, mode: 'builtin' })
  assert.deepEqual(routeAssistant([pinned], 'book', 'chatgpt'), { kind: 'create', doc: null, mode: 'chatgpt' })
  assert.deepEqual(routeAssistant([following, pinned], 'book', 'gemini', 'book'), { kind: 'reuse', panel: pinned, mode: 'builtin' })
  assert.deepEqual(routeAssistant([following, pinned], 'book', 'gemini', 'book~2'), { kind: 'create', doc: 'book~2', mode: 'builtin' })
})

test('following panel wins across tabs and copies, even at capacity, without replacing pinned conversations', () => {
  const other = { key: 'ai:3', doc: 'other', width: 360 }
  for (const mode of ['builtin', 'claude']) {
    for (const tab of ['book', 'book~2', 'temporary:1']) {
      assert.deepEqual(routeAssistant([pinned, other, following], tab, mode), { kind: 'reuse', panel: following, mode })
    }
  }
  const full = [pinned, other, { key: 'ai:4', doc: 'hidden', width: 320 }]
  assert.deepEqual(routeAssistant(full, 'book', 'claude'), { kind: 'full' })
  assert.equal(pinned.conversation, 'saved')
})

test('a web action belongs to the exact tab, selection, mode and sequence that started it', () => {
  const selection = { text: 'quote', page: 2 }
  const action = { tabId: 'temporary:1', selection, sequence: 7, mode: 'custom' }
  assert.equal(isCurrentWebAction(action, { ...action }), true)
  for (const change of [
    { tabId: 'library:1' }, { tabId: undefined }, { selection: { ...selection } }, { selection: undefined },
    { mode: 'builtin' }, { mode: 'claude' }, { sequence: 8 },
  ]) assert.equal(isCurrentWebAction(action, { ...action, ...change }), false)
  assert.equal(isCurrentWebAction({ ...action, tabId: 'book~2' }, { ...action, tabId: 'book' }), false)
})

const png = 'data:image/png;base64,iVBORw0KGgo='
function offer(selection) {
  const action = { tabId: 'book~2', selection, mode: 'claude', sequence: 1 }
  const state = { ...action }, calls = []
  const io = {
    current: () => isCurrentWebAction(action, state),
    async write(content) { calls.push(content) },
    failed() { calls.push('failed') },
    async paste() { calls.push('paste') },
    consume() { calls.push('consume') },
  }
  return { state, calls, io, run: text => offerWebSelection(action, io, text) }
}

test('右划只写本次 PNG，点问文字用菜单原文，各粘贴一次再消费', async () => {
  const image = offer({ text: '区域下的原文', page: 4, captureSource: 'right', imagePending: Promise.resolve(png) })
  await image.run()
  const [blob, ...rest] = image.calls
  assert.equal(blob.type, 'image/png')
  assert.equal(Buffer.from(await blob.arrayBuffer()).toString('base64'), png.split(',')[1])
  assert.deepEqual(rest, ['paste', 'consume'])
  const text = offer({ text: '缩短后的选区', page: 3 })
  await text.run(' 原文\n第二行 ')
  assert.deepEqual(text.calls, [' 原文\n第二行 ', 'paste', 'consume'])
})

test('截图失败不改送正文，剪贴板写入失败仅提示，不粘贴也不消费', async () => {
  for (const encode of [async () => '', async () => { throw Error('encode') }]) {
    const image = offer({ text: 'Markdown', imagePending: encode() })
    await image.run()
    assert.deepEqual(image.calls, [])
  }
  const image = offer({ image: png, captureSource: 'tool' })
  image.io.write = async () => { throw Error('clipboard') }
  await image.run()
  assert.deepEqual(image.calls, ['failed'])
})

test('编码、复制和粘贴期间切换或替换选区都不会继续处理旧动作', async () => {
  const pending = Promise.withResolvers()
  const image = offer({ imagePending: pending.promise })
  const done = image.run()
  image.state.sequence++
  pending.resolve(png)
  await done
  assert.deepEqual(image.calls, [])
  const text = offer({ text: 'quote' })
  const copying = text.run('quote')
  text.state.tabId = 'book'
  await copying
  assert.deepEqual(text.calls, ['quote'])
  const old = offer({ text: 'old' })
  old.io.paste = async () => { old.state.selection = { text: 'new' } }
  await old.run('old')
  assert.deepEqual(old.calls, ['old'])
})

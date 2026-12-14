import assert from 'node:assert/strict'
import test from 'node:test'
import { register } from 'node:module'
import { effectScope, nextTick } from 'vue'

// 使用真实名册模块。只替换 SDK 和不会挂载的 Vue 组件。
const sdk = 'export const library = globalThis.mockLibrary; export const importExternal = file => library.receive(file); export const isDesktop = false'
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(specifier, context, next) {
  if (specifier === '../sdk') return { url: ${JSON.stringify('data:text/javascript,' + encodeURIComponent(sdk))}, shortCircuit: true }
  if (specifier.endsWith('.vue')) return { url: 'data:text/javascript,export default {}', shortCircuit: true }
  try { return await next(specifier, context) } catch (error) {
    if (!specifier.startsWith('.')) throw error
    if (error.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return next(specifier + '/index.ts', context)
    if (error.code === 'ERR_MODULE_NOT_FOUND') return next(specifier + '.ts', context)
    throw error
  }
}`))

globalThis.window = globalThis
globalThis.ResizeObserver = class { observe() {} }
const local = new Map()
globalThis.localStorage = { getItem: key => local.get(key) ?? null, setItem: (key, value) => local.set(key, value) }
const settings = new Map()
const put = (key, value) => settings.set(key, JSON.stringify(value))
const read = key => JSON.parse(settings.get(key))
const now = 1800000000000
const docs = new Map(['old', 'recover', 'empty', 'backup', 'chat'].map(id =>
  [id, { id, temporary: true, addedAt: now - 604800000, lastOpenedAt: ['old', 'recover'].includes(id) ? 0 : now }]))
const order = ['old', 'other']
const records = { old: { title: '过期' }, other: { title: '邻书' } }
const entries = { x: { documentId: 'old', items: ['甲'] }, y: { documentId: 'other', items: ['乙'] } }
put('ai.conversations.books.v1', records)
put('ai.conversations.order.v1', { books: order, talks: { old: ['x'], other: ['y'] } })
put('ai.memory.v1', { entries })
put('learn.sessions.v1', entries)
put('learn.map.books.v1', { old: '甲', other: '乙' })
put('library.groups.v1', { groups: [{ id: 'g', name: '组' }], members: { old: 'g', other: 'g' } })
put('cover.v1.index', order)
put('explain.cards.v1', { old: [{ text: '甲' }], other: [{ text: '乙' }] })
local.set('kaizhi.explain.notes.v1', JSON.stringify({ old: [{ id: '1', text: '甲' }], backup: [{ id: '2', text: '乙' }] }))
local.set('ai.memory.merged', JSON.stringify({ old: 1, other: 2 }))
put('ai.conversations.v1.chat', { list: [{ messages: [{ role: 'user', content: '问题' }] }] })
put('bookmarks.v1.empty', [{ kind: 'return' }])

const removed = []
globalThis.mockLibrary = {
  getSetting: async key => settings.get(key) ?? null,
  setSetting: async (key, value) => settings.set(key, value),
  listTemporary: async () => [...docs.values()].filter(d => d.temporary),
  setTemporary: async (ids, temporary) => ids.map(id => Object.assign(docs.get(id), { temporary })),
  purgeTemporary: async id => {
    if (id === 'old') {
      assert.deepEqual(read('ai.memory.v1').entries, { y: entries.y })
      assert.deepEqual(read('ai.conversations.books.v1'), { other: records.other })
    }
    removed.push(id)
    docs.delete(id)
  },
}
const runtime = await import('../src/library/temporary.ts')
const { purgeTemporary, sweepTemporary } = await import('../src/library/purge.ts')
const { connectImports, importAndOpen, importNotice, switchImport, useImportCountdown } = await import('../src/library/imports.ts')
connectImports(async (_, external) => { assert.equal(external, false) })
const groups = await import('../src/library/groups.ts')
const { memory } = await import('../src/ai/memory.ts')
const { sessions } = await import('../src/ai/learning-map.ts')
const { conversationBooks } = await import('../src/ai/workspace.ts')
const app = { updateLocal: doc => doc, refresh: async () => {}, isOpen: () => false, forgetDocument: async () => {} }
await runtime.loadTemporary(app)

test('临时组只在全部文档末尾显示，按打开时间或加入时间倒序，关掉末签才归组', async () => {
  const opened = new Set(['recover', 'empty', 'chat'])
  const shelf = () => runtime.temporaryShelf('all', '', '').map(doc => doc.id)
  app.isOpen = id => opened.has(id)
  try {
    assert.deepEqual(shelf(), ['backup', 'old'])
    for (const args of [['recent', '', ''], ['starred', '', ''], ['learn', '', ''], ['all', '关键词', ''], ['all', '', 'g']]) {
      assert.deepEqual(runtime.temporaryShelf(...args), [])
    }
    opened.delete('chat')
    runtime.updateMetadata({ ...docs.get('chat'), lastOpenedAt: now + 1 })
    assert.deepEqual(shelf(), ['chat', 'backup', 'old'])
    opened.add('chat')
    assert.deepEqual(shelf(), ['backup', 'old'])
  } finally {
    app.isOpen = () => false
    await runtime.loadTemporary(app)
  }
})

test('启动跳过恢复项，按文档清理落盘名册、内存和本地备份，转正后不再清理', async () => {
  await groups.loadGroups()
  await sweepTemporary(now, new Set(['recover']))
  assert.deepEqual(removed, ['old', 'empty'])
  assert.deepEqual([...runtime.temporaryDocuments.keys()], ['recover', 'backup', 'chat'])
  assert.deepEqual(read('library.groups.v1').members, { other: 'g' })
  assert.deepEqual(groups.members.value, { other: 'g' })
  assert.deepEqual(read('cover.v1.index'), ['other'])
  assert.deepEqual(read('learn.sessions.v1'), { y: entries.y })
  assert.deepEqual(read('learn.map.books.v1'), { other: '乙' })
  assert.deepEqual(read('ai.conversations.order.v1'), { books: ['other'], talks: { other: ['y'] } })
  assert.deepEqual(read('explain.cards.v1'), { other: [{ text: '乙' }] })
  assert.deepEqual(JSON.parse(local.get('ai.memory.merged')), { other: 2 })
  assert.deepEqual(read('explain.notes.v1'), { backup: [{ id: '2', text: '乙' }] })
  assert.deepEqual(JSON.parse(local.get('kaizhi.explain.notes.v1')), read('explain.notes.v1'))
  assert.deepEqual(Object.keys(memory.entries), ['y'])
  assert.deepEqual(Object.keys(sessions), ['y'])
  assert.deepEqual(Object.keys(conversationBooks), ['other'])
  assert.equal(runtime.isTemporary('chat~2'), true)
  await Promise.all([runtime.setTemporary(['chat~2', 'chat'], false), purgeTemporary('chat')])
  assert.equal(runtime.isTemporary('chat'), false)
  assert.equal(docs.get('chat').temporary, false)
  assert.equal(read('ai.conversations.v1.chat').list[0].messages[0].content, '问题')
})

test('迟到的进度写入不会撤销转正或临时标记', async () => {
  const permanent = { ...docs.get('chat'), temporary: false }
  await runtime.setTemporary(['chat'], true)
  runtime.updateMetadata({ ...permanent, page: 2 })
  assert.equal(runtime.temporaryDocuments.get('chat').page, 2)
  const previous = runtime.temporaryDocuments.get('chat')
  await runtime.setTemporary(['chat'], false)
  runtime.updateMetadata({ ...previous, page: 3 })
  assert.equal(runtime.isTemporary('chat'), false)
})

test('共享键写入中断时不删行，恢复后可重试，打开中的文档不删', async () => {
  app.isOpen = () => true
  await purgeTemporary('recover')
  assert.equal(docs.has('recover'), true)
  app.isOpen = () => false
  put('cover.v1.index', ['recover', 'other'])
  const write = mockLibrary.setSetting
  mockLibrary.setSetting = async () => { throw new Error('write') }
  await assert.rejects(purgeTemporary('recover'), /write/)
  assert.equal(docs.has('recover'), true)
  mockLibrary.setSetting = write
  await purgeTemporary('recover~2')
  assert.equal(docs.has('recover'), false)
  assert.deepEqual(read('cover.v1.index'), ['other'])
})

test('释义备份损坏时保留对应文档，不影响其他空文档的清理，不覆盖原备份', async () => {
  const key = 'kaizhi.explain.notes.v1'
  const original = local.get(key)
  local.set(key, '{"recover":"损坏"}')
  try {
    const { savedExplanations } = await import('../src/ai/explain.ts?invalid-backup')
    const { shouldPurge } = await import('../src/library/retention.ts')
    assert.equal(await shouldPurge({ id: 'recover', addedAt: now }, now, mockLibrary, savedExplanations), false)
    assert.equal(await shouldPurge({ id: 'empty', addedAt: now }, now, mockLibrary, savedExplanations), true)
    assert.equal(local.get(key), '{"recover":"损坏"}')
  } finally { local.set(key, original) }
})

test('提示只累计未悬停、无焦点的八秒，换批后旧计时器失效', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.mock.method(performance, 'now', () => Date.now())
  const expired = []
  const old = effectScope()
  old.run(() => useImportCountdown(() => expired.push('old')))
  t.mock.timers.tick(1000)
  old.stop()
  const current = effectScope()
  const { hovering, focused } = current.run(() => useImportCountdown(() => expired.push('current')))
  t.mock.timers.tick(2500)
  hovering.value = true
  await nextTick()
  t.mock.timers.tick(9000)
  focused.value = true
  hovering.value = false
  await nextTick()
  t.mock.timers.tick(9000)
  focused.value = false
  await nextTick()
  t.mock.timers.tick(5499)
  assert.deepEqual(expired, [])
  t.mock.timers.tick(1)
  assert.deepEqual(expired, ['current'])
  current.stop()
})

test('连续外送等到启动完成才逐份导入并打开，失败不阻塞下一份', async () => {
  const { connectImports, openExternal, importNotice } = await import('../src/library/imports.ts?startup')
  const events = []
  mockLibrary.receive = async file => {
    events.push('import ' + file.name)
    if (file.name === 'bad') throw new Error('bad')
    return { ...file, id: file.name, temporary: true, previous: 'new' }
  }
  const batch = ['one', 'bad', 'two'].map(name => openExternal({ name, path: name + '.md' }))
  await Promise.resolve()
  assert.deepEqual(events, [])
  connectImports(async ([doc], external) => {
    assert.equal(external, true)
    await Promise.resolve()
    events.push('open ' + doc.id)
  })
  const result = await Promise.allSettled(batch)
  assert.deepEqual(events, ['import one', 'open one', 'import bad', 'import two', 'open two'])
  assert.equal(result[1].reason.message, 'bad')
  assert.deepEqual(result[2].value, { id: 'two', path: 'two.md', name: 'two', temporary: true })
  assert.equal(importNotice.value.mode, 'temporary')
  assert.deepEqual([...importNotice.value.targets], ['two'])
})

function batch(mode, previous) {
  return importAndOpen(async () => {
    const items = Object.entries(previous).map(([id, before]) => {
      const doc = { id, temporary: mode === 'temporary' && before !== 'library' }
      docs.set(id, doc)
      return { ...doc, previous: before }
    })
    return { docs: items, mode }
  })
}

test('提示只切换本批新增和原临时项，永久重复项没有动作，取消不替换提示', async () => {
  await batch('library', { kept: 'library', fresh: 'new', again: 'temporary' })
  const current = importNotice.value
  assert.equal(current.count, 3)
  assert.deepEqual([...current.targets], ['fresh', 'again'])
  await batch('temporary', {})
  assert.equal(importNotice.value, current)
  await switchImport(current)
  assert.equal(importNotice.value, undefined)
  assert.deepEqual(['kept', 'fresh', 'again'].map(id => docs.get(id).temporary), [false, true, true])
  await batch('temporary', { kept: 'library', fresh: 'temporary', again: 'temporary' })
  importNotice.value.targets.delete('again')
  await switchImport(importNotice.value)
  assert.deepEqual(['kept', 'fresh', 'again'].map(id => docs.get(id).temporary), [false, false, true])
  await batch('temporary', { kept: 'library' })
  assert.equal(importNotice.value.targets.size, 0)
})

test('重导先于旧动作排队时，旧动作不能改写新批次；重复点击只写一次', async () => {
  await batch('library', { repeat: 'new' })
  const old = importNotice.value
  const writes = []
  const save = mockLibrary.setTemporary
  mockLibrary.setTemporary = async (ids, value) => { writes.push([ids, value]); return save(ids, value) }
  try {
    const next = batch('library', { repeat: 'library', other: 'new' })
    await Promise.resolve()
    await Promise.all([next, switchImport(old)])
    assert.deepEqual(writes, [])
    assert.equal(docs.get('repeat').temporary, false)
    const current = importNotice.value
    await Promise.all([switchImport(old), switchImport(current), switchImport(current)])
    assert.deepEqual(writes, [[['other'], true]])
  } finally { mockLibrary.setTemporary = save }
})

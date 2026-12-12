import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { computed, createRenderer, nextTick, reactive, ref } from 'vue'

// 同 use-composer-images.test.mjs，补齐 workspace 的相对导入，不等后台整理计时。
const hook = `export async function resolve(specifier, context, next) {
  try { return await next(specifier, context) } catch (error) {
    if (!/^\\.\\.?\\//.test(specifier)) throw error
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return next(specifier + '/index.ts', context)
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    return next(specifier + '.ts', context)
  }
}`
register('data:text/javascript,' + encodeURIComponent(hook))
globalThis.window = globalThis
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
const timer = globalThis.setTimeout
globalThis.setTimeout = (...args) => timer(...args).unref()
const { useAnswerExcerpts } = await import('../src/ai/use-answer-excerpts.ts')
const { chatState, sideConversation } = await import('../src/ai/workspace.ts')
globalThis.setTimeout = timer

function mountPane(t, side = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  globalThis.document = Object.assign(new EventTarget(), { documentElement: { clientWidth: 600 } })
  // Node 的 EventTarget 移除捕获监听时需要传 { capture: true }，浏览器也接受布尔值。
  globalThis.window = new class extends EventTarget {
    matchMedia() { return { matches: true } }
    removeEventListener(type, fn, capture) { super.removeEventListener(type, fn, { capture }) }
  }()
  globalThis.requestAnimationFrame = fn => setTimeout(fn, 16)
  globalThis.cancelAnimationFrame = id => clearTimeout(id)
  globalThis.Element = class {}
  const props = reactive({ document: { id: t.name }, side })
  const state = computed(() => chatState(props.document.id))
  const events = []
  const pane = ref({
    contains: answer => !answer.outside,
    querySelector: selector => selector.endsWith('textarea') ? { focus: () => events.push('side') } : {},
  })
  function select(text, { embedded, outside, excluded, left = 200, top = 100 } = {}) {
    const answer = { outside, closest: selector => selector === '.ai-pane.embedded' ? embedded : selector.split(', ').includes(excluded) }
    const node = { parentElement: { closest: selector => selector === '.answer-body' ? answer : null } }
    const range = {
      commonAncestorContainer: node, startContainer: node, endContainer: node,
      cloneRange: () => range, cloneContents: () => ({ querySelector: () => null }),
      toString: () => text, getBoundingClientRect: () => ({ left, top, width: 40 }),
    }
    const selection = { rangeCount: 1, getRangeAt: () => range, removeAllRanges() { this.isCollapsed = true } }
    window.getSelection = () => selection
    document.dispatchEvent(new Event('selectionchange'))
  }
  function press(key, modifiers = {}) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ctrlKey: true, ...modifiers })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} })
  let quotes
  const app = renderer.createApp({
    setup() {
      quotes = useAnswerExcerpts({ props, state, pane, composerField: ref({}),
        openSide: () => events.push('open'), focusPrompt: () => events.push('main') })
      return () => null
    },
  })
  app.mount({})
  t.after(() => app.unmount())
  return { ...quotes, props, state, pane, select, press, events }
}

test('浮条按帧读取最后的选区，截到 8000 字，量出宽度后在两侧各留 8 像素', async t => {
  const { select, quotePop, quoteEl } = mountPane(t)
  quoteEl.value = { offsetWidth: 200 }
  select('前一次')
  select('字'.repeat(8001), { left: 0, top: 20 })
  assert.equal(quotePop.value, null)
  t.mock.timers.tick(16)
  assert.equal(quotePop.value.text.length, 8000)
  assert.equal(quotePop.value.left, 20)
  assert.equal(quotePop.value.top, 48)
  await nextTick()
  await nextTick()
  assert.equal(quotePop.value.left, 108)
  select('右侧', { left: 570, embedded: true })
  t.mock.timers.tick(16)
  await nextTick()
  await nextTick()
  assert.equal(quotePop.value.from, 'side')
  assert.equal(quotePop.value.left, 492)
  assert.equal(quotePop.value.top, 92)
})

test('窗口外、总结和旁问卡片、空白选区不接管快捷键', t => {
  const { select, press, quotePop } = mountPane(t)
  for (const options of [{ outside: true }, { excluded: '.summary-card' }, { excluded: '.btw-card' }, null]) {
    select(options ? '回答' : '  ', options || {})
    assert.equal(press('ArrowDown'), false)
    t.mock.timers.tick(16)
    assert.equal(quotePop.value, null)
  }
})

test('主副对话只接管对应方向，跨栏摘录标明来源并聚焦目标输入框', async t => {
  const { select, press, events, state, excerpts, arrivedNote } = mountPane(t)
  select('从主对话来')
  assert.equal(press('ArrowLeft'), false)
  assert.equal(press('ArrowRight', { shiftKey: true }), false)
  assert.equal(press('ArrowRight'), true)
  assert.deepEqual(events, ['open'])
  await setImmediate()
  const [item] = sideConversation(state.value.documentId, state.value.id).excerpts
  assert.deepEqual(item, { id: arrivedNote.value, from: 'main', text: '从主对话来' })
  assert.equal(press('ArrowDown'), false)
  select('带回主对话', { embedded: true })
  assert.equal(press('ArrowRight'), false)
  assert.equal(press('ArrowLeft', { ctrlKey: false, metaKey: true }), true)
  await setImmediate()
  assert.deepEqual(excerpts.value, [{ id: arrivedNote.value, from: 'side', text: '带回主对话' }])
  assert.deepEqual(events, ['open', 'side', 'main'])
})

test('附属面板只接收外层的到达提示，不重复监听选区和按键', t => {
  const { props, select, press, quotePop, arrivedExcerpt } = mountPane(t, true)
  select('回答', { embedded: true })
  assert.equal(press('ArrowLeft'), false)
  t.mock.timers.tick(16)
  assert.equal(quotePop.value, null)
  props.arrived = 'new'
  assert.equal(arrivedExcerpt.value, 'new')
})

test('连续添加到本对话，旧计时不清掉新提示，切文档后读取新对话的摘录', async t => {
  const { select, press, quoteAction, excerpts, arrivedExcerpt, props } = mountPane(t)
  select('第一段')
  assert.equal(press('ArrowDown'), true)
  await setImmediate()
  t.mock.timers.tick(500)
  select('第二段')
  await quoteAction('add')
  t.mock.timers.tick(700)
  assert.deepEqual(excerpts.value.map(item => item.from), ['self', 'self'])
  assert.equal(arrivedExcerpt.value, excerpts.value[1].id)
  t.mock.timers.tick(500)
  assert.equal(arrivedExcerpt.value, '')
  props.document = { id: 'other' }
  assert.deepEqual(excerpts.value, [])
})

test('卸载时取消浮条帧、到达提示计时和全局监听', async t => {
  const { select, press, quoteAction, quotePop, arrivedNote } = mountPane(t)
  select('已摘录')
  await quoteAction('add')
  const id = arrivedNote.value
  select('待显示')
  t.after(() => {
    assert.equal(press('ArrowDown'), false)
    t.mock.timers.tick(1200)
    assert.equal(quotePop.value, null)
    assert.equal(arrivedNote.value, id)
  })
})

test('飞行动画结束前卸载，仍放入摘录并移除纸条，不再启动提示', async t => {
  const { select, quoteAction, pane, state, arrivedNote } = mountPane(t)
  const flight = Promise.withResolvers()
  const rect = () => ({ left: 10, top: 20 })
  const slips = []
  window.matchMedia = () => ({ matches: false })
  document.createElement = () => ({ animate: () => ({ finished: flight.promise }), remove: () => slips.pop() })
  pane.value = { contains: () => true, append: el => slips.push(el), getBoundingClientRect: rect,
    querySelector: () => ({ getBoundingClientRect: rect }) }
  select('文'.repeat(61))
  const action = quoteAction('side')
  await nextTick()
  const side = sideConversation(state.value.documentId, state.value.id)
  assert.equal(slips[0].textContent, '文'.repeat(60) + '…')
  assert.equal(side.excerpts, undefined)
  t.after(async () => {
    pane.value = null // 空组件没有模板，手动模拟 Vue 卸载时清空模板引用。
    flight.resolve()
    await action
    assert.equal(slips.length, 0)
    assert.equal(side.excerpts[0].text, '文'.repeat(61))
    assert.equal(arrivedNote.value, '')
  })
})

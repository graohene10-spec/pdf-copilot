import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { createRenderer, ref } from 'vue'

// 和 ui-instructions.test.mjs 一样，补上渲染模块相对导入的扩展名。
const hook = `export async function resolve(specifier, context, next) {
  try { return await next(specifier, context) } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND' || !/^\\.\\.?\\//.test(specifier)) throw error
    return next(specifier + '.ts', context)
  }
}`
register('data:text/javascript,' + encodeURIComponent(hook))
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
const { useAnswerRendering } = await import('../src/ai/use-answer-rendering.ts')
globalThis.document = { documentElement: { dataset: {} } }
globalThis.window = globalThis

// 挂一个空组件，让 Vue 正常注册和执行卸载钩子。只记录指令写入的 HTML。
function pane(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const state = ref({ id: 'first' }), effectiveAppearance = ref({ theme: 'light', style: 'glass' })
  const writes = [], drafts = []
  const element = { querySelectorAll: () => [], contains: node => node === element, set innerHTML(html) { writes.push(html) } }
  globalThis.getSelection = () => null
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} })
  let answers
  const app = renderer.createApp({
    setup() {
      answers = useAnswerRendering({ state, effectiveAppearance, toggleDraft: id => drafts.push(id) })
      return () => null
    },
  })
  app.mount({})
  t.after(() => app.unmount())
  const value = { content: '开头', sources: [] }
  const mount = () => answers.vAnswer.mounted(element, { value })
  const update = () => answers.vAnswer.updated(element, { value })
  return { ...answers, state, effectiveAppearance, element, value, mount, update, writes, drafts }
}

test('同一回答不重复排版，改末尾、来源数、深浅色或图示风格时重绘，水晶沿用玻璃图示', t => {
  const { value, effectiveAppearance, mount, update, writes } = pane(t)
  value.finishedAt = 10
  mount()
  update()
  effectiveAppearance.value.style = 'crystal'
  update()
  assert.equal(writes.length, 1)
  value.content = '结尾'
  update()
  assert.match(writes.at(-1), /结尾/)
  value.sources.push({ sourceId: 'S1-1' })
  update()
  effectiveAppearance.value.theme = 'dark'
  update()
  effectiveAppearance.value.style = 'sketch'
  update()
  assert.equal(writes.length, 5)
})

test('流式学习回答隐藏刚起头的围栏，选中时暂缓排版，答完立即补画并取消延时', t => {
  const { value, state, mount, update, element, writes } = pane(t)
  state.value.learning = {}
  value.content = '开头\n  ```learn-q'
  mount()
  assert.equal(writes[0], '<p>开头</p>\n')
  globalThis.getSelection = () => ({ isCollapsed: false, anchorNode: element })
  value.content = '下一段'
  update()
  t.mock.timers.tick(90)
  assert.equal(writes.length, 1)
  globalThis.getSelection = () => null
  update()
  assert.match(writes.at(-1), /下一段/)
  value.finishedAt = 10
  update()
  t.mock.timers.tick(180)
  assert.equal(writes.length, 3)
})

test('四千字以内等 90ms，超过四千字等 180ms，移除回答时取消待执行的重绘', t => {
  const { value, mount, update, writes, vAnswer, element } = pane(t)
  mount()
  for (const [length, delay] of [[4000, 90], [4001, 180]]) {
    value.content = '答'.repeat(length)
    update()
    value.content += '末尾'
    update()
    t.mock.timers.tick(delay - 1)
    assert.doesNotMatch(writes.at(-1), /末尾/)
    t.mock.timers.tick(1)
    assert.match(writes.at(-1), /末尾/)
  }
  value.content = '新一段'
  update()
  vAnswer.beforeUnmount(element)
  const count = writes.length
  t.mock.timers.tick(180)
  assert.equal(writes.length, count)
})

test('总结正文换成草稿按钮，点击时使用当前会话', t => {
  const { value, state, mount, writes, answerClick, drafts } = pane(t)
  state.value.summary = {}
  value.content = '<summary-doc>正文</summary-doc>\n[[继续]]'
  mount()
  assert.match(writes[0], /写入草稿 · 2 字/)
  assert.doesNotMatch(writes[0], /正文|继续/)
  state.value = { id: 'second' }
  answerClick({ target: { closest: selector => selector === '[data-draft]' } })
  assert.deepEqual(drafts, ['second'])
})

test('复制回答只保留题干和选项，复制问题保留原文，成功提示随最后一次复制计时', async t => {
  const { copyMessage, copiedId } = pane(t)
  const copied = []
  navigator.clipboard = { writeText: async text => copied.push(text) }
  const content = '```learn-quiz\n{"question":"选谁？","options":["甲","乙"],"answer":[0]}\n```'
  copyMessage({ id: 'a', role: 'assistant', content })
  await setImmediate()
  assert.equal(copiedId.value, 'a')
  t.mock.timers.tick(700)
  copyMessage({ id: 'q', role: 'user', content })
  await setImmediate()
  assert.deepEqual(copied, ['选谁？\n- 甲\n- 乙', content])
  t.mock.timers.tick(1399)
  assert.equal(copiedId.value, 'q')
  t.mock.timers.tick(1)
  assert.equal(copiedId.value, '')
})

test('代码复制按钮分别计时，面板卸载后停止更新按钮', async t => {
  const { answerClick } = pane(t)
  const copied = []
  navigator.clipboard = { writeText: async text => copied.push(text) }
  const click = code => {
    const button = {
      classList: { add() {}, remove() {} }, dataset: {}, setAttribute() {},
      closest: () => ({ querySelector: () => ({ textContent: code }) }),
    }
    answerClick({ target: { closest: selector => selector === '[data-copy]' && button } })
    return button.dataset
  }
  const first = click('a')
  await setImmediate()
  t.mock.timers.tick(700)
  const second = click('b')
  await setImmediate()
  t.mock.timers.tick(700)
  assert.deepEqual(copied, ['a', 'b'])
  assert.equal(first.tip, '复制代码')
  assert.equal(second.tip, '已复制')
  // pane 先注册了卸载钩子。
  t.after(() => {
    t.mock.timers.tick(1400)
    assert.equal(second.tip, '已复制')
  })
})

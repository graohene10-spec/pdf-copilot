import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { mockIPC } from '@tauri-apps/api/mocks'
import { createRenderer, nextTick, onBeforeUnmount, ref } from 'vue'
import { nativeModelInventory } from '../src/ai/native-models.ts'
import { loadAiSettings } from '../src/ai/settings.mjs'
import { useModelPicker } from '../src/ai/use-model-picker.ts'

function mountPicker(t, initial, models = []) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  class Target extends EventTarget {
    removeEventListener(type, fn, capture) { super.removeEventListener(type, fn, { capture }) }
  }
  globalThis.window = Object.assign(new Target(), { setTimeout, crypto })
  globalThis.document = new Target()
  let stored = JSON.stringify(initial)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => stored, setItem: (_, value) => { stored = value },
  } })
  nativeModelInventory.value = models
  const settings = ref(loadAiSettings()), busy = ref(false), choices = []
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} })
  let picker
  const app = renderer.createApp({
    setup() {
      picker = useModelPicker({ props: { side: true }, settings, busy, composerField: ref(),
        onChoice: () => choices.push(settings.value) })
      onBeforeUnmount(picker.disposePicker)
      return () => null
    },
  })
  app.mount({})
  t.after(() => app.unmount())
  return { ...picker, settings, busy, choices }
}

test('本机列表补默认项和当前自定义模型，清单更新后按钮与重试改用清单名', t => {
  const { settings, pickerModels, modelLabel, retryLabel } = mountPicker(t, { provider: 'codex', model: 'custom' }, [{ id: 'a', name: 'A' }])
  assert.deepEqual(pickerModels.value.map(item => item.id), ['', 'custom', 'a'])
  assert.equal(retryLabel.value, '重试（custom）')
  settings.value.model = ''
  assert.equal(modelLabel.value, '模型默认')
  assert.equal(retryLabel.value, '重试')
  nativeModelInventory.value = [{ id: '', name: '默认 A' }, { id: 'custom', name: 'B' }]
  assert.equal(retryLabel.value, '重试（默认 A）')
  settings.value.model = 'custom'
  assert.equal(pickerModels.value.length, 2)
  assert.equal(modelLabel.value, 'B')
  assert.equal(retryLabel.value, '重试（B）')
  settings.value = { provider: 'custom', model: '' }
  assert.deepEqual(pickerModels.value, [])
  assert.equal(modelLabel.value, '默认模型')
})

test('切换模型保留可用强度，不支持时改用模型默认强度，保存后通知另一栏', t => {
  const { chooseModel, chooseEffort, choices } = mountPicker(t, { provider: 'codex', model: 'a', effort: 'high' }, [
    { id: 'a', name: 'A', efforts: ['low', 'high'] }, { id: 'b', name: 'B', efforts: ['low'], defaultEffort: 'low' },
  ])
  chooseModel('b')
  chooseModel('a')
  chooseEffort('')
  chooseModel('b')
  assert.deepEqual(choices.map(s => [s.model, s.effort]), [['b', 'low'], ['a', 'low'], ['a', ''], ['b', '']])
})

test('速度档按当前模型核对，省额度不画闪电，旧的 Fast 选项仍对应快速', t => {
  const { tierChoice, chooseTier, fastChoice, chooseFast, bolts, settings } = mountPicker(t, { provider: 'codex', model: 'a', fast: true }, [
    { id: 'a', name: 'A', tiers: [{ id: 'priority' }, { id: 'ultrafast' }, { id: 'flex' }] },
  ])
  assert.deepEqual([tierChoice.value, bolts.value], ['priority', 1])
  for (const [id, count] of [['ultrafast', 2], ['flex', 0], ['missing', 0], ['', 0]]) {
    chooseTier(id)
    assert.deepEqual([tierChoice.value, fastChoice.value, bolts.value], [id === 'missing' ? '' : id, !!id, count])
  }
  chooseFast(true)
  assert.equal(settings.value.tier, 'priority')
  settings.value.provider = 'openai'
  assert.equal(bolts.value, 1)
  settings.value.provider = 'custom'
  assert.equal(fastChoice.value, undefined)
  assert.equal(bolts.value, 0)
})

test('抽屉首次打开才挂载，失焦时 Esc 收起后回焦，开始回答时收起，卸载取消提示和监听', async t => {
  const { pickerOpen, drawerMounted, pickerPanel, pickerHost, busy } = mountPicker(t, { provider: 'custom' })
  const events = []
  pickerHost.value = { querySelector: selector => ({ focus: () => events.push(selector) }) }
  pickerPanel.value = { hintWheel: () => events.push('hint') }
  assert.equal(drawerMounted.value, false)
  pickerOpen.value = true
  await nextTick()
  t.mock.timers.tick(699)
  assert.deepEqual(events, [])
  t.mock.timers.tick(1)
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
  assert.equal(pickerOpen.value, false)
  assert.deepEqual(events, ['hint'])
  await nextTick()
  assert.deepEqual(events, ['hint', '.model-picker'])
  assert.equal(drawerMounted.value, true)
  pickerOpen.value = true
  await nextTick()
  busy.value = true
  await nextTick()
  assert.equal(pickerOpen.value, false)
  busy.value = false
  pickerOpen.value = true
  await nextTick()
  t.after(() => {
    assert.equal(getEventListeners(window, 'keydown').length, 0)
    assert.equal(getEventListeners(document, 'pointerdown').length, 0)
    t.mock.timers.tick(700)
    assert.deepEqual(events, ['hint', '.model-picker'])
  })
})

test('清单为空时打开即读取，重复刷新只发一次，收起与卸载都取消在途请求', { timeout: 5000 }, async t => {
  const { pickerOpen, pickerLoading, pickerError, refreshPickerModels } = mountPicker(t, { provider: 'codex', model: '' })
  const sent = []
  let request = Promise.withResolvers()
  mockIPC((command, args) => {
    if (command === 'native_connect') return 1
    if (command === 'native_send') { sent.push(args.message.type); request.resolve() }
    if (command === 'native_disconnect') sent.push('disconnect')
  })
  globalThis.__TAURI_INTERNALS__ = window.__TAURI_INTERNALS__
  t.after(() => {
    delete globalThis.__TAURI_INTERNALS__
    assert.deepEqual(sent, ['status', 'disconnect', 'status', 'disconnect'])
  })
  pickerOpen.value = true
  await nextTick()
  await refreshPickerModels()
  await request.promise
  assert.deepEqual(sent, ['status'])
  assert.equal(pickerLoading.value, true)
  pickerOpen.value = false
  await nextTick()
  assert.equal(pickerLoading.value, false)
  request = Promise.withResolvers()
  pickerOpen.value = true
  await request.promise
  assert.equal(pickerError.value, '')
  assert.equal(pickerLoading.value, true)
})

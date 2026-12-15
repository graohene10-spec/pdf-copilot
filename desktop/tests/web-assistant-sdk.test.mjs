import assert from 'node:assert/strict'
import test from 'node:test'
import * as assistant from '../src/sdk/web-assistant.ts'

test('预热不传站点，建页和显示只传 RGB，粘贴不传剪贴板内容', async t => {
  const calls = []
  globalThis.window = { __TAURI_INTERNALS__: {
    invoke(command, args) {
      calls.push([command, args])
      if (command === 'web_assistant_open') return 7
    },
  } }
  t.after(() => { delete globalThis.window })
  await assistant.warm()
  const id = await assistant.open('custom', [250, 251, 252])
  const rect = { x: 107, y: 42, width: 415, height: 678 }
  await assistant.move(id, rect)
  await assistant.visible(id, true, [25, 26, 27])
  await assistant.paste(id)
  await assistant.destroy(id)
  await assistant.clear()
  assert.deepEqual(calls, [
    ['web_assistant_warm', {}],
    ['web_assistant_open', { site: 'custom', background: [250, 251, 252] }],
    ['web_assistant_move', { id: 7, rect }],
    ['web_assistant_visible', { id: 7, show: true, background: [25, 26, 27] }],
    ['web_assistant_paste', { id: 7 }],
    ['web_assistant_destroy', { id: 7 }],
    ['web_assistant_clear', {}],
  ])
})

test('只订阅主视图的网页状态并可解绑', async t => {
  let handle
  const calls = []
  globalThis.window = {
    __TAURI_INTERNALS__: {
      metadata: { currentWebview: { label: 'main' }, currentWindow: { label: 'main' } },
      transformCallback(fn) { handle = fn; return 5 },
      invoke(command, args) { calls.push([command, args]); return 9 },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  }
  t.after(() => { delete globalThis.window })
  const states = []
  const stop = await assistant.listenState(state => states.push(state))
  const payload = { id: 3, phase: 'ready', host: 'example.org' }
  handle({ payload })
  assert.deepEqual(states, [payload])
  await stop()
  const event = 'assistant-web-state'
  assert.deepEqual(calls, [
    ['plugin:event|listen', { event, target: { kind: 'Webview', label: 'main' }, handler: 5 }],
    ['plugin:event|unlisten', { event, eventId: 9 }],
  ])
})

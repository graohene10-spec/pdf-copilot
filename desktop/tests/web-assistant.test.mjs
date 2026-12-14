import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assistantOnOpen, isCurrentWebAction, routeAssistant, selectAssistant } from '../src/ai/web-assistant.ts'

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

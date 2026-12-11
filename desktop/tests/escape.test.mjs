import test from 'node:test'
import assert from 'node:assert/strict'
import { installEscapeRepeatGuard, isRepeatedEscape } from '../src/ui/escape.ts'

test('只认按住时自动重复的 Esc', () => {
  assert.equal(isRepeatedEscape({ key: 'Escape', repeat: true }), true)
  assert.equal(isRepeatedEscape({ key: 'Escape', repeat: false }), false)
  assert.equal(isRepeatedEscape({ key: 'ArrowDown', repeat: true }), false)
})

test('按住 Esc 只算一下：重复的那几下在最前面就被拦下，第一下照常往下走', () => {
  const listeners = []
  const target = { addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }), removeEventListener: (type, fn) => listeners.splice(listeners.findIndex(item => item.fn === fn), 1) }
  const dispose = installEscapeRepeatGuard(target)
  assert.equal(listeners.length, 1); assert.equal(listeners[0].capture, true)
  const event = repeat => ({ key: 'Escape', repeat, prevented: false, stopped: false, preventDefault() { this.prevented = true }, stopImmediatePropagation() { this.stopped = true } })
  const first = event(false), held = event(true)
  listeners[0].fn(first); listeners[0].fn(held)
  assert.deepEqual([first.prevented, first.stopped], [false, false])
  assert.deepEqual([held.prevented, held.stopped], [true, true])
  dispose(); assert.equal(listeners.length, 0)
})

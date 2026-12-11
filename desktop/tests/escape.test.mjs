import test from 'node:test'
import assert from 'node:assert/strict'
import { createEscapeOwner, installEscapeRepeatGuard, isRepeatedEscape } from '../src/ui/escape.ts'

const BODY = { name: 'body' }
const blank = node => !node || node === BODY
const assistant = { name: '助手栏里的一段回答' }, prompt = { name: '助手的输入框' }, page = { name: '书页' }, rail = { name: '缩略图栏' }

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

test('焦点在哪个元素上，Esc 就算它的', () => {
  const owner = createEscapeOwner(blank)
  owner.touch(page)
  assert.equal(owner.owner(prompt), prompt)
  assert.equal(owner.owner(rail), rail)
})

test('点了助手栏、焦点掉到 body：仍算助手栏，直到又点了别处', () => {
  const owner = createEscapeOwner(blank)
  owner.touch(assistant)
  assert.equal(owner.owner(BODY), assistant)
  assert.equal(owner.owner(null), assistant)
  owner.touch(page)
  assert.equal(owner.owner(BODY), page)
})

test('聚焦也算「最近一次」：Tab 到书页以后焦点再掉到 body，算书页', () => {
  const owner = createEscapeOwner(blank)
  owner.touch(assistant); owner.touch(page)
  assert.equal(owner.owner(BODY), page)
})

test('点在空白处也算点了别处：之前记的作废', () => {
  const owner = createEscapeOwner(blank)
  owner.touch(assistant); owner.touch(BODY)
  assert.equal(owner.owner(BODY), null)
})

test('什么都没点过、焦点在 body：不算任何一块', () => {
  assert.equal(createEscapeOwner(blank).owner(BODY), null)
})

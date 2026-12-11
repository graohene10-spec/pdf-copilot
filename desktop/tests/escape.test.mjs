import test from 'node:test'
import assert from 'node:assert/strict'
import { createEscapeOwner, escapeRoot, installEscapeRepeatGuard, isRepeatedEscape, looseCard } from '../src/ui/escape.ts'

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

test('聚焦了哪里（focusin），Esc 就算哪里的', () => {
  const owner = createEscapeOwner(blank)
  owner.touch(page); owner.touch(prompt, true)
  assert.equal(owner.owner(prompt), prompt)
  owner.touch(rail, true)
  assert.equal(owner.owner(rail), rail)
})

test('点了一张不抢焦点的卡片、焦点还留在输入框里：Esc 算卡片的', () => {
  const owner = createEscapeOwner(blank)
  owner.touch(prompt, true); owner.touch(assistant)
  assert.equal(owner.owner(prompt), assistant)
})

test('一次都没点过、没聚焦过：算焦点所在的元素', () => {
  assert.equal(createEscapeOwner(blank).owner(prompt), prompt)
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

// 小卡片：一棵很小的假 DOM，closest 只认 .a 和 .a:not(.b) 两种写法（够这里用）
const matches = (node, selector) => { const m = /^\.([\w-]+)(?::not\(\.([\w-]+)\))?$/.exec(selector.trim()); return !!m && node.classes.has(m[1]) && !(m[2] && node.classes.has(m[2])) }
const el = (classes, parent = null) => ({ classes: new Set(classes.split(' ').filter(Boolean)), parent, closest(selector) { for (let n = this; n; n = n.parent) if (selector.split(',').some(part => matches(n, part))) return n; return null } })
const app = el('app-shell'), pageScroll = el('pdf-scroll', app)
const card = el('selection-translation explain-card', app), cardButton = el('ex-action', card)
const pinnedCard = el('selection-translation explain-card pinned', app), pinnedButton = el('ex-action', pinnedCard)
const peek = el('page-peek', pageScroll), peekBody = el('peek-body', peek)
const pane = el('ai-pane', app), side = el('ai-pane embedded', pane), sideInput = el('composer', side)

test('点在小卡片、预览、助手栏、附属对话里：记到它们的根；点在书页上：记它自己', () => {
  assert.equal(escapeRoot(cardButton), card)
  assert.equal(escapeRoot(peekBody), peek)
  assert.equal(escapeRoot(sideInput), side)
  assert.equal(escapeRoot(pageScroll), pageScroll)
})

test('点了卡片里的按钮、焦点掉到 body：Esc 归这张卡片，关它', () => {
  const owner = createEscapeOwner(node => !node || node === BODY)
  owner.touch(escapeRoot(cardButton))
  assert.equal(looseCard(owner.owner(BODY)), card)
})

test('焦点在书页、鼠标只是悬在预览上：Esc 不归预览，不碰卡片', () => {
  const owner = createEscapeOwner(node => !node || node === BODY)
  owner.touch(escapeRoot(pageScroll))
  assert.equal(looseCard(owner.owner(pageScroll)), null)
  assert.equal(looseCard(owner.owner(BODY)), null)
})

test('点进悬停预览里面：Esc 归它，收起它', () => {
  const owner = createEscapeOwner(node => !node || node === BODY)
  owner.touch(escapeRoot(peekBody))
  assert.equal(looseCard(owner.owner(BODY)), peek)
})

test('钉住的卡片不受 Esc 影响；焦点在助手里也不碰卡片', () => {
  assert.equal(looseCard(pinnedButton), null)
  assert.equal(looseCard(sideInput), null)
  assert.equal(looseCard(null), null)
})

test('书页里的卡片：点它时焦点落到外面的滚动层（卡片的祖先），Esc 仍归卡片；之后点了书页别处就归书页', () => {
  const owner = createEscapeOwner(node => !node || node === BODY, (outer, inner) => { for (let n = inner.parent; n; n = n.parent) if (n === outer) return true; return false })
  const inPage = el('selection-translation explain-card', pageScroll), word = el('word', pageScroll)
  owner.touch(escapeRoot(el('ex-action', inPage)))   // pointerdown 在卡片上
  owner.touch(pageScroll, true)                      // 随后 focusin：焦点落到滚动层
  assert.equal(looseCard(owner.owner(pageScroll)), inPage)
  owner.touch(word); owner.touch(pageScroll, true)   // 又点了书页上的字
  assert.equal(owner.owner(pageScroll), word)
  assert.equal(looseCard(owner.owner(pageScroll)), null)
  owner.touch(escapeRoot(el('ex-action', inPage))); owner.touch(pageScroll, true)
  owner.touch(pageScroll)                            // 直接点在滚动层的空白处：明明白白点了书页，归书页
  assert.equal(owner.owner(pageScroll), pageScroll)
})

test('点了卡片里的关闭、卡片没了：不在了的东西不占着 Esc，照焦点所在的元素算', () => {
  const removed = new Set()
  const owner = createEscapeOwner(node => !node || node === BODY, undefined, node => removed.has(node))
  const closing = el('selection-translation explain-card', app)
  owner.touch(prompt, true); owner.touch(escapeRoot(el('ex-action', closing)))
  assert.equal(looseCard(owner.owner(prompt)), closing)   // 卡片还在：Esc 归它
  removed.add(closing)                                    // 卡片关掉了，焦点一直留在输入框里
  assert.equal(owner.owner(prompt), prompt)
  assert.equal(owner.owner(BODY), null)                   // 焦点在 body：不算任何一块，不会白吞一下 Esc
})

test('点预览跳走、预览没了：下一下 Esc 归书页，不再去找那张预览', () => {
  const removed = new Set()
  const owner = createEscapeOwner(node => !node || node === BODY, (outer, inner) => { for (let n = inner.parent; n; n = n.parent) if (n === outer) return true; return false }, node => removed.has(node))
  const hover = el('page-peek', pageScroll)
  owner.touch(escapeRoot(el('peek-scroll', hover))); owner.touch(pageScroll, true)
  removed.add(hover)
  assert.equal(owner.owner(pageScroll), pageScroll)
  assert.equal(looseCard(owner.owner(pageScroll)), null)
})

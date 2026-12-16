import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

beforeEach(t => {
  const stored = new Map()
  globalThis.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) }
  globalThis.window = { setTimeout: () => 0 }
  t.after(() => { delete globalThis.localStorage; delete globalThis.window })
})

let session = 0
const openHints = () => import(`../src/ui/hints.ts?session=${++session}`)

function appearances(hints, offer) {
  const shown = []
  for (let i = 1; i <= 25; i++) {
    offer()
    if (hints.currentHint.value) shown.push(i)
    hints.dismissHint()
  }
  return shown
}

test('仅留签的链接远跳在第 1、4、9、16 次提醒，其他提示沿用默认次数', async () => {
  const hints = await openHints()
  hints.offerJumpBack('outline', true)
  hints.offerJumpBack('link', false)
  assert.equal(hints.currentHint.value, null)
  assert.deepEqual(appearances(hints, () => {
    hints.offerJumpBack('link', true)
    const hint = hints.currentHint.value
    if (hint) {
      assert.deepEqual(hint.keys, ['Alt', '←'])
      assert.equal(hint.text, '返回跳转前的位置')
      assert.equal(hint.above, undefined)
    }
  }), [1, 4, 9, 16])
  assert.deepEqual(appearances(hints, () => hints.offerSpaced('default', [], '')), [1, 4, 9])
})

test('用过返回立即收起提示，重新打开后也不再提醒', async () => {
  const hints = await openHints()
  hints.offerJumpBack('link', true)
  assert.equal(hints.currentHint.value.id, 'jump-back')
  hints.hintLearned('jump-back')
  assert.equal(hints.currentHint.value, null)
  const reopened = await openHints()
  assert.deepEqual(appearances(reopened, () => reopened.offerJumpBack('link', true)), [])
})

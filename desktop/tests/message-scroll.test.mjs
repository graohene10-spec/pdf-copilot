import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computed, nextTick, ref, shallowRef } from 'vue'
import { useMessageScroll } from '../src/ai/use-message-scroll.ts'

function messageRail() {
  const users = [{ dataset: { id: 'q1' }, offsetTop: 60 }, { dataset: { id: 'q2' }, offsetTop: 300 }]
  const list = { scrollTop: 200, scrollHeight: 600, clientHeight: 300, querySelectorAll: () => users }
  const state = ref({ scrollTop: 0, messages: [
    { id: 'q1', content: '第一问' }, { id: 'a1', content: '**重点**[S1] ' + '答'.repeat(200) },
    { id: 'q2', content: '第二问', pinned: true },
  ] })
  const conversationId = ref('first')
  const messages = computed(() => state.value.messages)
  const rail = useMessageScroll({
    messageList: shallowRef(list), state, messages, conversationId,
    pin: (id, pinned) => { messages.value.find(message => message.id === id).pinned = pinned },
  })
  rail.updateRail()
  return { rail, list, users, state, conversationId }
}

test('滑块按全文高度换算，视口三分之一处刚好到达下一问时切换当前刻度', () => {
  const { rail, list } = messageRail()
  assert.deepEqual(rail.thumb.value, { top: 1 / 3, height: .5, visible: true })
  assert.deepEqual(rail.marks.value, [
    { id: 'q1', top: .1, text: '第一问', answer: '重点 ' + '答'.repeat(137), current: false, pinned: false },
    { id: 'q2', top: .5, text: '第二问', answer: '', current: true, pinned: true },
  ])
  list.scrollTop--
  rail.updateRail()
  assert.deepEqual(rail.marks.value.map(mark => mark.current), [true, false])
  list.scrollHeight = list.clientHeight + 4
  rail.updateRail()
  assert.equal(rail.thumb.value.visible, false)
})

test('指针在两条刻度正中时取前一问，移到下一条中心时完全放大，取消钉住后预览仍对应这一问', () => {
  const { rail, state } = messageRail()
  const ticks = [100, 110].map(top => ({ getBoundingClientRect: () => ({ top, height: 10 }) }))
  rail.tickColumn.value = {
    getBoundingClientRect: () => ({ top: 100 }), offsetParent: { getBoundingClientRect: () => ({ top: 40 }) },
    querySelectorAll: () => ticks,
  }
  assert.equal(rail.tickSlot.value, 10)
  rail.tickHover({ clientY: 110 })
  assert.equal(rail.hoverMark.value.id, 'q1')
  assert.equal(rail.tickGrow(0), rail.tickGrow(1))
  rail.tickHover({ clientY: 115 })
  assert.equal(rail.tickGrow(1), 1)
  assert.equal(rail.hoverTop.value, 75)
  rail.togglePin(rail.hoverMark.value)
  assert.equal(state.value.messages.at(-1).pinned, false)
  assert.equal(rail.hoverMark.value, rail.marks.value[1])
})

test('切换到只有一问的会话后重算刻度，保留恢复的滚动位置', async () => {
  const { rail, list, users, state, conversationId } = messageRail()
  rail.rememberScroll()
  const first = state.value
  conversationId.value = 'second'
  state.value = { scrollTop: 45, messages: first.messages.slice(0, 2) }
  users.pop()
  await nextTick(rail.restoreScroll)
  await nextTick()
  assert.equal(first.scrollTop, 200)
  assert.equal(list.scrollTop, 45)
  assert.deepEqual(rail.marks.value, [])
  assert.equal(rail.thumb.value.top, 45 / 600)
})

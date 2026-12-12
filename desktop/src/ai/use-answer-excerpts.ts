import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { rangeText } from '../reader/selection-text'
import type { QuotePop } from './message-preview'
import { addExcerpt, sideConversation, type ChatState } from './workspace'

type AnswerExcerptInputs = {
  props: { document: { id: string }; side?: boolean; arrived?: string }
  state: Ref<Pick<ChatState, 'id' | 'excerpts'>>
  pane: Ref<HTMLElement | undefined>
  composerField: Ref<HTMLElement | undefined>
  openSide: () => void
  focusPrompt: () => void
}

export function useAnswerExcerpts({ props, state, pane, composerField, openSide, focusPrompt }: AnswerExcerptInputs) {
  const quotePop = ref<QuotePop | null>(null)
  function readQuote(): QuotePop | null {
    const selection = window.getSelection()
    if (props.side || !selection || selection.isCollapsed || !selection.rangeCount || !pane.value) return null
    const range = selection.getRangeAt(0)
    const anchor = (range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)
    const answer = anchor?.closest('.answer-body')
    if (!answer || !pane.value.contains(answer) || answer.closest('.summary-card, .btw-card')) return null
    const text = rangeText(range)
    if (!text) return null
    // 浮条挂在窗口最上层（不被助手窗口的边框裁掉），坐标按整个窗口算。
    const rect = range.getBoundingClientRect()
    return { from: answer.closest('.ai-pane.embedded') ? 'side' : 'main', text: text.slice(0, 8000), rect, left: rect.left + rect.width / 2, top: Math.max(48, rect.top - 8) }
  }
  let quoteFrame = 0
  function selectionChanged() { cancelAnimationFrame(quoteFrame); quoteFrame = requestAnimationFrame(() => { quotePop.value = readQuote() }) }
  // 量出浮条的实际宽度（手写体更宽）：太靠近窗口左右边缘就往里挪，始终一行、不被截断。
  const quoteEl = ref<HTMLElement>()
  watch(quotePop, () => void nextTick(() => {
    const pop = quotePop.value, element = quoteEl.value, box = document.documentElement.clientWidth
    if (!pop || !element || !box) return
    const half = element.offsetWidth / 2
    const left = Math.max(8 + half, Math.min(box - 8 - half, pop.left))
    if (Math.abs(left - pop.left) > .5) quotePop.value = { ...pop, left }
  }))
  // 摘录飞过去：一张小纸条从选区飞进目标对话的输入框，落下后输入框上方多一枚摘录。
  function fly(text: string, from: DOMRect, target: HTMLElement | null | undefined) {
    if (!pane.value || !target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve()
    const box = pane.value.getBoundingClientRect(), goal = target.getBoundingClientRect()
    const slip = document.createElement('div')
    slip.className = 'note-flyer'
    slip.textContent = text.length > 60 ? `${text.slice(0, 60)}…` : text
    pane.value.append(slip)
    const startX = from.left - box.left, startY = from.top - box.top
    const endX = goal.left - box.left + 18, endY = goal.top - box.top + 8
    const animation = slip.animate([
      { transform: `translate(${startX}px, ${startY}px) scale(1)`, opacity: .95 },
      { transform: `translate(${(startX + endX) / 2}px, ${Math.min(startY, endY) - 40}px) scale(.9) rotate(${endX > startX ? 3 : -3}deg)`, opacity: 1, offset: .45 },
      { transform: `translate(${endX}px, ${endY}px) scale(.82)`, opacity: .2 },
    ], { duration: 560, easing: 'cubic-bezier(.3,.7,.2,1)' })
    return animation.finished.catch(() => {}).finally(() => slip.remove())
  }
  const arrivedNote = ref('')
  const arrivalTimers = new Set<ReturnType<typeof setTimeout>>()
  let unmounted = false
  async function quoteAction(action: 'add' | 'side' | 'main') {
    const pop = quotePop.value ?? readQuote()
    if (!pop) return
    const target = action === 'add' ? pop.from : action
    window.getSelection()?.removeAllRanges(); quotePop.value = null
    if (target === 'side') openSide()
    await nextTick()
    const targetId = target === 'side' ? sideConversation(props.document.id, state.value.id, true)!.id : state.value.id
    const field = target === 'side' ? pane.value?.querySelector<HTMLElement>('.ai-pane.embedded .composer-field') : composerField.value
    await fly(pop.text, pop.rect, field || pane.value?.querySelector<HTMLElement>('.ai-side'))
    const excerpt = addExcerpt(props.document.id, targetId, pop.text, action === 'add' ? 'self' : pop.from)
    if (excerpt && !unmounted) {
      arrivedNote.value = excerpt.id
      const timer = setTimeout(() => {
        arrivalTimers.delete(timer)
        if (arrivedNote.value === excerpt.id) arrivedNote.value = ''
      }, 1200)
      arrivalTimers.add(timer)
    }
    if (target === 'main') focusPrompt()
    else void nextTick(() => pane.value?.querySelector<HTMLTextAreaElement>('.ai-pane.embedded .prompt-box textarea')?.focus())
  }
  // Ctrl+↓ / Ctrl+→ / Ctrl+←：只在选中了这个窗口里回答的文字时接管，平时仍是书签跳转等原来的快捷键。
  function quoteKeys(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.defaultPrevented) return
    const action = event.key === 'ArrowDown' ? 'add' : event.key === 'ArrowRight' ? 'side' : event.key === 'ArrowLeft' ? 'main' : null
    if (!action) return
    const pop = readQuote()
    if (!pop || (action === 'side' && pop.from !== 'main') || (action === 'main' && pop.from !== 'side')) return
    event.preventDefault(); event.stopPropagation()
    quotePop.value = pop
    void quoteAction(action)
  }
  // 摘录只占一行：图标表示来处，悬停看全文。
  const excerpts = computed(() => state.value.excerpts || [])
  // arrivedNote 在外层窗口里设置；附属对话里的摘录由外层带着 id 落进来，这里也要认得。
  const arrivedExcerpt = computed(() => props.arrived || arrivedNote.value)
  onMounted(() => { if (props.side) return; document.addEventListener('selectionchange', selectionChanged); window.addEventListener('keydown', quoteKeys, true) })
  onBeforeUnmount(() => {
    cancelAnimationFrame(quoteFrame)
    document.removeEventListener('selectionchange', selectionChanged)
    window.removeEventListener('keydown', quoteKeys, true)
    unmounted = true
    for (const timer of arrivalTimers) clearTimeout(timer)
    arrivalTimers.clear()
  })

  return { quotePop, quoteEl, quoteAction, excerpts, arrivedNote, arrivedExcerpt }
}

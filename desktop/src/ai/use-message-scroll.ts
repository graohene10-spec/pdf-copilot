import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { readableLearning } from './learning.ts'
import { plainText, type Mark } from './message-preview.ts'
import type { ChatState, Message } from './workspace'

type MessageScrollInputs = {
  messageList: Ref<HTMLElement | undefined>
  state: Ref<ChatState>
  messages: Ref<Message[]>
  conversationId: Ref<string>
  pin: (id: string, pinned: boolean) => void
}

export function useMessageScroll({ messageList, state, messages, conversationId, pin }: MessageScrollInputs) {
  let renderFrame = 0
  function restoreScroll() { if (messageList.value) messageList.value.scrollTop = state.value.scrollTop }
  function rememberScroll() { if (messageList.value) state.value.scrollTop = messageList.value.scrollTop }
  function nearBottom() { const list = messageList.value; return !list || list.scrollHeight - list.scrollTop - list.clientHeight < 80 }
  let follow = true
  function setFollow(value: boolean) { follow = value }
  function scroll() { void nextTick(() => { if (messageList.value && follow) messageList.value.scrollTop = messageList.value.scrollHeight; updateRail() }) }
  function scheduleScroll() { if (!renderFrame) renderFrame = requestAnimationFrame(() => { renderFrame = 0; scroll() }) }
  watch(() => [conversationId.value, messages.value.length, messages.value.at(-1)?.content, messages.value.at(-1)?.reasoning], (value, previous) => {
    // 换了一场对话（包括刚打开时，存着的对话晚一步才读出来）：不跟到底，但右边的问题刻度要按新对话重算，否则会空着或留着上一场的。
    if (value[0] !== previous?.[0]) { void nextTick(updateRail); return }
    if (value[1] !== previous?.[1]) follow = true
    scheduleScroll()
  })
  // 滚动时每帧只更新一次细滑块与「当前这一问」，不重算整条刻度（刻度只在内容变化时重算）。
  let scrollFrame = 0
  function cancelScrollFrame() { cancelAnimationFrame(scrollFrame) }
  function onScroll() {
    if (scrollFrame) return
    scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; follow = nearBottom(); rememberScroll(); updateThumb() })
  }
  const marks = ref<Mark[]>([])
  const hoverMark = ref<Mark | null>(null)
  // Codex 式的提问刻度：全部排在右侧中间，指针靠近时像程序坞一样逐个放大，指着的那一条最长最深。
  const tickColumn = ref<HTMLElement>()
  const tickPointer = ref<number | null>(null)
  const hoverTop = ref(0)
  // 每条刻度占一整格、格与格首尾相接，指针在两条之间也落在某一条上，没有点不到的空隙。
  const tickSlot = computed(() => { const room = (messageList.value?.clientHeight || 400) - 96; return Math.max(3, Math.min(10, room / Math.max(1, marks.value.length))) })
  // 预览卡对准某一个刻度：按屏幕上的实际位置算。刻度栏是 top:50% 再 translateY(-50%) 居中的，
  // offsetTop 不算这段位移，用它会让卡片整体往下偏半个刻度栏。
  function railTop(tick: HTMLElement) {
    const host = tickColumn.value?.offsetParent as HTMLElement | null, box = tick.getBoundingClientRect()
    return box.top + box.height / 2 - (host?.getBoundingClientRect().top || 0)
  }
  function tickCenters() { const column = tickColumn.value; if (!column) return []; const top = column.getBoundingClientRect().top; return [...column.querySelectorAll<HTMLElement>('.rail-mark')].map(tick => { const box = tick.getBoundingClientRect(); return box.top + box.height / 2 - top }) }
  function tickGrow(index: number) {
    if (tickPointer.value === null) return 0
    const center = tickCenters()[index]
    return center === undefined ? 0 : Math.max(0, 1 - Math.abs(center - tickPointer.value) / 34)
  }
  function tickHover(event: PointerEvent) {
    const column = tickColumn.value
    if (!column) return
    const y = event.clientY - column.getBoundingClientRect().top
    tickPointer.value = y
    const centers = tickCenters()
    let nearest = -1, best = Infinity
    centers.forEach((center, index) => { const distance = Math.abs(center - y); if (distance < best) { best = distance; nearest = index } })
    clearTimeout(previewTimer)
    if (nearest >= 0) { hoverMark.value = marks.value[nearest]; const tick = column.querySelectorAll<HTMLElement>('.rail-mark')[nearest]; hoverTop.value = tick ? railTop(tick) : 0 } else hoverMark.value = null
  }
  // 离开刻度后卡片多留一会儿，指针能移到卡片上点「钉住」。
  let previewTimer: ReturnType<typeof setTimeout> | undefined
  function tickLeave() { tickPointer.value = null; hidePreviewSoon() }
  // 用键盘从刻度移到卡片上的「钉住」时，焦点还在卡片里就不收起。
  const previewEl = ref<HTMLElement>()
  function hidePreviewSoon() { clearTimeout(previewTimer); previewTimer = setTimeout(() => { if (!previewEl.value?.querySelector(':focus-visible')) hoverMark.value = null }, 220) }
  function keepPreview() { clearTimeout(previewTimer) }
  // Esc 先收起预览卡，不去关掉整个助手；焦点回到那条刻度上。
  function previewEscape(event: KeyboardEvent) {
    const mark = hoverMark.value
    if (!mark) return
    event.preventDefault(); event.stopPropagation()
    const fromPreview = previewEl.value?.contains(document.activeElement)
    hoverMark.value = null
    if (fromPreview) { quietFocus = true; tickColumn.value?.querySelector<HTMLElement>(`.rail-mark[data-id="${CSS.escape(mark.id)}"]`)?.focus(); quietFocus = false }
  }
  let quietFocus = false
  function togglePin(mark: Mark) {
    mark.pinned = !mark.pinned
    pin(mark.id, mark.pinned)
    updateRail()
    hoverMark.value = marks.value.find(item => item.id === mark.id) || null
  }
  function tickFocus(mark: Mark, event: FocusEvent) { if (quietFocus) return; clearTimeout(previewTimer); const tick = event.target as HTMLElement; hoverMark.value = mark; hoverTop.value = railTop(tick) }
  // 右侧导航条代替滚动条：细滑块表示当前视口，刻度是每一轮提问。
  const thumb = ref({ top: 0, height: 1, visible: false })
  /** 每一问在列表里的位置（像素），内容变化时重算，滚动时只拿来判断当前是哪一问。 */
  let markOffsets: number[] = []
  function updateThumb() {
    const list = messageList.value
    if (!list) return
    const height = Math.max(1, list.scrollHeight)
    const next = { top: list.scrollTop / height, height: Math.min(1, list.clientHeight / height), visible: list.scrollHeight > list.clientHeight + 4 }
    const previous = thumb.value
    if (Math.abs(previous.top - next.top) > 1e-4 || Math.abs(previous.height - next.height) > 1e-4 || previous.visible !== next.visible) thumb.value = next
    if (!marks.value.length) return
    const view = list.scrollTop + list.clientHeight / 3
    let current = -1
    markOffsets.forEach((offset, index) => { if (offset <= view) current = index })
    marks.value.forEach((mark, index) => { if (mark.current !== (index === current)) mark.current = index === current })
  }
  function updateRail() {
    const list = messageList.value
    if (!list) return
    const height = Math.max(1, list.scrollHeight)
    const users = [...list.querySelectorAll<HTMLElement>('.ai-message.user')]
    markOffsets = users.map(element => element.offsetTop)
    if (users.length < 2) { marks.value = []; updateThumb(); return }
    const index = new Map(messages.value.map((item, position) => [item.id, position]))
    marks.value = users.map((element, position) => {
      const at = index.get(element.dataset.id || '') ?? -1, message = messages.value[at], answer = messages.value[at + 1]
      // 预览只要开头一百多字：先截一段再去掉 Markdown，长回答不必整篇过正则。
      return { id: element.dataset.id || '', top: markOffsets[position]! / height, text: message?.content || '', answer: plainText(readableLearning(answer?.content || '').slice(0, 800)).slice(0, 140), current: false, pinned: Boolean(message?.pinned) }
    })
    updateThumb()
  }
  function goToMark(mark: Mark) {
    follow = false
    hoverMark.value = null
    // 只滚动对话列表本身：scrollIntoView 在最后一问滚不到顶时会去滚外层容器，把整个窗格挤乱。
    const list = messageList.value, target = list?.querySelector<HTMLElement>(`.ai-message.user[data-id="${CSS.escape(mark.id)}"]`)
    if (list && target) list.scrollTo({ top: Math.min(list.scrollHeight - list.clientHeight, Math.max(0, target.offsetTop - 12)), behavior: 'smooth' })
  }
  let railDrag: { offset: number; rail: HTMLElement } | undefined
  function railRatio(event: PointerEvent, rail: HTMLElement) { const box = rail.getBoundingClientRect(); return (event.clientY - box.top - 8) / Math.max(1, box.height - 16) }
  function railDown(event: PointerEvent) {
    if ((event.target as Element).closest('.rail-mark') || event.button !== 0) return
    const rail = event.currentTarget as HTMLElement, list = messageList.value
    if (!list) return
    event.preventDefault()
    const ratio = railRatio(event, rail)
    // 点在滑块上就拖动；点在空白处先跳过去，再继续拖。
    const onThumb = ratio >= thumb.value.top && ratio <= thumb.value.top + thumb.value.height
    if (!onThumb) list.scrollTop = (ratio - thumb.value.height / 2) * list.scrollHeight
    railDrag = { offset: onThumb ? ratio - thumb.value.top : thumb.value.height / 2, rail }
    follow = false
    rail.setPointerCapture(event.pointerId)
  }
  function railMove(event: PointerEvent) {
    if (!railDrag || !messageList.value) return
    messageList.value.scrollTop = (railRatio(event, railDrag.rail) - railDrag.offset) * messageList.value.scrollHeight
  }
  function railUp() { railDrag = undefined }

  // 等面板注册完首屏消息的挂载钩子，再注册观察器，保留原来的执行顺序。
  function bindRailLifecycle() {
    let observer: ResizeObserver | undefined
    onMounted(() => {
      // 输入框变高（多行、贴图）时消息区变矮：把滚动位置补上，原来看到的最后一行不被挡住。
      let listHeight = 0
      observer = new ResizeObserver(([entry]) => {
        const list = messageList.value
        if (list) { const now = entry.borderBoxSize[0].blockSize; if (listHeight && now < listHeight) list.scrollTop += listHeight - now; listHeight = now }
        updateRail()
      })
      if (messageList.value) observer.observe(messageList.value)
    })
    onBeforeUnmount(() => {
      observer?.disconnect()
      if (renderFrame) cancelAnimationFrame(renderFrame)
      clearTimeout(previewTimer)
    })
  }

  return {
    rememberScroll, restoreScroll, setFollow, scheduleScroll, cancelScrollFrame, updateRail, bindRailLifecycle,
    onScroll, thumb, railDown, railMove, railUp, marks, tickColumn, tickPointer, tickSlot, tickGrow,
    tickHover, tickLeave, tickFocus, goToMark, hoverMark, hoverTop, previewEl, keepPreview, hidePreviewSoon, previewEscape, togglePin,
  }
}

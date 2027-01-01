<script setup lang="ts">
// 阅读区里的书签：每个书签是一枚小书签，上面是一小幅画，画风取自艺术史上的一个流派（library/bookmark-art.ts）。
// 每个书签都夹在它那一页的页边上，和书页在同一层：跟着书页滚，滚到工具栏下面就被挡住。
// 它不在视野里时，滚动条左边多一道刻度，颜色取自那幅画，高度和滚动条滑块走到那里时对齐；指到刻度上，那幅画会伸出来。
// 刻度都挂在一根贴着滚动条的发丝细线上，像尺子的刻度，不是飘在半空的短线。
// 挨得太近的互相让开，不叠在一起。
// 左键跳过去，右键命名、换画风、删除；在书签旁边的空白处按住左键拖动可以框选几个，一起删除或换画风。
// 按住书页上的小书签（长按，或者按着拖开）可以挪位置：竖向挪到哪儿它就标记哪儿；横向靠近书页右边会吸上去，
// 靠近左边也会吸上去并且掉头（燕尾朝左），这也是给书签掉头的办法；两边都不靠就停在松手的地方。
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import type { FunctionalComponent } from 'vue'
import type { BookmarkArt } from '../library/bookmark-art'
import { isBookmarkBlankTarget } from '../reader/hit-test'

/** hollow：「跳转前」书签，空心、没有画。 */
type Mark = { id: string; name: string; ratio: number; hint: string; art: BookmarkArt; flip?: boolean; x?: number; hollow?: boolean }
const HOLLOW = '<path d="M.75 .75H43.25L36.5 9 43.25 17.25H.75Z"/>'
/** left / edge：那一页的右边和左边。 */
type Place = { host: HTMLElement; scroller: HTMLElement; shift: number; top: number; left: number; edge: number; width: number; height: number }
type Dock = 'right' | 'left' | 'free'
/** left：平的那一头在哪（没掉头的往右伸，掉了头的往左伸）。
 *  snug：外侧放不下指上去展开的整幅画，指上去不变宽；tuck：外侧连名字条也放不下，平时只露画，指上去 / 键盘停上去时名字条从里侧（书页那边）展开。 */
type Spot = { top: number; left: number; inward: boolean; flip: boolean; dock: Dock; snug?: boolean; tuck?: boolean }
type Placed = { key: string; mark: Mark; top: number; page: boolean; left?: number; inward?: boolean; flip?: boolean; dock?: Dock; lifted?: boolean; snug?: boolean; tuck?: boolean }
const props = defineProps<{ marks: Mark[]; editing?: string | null; place?: (id: string) => Place | null }>()
const emit = defineEmits<{ move: [id: string, to: { top: number; left: number; dock: Dock; flip: boolean }]; jump: [id: string]; menu: [id: string, event: MouseEvent]; batch: [ids: string[], event: MouseEvent]; rename: [id: string, name: string]; remove: [id: string]; removeMany: [ids: string[]]; cancel: [] }>()
const layer = ref<HTMLElement>(), field = ref<HTMLInputElement[]>()
const draft = ref(''), paneHeight = ref(0)
const spots = reactive(new Map<string, Spot>()), picked = reactive(new Set<string>())
const host = shallowRef<HTMLElement | null>(null), sheet = ref({ width: 0, height: 0 })
let scroller: HTMLElement | null = null
const band = ref<{ left: number; top: number; width: number; height: number } | null>(null)

watch(() => props.editing, async id => {
  if (!id) return
  draft.value = props.marks.find(mark => mark.id === id)?.name || ''
  await nextTick()
  field.value?.[0]?.focus(); field.value?.[0]?.select()
})
function commit(id: string) { emit('rename', id, draft.value) }
function key(event: KeyboardEvent, id: string) {
  if (event.isComposing) return
  if (event.key === 'Enter') { event.preventDefault(); commit(id) }
  else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); emit('cancel') }
}

// ---- 书签在书页那一层里的位置 ----
// 书签记的是「当时窗口顶端」那一行；小书签画在它下面一点，刚加上、刚跳过去时正好露在工具栏下面。
const DROP = 36
// 刻度挂的那根线：贴着滚动条左边，和滚动区域一样高，所以刻度和滑块对得上。
const rail = ref({ top: 72, height: 0, right: 12 })
// 细线是滚动条的导轨：画在滚动条正中（滚动条宽 14），滑块就骑在线上。翻走的书签刻度跟着伸到线上。
const RAIL_IN = 7.5
// 书页上的小书签往外伸：画平时 44 宽、指上去展开到 96，名字条跟在画后面隔 7。纸（滚动内容）的边以外会被裁掉，
// 所以外侧放不下的就不往外伸：放不下整幅画的指上去不展开（snug），放不下名字条的名字收到里侧、指上去再展开（tuck）。
// 名字条多宽按它画出来的量（各风格字号不同）；还没画出来时先当放不下，下一轮量到了再放出来，免得先露出半截字。
const TAB_ART = 44, TAB_ART_OPEN = 96, TAB_GAP = 7, TAB_EDGE = 2
let measureRetries = 0
function roomFor(mark: Mark, at: Place, left: number, flip: boolean, inward: boolean) {
  const label = mark.name ? at.host.querySelector<HTMLElement>(`.bookmark.on-page[data-mark="${CSS.escape(mark.id)}"] .bookmark-label`) : null
  const name = mark.name ? label?.offsetWidth || Infinity : 0
  if (name === Infinity && measureRetries < 3) { measureRetries++; requestAnimationFrame(relayout) }
  const fits = (art: number, extra: number) => flip ? left - art - extra >= TAB_EDGE : left + art + extra <= at.width - TAB_EDGE
  const snug = !inward && !mark.hollow && !fits(TAB_ART_OPEN, name ? TAB_GAP + name : 0)
  return { snug, tuck: !!mark.name && !fits(TAB_ART, TAB_GAP + name) }
}
function relayout() {
  const seen = new Set<string>()
  let first: Place | null = null
  for (const mark of props.marks) {
    const at = props.place?.(mark.id)
    if (!at) continue
    first ||= at
    seen.add(mark.id)
    let next: Spot
    {
      const flip = !!mark.flip
      let left: number, inward = false, dock: Dock = flip ? 'left' : 'right'
      if (mark.x !== undefined) { dock = 'free'; left = Math.max(flip ? 48 : 2, Math.min(at.width - (flip ? 2 : 48), at.edge + mark.x * (at.left - at.edge))) }
      // 页边外面够宽就从页边伸出去；不够（页面比窗口还宽）就压在页面边缘里面。
      else if (!flip) { inward = at.width - at.left < 50; left = inward ? at.left - 46 : at.left - 5 }
      else { inward = at.edge < 50; left = inward ? at.edge + 46 : at.edge + 5 }
      next = { top: Math.round(at.top + DROP), left: Math.round(left), inward, flip, dock, ...roomFor(mark, at, left, flip, inward) }
    }
    const old = spots.get(mark.id)
    if (!old || old.top !== next.top || old.left !== next.left || old.inward !== next.inward || old.flip !== next.flip || old.dock !== next.dock || old.snug !== next.snug || old.tuck !== next.tuck) spots.set(mark.id, next)
  }
  for (const id of [...spots.keys()]) if (!seen.has(id)) spots.delete(id)
  if (first) {
    if (host.value !== first.host) host.value = first.host
    scroller = first.scroller
    const box = layer.value?.getBoundingClientRect(), view = scroller.getBoundingClientRect()
    if (box) {
      const next = { top: Math.round(view.top - box.top), height: scroller.clientHeight, right: Math.max(4, Math.round(box.right - (view.left + scroller.clientLeft + scroller.clientWidth))) }
      if (next.top !== rail.value.top || next.height !== rail.value.height || next.right !== rail.value.right) rail.value = next
    }
    if (sheet.value.width !== first.width || sheet.value.height !== first.height) sheet.value = { width: first.width, height: first.height }
  } else if (!props.marks.length || !props.place) host.value = null
}
let timer: ReturnType<typeof setInterval> | undefined, resize: ResizeObserver | undefined
// 正文分批量高时，页签也要在这一帧回到它的文字上。
watch(host, (next, old) => { if (old) resize?.unobserve(old); if (next) resize?.observe(next) })
watch(() => props.marks, () => { measureRetries = 0; void nextTick(relayout) }, { deep: false })

// 同一列里挨得太近的书签互相让开：先各就各位，从上往下推开；推出底边就从下往上再收一遍。放不下时间距缩小。
// 刻度占 5px，带画的小书签占 18px；两枚之间再留 3px。
const tall = (item: Placed) => item.page ? 18 : 5
function spread(list: Placed[], min: number, max: number) {
  list.sort((a, b) => a.top - b.top)
  if (list.length < 2) return
  const need = list.reduce((sum, item) => sum + tall(item) + 3, 0), squeeze = Math.min(1, Math.max(.2, (max - min) / need))
  const gap = (a: Placed, b: Placed) => ((tall(a) + tall(b)) / 2 + 3) * squeeze
  for (let index = 1; index < list.length; index++) list[index].top = Math.max(list[index].top, list[index - 1].top + gap(list[index - 1], list[index]))
  if (list[list.length - 1].top > max) {
    list[list.length - 1].top = max
    for (let index = list.length - 2; index >= 0; index--) list[index].top = Math.min(list[index].top, list[index + 1].top - gap(list[index], list[index + 1]))
  }
}
// 右侧的刻度：每个书签一道，一直都在（书签那一页翻到眼前也不收起）。
const lines = computed(() => {
  const { top, height } = rail.value, span = height || Math.max(0, paneHeight.value - top - 22)
  const list: Placed[] = props.marks.map(mark => ({ key: mark.id, mark, top: top + mark.ratio * span, page: false }))
  spread(list, top + 4, top + span - 4)
  return list
})
// 书页上的小书签：每个书签一枚，一直在它那一页上。贴在同一边的互相让开；自己摆的和正拖着的不动。
const tabs = computed(() => {
  const right: Placed[] = [], left: Placed[] = [], loose: Placed[] = []
  for (const mark of props.marks) {
    const spot = spots.get(mark.id), held = lift.value?.id === mark.id ? lift.value : null
    if (held) loose.push({ key: mark.id, mark, top: held.top, left: held.left, flip: held.flip, dock: held.dock, page: true, lifted: true })
    else if (spot) (spot.dock === 'free' ? loose : spot.dock === 'left' ? left : right).push({ key: mark.id, mark, top: spot.top, left: spot.left, inward: spot.inward, flip: spot.flip, dock: spot.dock, snug: spot.snug, tuck: spot.tuck, page: true })
  }
  const max = Math.max(12, sheet.value.height - 12)
  spread(right, 12, max); spread(left, 12, max)
  return new Map([...right, ...left, ...loose].map(item => [item.key, item]))
})
// 位置在页签自己这一层更新；只移动时，动画组不用量每个子元素的前后位置。
const PageTab: FunctionalComponent<{ id: string }> = ({ id }, { slots }) => {
  const item = tabs.value.get(id)
  return item ? slots.default?.(item)[0] : null
}
PageTab.props = ['id']

// ---- 按住书页上的小书签挪位置 ----
const lift = ref<{ id: string; top: number; left: number; flip: boolean; dock: Dock } | null>(null)
// 捕获指针，让拖动在跨过原生网页时继续。取消、失焦和卸载都清掉选框。
let cancelDrag: (() => void) | undefined
function track(event: PointerEvent, move: (next: PointerEvent) => void, finish: (cancelled: boolean) => void) {
  const target = event.currentTarget as HTMLElement, id = event.pointerId
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  function end(cancelled: boolean) {
    controller.abort()
    cancelDrag = undefined
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
    finish(cancelled)
  }
  const cancel = cancelDrag = () => end(true)
  window.addEventListener('pointermove', next => { if (next.pointerId === id) move(next) }, options)
  window.addEventListener('pointerup', next => { if (next.pointerId === id) end(false) }, options)
  for (const name of ['pointercancel', 'lostpointercapture'] as const) {
    window.addEventListener(name, next => { if (next.pointerId === id) cancel() }, options)
  }
  window.addEventListener('blur', cancel, { signal: controller.signal })
  window.addEventListener('keydown', key => { if (key.key === 'Escape') cancel() }, options)
  if (event.isTrusted) target.setPointerCapture(id)
}
const SNAP = 26
let skipClick = false
function tabDown(mark: Mark, event: PointerEvent) {
  if (cancelDrag || event.button !== 0 || props.editing === mark.id || event.ctrlKey || event.metaKey || event.shiftKey) return
  const spot = spots.get(mark.id), at = props.place?.(mark.id), paper = (event.currentTarget as HTMLElement).closest<HTMLElement>('.bookmark-sheet')
  if (!spot || !at || !paper) return
  const node = (event.currentTarget as HTMLElement).closest<HTMLElement>('.bookmark')!
  const startX = event.clientX, startY = event.clientY
  // 按下的地方在那枚小书签上的哪儿：拖的时候保持不变，书签不会跳到指针底下。
  const shown = (node.querySelector('.bookmark-art') || node).getBoundingClientRect(), grabX = Math.max(0, Math.min(44, startX - shown.left)), grabY = startY - (shown.top + shown.height / 2)
  let active = false, lastX = startX, lastY = startY, pending = 0
  // 纸的位置在开始拖时量一次；拖动中只加上滚动了多少，不在每次指针移动时重新量排版。
  let origin = { left: 0, top: 0 }, scrolled = { left: 0, top: 0 }
  const measure = () => { const box = paper.getBoundingClientRect(); origin = { left: box.left, top: box.top }; scrolled = { left: scroller?.scrollLeft ?? 0, top: scroller?.scrollTop ?? 0 } }
  const update = () => {
    pending = 0
    // box：小书签左缘现在在哪。
    const frame = { left: origin.left - ((scroller?.scrollLeft ?? 0) - scrolled.left), top: origin.top - ((scroller?.scrollTop ?? 0) - scrolled.top) }
    const box = lastX - frame.left - grabX, y = lastY - frame.top - grabY
    const top = Math.max(12, Math.min(sheet.value.height - 12, y))
    const rightAt = at.width - at.left < 50 ? at.left - 46 : at.left - 5, leftAt = at.edge < 50 ? at.edge + 46 : at.edge + 5
    const flip = lift.value?.flip ?? spot.flip
    // 小书签碰到页边、或者离页边不到一指宽，就吸上去。
    const near = (line: number) => Math.max(0, box - line, line - (box + 44)) < SNAP
    if (near(at.left)) lift.value = { id: mark.id, top, left: rightAt, flip: false, dock: 'right' }
    else if (near(at.edge)) lift.value = { id: mark.id, top, left: leftAt, flip: true, dock: 'left' }
    else lift.value = { id: mark.id, top, left: Math.max(flip ? 48 : 2, Math.min(sheet.value.width - (flip ? 2 : 48), flip ? box + 44 : box)), flip, dock: 'free' }
  }
  const begin = () => { active = true; picked.clear(); window.getSelection()?.removeAllRanges(); measure(); update() }
  const hold = setTimeout(begin, 300)
  const move = (now: PointerEvent) => {
    lastX = now.clientX; lastY = now.clientY
    if (!active) { if (Math.hypot(lastX - startX, lastY - startY) < 6) return; clearTimeout(hold); begin() }
    now.preventDefault()
    if (!pending) pending = requestAnimationFrame(update)
  }
  const up = (cancelled: boolean) => {
    clearTimeout(hold)
    if (pending) { cancelAnimationFrame(pending); if (!cancelled) update() }
    const state = lift.value
    lift.value = null
    if (cancelled || !active || !state) return
    // 松手后紧跟着的那一下 click 不算「跳过去」。
    skipClick = true; setTimeout(() => { skipClick = false }, 0)
    spots.set(mark.id, { top: state.top, left: state.left, inward: false, flip: state.flip, dock: state.dock })
    emit('move', mark.id, { top: state.top - DROP, left: state.left, dock: state.dock, flip: state.flip })
  }
  track(event, move, up)
}

// ---- 选中与框选 ----
watch(() => props.marks, list => { for (const id of [...picked]) if (!list.some(mark => mark.id === id)) picked.delete(id) })
function click(mark: Mark, event: MouseEvent) {
  if (skipClick) return
  if (event.ctrlKey || event.metaKey || event.shiftKey) { if (!picked.delete(mark.id)) picked.add(mark.id); layer.value?.focus({ preventScroll: true }); return }
  picked.clear()
  emit('jump', mark.id)
}
function menu(mark: Mark, event: MouseEvent) {
  if (picked.size > 1 && picked.has(mark.id)) emit('batch', [...picked], event)
  else { picked.clear(); emit('menu', mark.id, event) }
}
function remove(mark: Mark) {
  if (picked.size > 1 && picked.has(mark.id)) emit('removeMany', [...picked])
  else emit('remove', mark.id)
}
function layerKey(event: KeyboardEvent) {
  if (!picked.size || event.target !== layer.value) return
  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); emit('removeMany', [...picked]) }
  else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); picked.clear() }
}
let swallow = false
function paneDown(event: PointerEvent) {
  const box = layer.value?.getBoundingClientRect(), target = event.target as HTMLElement | null
  if (cancelDrag || !box || event.button !== 0 || !target) return
  if (target.closest('.bookmark')) return
  // 书签旁边的空白：阅读区右缘一条，让开滚动条；底下是书页或别的控件时不算。
  const blank = props.marks.length > 0 && event.clientX >= box.right - 140 && event.clientX <= box.right - 12 && event.clientY >= box.top + 56
    && isBookmarkBlankTarget(target)
  if (!blank) { if (picked.size) picked.clear(); return }
  event.preventDefault(); event.stopPropagation(); swallow = true
  window.getSelection()?.removeAllRanges()
  const startX = event.clientX, startY = event.clientY, keep = event.ctrlKey || event.shiftKey ? new Set(picked) : new Set<string>()
  let moved = false
  const move = (now: PointerEvent) => {
    if (!moved && Math.hypot(now.clientX - startX, now.clientY - startY) < 4) return
    moved = true
    const left = Math.min(startX, now.clientX), top = Math.min(startY, now.clientY), width = Math.abs(now.clientX - startX), height = Math.abs(now.clientY - startY)
    band.value = { left, top, width, height }
    picked.clear()
    for (const id of keep) picked.add(id)
    for (const node of pane?.querySelectorAll<HTMLElement>('.bookmark[data-mark]') || []) {
      const rect = node.getBoundingClientRect()
      if (rect.left < left + width && rect.right > left && rect.top < top + height && rect.bottom > top) picked.add(node.dataset.mark!)
    }
  }
  const up = (cancelled: boolean) => {
    band.value = null; swallow = false
    if (cancelled || !moved) picked.clear()
    else if (picked.size) layer.value?.focus({ preventScroll: true })
  }
  track(event, move, up)
}
// 框选开始的那一下不让书页开始选字。
function paneMouseDown(event: MouseEvent) { if (swallow) { event.preventDefault(); event.stopPropagation() } }

let pane: HTMLElement | null = null
onMounted(() => {
  pane = layer.value?.parentElement || null
  pane?.addEventListener('pointerdown', paneDown, true)
  pane?.addEventListener('mousedown', paneMouseDown, true)
  resize = new ResizeObserver(() => { paneHeight.value = layer.value?.clientHeight || 0; relayout() })
  if (layer.value) resize.observe(layer.value)
  // 缩放、换页面视图会改变书页的位置，隔一会儿重新量一次。
  timer = setInterval(() => { if (!document.documentElement.hasAttribute('data-panel-drag')) relayout() }, 600)
  relayout()
})
onBeforeUnmount(() => {
  cancelDrag?.()
  pane?.removeEventListener('pointerdown', paneDown, true); pane?.removeEventListener('mousedown', paneMouseDown, true)
  resize?.disconnect(); clearInterval(timer)
})
</script>

<template>
  <div ref="layer" class="bookmark-layer" tabindex="-1" aria-label="书签" @keydown="layerKey">
    <Transition name="bookmark-guide"><i v-if="lines.length" class="bookmark-guide" :style="{ top: `${rail.top}px`, height: `${Math.max(0, rail.height || paneHeight - rail.top)}px`, right: `${rail.right - RAIL_IN}px` }" aria-hidden="true"></i></Transition>
    <TransitionGroup v-memo="[marks]" name="bookmark">
      <div v-for="item in lines" :key="item.key" class="bookmark" :class="{ picked: picked.has(item.mark.id), hollow: item.mark.hollow }" :data-mark="item.mark.id" :style="{ top: `${item.top}px`, right: `${rail.right}px` }">
        <button type="button" class="bookmark-hit" :aria-label="item.mark.name ? `书签：${item.mark.name}` : `书签 · ${item.mark.hint}`" :data-tip="item.mark.hollow ? `跳转前 · ${item.mark.hint}` : `${item.mark.art.name} · ${item.mark.hint}`" @click="click(item.mark, $event)" @keydown.delete.prevent="remove(item.mark)" @contextmenu.prevent.stop="menu(item.mark, $event)">
          <span v-if="item.mark.name" class="bookmark-label">{{ item.mark.name }}</span>
          <!-- 「跳转前」没有画，刻度用强调色（.bookmark-line 的默认色）：画的颜色在有的主题里几乎看不见。 -->
          <i class="bookmark-line" :style="item.mark.hollow ? undefined : { color: item.mark.art.tint }" aria-hidden="true"></i>
          <span v-if="!item.mark.hollow" class="bookmark-art" aria-hidden="true"><svg :key="item.mark.art.id" viewBox="0 0 96 40" preserveAspectRatio="xMaxYMid slice" v-html="item.mark.art.svg" /></span>
        </button>
      </div>
    </TransitionGroup>
    <i v-if="band" class="mark-band" :style="{ left: `${band.left}px`, top: `${band.top}px`, width: `${band.width}px`, height: `${band.height}px` }"></i>
    <!-- 小书签挂进书页所在的滚动内容里：和书页一层，跟着滚，被上面的工具栏挡住。 -->
    <Teleport v-if="host" :to="host">
      <div class="bookmark-sheet" :style="{ width: `${sheet.width}px`, height: `${sheet.height}px` }">
        <TransitionGroup v-memo="[marks]" name="bookmark-tab">
          <PageTab v-for="mark in marks" :key="mark.id" :id="mark.id" v-slot="item">
            <div class="bookmark on-page" :class="{ hollow: item.mark.hollow, named: item.mark.name, editing: editing === item.mark.id, picked: picked.has(item.mark.id), inward: item.inward, snug: item.snug, tuck: item.tuck, flip: item.flip, lifted: item.lifted, docked: item.dock !== 'free' }" :data-mark="item.mark.id" :style="{ top: `${item.top}px`, left: `${item.left}px` }">
              <input v-if="editing === item.mark.id" ref="field" v-model="draft" class="bookmark-field" maxlength="40" placeholder="给书签起个名字" aria-label="书签名称" @keydown="key($event, item.mark.id)" @blur="commit(item.mark.id)" />
              <button v-else type="button" class="bookmark-hit" :aria-label="item.mark.name ? `书签：${item.mark.name}` : `书签 · ${item.mark.hint}`" :data-tip="item.lifted ? undefined : item.mark.hollow ? `跳转前 · ${item.mark.hint}` : `${item.mark.art.name} · ${item.mark.hint} · 按住拖动可移动`" @pointerdown="tabDown(item.mark, $event)" @click="click(item.mark, $event)" @keydown.delete.prevent="remove(item.mark)" @contextmenu.prevent.stop="menu(item.mark, $event)">
                <span class="bookmark-art" aria-hidden="true"><svg v-if="item.mark.hollow" class="hollow-art" viewBox="0 0 44 18" preserveAspectRatio="none" v-html="HOLLOW" /><svg v-else :key="item.mark.art.id" viewBox="0 0 96 40" preserveAspectRatio="xMinYMid slice" v-html="item.mark.art.svg" /></span>
                <span v-if="item.mark.name" class="bookmark-label">{{ item.mark.name }}</span>
              </button>
            </div>
          </PageTab>
        </TransitionGroup>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* 细线那一层盖在阅读区上，本身不挡鼠标，只有细线可以点。 */
.bookmark-layer{position:absolute;inset:0;z-index:8;pointer-events:none;outline:none}
.bookmark{position:absolute;right:12px;display:flex;justify-content:flex-end;transform:translateY(-50%);pointer-events:auto;transition:top var(--dur-3) var(--ease-out)}
.bookmark:hover,.bookmark:focus-within{z-index:2}
.bookmark-hit{display:flex;align-items:center;gap:7px;padding:0;border:0;background:none;box-shadow:none;cursor:pointer}
.bookmark-hit:focus-visible{outline:none}
.bookmark-art{display:block;border-radius:2px;filter:drop-shadow(0 1px 2px rgb(0 0 0 / .42)) drop-shadow(0 0 3px rgb(255 255 255 / .5))}
.bookmark-art svg{display:block;width:100%;height:100%}

/* 贴着滚动条的那根发丝线：两头淡出。 */
/* 书签轨道的细线：从阅读区顶到底一整条，两头不留空、不淡出。 */
.bookmark:not(.on-page){translate:7px 0}
.bookmark-guide{position:absolute;width:1px;background:color-mix(in srgb,var(--ink) 20%,transparent)}
.bookmark-guide-enter-active,.bookmark-guide-leave-active{transition:opacity var(--dur-3) var(--ease-out)}
.bookmark-guide-enter-from,.bookmark-guide-leave-to{opacity:0}
/* 不在视野里的书签：线上的一道刻度，一头搭在线上，另一头是个小圆点，颜色取自那幅画；指上去刻度变长，画从左边伸出来。 */
.bookmark:not(.on-page) .bookmark-hit{position:relative;height:10px;gap:0}
/* 刻度画得细，能点的范围往上下和书页那边放大一些（右边是滚动条，不占）；样子不变。 */
.bookmark:not(.on-page) .bookmark-hit::after{content:'';position:absolute;inset:-3px 0 -3px -18px}
.bookmark-line{position:relative;display:block;width:11px;height:1.5px;border-radius:1px;background:currentColor;color:var(--accent);transition:width var(--dur-2) var(--ease-out)}
.bookmark-line::before{content:'';position:absolute;left:-2px;top:50%;width:5px;height:5px;margin-top:-2.5px;border-radius:50%;background:currentColor;box-shadow:0 0 0 1.5px var(--canvas,#fff)}
.bookmark:not(.on-page) .bookmark-hit:hover .bookmark-line,.bookmark:not(.on-page) .bookmark-hit:focus-visible .bookmark-line,.bookmark.picked .bookmark-line{width:18px}
.bookmark:not(.on-page) .bookmark-art{position:absolute;right:28px;top:50%;width:96px;height:40px;opacity:0;translate:10px -50%;scale:.9;transform-origin:100% 50%;pointer-events:none;transition:opacity var(--dur-2) var(--ease-out),translate var(--dur-3) var(--ease-out),scale var(--dur-3) var(--ease-out)}
.bookmark:not(.on-page) .bookmark-art svg{clip-path:polygon(0 0,100% 0,100% 100%,0 100%,9px 50%);border-radius:0 2px 2px 0}
.bookmark:not(.on-page) .bookmark-hit:hover .bookmark-art,.bookmark:not(.on-page) .bookmark-hit:focus-visible .bookmark-art{opacity:1;translate:0 -50%;scale:1}
.bookmark:not(.on-page) .bookmark-label{position:absolute;right:132px;top:50%;translate:0 -50%;opacity:0;pointer-events:none;transition:opacity var(--dur-2) var(--ease-out)}
.bookmark:not(.on-page) .bookmark-hit:hover .bookmark-label{opacity:1}
.bookmark.picked:not(.on-page) .bookmark-line::before{box-shadow:0 0 0 1.5px var(--canvas,#fff),0 0 0 3px var(--accent)}

/* 书页上的小书签：整张「纸」和滚动内容一样大，只是垫在上面，不挡鼠标、也不把滚动范围撑大。 */
.bookmark-sheet{position:absolute;left:0;top:0;z-index:3;overflow:clip;pointer-events:none}
.bookmark.on-page{right:auto;justify-content:flex-start;transition:none}
.bookmark.on-page .bookmark-art{width:44px;height:18px;transition:width var(--dur-3) var(--ease-out),height var(--dur-3) var(--ease-out)}
/* 平的一头压在纸上，燕尾朝外。 */
.bookmark.on-page .bookmark-art svg{clip-path:polygon(0 0,100% 0,calc(100% - 7px) 50%,100% 100%,0 100%);border-radius:2px 0 0 2px}
.bookmark.on-page .bookmark-hit:hover .bookmark-art,.bookmark.on-page .bookmark-hit:focus-visible .bookmark-art{width:96px;height:40px}
.bookmark.on-page .bookmark-hit:hover .bookmark-art svg,.bookmark.on-page .bookmark-hit:focus-visible .bookmark-art svg{clip-path:polygon(0 0,100% 0,calc(100% - 10px) 50%,100% 100%,0 100%)}
/* 页面比窗口还宽时压在页面右缘里面、或外侧放不下整幅画：指上去不再变宽，免得伸出去被裁掉。 */
.bookmark.on-page:is(.inward,.snug) .bookmark-hit:hover .bookmark-art,.bookmark.on-page:is(.inward,.snug) .bookmark-hit:focus-visible .bookmark-art{width:44px;height:18px}
/* 外侧放不下名字条：平时只露画；指上去或键盘停上去时，名字条从里侧（书页那边）展开，移开收回。 */
.bookmark.on-page.tuck .bookmark-hit{position:relative}
.bookmark.on-page.tuck .bookmark-label{position:absolute;top:50%;right:calc(100% + 7px);translate:0 -50%;opacity:0;pointer-events:none;transition:opacity var(--dur-2) var(--ease-out)}
.bookmark.on-page.tuck.flip .bookmark-label{right:auto;left:calc(100% + 7px)}
.bookmark.on-page.tuck .bookmark-hit:is(:hover,:focus-visible) .bookmark-label{opacity:1;pointer-events:auto}
/* 掉了头的：平的一头在右，燕尾朝左，往左伸；名字也在左边。 */
.bookmark.on-page.flip{transform:translate(-100%,-50%)}
.bookmark.on-page.flip .bookmark-hit{flex-direction:row-reverse}
.bookmark.on-page.flip .bookmark-art svg{scale:-1 1}
/* 正拿在手里：抬起来一点，不放大成整幅画；吸到页边时滑过去。 */
.bookmark.on-page.lifted{z-index:5}
.bookmark.on-page.lifted .bookmark-hit{cursor:grabbing}
.bookmark.on-page.lifted .bookmark-art,.bookmark.on-page.lifted .bookmark-hit:hover .bookmark-art{width:44px;height:18px;scale:1.16;filter:drop-shadow(0 7px 9px rgb(0 0 0 / .4)) drop-shadow(0 0 3px rgb(255 255 255 / .5))}
.bookmark.on-page.lifted.docked{transition:left .14s var(--ease-out)}
.bookmark.picked.on-page .bookmark-art{outline:2px solid var(--accent);outline-offset:2px}
/* 「跳转前」：和书签一样的形状，只描一圈边、里面空着；没有画可看，指上去也不展开。 */
.bookmark.hollow .bookmark-line::before{background:var(--canvas,#fff);box-shadow:0 0 0 1.5px currentColor}
.bookmark.on-page.hollow .bookmark-art,.bookmark.on-page.hollow .bookmark-hit:hover .bookmark-art,.bookmark.on-page.hollow .bookmark-hit:focus-visible .bookmark-art{width:44px;height:18px}
.bookmark.on-page.hollow .bookmark-art svg{clip-path:none}
.hollow-art{overflow:visible;fill:color-mix(in srgb,var(--canvas,#fff) 72%,transparent);stroke:var(--accent);stroke-width:1.5px;vector-effect:non-scaling-stroke}
.hollow-art :deep(path){vector-effect:non-scaling-stroke}
.bookmark.on-page.hollow .bookmark-hit:hover .hollow-art{fill:color-mix(in srgb,var(--accent) 16%,var(--canvas,#fff))}
:root[data-style='sketch'] .bookmark.picked.on-page .bookmark-art{outline:1.6px dashed var(--red-pencil,#c0392b)}
.bookmark-label{max-width:150px;height:20px;padding:0 8px;overflow:hidden;border:1px solid rgb(20 24 30 / .26);border-radius:999px;background:rgb(255 255 255 / .86);box-shadow:0 1px 5px rgb(0 0 0 / .28);color:#1d2128;font:600 11px/18px var(--font-ui);white-space:nowrap;text-overflow:ellipsis}
:root[data-theme='dark'] .bookmark-label{border-color:rgb(255 255 255 / .16);background:rgb(40 42 46 / .9);color:#e6e7ea}
:root[data-theme='dark'] .bookmark-field{border-color:rgb(255 255 255 / .2);box-shadow:0 8px 20px -10px rgb(0 0 0 / .6)}
.bookmark-field{width:150px;height:26px;padding:0 9px;border:1px solid rgb(20 24 30 / .3);border-radius:999px;background:var(--surface);color:var(--surface-ink);box-shadow:0 0 12px 1px rgb(255 255 255 / .55),0 8px 20px -10px rgb(0 0 0 / .35);font:12px var(--font-ui);outline:none}

.bookmark-enter-active{transition:opacity var(--dur-2) var(--ease-out),transform var(--dur-3) var(--ease-out)}
.bookmark-leave-active{transition:opacity var(--dur-1) var(--ease-out),transform var(--dur-2) var(--ease-out)}
.bookmark-enter-from,.bookmark-leave-to{opacity:0;transform:translate(14px,-50%)}
.bookmark-tab-enter-active{transition:opacity var(--dur-2) var(--ease-out),transform var(--dur-bounce) var(--spring-bouncy)}
.bookmark-tab-leave-active{transition:opacity var(--dur-2) var(--ease-out)}
.bookmark-tab-enter-from{opacity:0;transform:translate(-16px,-50%)}
.bookmark-tab-leave-to{opacity:0}
@media(prefers-reduced-motion:reduce){.bookmark,.bookmark-enter-active,.bookmark-leave-active,.bookmark-tab-enter-active,.bookmark-art,.bookmark-line{transition:none}}
</style>

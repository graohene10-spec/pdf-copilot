<script setup lang="ts">
// 书内链接预览小卡片的外框（PDF 的 PagePeek、Markdown 的 MarkdownPeek 共用）：标题栏上是标题和钉住 / 关闭，
// 钉住以后按住标题栏拖动。下面的滚动区接收 PDF 书页或 Markdown 段落的副本，点一下就跳过去。
// 钉住的小窗默认跟着书页走（和快速解释的卡片一样）：阅读器把它送进书页的滚动层，和书页一起滚、一起缩放；
// 标题栏上的按钮可以改成停在屏幕上（position: fixed，窗口缩小时收回来）。
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { hintLearned, offerHint } from '../ui/hints'
import { usePeekFollow, type PeekDock, type PeekEvents } from '../reader/peek-follow'

/** title：标题栏上的字；goLabel：滚动区（整块是一个链接）读屏时念的字。
 *  hidden：暂时藏起来，里面的东西、滚到的位置、窗口位置都留着，露出来时原样回来。
 *  restored：切走再切回来时重新挂上的，本来就在那儿，不再播弹出动画。
 *  dock：钉住后跟着书页走还是停在屏幕上、相对锚的位置（见 peek-follow）；anchor：它的锚（PDF：链接所在的那一页；Markdown：链接所在的那一块）；
 *  layer：跟着书页走时它被送进去的那个滚动层，没在里面就不给；em：Markdown 正文一个字现在的大小。
 *  followName：切换按钮上「跟着走」那一种的叫法（PDF「跟随书页」，Markdown「跟随正文」）。 */
const props = defineProps<{ title: string; goLabel: string; left: number; top: number; width: number; height: number; pinned: boolean; hidden?: boolean; restored?: boolean; dock?: PeekDock; anchor?: HTMLElement; layer?: HTMLElement | null; em?: number; followName?: string }>()
const emit = defineEmits<PeekEvents>()
const scroller = ref<HTMLElement>(), followButton = ref<HTMLElement>()
const { docked, style: place, scale, toggle, grab, dragTo, drop } = usePeekFollow(props)
// 切换按钮照应用里别的切换按钮：提示写按下去会变成的那一种。
const followLabel = computed(() => props.followName || '跟随书页')

function pin() {
  emit('pin')
  // 钉住之后能切换「跟着书页走 / 停在屏幕上」：没用过的话提一句（和快速解释的卡片是同一条提示，一共两次）。
  if (props.dock && props.anchor) offerHint('explain-layer', ['📄'], `切换${followLabel.value} / 固定在屏幕`)
}
function toggleFollow() {
  const focused = document.activeElement === followButton.value, stay = toggle()
  if (stay) emit('move', stay.left, stay.top)
  hintLearned('explain-layer')
  // 换层时节点重新插入，按钮上的键盘焦点会丢：放回去。
  if (focused) void nextTick(() => followButton.value?.focus({ preventScroll: true }))
}
function measureWidth() { return scroller.value!.clientWidth }
// 先铺完全部内容再定位，回报浏览器实际滚到的位置。
function setContent(content: HTMLElement[], top: number) {
  const box = scroller.value!
  for (const child of content) box.append(child)
  box.scrollTop = top
  emit('scroll', box.scrollTop)
}
// 换层（挪进、挪出滚动层）时节点重新插入，里面滚到的位置会丢：换之前记下，换完放回去。
watch(() => props.layer, () => { const top = scroller.value?.scrollTop; if (top) void nextTick(() => { if (scroller.value) scroller.value.scrollTop = top }) }, { flush: 'sync' })

// 停在屏幕上的小窗按住标题栏拖动，不拖出窗口：总留一截标题栏在窗口里。
const inside = (left: number, top: number) => [Math.max(8 - props.width + 60, Math.min(window.innerWidth - 60, left)), Math.max(8, Math.min(window.innerHeight - 40, top))] as const
function dragStart(event: PointerEvent) {
  if (!props.pinned || event.button !== 0 || (event.target as HTMLElement).closest('button')) return
  const bar = event.currentTarget as HTMLElement, onPage = docked.value
  const from = onPage ? grab({ left: event.clientX, top: event.clientY }, bar.parentElement!) : { x: event.clientX - props.left, y: event.clientY - props.top }
  bar.setPointerCapture(event.pointerId)
  const move = (next: PointerEvent) => { if (onPage) dragTo({ left: next.clientX - from.x, top: next.clientY - from.y }); else emit('move', ...inside(next.clientX - from.x, next.clientY - from.y)) }
  const end = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', end); bar.removeEventListener('pointercancel', end); if (onPage) drop() }
  bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end)
}
// 窗口缩小后按同样的范围收回来；阅读器切走再切回来时窗口可能已经变了，挂上时也收一次。
// 藏着的时候不动（放映进出全屏会改窗口大小），露出来时再按当时的窗口收一次。跟着书页走的不收：它的位置记在书页上。
function refit() {
  if (!props.pinned || props.hidden || docked.value) return
  const [left, top] = inside(props.left, props.top)
  if (left !== props.left || top !== props.top) emit('move', left, top)
}
// 底边：内容还没到底时，最下面约一行高渐隐到底色，不露出被切成半截的一行字；已经到底（或本来就放得下）不渐隐。
// 内容是用的人后放进来的（书页一页页画、段落副本），所以除了滚动，内容变高变矮时也要再看一次。
const more = ref(false)
function checkEnd() { const box = scroller.value; more.value = !!box && box.scrollTop + box.clientHeight < box.scrollHeight - 1 }
let grown: ResizeObserver | undefined, added: MutationObserver | undefined
onMounted(() => {
  refit(); window.addEventListener('resize', refit)
  const box = scroller.value
  if (!box) return
  grown = new ResizeObserver(checkEnd)
  grown.observe(box)
  added = new MutationObserver(() => { for (const child of box.children) grown!.observe(child); checkEnd() })
  added.observe(box, { childList: true })
  for (const child of box.children) grown.observe(child)
  checkEnd()
})
onBeforeUnmount(() => { window.removeEventListener('resize', refit); grown?.disconnect(); added?.disconnect() })
watch(() => props.hidden, hidden => { if (!hidden) refit() })
defineExpose({ measureWidth, setContent, scale })
</script>

<template>
  <!-- 在滚动层里时，松开鼠标不往外传：外面按「在正文里松手」做的事（选中即翻译、提示中键解释）不该被拖小窗触发，和它挂在工作区那一层时一样。 -->
  <div class="page-peek" :class="{ pinned, away: hidden, restored, docked }" :style="{ ...place, width: `${width}px` }" @pointerenter="emit('enter')" @pointerleave="emit('leave')" @mouseup="docked && $event.stopPropagation()">
    <div class="peek-head" @pointerdown="dragStart">
      <span class="peek-title">{{ title }}</span>
      <button v-if="!pinned" type="button" class="peek-button" data-tip="钉住" aria-label="钉住" @click="pin"><AppIcon name="pin" :size="14" /></button>
      <template v-else>
        <button v-if="dock && anchor" ref="followButton" type="button" class="peek-follow" :aria-label="dock.follow === 'page' ? '固定在屏幕' : followLabel" :data-tip="dock.follow === 'page' ? '固定在屏幕' : followLabel" @click="toggleFollow"><AppIcon :name="dock.follow === 'page' ? 'doc' : 'fullscreen'" :size="14" /></button>
        <button type="button" class="peek-button" data-tip="关闭" aria-label="关闭" @click="emit('close')"><AppIcon name="close" :size="14" /></button>
      </template>
    </div>
    <div ref="scroller" class="peek-scroll" :style="{ height: `${height}px` }" role="link" :aria-label="goLabel" @click="emit('go')" @scroll.passive="emit('scroll', ($event.target as HTMLElement).scrollTop); checkEnd()"></div>
    <i class="peek-fade" :class="{ shown: more }" :style="em ? { height: `${Math.round(em * 1.7)}px` } : undefined" aria-hidden="true"></i>
  </div>
</template>

<style scoped>
/* 挂在工作区这一层（见 PdfReader 的 Teleport）：压在书页、助手、顶栏上面，工作区里的弹出层和外壳、body 上的所有浮层下面。 */
/* 像维基百科的页面预览：一圈细线、一层淡淡的影子，各风格用自己的线条和影子。 */
.page-peek { position: fixed; z-index: var(--z-peek); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); color: var(--surface-ink); box-shadow: var(--shadow-3); animation: peek-in var(--dur-2) var(--ease-out); }
/* 钉住后跟着书页走：在书页的滚动层里，和书页一起滚；页面放大多少它（连同里面的内容）放大多少。
   压在书页上面、工具栏的毛边（z-index 4）下面，和快速解释的卡片同一层。 */
.page-peek.docked { position: absolute; z-index: 3; transform-origin: 0 0; }
.peek-head { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 4px 0 12px; border-bottom: 1px solid var(--line-soft); font-size: 12px; font-weight: 600; }
/* 只是不画、不接指针：里面的东西、滚动位置都留着，露出来也不再播弹出动画。 */
.page-peek.away { visibility: hidden; }
/* 切回来重新挂上的小窗：本来就在那儿，不再弹一次。钉住的换层（挪进、挪出滚动层）时节点重新插入，也不再弹。 */
.page-peek:is(.restored, .pinned) { animation: none; }
.page-peek.pinned .peek-head { cursor: grab; }
.page-peek.pinned .peek-head:active { cursor: grabbing; }
.peek-title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.peek-button, .peek-follow { width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: none; box-shadow: none; color: var(--surface-muted, var(--surface-ink)); }
:is(.peek-button, .peek-follow):hover:not(:disabled) { background: color-mix(in srgb, var(--surface-ink) 8%, transparent); }
/* 两个按钮挨着，中间不留标题栏那么宽的缝。 */
.peek-follow { margin-right: -6px; }
.peek-scroll { overflow-y: auto; overscroll-behavior: contain; cursor: pointer; scrollbar-width: thin; scrollbar-gutter: stable; background: var(--peek-paper, transparent); }
/* 底边渐隐：约一行高，渐到滚动区的底色（PDF 是书页的白纸 / 深色纸，Markdown 是小窗的底色）；滚动条那一条不盖。 */
.peek-fade { position: absolute; left: 0; right: 10px; bottom: 0; height: 24px; pointer-events: none; background: linear-gradient(to bottom, transparent, var(--peek-paper, var(--surface))); opacity: 0; transition: opacity var(--dur-2) var(--ease-out); }
.peek-fade.shown { opacity: 1; }
/* 暖色的线条很淡：预览窗下沿切在一行字中间时，和底下书页露出的半行连成了「叠字」。描深一点。 */
:root[data-style='warm'] .page-peek { border-color: var(--line-strong); }
@keyframes peek-in { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .page-peek { animation: none; } }
</style>

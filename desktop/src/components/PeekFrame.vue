<script setup lang="ts">
// 书内链接预览小卡片的外框（PDF 的 PagePeek、Markdown 的 MarkdownPeek 共用）：标题栏上是标题和钉住 / 关闭，
// 钉住以后按住标题栏拖动，窗口缩小时收回来。下面的滚动区由用的人自己往里放东西（PDF 画好的书页、Markdown 段落的副本），
// 点一下就跳过去。
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

/** title：标题栏上的字；goLabel：滚动区（整块是一个链接）读屏时念的字。
 *  hidden：暂时藏起来，里面的东西、滚到的位置、窗口位置都留着，露出来时原样回来。
 *  restored：切走再切回来时重新挂上的，本来就在那儿，不再播弹出动画。 */
const props = defineProps<{ title: string; goLabel: string; left: number; top: number; width: number; height: number; pinned: boolean; hidden?: boolean; restored?: boolean }>()
const emit = defineEmits<{ go: []; pin: []; close: []; enter: []; leave: []; move: [left: number, top: number]; scroll: [top: number] }>()
const scroller = ref<HTMLElement>()

// 钉住的小窗按住标题栏拖动，不拖出窗口：总留一截标题栏在窗口里。
const inside = (left: number, top: number) => [Math.max(8 - props.width + 60, Math.min(window.innerWidth - 60, left)), Math.max(8, Math.min(window.innerHeight - 40, top))] as const
function dragStart(event: PointerEvent) {
  if (!props.pinned || event.button !== 0 || (event.target as HTMLElement).closest('button')) return
  const bar = event.currentTarget as HTMLElement, from = { x: event.clientX - props.left, y: event.clientY - props.top }
  bar.setPointerCapture(event.pointerId)
  const move = (next: PointerEvent) => emit('move', ...inside(next.clientX - from.x, next.clientY - from.y))
  const end = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', end); bar.removeEventListener('pointercancel', end) }
  bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end)
}
// 窗口缩小后按同样的范围收回来；阅读器切走再切回来时窗口可能已经变了，挂上时也收一次。
// 藏着的时候不动（放映进出全屏会改窗口大小），露出来时再按当时的窗口收一次。
function refit() {
  if (!props.pinned || props.hidden) return
  const [left, top] = inside(props.left, props.top)
  if (left !== props.left || top !== props.top) emit('move', left, top)
}
onMounted(() => { refit(); window.addEventListener('resize', refit) })
onBeforeUnmount(() => window.removeEventListener('resize', refit))
watch(() => props.hidden, hidden => { if (!hidden) refit() })
defineExpose({ scroller })
</script>

<template>
  <div class="page-peek" :class="{ pinned, away: hidden, restored }" :style="{ left: `${left}px`, top: `${top}px`, width: `${width}px` }" @pointerenter="emit('enter')" @pointerleave="emit('leave')">
    <div class="peek-head" @pointerdown="dragStart">
      <span class="peek-title">{{ title }}</span>
      <button v-if="!pinned" type="button" class="peek-button" data-tip="钉住" aria-label="钉住" @click="emit('pin')"><AppIcon name="pin" :size="14" /></button>
      <button v-else type="button" class="peek-button" data-tip="关闭" aria-label="关闭" @click="emit('close')"><AppIcon name="close" :size="14" /></button>
    </div>
    <div ref="scroller" class="peek-scroll" :style="{ height: `${height}px` }" role="link" :aria-label="goLabel" @click="emit('go')" @scroll.passive="emit('scroll', scroller!.scrollTop)"></div>
  </div>
</template>

<style scoped>
/* 挂在工作区这一层（见 PdfReader 的 Teleport）：压在书页、助手、顶栏上面，工作区里的弹出层和外壳、body 上的所有浮层下面。 */
/* 像维基百科的页面预览：一圈细线、一层淡淡的影子，各风格用自己的线条和影子。 */
.page-peek { position: fixed; z-index: var(--z-peek); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); color: var(--surface-ink); box-shadow: var(--shadow-3); animation: peek-in var(--dur-2) var(--ease-out); }
.peek-head { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 4px 0 12px; border-bottom: 1px solid var(--line-soft); font-size: 12px; font-weight: 600; }
/* 只是不画、不接指针：里面的东西、滚动位置都留着，露出来也不再播弹出动画。 */
.page-peek.away { visibility: hidden; }
/* 切回来重新挂上的小窗：本来就在那儿，不再弹一次。 */
.page-peek.restored { animation: none; }
.page-peek.pinned .peek-head { cursor: grab; }
.page-peek.pinned .peek-head:active { cursor: grabbing; }
.peek-title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.peek-button { width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: none; box-shadow: none; color: var(--surface-muted, var(--surface-ink)); }
.peek-button:hover:not(:disabled) { background: color-mix(in srgb, var(--surface-ink) 8%, transparent); }
.peek-scroll { overflow-y: auto; overscroll-behavior: contain; cursor: pointer; scrollbar-width: thin; scrollbar-gutter: stable; }
/* 暖色的线条很淡：预览窗下沿切在一行字中间时，和底下书页露出的半行连成了「叠字」。描深一点。 */
:root[data-style='warm'] .page-peek { border-color: var(--line-strong); }
@keyframes peek-in { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .page-peek { animation: none; } }
</style>

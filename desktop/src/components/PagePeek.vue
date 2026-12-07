<script setup lang="ts">
// 书内链接的预览：从目标那一行起，截一段和书页一样宽、约三分之一页高的窗口，可以往下滚到下一页。
// 钉住以后成为一个可拖动的小窗，点里面的内容跳过去。页面单独用 pdf.js 画，不动阅读器里已经画好的页。
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { OPS } from 'pdfjs-dist'
import AppIcon from './AppIcon.vue'
import { imageUnits, classifyImages, photoLayer } from '../reader/dark-pages.mjs'

/** hidden：暂时藏起来（放映时），画好的页、滚到的位置、窗口位置都留着，露出来时原样回来。
 *  scroll：切走再切回来时小窗重新挂上，带着原来滚到的位置；给了它就回到那里，也不再播弹出动画。 */
const props = defineProps<{ pdf: any; page: number; fraction: number; label?: string; left: number; top: number; width: number; height: number; pinned: boolean; hidden?: boolean; scroll?: number }>()
const emit = defineEmits<{ go: []; pin: []; close: []; enter: []; leave: []; move: [left: number, top: number]; scroll: [top: number] }>()
const restored = props.scroll !== undefined
const scroller = ref<HTMLElement>()
const tasks: any[] = []
let gone = false

onMounted(async () => {
  const dpr = window.devicePixelRatio || 1
  // 两页的纸先都铺上、定好高度，再定滚动位置，然后一页页画：重新挂上时滚动位置一次就对，不会先被第一页的高度截住、过一会儿再跳。
  const sheets: { page: any; viewport: any; canvas: HTMLCanvasElement }[] = []
  for (const number of [props.page, props.page + 1].filter(value => value <= props.pdf.numPages)) {
    const page = await props.pdf.getPage(number)
    if (gone || !scroller.value) return
    const viewport = page.getViewport({ scale: props.width / page.getViewport({ scale: 1 }).width })
    const sheet = document.createElement('div'), canvas = document.createElement('canvas')
    sheet.className = 'peek-page'; sheet.style.height = `${viewport.height}px`
    canvas.width = Math.floor(viewport.width * dpr); canvas.height = Math.floor(viewport.height * dpr)
    sheet.append(canvas); scroller.value.append(sheet)
    sheets.push({ page, viewport, canvas })
  }
  if (!sheets.length || !scroller.value) return
  // 目标那一行贴着窗口上沿，上面只留一点点上文；切回来重新挂上时回到原来滚到的地方。
  scroller.value.scrollTop = props.scroll ?? Math.max(0, props.fraction * sheets[0]!.viewport.height - 8)
  emit('scroll', scroller.value.scrollTop)
  for (const { page, viewport, canvas } of sheets) {
    const task = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport, transform: dpr === 1 ? null : [dpr, 0, 0, dpr, 0, 0], background: 'white' })
    tasks.push(task)
    try { await task.promise } catch { return }
    // 深色主题：和正文一样，彩色照片另铺一层保留原色，不跟着文字一起反相。
    const operators = task._internalRenderTask?.operatorList
    const units = document.documentElement.dataset.theme === 'dark' && operators ? imageUnits(operators, viewport, OPS) : []
    if (!units.length) continue
    const flags = await classifyImages(canvas, viewport, units).catch(() => null)
    if (gone || !flags) continue
    const layer = photoLayer(canvas, viewport, units.map((unit: any, index: number) => ({ unit, photo: flags[index] })))
    if (layer) canvas.after(layer)
  }
})
onBeforeUnmount(() => { gone = true; for (const task of tasks) task.cancel() })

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
</script>

<template>
  <div class="page-peek" :class="{ pinned, away: hidden, restored }" :style="{ left: `${left}px`, top: `${top}px`, width: `${width}px` }" @pointerenter="emit('enter')" @pointerleave="emit('leave')">
    <div class="peek-head" @pointerdown="dragStart">
      <span class="peek-title">{{ label ? `${label} · 第 ${page} 页` : `第 ${page} 页` }}</span>
      <button v-if="!pinned" type="button" class="peek-button" data-tip="钉住" aria-label="钉住" @click="emit('pin')"><AppIcon name="pin" :size="14" /></button>
      <button v-else type="button" class="peek-button" data-tip="关闭" aria-label="关闭" @click="emit('close')"><AppIcon name="close" :size="14" /></button>
    </div>
    <div ref="scroller" class="peek-scroll" :style="{ height: `${height}px` }" role="link" :aria-label="`跳到第 ${page} 页`" @click="emit('go')" @scroll.passive="emit('scroll', scroller!.scrollTop)"></div>
  </div>
</template>

<style scoped>
/* 挂在工作区这一层（见 PdfReader 的 Teleport）：压在书页、助手、顶栏上面，工作区里的弹出层和外壳、body 上的所有浮层下面。 */
.page-peek { position: fixed; z-index: var(--z-peek); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--line-soft); border-radius: var(--r-lg); background: var(--surface); color: var(--surface-ink); box-shadow: 0 18px 44px -18px rgb(0 0 0 / .32), 0 2px 6px rgb(0 0 0 / .06); animation: peek-in var(--dur-2) var(--ease-out); }
.peek-head { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 4px 0 12px; border-bottom: 1px solid var(--line-soft); font-size: 12px; font-weight: 600; }
/* 只是不画、不接指针：画布、滚动位置都留着，不重画，露出来也不再播弹出动画。 */
.page-peek.away { visibility: hidden; }
/* 切回来重新挂上的小窗：本来就在那儿，不再弹一次。 */
.page-peek.restored { animation: none; }
.page-peek.pinned .peek-head { cursor: grab; }
.page-peek.pinned .peek-head:active { cursor: grabbing; }
.peek-title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.peek-button { width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: none; box-shadow: none; color: var(--surface-muted, var(--surface-ink)); }
.peek-button:hover:not(:disabled) { background: color-mix(in srgb, var(--surface-ink) 8%, transparent); }
.peek-scroll { overflow-y: auto; overscroll-behavior: contain; background: #fff; cursor: pointer; scrollbar-width: thin; }
.peek-scroll :deep(.peek-page) { position: relative; }
.peek-scroll :deep(.peek-page > canvas) { display: block; width: 100%; height: 100%; }
.peek-scroll :deep(.peek-page + .peek-page) { border-top: 6px solid var(--canvas, #e9e9e9); box-sizing: content-box; }
:root[data-theme=dark] .peek-scroll { background: #1d1f22; }
:root[data-theme=dark] .peek-scroll :deep(.peek-page > canvas) { filter: url(#kaizhi-pdf-dark); }
/* 暖色的线条很淡：预览窗下沿切在一行字中间时，和底下书页露出的半行连成了「叠字」。描深一点。 */
:root[data-style='warm'] .page-peek { border-color: var(--line-strong); box-shadow: 0 18px 44px -14px rgb(0 0 0 / .4), 0 0 0 1px var(--line-strong); }
@keyframes peek-in { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .page-peek { animation: none; } }
</style>

<script setup lang="ts">
// 书内链接的预览：维基百科那样的小卡片，挂在链接旁边。只截目标所在那一栏（原书链接截这一页字的范围），不带页边距，
// 目标那一行在上沿附近，可以往下滚到下一页。钉住以后成为一个可拖动的小窗，点里面的内容跳过去。页面单独用 pdf.js 画，不动阅读器里已经画好的页。
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { OPS } from 'pdfjs-dist'
import AppIcon from './AppIcon.vue'
import { imageUnits, classifyImages, photoLayer } from '../reader/dark-pages.mjs'
import { layout } from '../reader/references'

/** fraction：目标那一处在页面里的高度比例（0 是页顶）；原书链接只给了页码时没有，从这页第一行字开始。
 *  column：书内链接的目标所在那一栏的横向范围（页面坐标）；原书链接没有，按这一页字的范围截。
 *  hidden：暂时藏起来（放映时），画好的页、滚到的位置、窗口位置都留着，露出来时原样回来。
 *  scroll：切走再切回来时小窗重新挂上，带着原来滚到的位置；给了它就回到那里，也不再播弹出动画。 */
const props = defineProps<{ pdf: any; page: number; fraction?: number; column?: [number, number]; label?: string; left: number; top: number; width: number; height: number; pinned: boolean; hidden?: boolean; scroll?: number }>()
const emit = defineEmits<{ go: []; pin: []; close: []; enter: []; leave: []; move: [left: number, top: number]; scroll: [top: number] }>()
const restored = props.scroll !== undefined
const scroller = ref<HTMLElement>()
const tasks: any[] = []
let gone = false
// 栏两侧在卡片里各留的白（CSS 像素）。
const PAD = 10

/** 一页正文的范围（页面坐标）：span 是最左、最右的字，top 是最上面一行字的顶。没有字的页是 null。 */
async function textExtent(page: any): Promise<{ span: [number, number]; top: number } | null> {
  const { columns, h } = layout({ page: page.pageNumber, items: (await page.getTextContent()).items })
  if (!columns.length) return null
  return { span: [columns[0]!.span[0], columns.at(-1)!.span[1]], top: Math.max(...columns.map(column => column.lines[0]!.y)) + h }
}
/** 页面坐标里的横坐标换成这个视口里的。 */
const across = (viewport: any, x: number) => viewport.convertToViewportPoint(x, 0)[0] as number
/** 正文范围的中线，换成这个视口里的横坐标。 */
const middle = (viewport: any, span: [number, number]) => (across(viewport, span[0]) + across(viewport, span[1])) / 2

onMounted(async () => {
  const dpr = window.devicePixelRatio || 1
  const pages = await Promise.all([props.page, props.page + 1].filter(value => value <= props.pdf.numPages).map(number => props.pdf.getPage(number)))
  const extents = await Promise.all(pages.map(textExtent)), spans = extents.map(extent => extent?.span ?? null)
  if (gone || !scroller.value) return
  // 截哪一段（目标页 1 倍视口里的横坐标）：书内链接截目标那一栏，原书链接截这一页字的范围，没有字就整页宽。
  // 只有几个短行的页至少截页宽的四成，不至于放得太大。
  const base = pages[0].getViewport({ scale: 1 }), here = spans[0]
  const edges = props.column ?? here
  let [from, to]: [number, number] = edges ? [across(base, edges[0]), across(base, edges[1])] : [0, base.width]
  const short = base.width * .4 - (to - from)
  if (short > 0) { from -= short / 2; to += short / 2 }
  // 这一栏放满卡片，两侧各留 PAD。宽度量滚动区里面：滚动条的槽一直留着，有没有滚动条都一样宽；画布和它一样宽，不被拉伸。
  const width = scroller.value.clientWidth, scale = (width - PAD * 2) / (to - from)
  // 两页的纸先都铺上、定好高度，再定滚动位置，然后一页页画：重新挂上时滚动位置一次就对，不会先被第一页的高度截住、过一会儿再跳。
  const sheets: { page: any; viewport: any; canvas: HTMLCanvasElement }[] = []
  for (const [index, page] of pages.entries()) {
    // 下一页按两页正文的中线之差挪一下：左右页边距不同的书，下一页的字整体偏左或偏右。
    // 不按左沿：整页缩进的表格、图示页左沿会往里跳一大截，中线不动。
    const span = spans[index], shift = index && span && here ? middle(page.getViewport({ scale: 1 }), span) - middle(base, here) : 0
    // 视口带着偏移，栏的左沿落在画布左边 PAD 处；画布只有卡片这么宽，栏外的不画。宽度按画布记（深色主题找图片位置时按它换算）。
    const viewport = Object.assign(page.getViewport({ scale, offsetX: PAD - (from + shift) * scale }), { width })
    const sheet = document.createElement('div'), canvas = document.createElement('canvas')
    sheet.className = 'peek-page'; sheet.style.height = `${viewport.height}px`
    canvas.width = Math.floor(width * dpr); canvas.height = Math.floor(viewport.height * dpr)
    sheet.append(canvas); scroller.value.append(sheet)
    sheets.push({ page, viewport, canvas })
  }
  // 目标那一行贴着窗口上沿，上面只留一点点上文；只给了页码的，第一行字贴着上沿，不露页顶的空白。切回来重新挂上时回到原来滚到的地方。
  const first = sheets[0]!.viewport, start = props.fraction !== undefined ? props.fraction * first.height : extents[0] ? first.convertToViewportPoint(0, extents[0].top)[1] : 0
  scroller.value.scrollTop = props.scroll ?? Math.max(0, start - 8)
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
/* 像维基百科的页面预览：一圈细线、一层淡淡的影子，各风格用自己的线条和影子。 */
.page-peek { position: fixed; z-index: var(--z-peek); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); color: var(--surface-ink); box-shadow: var(--shadow-3); animation: peek-in var(--dur-2) var(--ease-out); }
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
.peek-scroll { overflow-y: auto; overscroll-behavior: contain; background: #fff; cursor: pointer; scrollbar-width: thin; scrollbar-gutter: stable; }
.peek-scroll :deep(.peek-page) { position: relative; }
.peek-scroll :deep(.peek-page > canvas) { display: block; width: 100%; height: 100%; }
.peek-scroll :deep(.peek-page + .peek-page) { border-top: 6px solid var(--canvas, #e9e9e9); box-sizing: content-box; }
:root[data-theme=dark] .peek-scroll { background: #1d1f22; }
:root[data-theme=dark] .peek-scroll :deep(.peek-page > canvas) { filter: url(#kaizhi-pdf-dark); }
/* 暖色的线条很淡：预览窗下沿切在一行字中间时，和底下书页露出的半行连成了「叠字」。描深一点。 */
:root[data-style='warm'] .page-peek { border-color: var(--line-strong); }
@keyframes peek-in { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { .page-peek { animation: none; } }
</style>

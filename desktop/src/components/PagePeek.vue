<script setup lang="ts">
// 书内链接的预览：维基百科那样的小卡片，挂在链接旁边。只截目标所在那一栏（原书链接截这一页字的范围），不带页边距，
// 目标那一行在上沿附近，可以往下滚到下一页。钉住以后成为一个可拖动的小窗，点里面的内容跳过去。页面单独用 pdf.js 画，不动阅读器里已经画好的页。
// 外框（标题栏、钉住、拖动、收回）在 PeekFrame 里，和 Markdown 的预览共用。
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { OPS } from 'pdfjs-dist'
import type * as pdfjs from 'pdfjs-dist'
import type { PDFOperatorList, RenderParameters, TextItem } from 'pdfjs-dist/types/src/display/api'
import PeekFrame from './PeekFrame.vue'
import { imageUnits, classifyImages, photoLayer } from '../reader/dark-pages.mjs'
import { layout } from '../reader/references'
import type { PeekDock, PeekEvents } from '../reader/peek-follow'

/** fraction：目标那一处在页面里的高度比例（0 是页顶）；原书链接只给了页码时没有，从这页第一行字开始。
 *  column：书内链接的目标所在那一栏的横向范围（页面坐标）；原书链接没有，按这一页字的范围截。
 *  hidden：暂时藏起来（放映时），画好的页、滚到的位置、窗口位置都留着，露出来时原样回来。
 *  scroll：切走再切回来时小窗重新挂上，带着原来滚到的位置；给了它就回到那里，也不再播弹出动画。
 *  dock / anchor / layer：钉住后跟着书页走用的（锚是链接所在的那一页），原样交给 PeekFrame。 */
const props = defineProps<{ pdf: pdfjs.PDFDocumentProxy; page: number; fraction?: number; column?: [number, number]; label?: string; left: number; top: number; width: number; height: number; pinned: boolean; hidden?: boolean; scroll?: number; dock?: PeekDock; anchor?: HTMLElement; layer?: HTMLElement | null }>()
const emit = defineEmits<PeekEvents>()
const restored = props.scroll !== undefined
const frame = ref<InstanceType<typeof PeekFrame>>()
const scroller = computed(() => frame.value?.scroller)
const tasks: pdfjs.RenderTask[] = []
let gone = false
// 栏两侧在卡片里各留的白（CSS 像素）。
const PAD = 10
/** 铺好的纸：哪一页、怎么画（视口）、现在的画布、画布是按几倍画的（1 是刚出现时的大小）。 */
const sheets: { page: pdfjs.PDFPageProxy; viewport: pdfjs.PageViewport; canvas: HTMLCanvasElement; drawn: number }[] = []

// ---- 放大后重画清楚 ----
// 跟着书页放大时整张小窗是被 transform 放大的，画布还是刚出现时的像素，字会糊。停下来一会儿后按放大后的大小重画一遍：
// 画在新的画布上，画好了才换上去，换之前一直显示旧的（糊一点，但不闪、不空）。缩回去也照样重画，把多占的像素还回去。
/** 一张画布最多这么多像素（约 32MB）：放得再大也不超过它。 */
const SHARP_PIXELS = 8_000_000
/** painted：头一遍画完了没有（没画完不重画，免得和它抢同一张纸）；sharpRun：第几次重画，新的一次开始后旧的那次就此停下；
 *  sharpTask：正在重画的那一张（只留这一个：画完的任务还抓着它的画布，攒着不放会把换下来的画布都留在内存里）。 */
let painted = false, sharpTimer = 0, sharpRun = 0, sharpTask: pdfjs.RenderTask | undefined
async function sharpen() {
  if (gone || !painted) return
  const run = ++sharpRun, dpr = window.devicePixelRatio || 1
  const largest = Math.max(...sheets.map(sheet => sheet.viewport.width * sheet.viewport.height))
  const want = Math.max(1, Math.min(frame.value?.scale ?? 1, Math.sqrt(SHARP_PIXELS / (largest * dpr * dpr))))
  for (const sheet of sheets) {
    if (Math.abs(want - sheet.drawn) < .05) continue
    const canvas = document.createElement('canvas'), density = dpr * want
    canvas.width = Math.floor(sheet.viewport.width * density); canvas.height = Math.floor(sheet.viewport.height * density)
    // PDF.js 6.4 实际默认从 canvasContext 取 canvas，transform 默认为 null，声明没有覆盖这两点。
    const task = sharpTask = sheet.page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport: sheet.viewport, transform: density === 1 ? null : [density, 0, 0, density, 0, 0], background: 'white' } as RenderParameters)
    try { await task.promise } catch { return }
    if (gone || run !== sharpRun) return
    // 换下来的画布马上把像素还回去，不等回收。
    const old = sheet.canvas
    old.replaceWith(canvas); old.width = old.height = 0
    sheet.canvas = canvas; sheet.drawn = want
  }
}
watch(() => frame.value?.scale, () => { clearTimeout(sharpTimer); sharpTimer = window.setTimeout(() => void sharpen(), 400) })

/** 一页正文的范围（页面坐标）：span 是最左、最右的字，top 是最上面一行字的顶。没有字的页是 null。 */
async function textExtent(page: pdfjs.PDFPageProxy): Promise<{ span: [number, number]; top: number } | null> {
  const { columns, h } = layout({ page: page.pageNumber, items: (await page.getTextContent()).items as TextItem[] })
  if (!columns.length) return null
  return { span: [columns[0]!.span[0], columns.at(-1)!.span[1]], top: Math.max(...columns.map(column => column.lines[0]!.y)) + h }
}
/** 页面坐标里的横坐标换成这个视口里的。 */
const across = (viewport: pdfjs.PageViewport, x: number) => viewport.convertToViewportPoint(x, 0)[0] as number
/** 正文范围的中线，换成这个视口里的横坐标。 */
const middle = (viewport: pdfjs.PageViewport, span: [number, number]) => (across(viewport, span[0]) + across(viewport, span[1])) / 2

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
    sheets.push({ page, viewport, canvas, drawn: 1 })
  }
  // 目标那一行贴着窗口上沿，上面只留一点点上文；只给了页码的，第一行字贴着上沿，不露页顶的空白。切回来重新挂上时回到原来滚到的地方。
  const first = sheets[0]!.viewport, start = props.fraction !== undefined ? props.fraction * first.height : extents[0] ? first.convertToViewportPoint(0, extents[0].top)[1] : 0
  scroller.value.scrollTop = props.scroll ?? Math.max(0, start - 8)
  emit('scroll', scroller.value.scrollTop)
  for (const { page, viewport, canvas } of sheets) {
    const task = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport, transform: dpr === 1 ? null : [dpr, 0, 0, dpr, 0, 0], background: 'white' } as RenderParameters)
    tasks.push(task)
    try { await task.promise } catch { return }
    // 深色主题：和正文一样，彩色照片另铺一层保留原色，不跟着文字一起反相。
    // 6.4 的声明只写了初值 null，运行时构造函数会填入内部任务。
    const operators = (task._internalRenderTask as { operatorList: PDFOperatorList } | null)?.operatorList
    const units = document.documentElement.dataset.theme === 'dark' && operators ? imageUnits(operators, viewport, OPS) : []
    if (!units.length) continue
    const flags = await classifyImages(canvas, viewport, units).catch(() => null)
    if (gone || !flags) continue
    const layer = photoLayer(canvas, viewport, units.map((unit, index) => ({ unit, photo: flags[index] })))
    if (layer) canvas.after(layer)
  }
  // 画的这会儿书页已经放大了的：现在补上。
  painted = true
  void sharpen()
})
onBeforeUnmount(() => { gone = true; clearTimeout(sharpTimer); sharpTask?.cancel(); for (const task of tasks) task.cancel() })
</script>

<template>
  <PeekFrame ref="frame" :title="label ? `${label} · 第 ${page} 页` : `第 ${page} 页`" :go-label="`跳到第 ${page} 页`" :left="left" :top="top" :width="width" :height="height" :pinned="pinned" :hidden="hidden" :restored="restored" :dock="dock" :anchor="anchor" :layer="layer" @go="emit('go')" @pin="emit('pin')" @close="emit('close')" @enter="emit('enter')" @leave="emit('leave')" @move="(x, y) => emit('move', x, y)" @scroll="value => emit('scroll', value)" />
</template>

<style scoped>
/* 外框的样子在 PeekFrame 里；这里只管书页：白纸底，画布铺满，两页之间隔一道，深色主题下和正文一样反相。 */
/* 滚动区是 PeekFrame 画的，从外框的根（也是这个组件的根）往里找。 */
.page-peek :deep(.peek-scroll) { background: #fff; }
/* 底边渐隐渐到书页的纸色（同上面滚动区的底色）。 */
.page-peek { --peek-fade: #fff; }
:root[data-theme=dark] .page-peek { --peek-fade: #1d1f22; }
.page-peek :deep(.peek-page) { position: relative; }
.page-peek :deep(.peek-page > canvas) { display: block; width: 100%; height: 100%; }
.page-peek :deep(.peek-page + .peek-page) { border-top: 6px solid var(--canvas, #e9e9e9); box-sizing: content-box; }
:root[data-theme=dark] .page-peek :deep(.peek-scroll) { background: #1d1f22; }
:root[data-theme=dark] .page-peek :deep(.peek-page > canvas) { filter: url(#kaizhi-pdf-dark); }
</style>

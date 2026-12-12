<script lang="ts">
// 每本书画好的缩略图（按 pdf.js 的文档对象记）：关了栏再打开不用重画，书关掉跟着释放。
// width：画的时候的像素宽（栏变宽变窄后按新宽度重画）；photos：彩色照片在小图上的位置（按小图的比例），深色主题下另铺一层原色。
type Photo = { x: number; y: number; w: number; h: number }
type Thumb = { blob: Blob; width: number; photos: Photo[] }
const shelves = new WeakMap<object, Map<number, Thumb>>()
let railCount = 0
</script>

<script setup lang="ts">
// 放映时的页面缩略图栏：像演示软件左边那一栏，一列页面小图，左边是页码，当前页描一圈强调色，点哪页翻到哪页。
// 放映时「目录」按钮、目录快捷键叫出来的就是它（平时还是目录面板）；借目录面板的类，宽度、底色、边框和各风格的样子都和它一样。
// 只画栏里看得见的和上下各一屏的页，一次画一张；阅读器自己在画页时先等它，不和正在放映的那一页抢。
// 键盘：焦点在栏里时 ↑↓ 照样由放映翻页（PdfReader 的 presentKey），栏只跟着当前页走；Esc 收起栏由外面接（outlineKeydown）。
import { nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch } from 'vue'
import { OPS } from 'pdfjs-dist'
import { imageUnits, classifyImages } from '../reader/dark-pages.mjs'

const props = defineProps<{ viewer: any; page: number }>()
const emit = defineEmits<{ go: [page: number] }>()
// 画好的最多留这么多张（编成小 JPEG，一张几十 KB），多了丢掉离得最远的。
const KEEP = 240
// 缩略图最高这么高（CSS 像素）：A4、Letter 这样的竖页不受影响，更高瘦的页按比例收窄，不在栏里拉出一长条。
const TALL = 280
const id = `present-rail-${++railCount}`
const pdf = props.viewer.pdf
const count: number = pdf?.numPages || 0
const shelf = shelves.get(pdf) ?? new Map<number, Thumb>()
shelves.set(pdf, shelf)
const root = ref<HTMLElement>()
const list = ref<HTMLElement>()
// 已知的页面宽高比（含旋转）；没画过的页先借阅读器量过的尺寸，再不知道就按第 1 页。
const ratios = reactive(new Map<number, number>())
const urls = reactive(new Map<number, string>())
const photos = reactive(new Map<number, Photo[]>())
function ratio(number: number) {
  const known = ratios.get(number)
  if (known) return known
  const size = props.viewer.sizes?.get(number) || props.viewer.defaultSize
  return size ? size.width / size.height : .75
}
// 栏里看得见的和上下各一屏的页；画不出来的页不再试。
const near = new Set<number>()
const failed = new Set<number>()
let observer: IntersectionObserver | undefined, resize: ResizeObserver | undefined
let drawing = 0, task: any, idle = 0, scrollTimer = 0, retry = 0, asleep = false, gone = false

function item(number: number) { return list.value?.children[number - 1] as HTMLElement | undefined }
/** 画好的小图和现在的框宽对不上了（栏变宽变窄）：要按新宽度重画，不然会糊（拉大）或者白白多占（缩小）。 */
function stale(number: number) {
  const thumb = shelf.get(number), frame = item(number)?.querySelector<HTMLElement>('.rail-frame')
  return !!thumb && !!frame?.clientWidth && Math.abs(thumb.width - Math.round(frame.clientWidth * (window.devicePixelRatio || 1))) > 1
}
// 从最后一次滚动起算，期间观察器和上一张图完成时都不另排队。
function scrolled() {
  cancelIdleCallback(idle); idle = 0
  clearTimeout(scrollTimer)
  scrollTimer = window.setTimeout(() => {
    scrollTimer = 0
    pump(40)
  }, 50)
}
/** 排下一张：空闲时再看，阅读器在画页就过一会儿再来。挑离栏中间最近的一张。 */
function pump(timeout = 500) {
  if (gone || asleep || drawing || idle || scrollTimer) return
  clearTimeout(retry)
  idle = requestIdleCallback(() => {
    idle = 0
    if (gone || asleep || drawing) return
    const viewer = props.viewer
    if (viewer.paintRunning || viewer.paintJobs?.length) { retry = window.setTimeout(pump, 32); return }
    const panel = root.value, middle = panel ? panel.scrollTop + panel.clientHeight / 2 : 0
    let next = 0, distance = Infinity
    for (const number of near) {
      const element = item(number)
      if ((urls.has(number) && !stale(number)) || failed.has(number) || !element) continue
      const gap = Math.abs(element.offsetTop + element.offsetHeight / 2 - middle)
      if (gap < distance) { next = number; distance = gap }
    }
    if (next) void draw(next)
  }, { timeout })
}
async function draw(number: number) {
  drawing = number
  // 给检查脚本看：正在画哪一页。
  root.value?.setAttribute('data-drawing', String(number))
  let page: any
  try {
    page = await pdf.getPage(number)
    const base = page.getViewport({ scale: 1 })
    ratios.set(number, base.width / base.height)
    if (gone || asleep || !near.has(number)) return
    // 按真比例排好框再量宽度：按设备像素画到正好这么宽。
    await nextTick()
    const frame = item(number)?.querySelector<HTMLElement>('.rail-frame')
    if (!frame?.clientWidth || gone || asleep || !near.has(number)) return
    const viewport = page.getViewport({ scale: frame.clientWidth * (window.devicePixelRatio || 1) / base.width })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height))
    task = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport, background: 'white' })
    await task.promise
    // 彩色照片的位置（和阅读区、预览小窗一样从这次渲染的操作列表里取，再看一眼是照片还是白底黑字的扫描）：
    // 深色主题下小图整张反相，这几块另铺一层原色，和阅读区里同一页一样。
    const operators = task._internalRenderTask?.operatorList
    const units = operators ? imageUnits(operators, viewport, OPS) : []
    const flags = units.length ? await classifyImages(canvas, viewport, units).catch(() => null) : []
    const clamp = (value: number) => Math.max(0, Math.min(1, value))
    const shown = units.filter((_: any, index: number) => flags?.[index]).map((unit: any) => {
      const x = clamp(unit.x * viewport.scale / viewport.width), y = clamp(unit.y * viewport.scale / viewport.height)
      return { x, y, w: clamp((unit.x + unit.width) * viewport.scale / viewport.width) - x, h: clamp((unit.y + unit.height) * viewport.scale / viewport.height) - y }
    }).filter((photo: Photo) => photo.w > 0 && photo.h > 0)
    const width = canvas.width
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .9))
    canvas.width = canvas.height = 0
    if (blob) keep(number, { blob, width, photos: shown })
  } catch (reason: any) {
    // 滚出范围、关了栏是取消；别的是这一页画不出来，留着空框。
    if (reason?.name !== 'RenderingCancelledException') failed.add(number)
  } finally {
    task = undefined; drawing = 0
    root.value?.removeAttribute('data-drawing')
    // 阅读器窗口里的页它自己还要用，不清。
    if (page && !props.viewer.views?.has(number)) page.cleanup()
    pump()
  }
}
function keep(number: number, thumb: Thumb) {
  shelf.set(number, thumb)
  if (!gone) { show(number, thumb) }
  if (shelf.size <= KEEP) return
  const far = [...shelf.keys()].filter(page => !near.has(page)).sort((a, b) => Math.abs(b - number) - Math.abs(a - number)).slice(0, shelf.size - KEEP)
  for (const page of far) { shelf.delete(page); const url = urls.get(page); if (url) URL.revokeObjectURL(url); urls.delete(page); photos.delete(page) }
}
/** 换上一张小图（重画的那张顶掉旧的）。 */
function show(number: number, thumb: Thumb) {
  const old = urls.get(number)
  urls.set(number, URL.createObjectURL(thumb.blob)); photos.set(number, thumb.photos)
  if (old) URL.revokeObjectURL(old)
}
const percent = (value: number) => `${value * 100}%`
const photoBox = (photo: Photo) => ({ left: percent(photo.x), top: percent(photo.y), width: percent(photo.w), height: percent(photo.h) })
const photoImage = (photo: Photo) => ({ width: percent(1 / photo.w), height: percent(1 / photo.h), left: percent(-photo.x / photo.w), top: percent(-photo.y / photo.h) })
function stop() {
  cancelIdleCallback(idle); idle = 0
  clearTimeout(scrollTimer); scrollTimer = 0
  clearTimeout(retry)
  task?.cancel()
}

/** 当前页滚进栏里：看得见就不动；离得近（上下一屏以内）滚到刚好露出来，远了直接放到正中。 */
function reveal(smooth: boolean) {
  const panel = root.value, element = item(props.page)
  if (!panel || !element) return
  const top = element.offsetTop, bottom = top + element.offsetHeight, view = panel.scrollTop, height = panel.clientHeight
  if (top >= view && bottom <= view + height) return
  const close = bottom > view - height && top < view + 2 * height
  const target = close ? (top < view ? top : bottom - height) : (top + bottom - height) / 2
  panel.scrollTo({ top: target, behavior: close && smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' })
}
watch(() => props.page, () => reveal(true), { flush: 'post' })

onMounted(() => {
  for (const [number, thumb] of shelf) show(number, thumb)
  reveal(false)
  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const number = Number((entry.target as HTMLElement).dataset.page)
      if (entry.isIntersecting) near.add(number)
      else { near.delete(number); if (drawing === number) task?.cancel() }
    }
    pump()
  }, { root: root.value, rootMargin: '100% 0px' })
  for (const element of list.value?.children || []) observer.observe(element)
  // 栏变宽变窄（窗口大小、并排）：画好的按新宽度重画。
  resize = new ResizeObserver(() => pump())
  if (root.value) resize.observe(root.value)
})
// 阅读器切走（缓存起来）时停下，切回来接着画。
onDeactivated(() => { asleep = true; stop() })
onActivated(() => { asleep = false; pump() })
onBeforeUnmount(() => {
  gone = true; stop(); observer?.disconnect(); resize?.disconnect()
  for (const url of urls.values()) URL.revokeObjectURL(url)
})
</script>

<template>
  <aside ref="root" class="document-outline present-rail" role="listbox" tabindex="0" aria-label="页面缩略图" :aria-activedescendant="`${id}-${page}`" @scroll.passive="scrolled">
    <div ref="list" class="rail-list" :style="{ '--tall': `${TALL}px` }">
      <div v-for="number in count" :id="`${id}-${number}`" :key="number" class="rail-item" role="option" :aria-selected="number === page" :aria-label="`第 ${number} 页`" :data-page="number" @click="emit('go', number)">
        <span class="rail-no" aria-hidden="true">{{ number }}</span>
        <span class="rail-cell"><span class="rail-frame" :style="{ '--ratio': ratio(number) }"><img v-if="urls.get(number)" :src="urls.get(number)" alt="" decoding="async" draggable="false" /><span v-for="(photo, index) in (urls.get(number) && photos.get(number)) || []" :key="index" class="rail-photo" :style="photoBox(photo)" aria-hidden="true"><img :src="urls.get(number)" alt="" decoding="async" draggable="false" :style="photoImage(photo)" /></span></span></span>
      </div>
    </div>
  </aside>
</template>

<style scoped>
/* 外框、底色、宽度都是目录面板的（.document-outline）；这里只换掉里面的排法。 */
.document-outline.present-rail { padding: 0; overflow-x: hidden; overscroll-behavior: contain; scrollbar-width: thin; }
.present-rail:focus-visible { outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent); outline-offset: -2px; }
.rail-list { position: relative; display: flex; flex-direction: column; gap: 2px; padding: 10px 8px 16px 2px; }
/* 一项：左边一栏页码（靠右、贴顶），右边页面小图；中间的空给当前页那一圈留出来，不压着页码。 */
.rail-item { display: grid; grid-template-columns: 28px minmax(0, 1fr); column-gap: 10px; align-items: start; padding: 7px 6px; border-radius: 8px; cursor: pointer; }
.rail-no { padding-top: 1px; text-align: right; font-size: 11px; line-height: 1.3; font-variant-numeric: tabular-nums; color: var(--surface-muted); }
.rail-cell { display: flex; justify-content: center; min-width: 0; }
/* 小图保持页面的宽高比：宽占满这一栏，太高的按最高高度收窄。没画出来时是同比例的空白纸。 */
.rail-frame { position: relative; display: block; width: min(100%, calc(var(--tall) * var(--ratio))); aspect-ratio: var(--ratio); overflow: hidden; border-radius: 2px; background: #fff; box-shadow: 0 0 0 1px var(--line); outline: 0 solid transparent; outline-offset: 2px; transition: outline-color var(--dur-1) var(--ease-soft); }
.rail-frame > img { display: block; width: 100%; height: 100%; }
.rail-item:hover .rail-frame { outline: 2px solid color-mix(in srgb, var(--accent) 40%, transparent); }
/* 当前页：缩略图外一圈强调色，页码也换成强调色。 */
.rail-item[aria-selected='true'] .rail-frame { outline: 3px solid var(--accent); }
.rail-item[aria-selected='true'] .rail-no { color: var(--accent); font-weight: 700; }
/* 深色主题：和放映的页面一样用反相滤镜（见 reader/dark-pages.mjs），空白纸是深色纸面。 */
:root[data-theme=dark] .rail-frame { background: #1d1d1e; }
:root[data-theme=dark] .rail-frame > img { filter: url(#kaizhi-pdf-dark); }
/* 彩色照片不跟着反相：从同一张小图上原样取出那一块盖在上面，只略微压暗（同阅读区的 .pdf-photos）。浅色主题不用。 */
.rail-photo { position: absolute; display: none; overflow: hidden; pointer-events: none; }
.rail-photo > img { position: absolute; display: block; max-width: none; }
:root[data-theme=dark] .rail-photo { display: block; filter: brightness(.86) saturate(.96); }
</style>

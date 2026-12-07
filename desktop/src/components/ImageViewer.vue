<script lang="ts">
import type { Stroke } from '../ai/workspace'
import { cropImageAsync } from '../reader/crop'

const round = (value: number) => Math.round(value * 10) / 10
/** 一笔的轮廓（SVG path 写法）。屏幕上的 SVG 和压成图片时的画布用同一份，看到的就是发出去的。 */
export function strokePath(stroke: Stroke) {
  const p = stroke.points
  if (stroke.tool === 'rect') return `M${p[0]} ${p[1]}H${p[2]}V${p[3]}H${p[0]}Z`
  if (stroke.tool === 'arrow') {
    const [x0, y0, x1, y1] = p as [number, number, number, number]
    // 箭头是两笔斜线；线太短时跟着缩小，不让箭头比杆还长。
    const head = Math.min(stroke.width * 4.2, Math.hypot(x1 - x0, y1 - y0) * .45), angle = Math.atan2(y1 - y0, x1 - x0)
    const wing = (turn: number) => `${round(x1 - head * Math.cos(angle + turn))} ${round(y1 - head * Math.sin(angle + turn))}`
    return `M${x0} ${y0}L${x1} ${y1}M${wing(.5)}L${x1} ${y1}L${wing(-.5)}`
  }
  // 画笔：经过相邻两点的中点连二次曲线，折线就成了圆顺的笔迹。
  let d = `M${p[0]} ${p[1]}`
  for (let i = 2; i < p.length - 2; i += 2) d += `Q${p[i]} ${p[i + 1]} ${round((p[i]! + p[i + 2]!) / 2)} ${round((p[i + 1]! + p[i + 3]!) / 2)}`
  return `${d}L${p.at(-2)} ${p.at(-1)}`
}
/** 原图画上标注（原尺寸）。 */
async function painted(src: string, strokes: Stroke[]) {
  const image = new Image()
  image.src = src
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0)
  context.lineCap = context.lineJoin = 'round'
  for (const stroke of strokes) { context.lineWidth = stroke.width; context.strokeStyle = stroke.color; context.stroke(new Path2D(strokePath(stroke))) }
  return canvas
}
/** 标注压进图里，和截图同一套编码（后台线程出 PNG）。 */
export async function flattenStrokes(base: string, strokes: Stroke[]) {
  const canvas = await painted(base, strokes)
  try { return await cropImageAsync(canvas, { x: 0, y: 0, width: canvas.width, height: canvas.height }, canvas.width, canvas.height) }
  finally { canvas.width = canvas.height = 0 }
}
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, triggerRef } from 'vue'
import AppIcon from './AppIcon.vue'

// 看大图：打开时整张放进窗口；滚轮绕指针缩放，放大后拖动平移；底下一条工具栏。
// 输入框里还没发出的图（editable）可以画笔、方框、箭头标注，笔画由外面按图记着，关了再开还在。
const props = defineProps<{ src: string; strokes?: Stroke[]; editable?: boolean; origin?: () => Element | null | undefined }>()
const emit = defineEmits<{ close: []; draw: [strokes: Stroke[]] }>()

const PAD = 24, BAR = 76, STEP = 1.25, MAX = 8
const TOOLS = [{ tool: 'pen', icon: 'edit', tip: '画笔' }, { tool: 'rect', icon: 'stop', tip: '方框' }, { tool: 'arrow', icon: 'arrow-up', tip: '箭头' }] as const
const root = ref<HTMLElement>(), stage = ref<HTMLElement>(), bar = ref<HTMLElement>(), ink = ref<SVGSVGElement>()
const size = reactive({ width: 0, height: 0 })
const view = reactive({ x: 0, y: 0, scale: 1 })
// 从缩略图飞出来、飞回去时，用 clip-path 只露出缩略图那一块（缩略图是裁切显示的）。
const clip = ref(''), faded = ref(false)
const phase = ref<'from' | 'open' | 'closing'>('from')
const motion = ref<'' | 'fly' | 'glide'>('')
const tool = ref<'' | Stroke['tool']>('')
const live = shallowRef<Stroke>()
const panning = ref(false)
let fitted = true

const frame = () => ({ left: PAD, top: PAD, width: Math.max(1, innerWidth - PAD * 2), height: Math.max(1, innerHeight - PAD - BAR) })
// 小图按原尺寸显示，不放大到铺满。
const fitScale = () => { const box = frame(); return Math.min(1, box.width / size.width, box.height / size.height) }
const percent = computed(() => `${Math.round(view.scale * 100)}%`)
const pannable = computed(() => { void view.scale; const box = frame(); return size.width * view.scale > box.width + .5 || size.height * view.scale > box.height + .5 })
const stageStyle = computed(() => ({ width: `${size.width * view.scale}px`, height: `${size.height * view.scale}px`, translate: `${view.x}px ${view.y}px`, clipPath: clip.value || undefined }))
const inset = (vertical: number, horizontal: number, radius: number) => `inset(${vertical}px ${horizontal}px ${vertical}px ${horizontal}px round ${radius}px)`
// 打开后的裁切框放得比图大一圈，图边的光晕不被切掉。
const OPEN_CLIP = inset(-64, -64, 71)

/** 比画面小的方向居中，比画面大的方向不留空边。 */
function placed(scale: number, x: number, y: number) {
  const box = frame(), width = size.width * scale, height = size.height * scale
  return {
    scale,
    x: width <= box.width ? box.left + (box.width - width) / 2 : Math.min(box.left, Math.max(box.left + box.width - width, x)),
    y: height <= box.height ? box.top + (box.height - height) / 2 : Math.min(box.top, Math.max(box.top + box.height - height, y)),
  }
}
function zoomTo(scale: number, x = frame().left + frame().width / 2, y = frame().top + frame().height / 2) {
  const next = Math.min(MAX, Math.max(fitScale() / 2, scale))
  const u = (x - view.x) / view.scale, v = (y - view.y) / view.scale
  motion.value ||= 'glide'; fitted = false
  Object.assign(view, placed(next, x - u * next, y - v * next))
}
function fit() { motion.value ||= 'glide'; fitted = true; Object.assign(view, placed(fitScale(), 0, 0)) }
/** 盖住缩略图那一块的位置与裁切；缩略图不在屏幕上就没有。 */
function cover(element: Element | null | undefined) {
  const box = element?.isConnected ? element.getBoundingClientRect() : undefined
  if (!element || !box?.width || !box.height || box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) return
  const scale = Math.max(box.width / size.width, box.height / size.height), width = size.width * scale, height = size.height * scale
  return { view: { scale, x: box.left + (box.width - width) / 2, y: box.top + (box.height - height) / 2 }, clip: inset(round((height - box.height) / 2), round((width - box.width) / 2), parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0) }
}
function shrunk() { const box = frame(), scale = fitScale() * .92; return placed(scale, box.left + (box.width - size.width * scale) / 2, box.top + (box.height - size.height * scale) / 2) }

async function loaded(event: Event) {
  if (size.width) return
  const image = event.target as HTMLImageElement
  size.width = image.naturalWidth; size.height = image.naturalHeight
  const from = cover(props.origin?.())
  if (from) { Object.assign(view, from.view); clip.value = from.clip } else { Object.assign(view, shrunk()); faded.value = true }
  await nextTick()
  void stage.value?.offsetWidth
  motion.value = 'fly'; phase.value = 'open'; faded.value = false; clip.value = OPEN_CLIP
  Object.assign(view, placed(fitScale(), 0, 0))
  window.setTimeout(() => { if (motion.value === 'fly' && phase.value === 'open') motion.value = '' }, 360)
}
function close() {
  if (phase.value === 'closing') return
  live.value = undefined; gesture = undefined; panning.value = false
  motion.value = 'fly'; phase.value = 'closing'
  const to = size.width ? cover(props.origin?.()) : undefined
  if (to) { Object.assign(view, to.view); clip.value = to.clip } else { if (size.width) Object.assign(view, shrunk()); faded.value = true }
  window.setTimeout(() => emit('close'), 300)
}

// ---- 指针：工具在手时在图上画；放大后拖动平移（中键随时可拖）；在空白处点一下关闭 ----
let gesture: { id: number; kind: 'pan' | 'tap' | 'draw'; x: number; y: number; from: { x: number; y: number }; moved: boolean } | undefined
function down(event: PointerEvent) {
  if (gesture || phase.value !== 'open' || bar.value?.contains(event.target as Node)) return
  const onImage = Boolean(stage.value?.contains(event.target as Node))
  if (event.button === 0 && tool.value && onImage) startStroke(event)
  else if (event.button !== 0 && event.button !== 1) return
  gesture = { id: event.pointerId, kind: live.value ? 'draw' : onImage || event.button === 1 ? 'pan' : 'tap', x: event.clientX, y: event.clientY, from: { x: view.x, y: view.y }, moved: false }
  event.preventDefault()
  root.value?.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!gesture || event.pointerId !== gesture.id) return
  const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y
  gesture.moved ||= Math.hypot(dx, dy) > 4
  if (gesture.kind === 'draw') { moveStroke(event); return }
  if (!gesture.moved || !pannable.value) return
  motion.value = ''; panning.value = true; fitted = false
  Object.assign(view, placed(view.scale, gesture.from.x + dx, gesture.from.y + dy))
}
function up(event: PointerEvent) {
  if (!gesture || event.pointerId !== gesture.id) return
  const done = gesture
  gesture = undefined; panning.value = false
  if (done.kind === 'draw') endStroke(event.type === 'pointercancel')
  else if (done.kind === 'tap' && !done.moved && event.type === 'pointerup') close()
}
function wheel(event: WheelEvent) {
  if (phase.value !== 'open' || gesture) return
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1
  // 触控板捏合（带 Ctrl）一次只给很小的 delta，放大倍数相应加大。
  motion.value = 'glide'
  zoomTo(view.scale * Math.exp(-event.deltaY * unit * (event.ctrlKey ? .01 : .002)), event.clientX, event.clientY)
}

// ---- 标注 ----
// 粗细跟着图的大小走：长边 1600 像素的截图约 6 像素，小图至少 2 像素。
const strokeWidth = () => Math.max(2, Math.round(Math.max(size.width, size.height) / 260))
function imagePoint(event: PointerEvent, box: DOMRect) {
  return [round(Math.min(size.width, Math.max(0, (event.clientX - box.left) / box.width * size.width))), round(Math.min(size.height, Math.max(0, (event.clientY - box.top) / box.height * size.height)))] as const
}
function startStroke(event: PointerEvent) {
  const [x, y] = imagePoint(event, stage.value!.getBoundingClientRect())
  live.value = { tool: tool.value as Stroke['tool'], points: tool.value === 'pen' ? [x, y] : [x, y, x, y], width: strokeWidth(), color: getComputedStyle(ink.value!).color }
}
function moveStroke(event: PointerEvent) {
  const stroke = live.value!, points = stroke.points, box = stage.value!.getBoundingClientRect()
  if (stroke.tool === 'pen') {
    // 合并掉的中间点也要：快速划过时笔迹不会变成几段直线。
    const events = event.getCoalescedEvents()
    for (const item of events.length ? events : [event]) {
      const [x, y] = imagePoint(item, box)
      if (Math.hypot(x - points.at(-2)!, y - points.at(-1)!) * box.width / size.width >= 1.5) points.push(x, y)
    }
  } else [points[2], points[3]] = imagePoint(event, box)
  triggerRef(live)
}
function endStroke(cancelled: boolean) {
  const stroke = live.value!, points = stroke.points
  live.value = undefined
  // 点一下不算一笔：方框、箭头要拖出几个像素，画笔至少两个点。
  const enough = stroke.tool === 'pen' ? points.length >= 4 : Math.hypot(points[2]! - points[0]!, points[3]! - points[1]!) * view.scale >= 4
  if (!cancelled && enough) emit('draw', [...props.strokes || [], stroke])
}
function undo() {
  if (!props.strokes?.length) return
  // 撤掉最后一笔时撤回键会变灰，按着它的焦点会掉到页面上：先收回到看图层，键盘仍归它。
  if (props.strokes.length === 1 && bar.value?.contains(document.activeElement)) root.value?.focus({ preventScroll: true })
  emit('draw', props.strokes.slice(0, -1))
}
const paths = computed(() => (props.strokes || []).map(stroke => ({ d: strokePath(stroke), color: stroke.color, width: stroke.width })))
const livePath = computed(() => live.value && strokePath(live.value))

// ---- 复制：带着标注，转成 PNG 放进剪贴板，能直接粘回输入框 ----
const copied = ref<'' | 'done' | 'failed'>('')
let copiedTimer = 0
async function copy() {
  const png = painted(props.src, props.strokes || []).then(canvas => new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => { canvas.width = canvas.height = 0; if (blob) resolve(blob); else reject(new Error('无法复制图片。')) }, 'image/png')))
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); copied.value = 'done' }
  catch { copied.value = 'failed' }
  clearTimeout(copiedTimer); copiedTimer = window.setTimeout(() => { copied.value = '' }, 1600)
}

// 开着的时候键盘归它：Esc 关闭，能标注时 Ctrl + Z 撤回一笔；别的键一律不往后传，
// 后面的应用不会趁着看图撤销删除、翻页、加书签、跳回。浏览器自带的（F5 刷新、Ctrl + F 查找等）也拦下，只留 Tab、回车、空格给工具栏按钮。
function key(event: KeyboardEvent) {
  event.stopPropagation()
  const command = event.ctrlKey || event.metaKey || event.altKey
  if (event.key === 'Escape') { event.preventDefault(); close() }
  else if (props.editable && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') { event.preventDefault(); undo() }
  else if (command || !['Tab', 'Enter', ' '].includes(event.key)) event.preventDefault()
}
function resized() { if (phase.value !== 'open') return; motion.value = ''; if (fitted) fit(); else Object.assign(view, placed(view.scale, view.x, view.y)) }
let returnFocus: HTMLElement | null = null
onMounted(() => {
  returnFocus = document.activeElement as HTMLElement | null
  root.value?.focus({ preventScroll: true })
  window.addEventListener('keydown', key, true); window.addEventListener('resize', resized)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', key, true); window.removeEventListener('resize', resized)
  clearTimeout(copiedTimer)
  returnFocus?.focus?.({ preventScroll: true })
})
</script>

<template>
  <Teleport to="body">
    <div ref="root" class="image-viewer" :class="[phase, { 'can-pan': pannable, panning, drawing: Boolean(tool) }]" role="dialog" aria-modal="true" aria-label="查看图片" tabindex="-1" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @wheel.prevent="wheel" @contextmenu.prevent>
      <div ref="stage" class="viewer-stage" :class="[motion, { faded }]" :style="stageStyle">
        <img :src="src" alt="" draggable="false" @load="loaded" />
        <svg ref="ink" class="viewer-ink" :viewBox="`0 0 ${size.width || 1} ${size.height || 1}`" preserveAspectRatio="none" aria-hidden="true">
          <path v-for="(item, index) in paths" :key="index" :d="item.d" :stroke="item.color" :stroke-width="item.width" />
          <path v-if="live" :d="livePath" :stroke="live.color" :stroke-width="live.width" />
        </svg>
      </div>
      <div ref="bar" class="viewer-bar" role="toolbar" aria-label="图片工具">
        <button type="button" data-tip="缩小" aria-label="缩小" @click="zoomTo(view.scale / STEP)">−</button>
        <button type="button" class="viewer-percent" data-tip="适应窗口" aria-label="适应窗口" @click="fit">{{ percent }}</button>
        <button type="button" data-tip="放大" aria-label="放大" @click="zoomTo(view.scale * STEP)">＋</button>
        <button type="button" data-tip="原始大小" aria-label="原始大小" @click="zoomTo(1)">1:1</button>
        <i class="viewer-sep" />
        <button type="button" :data-tip="copied === 'done' ? '已复制' : copied === 'failed' ? '复制失败' : '复制'" :aria-label="copied === 'done' ? '已复制' : '复制'" @click="copy"><AppIcon :name="copied === 'done' ? 'check' : 'copy'" :size="16" /></button>
        <template v-if="editable">
          <i class="viewer-sep" />
          <button v-for="item in TOOLS" :key="item.tool" type="button" :class="`tool-${item.tool}`" :aria-pressed="tool === item.tool" :data-tip="item.tip" :aria-label="item.tip" @click="tool = tool === item.tool ? '' : item.tool"><AppIcon :name="item.icon" :size="16" /></button>
          <button type="button" data-tip="撤回" data-tip-key="Ctrl + Z" aria-label="撤回" :disabled="!strokes?.length" @click="undo"><AppIcon name="reset" :size="16" /></button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.image-viewer{position:fixed;inset:0;z-index:900;overflow:hidden;outline:0;cursor:zoom-out;touch-action:none;user-select:none}
/* 底：和以前的放大图一样压暗、略微模糊；实色风格（极简、草稿）不模糊。 */
.image-viewer::before{content:'';position:absolute;inset:0;background:color-mix(in srgb,var(--canvas-deep,#0c101a) 30%,rgb(12 16 26 / .46));-webkit-backdrop-filter:blur(9px) saturate(120%);backdrop-filter:blur(9px) saturate(120%);opacity:0;transition:opacity .26s var(--ease-soft)}
:root[data-glass='solid'] .image-viewer::before{background:rgb(20 18 14 / .5);-webkit-backdrop-filter:none;backdrop-filter:none}
.image-viewer.open::before{opacity:1}
.viewer-stage{position:absolute;left:0;top:0;transition:opacity .2s var(--ease-soft)}
.viewer-stage.faded{opacity:0}
.viewer-stage.fly{transition:width .3s var(--spring-snappy),height .3s var(--spring-snappy),translate .3s var(--spring-snappy),clip-path .3s var(--spring-snappy),opacity .2s var(--ease-soft)}
.viewer-stage.glide{transition:width .14s var(--ease-out),height .14s var(--ease-out),translate .14s var(--ease-out)}
.viewer-stage img{display:block;width:100%;height:100%;border-radius:7px;background:#fff;outline:1.5px solid rgb(255 255 255 / .92);box-shadow:0 0 0 1px rgb(0 0 0 / .22),0 0 40px 4px color-mix(in srgb,var(--accent) 40%,transparent);cursor:default;-webkit-user-drag:none}
:root:is([data-style='warm'],[data-style='sketch']) .viewer-stage img{outline:0;box-shadow:var(--shadow-3)}
:root[data-style='sketch'] .viewer-stage img{border-radius:2px}
.can-pan .viewer-stage img{cursor:grab}
.panning,.panning .viewer-stage img{cursor:grabbing}
.drawing .viewer-stage img{cursor:crosshair}
.viewer-ink{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;color:var(--accent);fill:none;stroke-linecap:round;stroke-linejoin:round}
/* 工具栏：一条浮在底部的小胶囊，材质跟着界面风格走。 */
.viewer-bar{position:absolute;left:50%;bottom:18px;display:flex;align-items:center;gap:2px;padding:4px;border:1px solid var(--glass-outline);border-radius:14px;background-color:var(--popup-glass);background-image:var(--popup-sheen,none);-webkit-backdrop-filter:blur(var(--popup-blur,18px)) saturate(var(--glass-sat,1.4));backdrop-filter:blur(var(--popup-blur,18px)) saturate(var(--glass-sat,1.4));box-shadow:var(--shadow-3),var(--glass-edge,none);color:var(--surface-ink);font-family:var(--font-ui);cursor:default;opacity:0;translate:-50% 10px;transition:opacity .2s var(--ease-soft),translate .3s var(--spring-snappy)}
.open .viewer-bar{opacity:1;translate:-50% 0}
.viewer-bar button{height:32px;min-width:32px;padding:0 8px;border:0;border-radius:10px;background:none;box-shadow:none;color:inherit;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}
.viewer-bar button:hover:not(:disabled){background:var(--control-hover);border-color:transparent}
.viewer-bar button[aria-pressed='true'],.viewer-bar button[aria-pressed='true']:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent)}
.viewer-bar .viewer-percent{min-width:56px;font-size:12.5px}
.tool-arrow svg{rotate:45deg}
.viewer-sep{width:1px;height:18px;margin:0 4px;background:var(--separator)}
:root[data-style='warm'] .viewer-bar{border-radius:12px;box-shadow:var(--shadow-3)}
:root[data-style='warm'] .viewer-bar button{border-radius:8px}
:root[data-style='warm'] .viewer-bar button:not([aria-pressed='true']):hover:not(:disabled){background:var(--warm-selected)}
/* 草稿：一张纸条，铅笔描边；正在用的工具涂成便利贴黄，和阅读工具条一样。 */
:root[data-style='sketch'] .viewer-bar{border:1.5px solid var(--pencil);border-radius:var(--r-bar);background:var(--paper)}
:root[data-style='sketch'] .viewer-bar button{font-size:17px;border-radius:var(--r-control)}
:root[data-style='sketch'] .viewer-bar button[aria-pressed='true'],:root[data-style='sketch'] .viewer-bar button[aria-pressed='true']:hover:not(:disabled){background:var(--sticky);color:var(--pencil)}
:root[data-style='sketch'] .viewer-sep{background:var(--pencil-soft)}
@media(prefers-reduced-motion:reduce){.image-viewer::before,.viewer-stage,.viewer-bar{transition-duration:0s!important}}
</style>

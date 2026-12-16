<script setup lang="ts">
import { computed, inject, markRaw, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue'
import { version, type PDFDocumentProxy } from 'pdfjs-dist'
import { library } from '../sdk'
import { borrowSource } from '../document/shared-source.ts'
import { graphUnavailable } from '../graph/document.ts'
import { layoutInput, readGraph } from '../graph/book.ts'
import type { Anchor, ChapterInfo, PropGraph, PropNode } from '../graph/types.ts'
import type { LayoutResult } from '../graph/layout.ts'
import { createGraphScene, type GraphScene, type Projected } from '../graph/scene.ts'
import { createLabels } from '../graph/labels.ts'
import { installDarkFilter } from '../reader/dark-pages.mjs'
import { spotFraction } from '../reader/pdf-navigation.ts'
import { createPeekSession, peekBounds } from '../reader/peek-session.ts'
import { peekHostKey } from '../reader/peek-host.ts'
import PagePeek from './PagePeek.vue'
import GeoLoader from './GeoLoader.vue'
import ContextMenu from './ContextMenu.vue'

const props = defineProps<{
  source: string; content?: string; page?: number; missing?: boolean; hidden?: boolean
  readerPdf: (source: string) => { pdf: PDFDocumentProxy; data: Uint8Array } | undefined
}>()
const emit = defineEmits<{ ready: []; jump: [spot: Anchor] }>()
const canvas = ref<HTMLCanvasElement>(), layer = ref<HTMLElement>()
const chapters = shallowRef<ChapterInfo[]>([]), current = ref(0), redundant = ref(false)
const chapter = computed(() => chapters.value[current.value])
const content = ref(''), progress = ref(''), reason = ref('')
let scene: GraphScene, labels: ReturnType<typeof createLabels>
let worker: Worker | undefined, disposed = false
let nodes: Map<string, PropNode>, hovered: string | null = null
const menu = shallowRef<{ x: number; y: number; items: { label: string; action(): void }[] }>()

let font = ''
function theme() {
  const root = document.documentElement.dataset, style = root.cx || root.style!
  const css = getComputedStyle(canvas.value!)
  const color = (name: string) => css.getPropertyValue('--' + name).trim()
  font = getComputedStyle(layer.value!).font
  // 纸面和纸边取面板自己的面和边：样式表把它们挂在画布的两个颜色属性上，这里读算好的值。
  scene.setTheme({ style, dark: root.theme === 'dark', ink: color('ink'), muted: color('muted'),
    accent: color(style === 'sketch' ? 'red-pencil' : 'accent'), paper: css.textDecorationColor, line: css.color, font })
  labels.theme()
}
function resize() {
  const { clientWidth, clientHeight } = canvas.value!
  if (!clientWidth || !clientHeight) return
  // 标签字号跟着面板宽度走，变了要重量标签。
  if (getComputedStyle(layer.value!).font !== font) theme()
  scene.resize(clientWidth, clientHeight, window.devicePixelRatio)
}
const observer = new ResizeObserver(resize), themeWatch = new MutationObserver(theme)

function focus(index: number) {
  current.value = index
  scene.highlight(new Set(), 'none')
  scene.focusSlab(chapter.value.index)
}
function toggleEdges() {
  redundant.value = !redundant.value
  scene.setOptions({ redundant: redundant.value })
}
function chain(event: MouseEvent) {
  const id = hovered
  if (!id) return
  session.cancelHover()
  menu.value = { x: event.clientX, y: event.clientY, items: [
    { label: '依赖链', action: () => scene.highlight(new Set([id]), 'ancestors') },
  ] }
}

function draw(graph: PropGraph, layout: LayoutResult) {
  nodes = new Map(graph.nodes.map(node => [node.id, node]))
  chapters.value = layout.slabs.map(({ slab }) => graph.chapters[slab])
  labels = createLabels(layer.value!, graph, layout)
  scene = createGraphScene(canvas.value!, {
    hover, activate: id => jump(nodes.get(id)!.anchor),
    frame: labels.frame, settled: pointer => labels.settled(chapter.value.index, hovered, pointer),
  })
  theme()
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-style', 'data-theme', 'data-cx'] })
  observer.observe(canvas.value!)
  scene.setData(graph.nodes, layout)
  // 落在当前页所在的章；那一章没有边就落在第一个有边的章，全书都没有边就留在第一章。
  const linked = new Set(graph.edges.map(edge => nodes.get(edge.to)!.chapter))
  const page = props.page ?? 1
  let index = Math.max(0, chapters.value.findIndex(c => c.page <= page && page <= c.end))
  if (!linked.has(chapters.value[index].index)) index = Math.max(0, chapters.value.findIndex(c => linked.has(c.index)))
  if (index > 0) focus(index)
  resize()
}

// 每次取书先找现有阅读器。原书标签关掉后，下一次预览仍能借到独立的 PDF。
async function borrowPdf() {
  const open = props.readerPdf(props.source)
  if (open) return { ...open, release: undefined }
  const { pdf, release } = await borrowSource(props.source, 'pdf')
  return { pdf: pdf!, data: undefined, release }
}
async function build() {
  const book = await borrowPdf()
  try {
    const { pdf } = book
    const result = await readGraph(props.source, pdf, book.data ?? await pdf.getData(), version, library,
      () => disposed, page => { progress.value = `${page} / ${pdf.numPages}` })
    if (!result || disposed) return
    const { graph, textless } = result
    reason.value = graphUnavailable(textless, graph.nodes.length) ?? ''
    if (reason.value) return
    worker = new Worker(new URL('../graph/layout.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<LayoutResult>) => {
      worker!.terminate()
      worker = undefined
      content.value = result.content
      draw(graph, data)
    }
    worker.postMessage(layoutInput(graph))
  } finally { book.release?.() }
}

const peekLayer = inject(peekHostKey)!
const session = createPeekSession<{ spot: Anchor; label: string; fraction: number; pdf: PDFDocumentProxy; release?: () => void }>(jump)
const { peeks, peekScroll } = session
watch(peeks, (list, previous) => {
  for (const item of previous) if (!list.includes(item)) item.release?.()
})
function jump(spot: Anchor) {
  session.cancelHover()
  emit('jump', spot)
}
function hover(id: string | null, at?: Projected) {
  hovered = id
  const el = canvas.value!
  el.style.cursor = id ? 'pointer' : ''
  session.linkOut(el, null)
  if (id && at) session.linkOver(el, () => void preview(nodes.get(id)!, at))
}
async function preview(node: PropNode, at: Projected) {
  const { pdf, release } = await borrowPdf()
  const fraction = await spotFraction(pdf, node.anchor)
  if (disposed || hovered !== node.id || !session.isHovering(canvas.value!)) { release?.(); return }
  const box = canvas.value!.getBoundingClientRect(), y = box.top + at.y
  const bounds = peekBounds({ left: box.left + at.x, top: y - 10, bottom: y + 10 }, window)
  session.showPeek(bounds, { spot: node.anchor, label: node.label, fraction, pdf: markRaw(pdf), release, dock: { follow: 'screen' } })
}

const awake = ref(true)
function suspend() { awake.value = false; session.forgetHover(); menu.value = undefined }
function resume() { if (!awake.value) { awake.value = true; emit('ready') } }
watch(() => props.hidden, hidden => hidden ? suspend() : resume())
onDeactivated(suspend)
onActivated(resume)
onMounted(() => {
  installDarkFilter()
  emit('ready')
  if (props.missing) reason.value = '原书已不在文档库'
  else void build().catch(error => { if (!disposed) reason.value = error.message || String(error) })
})
onBeforeUnmount(() => {
  disposed = true
  worker?.terminate()
  observer.disconnect()
  themeWatch.disconnect()
  scene?.dispose()
  session.dispose()
  for (const item of peeks.value) item.release?.()
})
defineExpose({ suspend, resume, isSuspended: () => !awake.value, dismissPeek: session.dismissPeek })
</script>

<template>
  <section class="graph-view" aria-label="命题关系图">
    <header class="graph-tools">
      <strong>命题关系图</strong>
      <span v-if="props.content && content && props.content !== content">原书已变</span>
      <span v-if="chapter" class="graph-chapter" :title="chapter.title">{{ chapter.title }}</span>
      <span v-else-if="!reason" class="graph-chapter" role="status"><GeoLoader :size="16" />{{ progress }}</span>
      <div v-if="chapter" class="graph-controls">
        <button type="button" @click="scene.front()">正视</button>
        <button type="button" :disabled="current === 0" @click="focus(current - 1)">上一章</button>
        <button type="button" :disabled="current === chapters.length - 1" @click="focus(current + 1)">下一章</button>
        <button type="button" :aria-pressed="redundant" @click="toggleEdges">冗余边</button>
      </div>
      <slot :content="content" />
    </header>
    <div class="graph-stage">
      <canvas ref="canvas" tabindex="0" @pointerdown="canvas!.focus({ preventScroll: true }); scene?.highlight(new Set(), 'none')" @contextmenu.prevent="chain" />
      <div ref="layer" class="graph-labels"></div>
      <span v-if="reason" class="graph-reason" role="status">{{ reason }}</span>
    </div>
    <Teleport v-if="menu" to="body"><ContextMenu v-bind="menu" @close="menu = undefined" /></Teleport>
    <template v-if="awake">
      <Teleport v-for="item in peeks" :key="item.id" :to="peekLayer">
        <PagePeek :pdf="item.pdf" :page="item.spot.page" :fraction="item.fraction" :column="item.spot.column" :label="item.label" :left="item.left" :top="item.top" :width="item.width" :height="item.height" :pinned="item.pinned" :scroll="peekScroll.get(item.id)"
          @go="session.peekGo(item)" @pin="session.peekPin(item)" @close="session.peekClose(item)" @enter="session.peekEnter" @leave="session.peekLeave(item)" @move="(x, y) => { item.left = x; item.top = y }" @scroll="top => peekScroll.set(item.id, top)" />
      </Teleport>
    </template>
  </section>
</template>

<style scoped>
.graph-view{display:flex;flex:1;min-height:0;flex-direction:column;color:var(--ink);background:var(--surface);overflow:hidden;border-radius:inherit}
.graph-tools{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;padding:9px 12px;min-height:52px;border-bottom:1px solid var(--hairline);font-size:13px;color:var(--secondary)}
.graph-tools strong{font-size:14.5px;color:var(--ink)}
.graph-chapter{flex:1;min-width:3em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--muted);font-variant-numeric:tabular-nums}
.graph-chapter :deep(.geo-loader){margin-right:6px}
.graph-controls{display:flex;flex-wrap:wrap;gap:2px}
.graph-controls button{padding:6px 8px;font:inherit;color:inherit;background:none;border:0;border-radius:var(--r-control);box-shadow:none}
.graph-controls button:hover:not(:disabled),.graph-controls button[aria-pressed=true]{background:var(--frost);color:var(--accent)}
.graph-controls button:disabled{opacity:.4}
.graph-stage{flex:1;min-height:0;position:relative;overflow:hidden;container-type:inline-size}
canvas,.graph-labels,.graph-reason{position:absolute;inset:0;width:100%;height:100%}
canvas{touch-action:none;cursor:grab;color:var(--hairline,var(--cx-hair,color-mix(in srgb,var(--ink) 16%,transparent)));text-decoration-color:var(--surface)}
canvas:active{cursor:grabbing}
.graph-reason{display:grid;place-items:center;color:var(--muted);font-size:14px}
.graph-labels{pointer-events:none;user-select:none;font:14px/22px var(--font);color:var(--ink)}
@container (min-width:1100px){.graph-labels{font-size:16px;line-height:24px}}
.graph-labels :deep(span){position:absolute;left:0;top:0;white-space:nowrap;padding:0 3px;background:color-mix(in srgb,var(--surface) 88%,transparent);transition:opacity var(--dur-1)}
.graph-labels :deep(.loose){color:var(--secondary)}
.graph-labels :deep(.ghost){color:var(--muted)}
.graph-labels :deep(.hot){color:var(--accent)}
.graph-labels :deep(.sheet){max-width:22em;transform-origin:0 0;overflow:hidden;text-overflow:ellipsis;padding:0 4px;background:none;color:var(--muted);font:13px/18px var(--font);transition:none}
:root[data-style=sketch] .graph-view{background:var(--paper)}
:root[data-style=sketch] .graph-tools{border-bottom:1.5px solid var(--pencil);font:17px var(--font)}
:root[data-style=sketch] .graph-tools strong{font:22px var(--font-display)}
:root[data-style=sketch] canvas{color:var(--pencil-soft);text-decoration-color:var(--paper)}
:root[data-style=sketch] .graph-labels{font-family:var(--font-formal)}
:root[data-style=sketch] .graph-labels :deep(.sheet){font:17px/18px var(--font)}
:root[data-style=sketch] .graph-labels :deep(.hot){color:var(--red-pencil)}
:root[data-cx] .graph-tools strong{font-family:var(--cx-display)}
</style>

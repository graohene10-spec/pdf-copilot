<script setup lang="ts">
import { restoreNotes } from '../ai/explain'
import { ref, watch, onMounted, onActivated, onDeactivated, onBeforeUnmount, nextTick } from 'vue'
import 'katex/dist/katex.min.css'
import { library } from '../sdk'
import { documentMarkdown } from '../reader/markdown-document'
import { mountIntelligentUi } from '../ai/intelligent-ui'
import { clampMarkdownFontSize, clampMarkdownContentWidth, clampMarkdownZoom, readingScrollTarget } from '../reader/layout.mjs'
import { markdownTextIndex, markdownSearchRanges, markdownSearchHighlighter } from '../reader/markdown-search'
import { rectangleSelector } from '../../../extension/reader/selection.mjs'
import { regionText, captureRegion } from '../reader/markdown-capture'
import { usePdfInk } from '../reader/ink/use-ink'
import AppIcon from './AppIcon.vue'
import ZoomChip from './ZoomChip.vue'
import { selectionText } from '../reader/selection-text'
import ReaderSearch from './ReaderSearch.vue'
import InkButton from './ink/InkButton.vue'
import InkPalette from './ink/InkPalette.vue'

const props = withDefaults(defineProps<{ data: Uint8Array; documentId: string; initialProgress?: number; initialPage?: number; fontSize?: number; contentWidth?: number; findShortcut?: string; shortcuts?: Record<string, string>; zoomStep?: number; rightCapture?: boolean; initialView?: { progress: number; raw: boolean; outlineOpen: boolean; fontSize: number; zoom?: number; line?: number; part?: number; search?: { query: string; current: number } } }>(), { initialProgress: 0, fontSize: 17, contentWidth: 820, findShortcut: 'Ctrl + F', zoomStep: .1 })
const emit = defineEmits<{
  ready: [value: { text: string; headings: { title: string; id: string; level: number }[] }]
  progress: [value: { page: number; pageCount: number; progress: number }]
  selection: [value: { text: string; page: number; image?: string; imagePending?: Promise<string>; rect?: MarkdownRect; captureFrame?: { left: number; top: number; width: number; height: number } }]
  text: [value: string]
  error: [value: string]
  zoomStep: [value: number]
  fontSizeChange: [value: number]
}>()
/** A framed region in the article's own (unzoomed) CSS pixels. */
type MarkdownRect = { space: 'markdown'; x: number; y: number; width: number; height: number }
const content = ref('')
const error = ref('')
const body = ref<HTMLElement>()
const scroll = ref<HTMLElement>()
const stage = ref<HTMLElement>()
// 整页缩放（Ctrl + 滚轮、Ctrl + = / -）：文字、图片、公式、表格与版心宽度一起放大，窄窗口里像浏览器缩放那样重新折行。
const zoom = ref(clampMarkdownZoom(props.initialView?.zoom ?? 1))
const capture = ref(false)
const outlineOpen = ref(props.initialView?.outlineOpen || false)
const headings = ref<{ title: string; id: string; level: number }[]>([])
const displayFontSize = ref(clampMarkdownFontSize(props.initialView?.fontSize || props.fontSize))
const raw = ref(props.initialView?.raw || false)
let rendered = false
let urls: string[] = []
let epoch = 0
let totalLines = 1
let currentLine = 1
let active = true
let activation = 0
let sourceText = ''
let cachedProgress = props.initialView?.progress ?? props.initialProgress
// 长文档：屏幕外的块不排版，打开和缩放只算看得见的部分（样式见 .markdown-paper.heavy）。
// 这样整篇高度在量完之前是估的，所以回到上次位置不按高度比例，按「第几行所在的块、块里的几分之几」。
const HEAVY_TEXT = 100_000
const heavy = ref(false)
let currentPart = 0
let startLine = props.initialView ? props.initialView.line || 0 : props.initialPage || 0, startPart = props.initialView?.part || 0
let cachedLine = 0, cachedPart = 0
const searchControl = ref<InstanceType<typeof ReaderSearch>>()
const searchQuery = ref(props.initialView?.search?.query || '')
const searchCurrent = ref(Math.max(0, props.initialView?.search?.current || 0))
const searchTotal = ref(0)
const searchBusy = ref(false)
const searchStatus = ref('')
const searchHighlighter = markdownSearchHighlighter()
let searchRanges: Range[] = []
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchPending = false
let searchIndex: ReturnType<typeof markdownTextIndex> | undefined
const transientMarkers = new Set<() => void>()
const markdown = documentMarkdown()
function selectedText() {
  if (!active) return
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !body.value?.contains(selection.anchorNode)) return
  const text = selectionText(selection).slice(0, 16000)
  const source = selection.anchorNode?.parentElement?.closest('[data-source-line]')
  if (text) emit('selection', { text, page: Number(source?.getAttribute('data-source-line')) || 1 })
}
// 滚动事件一帧可能来好几次：读位置的活合到下一帧做一次。
let progressFrame = 0
function scrolled() {
  if (!progressFrame) progressFrame = requestAnimationFrame(() => { progressFrame = 0; progress() })
  if (ink.state.enabled) inkSchedule()
}
// 带行号的块：每次渲染后量一次就够了，不在每个滚动帧里重新查整篇。
let blockCache: HTMLElement[] | undefined
function sourceBlocks() { return blockCache ||= [...(body.value?.querySelectorAll<HTMLElement>('[data-source-line]') || [])] }
function progress() {
  if (!active || !rendered || !scroll.value) return
  const max = scroll.value.scrollHeight - scroll.value.clientHeight
  const blocks = sourceBlocks()
  const top = scroll.value.getBoundingClientRect().top + 20
  // 块按文档顺序从上到下排，用二分找最后一个顶边不低于视口上沿的：长文档滚到后面时，不必从第一块量到当前块。
  let line = 1, low = 0, high = blocks.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (blocks[middle]!.getBoundingClientRect().top <= top) low = middle + 1; else high = middle - 1
  }
  // 行号取不到的块（没写 data-source-line 的值）沿用它前面最近一个有行号的。
  for (let index = high; index >= 0; index--) { const value = Number(blocks[index]!.dataset.sourceLine); if (value) { line = value; break } }
  const box = blocks[high]?.getBoundingClientRect()
  currentPart = box && box.height > 0 ? Math.max(0, Math.min(1, (top - box.top) / box.height)) : 0
  if (raw.value) line = Math.max(1, Math.round((scroll.value.scrollTop / Math.max(1, max)) * (totalLines - 1)) + 1)
  currentLine = line
  emit('progress', { page: line, pageCount: totalLines, progress: max > 0 ? Math.min(1, scroll.value.scrollTop / max) : 1 })
}
/** `around`: the screen point that stays put (the cursor for Ctrl + wheel); otherwise the top of the view. */
async function setZoom(value: number, around?: { x: number; y: number }) {
  const next = clampMarkdownZoom(value)
  const view = scroll.value, article = body.value
  if (Math.abs(next - zoom.value) < .0001) return
  if (!view || !article || !active) { zoom.value = next; return }
  const box = view.getBoundingClientRect(), before = article.getBoundingClientRect(), previous = zoom.value
  const anchor = around && around.y >= box.top && around.y <= box.bottom ? around : { x: box.left + view.clientWidth / 2, y: box.top + 24 }
  // The point of the article under the anchor, in unzoomed article pixels.
  const ax = (anchor.x - before.left) / previous, ay = (anchor.y - before.top) / previous
  zoom.value = next
  await nextTick()
  const after = article.getBoundingClientRect()
  view.scrollLeft += after.left + ax * next - anchor.x
  view.scrollTop += after.top + ay * next - anchor.y
  inkSchedule()
  progress()
}
// Ctrl + 滚轮一帧里可能连来好几下：攒到下一帧，按最后的目标缩放一次。
let zoomTarget: number | undefined, zoomAround: { x: number; y: number } | undefined, zoomFrame = 0
function queueZoom(value: number, around?: { x: number; y: number }) {
  zoomTarget = clampMarkdownZoom(value); zoomAround = around
  if (!zoomFrame) zoomFrame = requestAnimationFrame(() => { zoomFrame = 0; const next = zoomTarget!; zoomTarget = undefined; void setZoom(next, zoomAround) })
}
const zoomStepSize = () => Math.max(.05, Math.min(.5, props.zoomStep))
const zoomIn = (around?: { x: number; y: number }) => queueZoom(Math.round(((zoomTarget ?? zoom.value) + zoomStepSize()) * 100) / 100, around)
const zoomOut = (around?: { x: number; y: number }) => queueZoom(Math.round(((zoomTarget ?? zoom.value) - zoomStepSize()) * 100) / 100, around)
const resetZoom = () => queueZoom(1)
const outlineButton = ref<HTMLButtonElement>()
const outlinePanel = ref<HTMLElement>()
function toggleOutline() {
  // 焦点在目录里时收起：焦点回到「目录」按钮。
  const focused = !!outlinePanel.value?.contains(document.activeElement)
  outlineOpen.value = !outlineOpen.value
  if (!outlineOpen.value && focused) outlineButton.value?.focus({ preventScroll: true })
}
function outlineKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault(); event.stopPropagation()
  toggleOutline()
}
function movePosition(direction: number) {
  if (!scroll.value) return
  const view = scroll.value
  view.scrollTo({ top: readingScrollTarget(view.scrollTop, view.clientHeight, view.scrollHeight, direction), behavior: 'smooth' })
}
function nextPage() { movePosition(1) }
function previousPage() { movePosition(-1) }
function goToHeading(id: string) {
  const heading = body.value?.querySelector(`[id="${CSS.escape(id)}"]`)
  heading?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
function goToPage(line: number) {
  if (!scroll.value || !body.value) return
  if (raw.value) { scroll.value.scrollTo({ top: (scroll.value.scrollHeight - scroll.value.clientHeight) * (Math.max(1, line) - 1) / Math.max(1, totalLines - 1), behavior: 'smooth' }); return }
  const blocks = sourceBlocks()
  const target = blocks.filter(block => Number(block.dataset.sourceLine) <= line).at(-1) || blocks[0]
  target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  target?.classList.add('source-highlight')
  const timer = setTimeout(() => { target?.classList.remove('source-highlight'); transientMarkers.delete(clear) }, 4500)
  const clear = () => { clearTimeout(timer); target?.classList.remove('source-highlight'); transientMarkers.delete(clear) }
  transientMarkers.add(clear)
}
function revealSearchMatch() {
  const range = searchRanges[searchCurrent.value - 1]
  if (!active || !range || !scroll.value) return
  const rectangle = range.getClientRects()[0] || range.getBoundingClientRect()
  const viewport = scroll.value.getBoundingClientRect()
  if (rectangle.top < viewport.top + 24 || rectangle.bottom > viewport.bottom - 24) {
    scroll.value.scrollTo({ top: scroll.value.scrollTop + rectangle.top - viewport.top - viewport.height * .38, behavior: 'instant' })
  }
  progress()
}
function runSearch(preserveCurrent = false, reveal = true) {
  searchTimer = undefined
  if (!active || !body.value || !rendered) { searchPending = true; searchBusy.value = false; return }
  searchPending = false
  searchIndex ||= markdownTextIndex(body.value)
  const matches = markdownSearchRanges(searchIndex, searchQuery.value)
  searchRanges = matches.ranges
  searchTotal.value = searchRanges.length
  searchCurrent.value = searchRanges.length ? Math.max(1, Math.min(searchRanges.length, preserveCurrent ? searchCurrent.value : 1)) : 0
  searchStatus.value = matches.limited ? '仅显示前 5000 处匹配' : ''
  searchBusy.value = false
  searchHighlighter.apply(searchRanges, searchCurrent.value - 1)
  if (reveal) revealSearchMatch()
}
function scheduleSearch(preserveCurrent = false, reveal = true) {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = undefined
  searchPending = true
  searchHighlighter.clear()
  if (!searchQuery.value.trim()) {
    searchRanges = []; searchTotal.value = 0; searchCurrent.value = 0; searchBusy.value = false; searchStatus.value = ''; searchPending = false
    return
  }
  searchBusy.value = active
  if (active) searchTimer = setTimeout(() => runSearch(preserveCurrent, reveal), 130)
}
function moveSearch(direction: number) {
  if (!active) return
  if (searchTimer || searchPending) { if (searchTimer) clearTimeout(searchTimer); runSearch(true, false) }
  if (!searchRanges.length) return
  searchCurrent.value = ((searchCurrent.value - 1 + direction + searchRanges.length) % searchRanges.length) + 1
  searchHighlighter.apply(searchRanges, searchCurrent.value - 1)
  revealSearchMatch()
}
function clearSearch() {
  const focused = document.activeElement instanceof HTMLElement && Boolean(document.activeElement.closest('.markdown-reader .reader-search'))
  const handled = Boolean(searchQuery.value || searchTotal.value || focused)
  searchQuery.value = ''
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = undefined; searchPending = false; searchBusy.value = false; searchRanges = []; searchTotal.value = 0; searchCurrent.value = 0; searchStatus.value = ''
  searchHighlighter.clear()
  if (focused && document.activeElement instanceof HTMLElement) document.activeElement.blur()
  return handled
}
// ---- 框选提问 ----------------------------------------------------------------
let selector: ReturnType<typeof rectangleSelector> | undefined
let selectionBox: HTMLElement | undefined
function toggleCapture() { setCapture(!capture.value) }
function setCapture(value: boolean) {
  if (value && raw.value) raw.value = false
  capture.value = value
  selector?.setActive(value)
}
function cancelCapture() { if (!capture.value) return false; setCapture(false); return true }
// 右键拖动截图：不进入框选模式，按住右键直接拖出一块区域。
watch(() => props.rightCapture, value => selector?.setSecondary(Boolean(value)))
async function captured(rect: { x: number; y: number; width: number; height: number }) {
  setCapture(false)
  const article = body.value, host = stage.value
  if (!article || !host || !active) return
  const origin = host.getBoundingClientRect(), paper = article.getBoundingClientRect()
  const region = { left: origin.left + rect.x, top: origin.top + rect.y, width: rect.width, height: rect.height }
  const scale = zoom.value
  const frame: MarkdownRect = { space: 'markdown', x: (region.left - paper.left) / scale, y: (region.top - paper.top) / scale, width: region.width / scale, height: region.height / scale }
  const first = [...article.querySelectorAll<HTMLElement>('[data-source-line]')].find(block => { const box = block.getBoundingClientRect(); return box.bottom > region.top && box.top < region.top + region.height })
  const page = Number(first?.dataset.sourceLine) || currentLine
  const text = regionText(article, region)
  // 选区立刻发出去，提问卡片马上弹出；区域截图（较慢）好了再补进同一个选区。
  const selected: { text: string; page: number; image: string; rect: MarkdownRect; imagePending?: Promise<string>; captureFrame?: any } = { text, page, image: '', rect: frame }
  selected.imagePending = captureRegion(article, region, scale).catch(() => null).then(image => { selected.image = image || ''; delete selected.imagePending; return selected.image })
  selected.captureFrame = getCaptureFrame(selected)
  emit('selection', selected)
}
function getCaptureFrame(selection: { image?: string; rect?: any }) {
  const rect = selection?.rect
  if (!active || rect?.space !== 'markdown' || !body.value || !scroll.value) return
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return
  const paper = body.value.getBoundingClientRect(), visible = scroll.value.getBoundingClientRect(), scale = zoom.value
  const left = Math.max(0, visible.left, paper.left + rect.x * scale), top = Math.max(0, visible.top, paper.top + rect.y * scale)
  const right = Math.min(window.innerWidth, visible.right, paper.left + (rect.x + rect.width) * scale), bottom = Math.min(window.innerHeight, visible.bottom, paper.top + (rect.y + rect.height) * scale)
  if (right <= left || bottom <= top) return
  return { left, top, width: right - left, height: bottom - top }
}
function getCaptureElements(selection: { rect?: any }) {
  if (!active || selection?.rect?.space !== 'markdown') return []
  return [scroll.value, stage.value, body.value].filter((element): element is HTMLElement => !!element?.isConnected)
}
function clearSelection() { selector?.clear() }

// ---- 手写标记：笔迹挂在各个段落上，改字号、缩放或窗口变宽时跟着各自的段落走 ----
const inkPage = ref(1)
/** The same `views` / `sizes` shape as the PDF viewer, with one "page" per top-level block (keyed by its source line). */
function inkViewer() {
  const article = body.value, view = scroll.value
  const views = new Map<number, { number: number; slot: HTMLElement }>()
  if (!article || !view || raw.value || !rendered || (!ink.state.enabled && !ink.state.pageHasInk)) return { views, sizes: { get: () => undefined } }
  const bounds = view.getBoundingClientRect(), reach = bounds.height * 1.5
  for (const block of article.querySelectorAll<HTMLElement>(':scope > div > [data-source-line]')) {
    const line = Number(block.dataset.sourceLine)
    if (!line || views.has(line)) continue
    // Blocks with marks always carry a layer; while drawing, so do the blocks around the view.
    let wanted = ink.hasInk(line)
    if (!wanted && ink.state.enabled) { const box = block.getBoundingClientRect(); wanted = box.bottom > bounds.top - reach && box.top < bounds.bottom + reach }
    if (wanted) views.set(line, { number: line, slot: block })
  }
  return {
    views,
    sizes: { get(line: number) { const slot = views.get(line)?.slot; const box = (slot?.querySelector(':scope > .ink-layer') || slot)?.getBoundingClientRect(); return box ? { width: box.width, height: box.height } : undefined } },
  }
}
const ink = usePdfInk({ container: body, viewer: inkViewer, documentId: () => props.documentId, page: inkPage, capture, cancelCapture, scope: 'document' })
function inkSchedule() { ink.schedule() }
watch(raw, value => { if (value) ink.exit() })
// 切换「查看源码 / 阅读视图」：两边高度不一样，按比例恢复会跳到别处。记下现在读到的源码行，画完后回到同一行。
let keepLine = 0
/** 滚到某一行所在的块。part 是块里的几分之几：块要先滚进视口排了版，高度才是真的，所以下一帧再补这一段。 */
function scrollToLine(line: number, part = 0) {
  const view = scroll.value, blocks = sourceBlocks()
  if (!view) return
  const target = blocks.filter(block => Number(block.dataset.sourceLine) <= line).at(-1) || blocks[0]
  if (!target) return
  view.scrollTop += target.getBoundingClientRect().top - view.getBoundingClientRect().top - 16
  if (!(part > 0)) return
  const current = epoch, visible = activation
  requestAnimationFrame(() => {
    if (current !== epoch || visible !== activation || !active || !target.isConnected) return
    const box = target.getBoundingClientRect()
    view.scrollTop += box.top + box.height * part - view.getBoundingClientRect().top - 20
    progress()
  })
}
// 没排过版的块高度是估的，整篇高度跟着不准，而进度和书签都按高度比例算位置。
// 空闲时一小批一小批把每块的真实高度量出来记在块上：量完，整篇高度就和全部排版时一样。
let measureRun = 0, measurePending = false, measuredKey = ''
const layoutKey = () => `${body.value?.clientWidth || 0}:${displayFontSize.value}`
function measureBlocks() {
  const run = ++measureRun, article = body.value
  if (!heavy.value || raw.value || !article) { measurePending = false; return }
  measurePending = true
  measuredKey = layoutKey()
  const blocks = [...article.querySelectorAll<HTMLElement>(':scope > div > *')]
  let index = 0
  const step = () => {
    if (run !== measureRun || !article.isConnected) return
    // 收起来的阅读器量不出高度：等回到前台再量（resume 里重来）。
    if (!active) return
    const until = performance.now() + 6, scale = zoom.value || 1
    while (index < blocks.length && performance.now() < until) {
      const batch = blocks.slice(index, index + 4)
      index += batch.length
      // 量的时候让块照常排版，但仍旧各自成一个排版单元：和它平时被跳过、被画出来时的高度是同一个算法。
      for (const block of batch) { block.style.contentVisibility = 'visible'; block.style.contain = 'layout' }
      // 记的是内容区的高度（内边距和边框浏览器会另外加上）。
      const heights = batch.map(block => { const style = getComputedStyle(block); return block.getBoundingClientRect().height / scale - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth) })
      batch.forEach((block, at) => { block.style.contentVisibility = ''; block.style.contain = ''; if (heights[at]! >= 0) block.style.containIntrinsicBlockSize = 'auto ' + heights[at] + 'px' })
    }
    if (index < blocks.length) requestIdleCallback(step, { timeout: 120 })
    else { measurePending = false; blockCache = undefined; inkSchedule(); progress() }
  }
  requestIdleCallback(step, { timeout: 120 })
}
watch(raw, () => { keepLine = currentLine }, { flush: 'sync' })
function toggleInk() { if (raw.value) raw.value = false; ink.toggle() }

// ---- 书签：位置就是整篇的滚动比例 ----
function getBookmarkPosition() { return active && rendered ? { progress: Math.max(0, Math.min(1, getViewState().progress)) } : undefined }
function bookmarkRatio(position: { progress?: number }) { return Math.max(0, Math.min(1, position.progress ?? 0)) }
/** 书签在纸这一层里的位置：挂在纸所在的那一层（host），坐标相对它的左上角；left 是纸的右边。shift 是这一层在滚动内容里的起点。 */
function bookmarkPlace(position: { progress?: number }) {
  const view = scroll.value, host = stage.value, sheet = body.value
  if (!active || !view || !host || !sheet || raw.value) return null
  const viewBox = view.getBoundingClientRect(), hostBox = host.getBoundingClientRect()
  const shift = hostBox.top - viewBox.top + view.scrollTop
  return {
    host, scroller: view, shift,
    top: Math.max(0, view.scrollHeight - view.clientHeight) * (position.progress ?? 0) - shift,
    left: sheet.getBoundingClientRect().right - hostBox.left,
    edge: sheet.getBoundingClientRect().left - hostBox.left,
    width: host.offsetWidth + 28, height: host.offsetHeight,
  }
}
/** 反过来：纸这一层里的一个高度，对应整篇的什么比例（拖动书签时用）。最后一屏里的位置比例超过 1。 */
function bookmarkAt(top: number) {
  const view = scroll.value, host = stage.value
  if (!active || !view || !host || raw.value) return undefined
  const shift = host.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
  return { progress: Math.max(0, Math.min(3, (top + shift) / Math.max(1, view.scrollHeight - view.clientHeight))) }
}
function goToBookmark(position: { progress?: number }) {
  const view = scroll.value
  if (!active || !view) return
  if (raw.value) raw.value = false
  view.scrollTo({ top: Math.max(0, view.scrollHeight - view.clientHeight) * (position.progress ?? 0), behavior: 'smooth' })
}

async function focusSearch() { if (active) { await nextTick(); searchControl.value?.focus() } }
async function renderDocument() {
  const targetProgress = rendered ? getViewState().progress : cachedProgress
  const current = ++epoch
  ++measureRun
  rendered = false
  blockCache = undefined
  searchIndex = undefined
  searchRanges = []
  searchHighlighter.clear()
  error.value = ''
  urls.forEach(url => URL.revokeObjectURL(url)); urls = []
  const text = new TextDecoder().decode(props.data)
  sourceText = text
  totalLines = text.split('\n').length
  headings.value = []
  const tokens = markdown.parse(text, {})
  let headingCount = 0, blocks = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.block && token.level === 0 && token.nesting !== -1) blocks++
    if (token.map && token.type !== 'inline' && token.nesting !== -1) token.attrSet('data-source-line', String(token.map[0] + 1))
    if (token.type === 'heading_open') {
      const id = `heading-${++headingCount}`
      token.attrSet('id', id)
      headings.value.push({ title: tokens[i + 1]?.content || '', id, level: Number(token.tag.slice(1)) })
    }
    for (const child of token.children || []) {
      if (child.type === 'image') {
        const src = child.attrGet('src') || ''
        if (/^(https?:|\/\/)/i.test(src)) { child.attrSet('src', src.startsWith('//') ? `https:${src}` : src); child.attrSet('loading', 'lazy'); child.attrSet('decoding', 'async'); child.attrSet('referrerpolicy', 'no-referrer'); continue }
        if (/^(data:|blob:)/i.test(src)) { child.attrSet('src', ''); continue }
        try {
          const asset = await library.readAsset(props.documentId, decodeURIComponent(src.split('#')[0]))
          if (current !== epoch) return
          const url = URL.createObjectURL(new Blob([asset.data.slice().buffer as ArrayBuffer], { type: asset.mime }))
          urls.push(url); child.attrSet('src', url)
        } catch { child.attrSet('src', ''); child.attrSet('alt', `图片无法读取：${child.content || src}`) }
      }
      if (child.type === 'link_open') {
        const href = child.attrGet('href') || ''
        if (/^(https?:|mailto:)/i.test(href)) { child.attrSet('target', '_blank'); child.attrSet('rel', 'noopener noreferrer') }
        else if (!href.startsWith('#')) { child.attrSet('href', '#'); child.attrSet('data-local-link', href); child.attrSet('title', '本地文件，无法在这里打开') }
      }
    }
  }
  if (epoch !== current) return
  // 公式和代码多的文档即使字数少，逐块排版也很重。
  heavy.value = !raw.value && (text.length > HEAVY_TEXT || blocks > 64)
  if (heavy.value) {
    let html = '', start = 0, depth = 0, began = performance.now()
    const env = {}
    for (let end = 1; end <= tokens.length; end++) {
      depth += tokens[end - 1]!.nesting
      if (depth !== 0) continue
      html += markdown.renderer.render(tokens.slice(start, end), markdown.options, env)
      start = end
      if (end < tokens.length && performance.now() - began > 6) {
        await new Promise<void>(resolve => requestIdleCallback(() => resolve(), { timeout: 80 }))
        if (current !== epoch) return
        began = performance.now()
      }
    }
    content.value = html
  } else content.value = raw.value ? text : markdown.renderer.render(tokens, markdown.options, {})
  blockCache = undefined
  if (active) { emit('ready', { text, headings: headings.value }); emit('text', text) }
  await nextTick()
  if (epoch !== current) return
  // 文档里的 ui 代码块（总结文档里的图解、可交互界面）：先画出来再恢复滚动位置，它们会撑开高度。
  if (body.value && !raw.value && text.includes('```ui')) mountIntelligentUi(body.value)
  const first = !keepLine && heavy.value && startLine > 0 && (startLine > 1 || startPart > 0 || targetProgress > 0)
  // 库里只存了比例、行号还停在开头的：按比例折成行号，仍旧不用高度比例。
  const begin = first && startLine <= 1 && targetProgress > 0 ? Math.round(targetProgress * (totalLines - 1)) + 1 : startLine
  const line = keepLine || (first ? begin : 0), part = first ? startPart : 0
  keepLine = 0; startLine = 0; startPart = 0
  if (line && active && scroll.value && body.value) {
    const view = scroll.value, room = Math.max(0, view.scrollHeight - view.clientHeight)
    if (raw.value) view.scrollTop = room * (Math.max(1, line) - 1) / Math.max(1, totalLines - 1)
    else {
      scrollToLine(line, part)
    }
    cachedProgress = room ? view.scrollTop / room : 0
  } else {
    if (active && scroll.value) scroll.value.scrollTop = targetProgress ? Math.max(0, scroll.value.scrollHeight - scroll.value.clientHeight) * targetProgress : 0
    else if (line) { cachedLine = line; cachedPart = part }
    cachedProgress = targetProgress
  }
  rendered = true
  blockCache = undefined
  measureBlocks()
  if (body.value) restoreNotes(body.value, props.documentId)
  if (searchQuery.value.trim()) runSearch(true, false)
  progress()
}
async function render() {
  const current = epoch + 1
  try { await renderDocument() }
  catch (reason: any) {
    if (current !== epoch) return
    error.value = reason?.message || '无法读取 Markdown。'
    if (active) emit('error', error.value)
  }
}
function linkClick(event: MouseEvent) {
  const anchor = (event.target as HTMLElement)?.closest('a')
  const href = anchor?.getAttribute('href')
  // 指向本地文件的链接在这里打不开：点了要有回应，不能什么都不发生。
  const local = anchor?.getAttribute('data-local-link')
  if (local) { event.preventDefault(); emit('error', `「${local}」是本地文件，无法在这里打开。可先把它加入文档库。`); return }
  if (href?.startsWith('#')) {
    event.preventDefault()
    const id = decodeURIComponent(href.slice(1))
    const heading = headings.value.find(item => item.title === id || item.id === id || item.title.toLowerCase().replace(/\s+/g, '-') === id.toLowerCase())
    if (heading) goToHeading(heading.id)
  }
}
watch([() => props.data, raw], render)
watch(searchQuery, () => scheduleSearch())
watch(() => props.fontSize, value => { displayFontSize.value = clampMarkdownFontSize(value); void nextTick(progress) })
watch(() => props.contentWidth, () => { void nextTick(progress) })
onMounted(render)
let resize: ResizeObserver | undefined
onMounted(() => {
  if (!stage.value || !body.value) return
  selectionBox = document.createElement('div')
  selectionBox.className = 'selection-box'
  selectionBox.hidden = true
  stage.value.append(selectionBox)
  selector = rectangleSelector(stage.value, selectionBox, (rect: { x: number; y: number; width: number; height: number }) => { void captured(rect) })
  selector.setSecondary(props.rightCapture)
  // Reflow (font size, width, zoom, late images) changes each block's height: redraw the marks on it.
  // 版心宽度或字号变了，量过的高度就作废：重量一遍。只是高度变（量的过程本身就会改它）不算。
  resize = new ResizeObserver(() => { inkSchedule(); if (heavy.value && rendered && active && layoutKey() !== measuredKey) measureBlocks() })
  resize.observe(body.value)
})
onBeforeUnmount(() => { cancelAnimationFrame(progressFrame); cancelAnimationFrame(zoomFrame); ++measureRun; selector?.dispose(); resize?.disconnect(); active = false; ++activation; ++epoch; if (searchTimer) clearTimeout(searchTimer); searchIndex = undefined; searchRanges = []; searchHighlighter.dispose(); for (const clear of transientMarkers) clear(); urls.forEach(url => URL.revokeObjectURL(url)) })
function getViewState() { return { progress: active && scroll.value ? scroll.value.scrollTop / Math.max(1, scroll.value.scrollHeight - scroll.value.clientHeight) : cachedProgress, raw: raw.value, outlineOpen: outlineOpen.value, fontSize: displayFontSize.value, zoom: zoom.value, line: active ? currentLine : cachedLine, part: active ? currentPart : cachedPart, search: { query: searchQuery.value, current: searchCurrent.value } } }
function suspend() {
  if (!active) return
  if (rendered) { cachedProgress = getViewState().progress; cachedLine = currentLine; cachedPart = currentPart }
  active = false; ++activation
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = undefined; searchPending = true }
  searchBusy.value = false
  searchHighlighter.clear()
  for (const clear of transientMarkers) clear()
  cancelCapture()
}
async function resume() {
  if (active) return
  active = true
  const visible = ++activation
  await nextTick()
  if (!active || visible !== activation) return
  if (error.value) { emit('error', error.value); return }
  if (!rendered || !scroll.value) return
  // 块已量完且版心没变时，按原比例能连段间留白一起恢复。
  if (heavy.value && !raw.value && cachedLine > 0 && cachedProgress > 0 && (measurePending || layoutKey() !== measuredKey)) scrollToLine(cachedLine, cachedPart)
  else scroll.value.scrollTop = Math.max(0, scroll.value.scrollHeight - scroll.value.clientHeight) * cachedProgress
  if (measurePending) measureBlocks()
  if (searchPending) runSearch(true, false)
  else searchHighlighter.apply(searchRanges, searchCurrent.value - 1)
  emit('ready', { text: sourceText, headings: headings.value })
  emit('text', sourceText)
  progress()
}
onActivated(resume)
onDeactivated(suspend)
defineExpose({ getOutline: () => headings.value.map(item => ({ title: item.title, level: item.level - 1 })), bookmarkPlace, bookmarkAt, goToPage, goToHeading, isSuspended: () => !active, zoomIn, zoomOut, resetZoom, getZoom: () => zoom.value, toggleOutline, nextPage, previousPage, focusSearch, clearSearch, toggleCapture, cancelCapture, getCaptureFrame, getCaptureElements, clearSelection, toggleInk, exitInk: ink.exit, pickInk: ink.pick, getPage: () => currentLine, getFontSize: () => displayFontSize.value, getViewState, getBookmarkPosition, bookmarkRatio, goToBookmark, suspend, resume, getCacheStats: () => ({ suspended: !active, pages: 0, pixels: 0 }) })
</script>

<template>
  <div class="markdown-reader reader-engine">
    <div class="reader-tools">
      <button ref="outlineButton" class="quiet-button" :class="{ active: outlineOpen }" :aria-expanded="outlineOpen" data-tip="文档目录" :data-tip-key="shortcuts?.outline" @click="toggleOutline"><AppIcon name="list" :size="17" />目录</button>
      <span class="reader-format-label">Markdown</span>
      <div class="reader-zoom"><button @click="zoomOut()" data-tip="缩小" aria-label="缩小" :data-tip-key="shortcuts?.zoomOut" :disabled="zoom <= .5">−</button><ZoomChip :label="`${Math.round(zoom * 100)}%`" :percent="zoom * 100" :min="50" :max="300" :step="zoomStep * 100" tip="恢复 100%" @tap="resetZoom" @set="queueZoom($event / 100)" @step="emit('zoomStep', $event)" /><button @click="zoomIn()" data-tip="放大" aria-label="放大" :data-tip-key="shortcuts?.zoomIn" :disabled="zoom >= 3">＋</button></div>
      <button class="quiet-button crop-toggle" :class="{ active: capture }" @click="toggleCapture" data-tip="框选公式、图表或段落，发给阅读助手" :data-tip-key="shortcuts?.capture"><AppIcon name="crop" :size="17" />{{ capture ? '拖动框选' : '框选' }}</button>
      <InkButton :active="ink.state.enabled" :tip-key="shortcuts?.inkPen" @click="toggleInk" />
      <button class="quiet-button" :class="{ active: raw }" @click="raw = !raw">{{ raw ? '阅读视图' : '查看源码' }}</button>
      <ReaderSearch ref="searchControl" v-model="searchQuery" :busy="searchBusy" :current="searchCurrent" :total="searchTotal" :status="searchStatus" :shortcut="props.findShortcut" @next="moveSearch(1)" @previous="moveSearch(-1)" @clear="clearSearch" />
    </div>
    <div class="reader-engine-body">
      <aside v-if="outlineOpen" ref="outlinePanel" class="document-outline" @keydown="outlineKeydown"><p class="outline-heading">目录</p><button v-for="item in headings" :key="item.id" :class="`depth-${Math.min(3, Math.max(0, item.level - 1))}`" :style="{ '--depth': Math.max(0, item.level - 1) }" @click="goToHeading(item.id)"><span class="outline-title">{{ item.title }}</span></button><p v-if="!headings.length" class="subtle">此文档没有目录。</p></aside>
      <div class="markdown-viewport">
        <div ref="scroll" class="markdown-scroll" @scroll="scrolled"><div ref="stage" class="markdown-stage"><article ref="body" class="markdown-paper" tabindex="-1" :class="{ 'source-view': raw, heavy }" :style="{ fontSize: `${displayFontSize}px`, maxWidth: `${clampMarkdownContentWidth(props.contentWidth)}px`, zoom }" @mouseup="selectedText" @keyup="selectedText" @click="linkClick"><pre v-if="raw" style="font-size: inherit">{{ content }}</pre><div v-else v-html="content"></div></article></div></div>
        <InkPalette v-if="ink.state.enabled" :mode="ink.state.mode" :colors="ink.state.colors" :last-tool="ink.state.lastTool" :can-undo="ink.state.canUndo" :page-has-ink="ink.state.pageHasInk" :selected="ink.state.selected" :status="ink.state.status" clear-label="清除全部标记（可撤销）" @mode="ink.setMode" @color="ink.setColor" @delete-selected="ink.deleteSelection" @undo="ink.undo" @clear="ink.clearPage" @close="ink.exit" />
      </div>
      <div v-if="error" class="reader-overlay error-state"><AppIcon name="file" :size="34" /><p>{{ error }}</p><button @click="render">重试</button></div>
    </div>
  </div>
</template>

<style scoped>
/* 指向本地文件的链接：灰一些、虚线下划线，一看就知道和能点开的链接不一样。 */
.markdown-paper :deep(a[data-local-link]) { color: var(--muted); text-decoration: underline dashed; cursor: help; }
</style>

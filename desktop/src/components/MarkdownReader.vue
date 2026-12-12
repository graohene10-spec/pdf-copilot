<script setup lang="ts">
import { restoreNotes } from '../ai/explain'
import { computed, ref, watch, onMounted, onActivated, onDeactivated, onBeforeUnmount, nextTick } from 'vue'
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
import ReferenceButton from './ReferenceButton.vue'
import MarkdownPeek from './MarkdownPeek.vue'
import type { PeekDock } from '../reader/peek-follow'
import { refIdle, type RefState } from '../reader/reference-status'
import { REF_CLASS, clearReferenceLinks, collectBlocks, layReferenceLinks, type MdRefElement, type MdRefTarget } from '../reader/markdown-links'
import { isConstructivist, attachOutlineSlider } from '../ui/constructivist'

const props = withDefaults(defineProps<{ data: Uint8Array; documentId: string; initialProgress?: number; initialPage?: number; fontSize?: number; contentWidth?: number; findShortcut?: string; shortcuts?: Record<string, string>; zoomStep?: number; rightCapture?: boolean; initialView?: { progress: number; raw: boolean; outlineOpen: boolean; fontSize: number; zoom?: number; line?: number; part?: number; offset?: number; dy?: number; search?: { query: string; current: number } } }>(), { initialProgress: 0, fontSize: 17, contentWidth: 820, findShortcut: 'Ctrl + F', zoomStep: .1 })
const emit = defineEmits<{
  ready: [value: { text: string; headings: { title: string; id: string; level: number }[] }]
  progress: [value: { page: number; pageCount: number; progress: number }]
  selection: [value: { text: string; page: number; image?: string; imagePending?: Promise<string>; rect?: MarkdownRect; captureFrame?: { left: number; top: number; width: number; height: number } }]
  text: [value: string]
  error: [value: string]
  zoomStep: [value: number]
  fontSizeChange: [value: number]
  /** 远距离跳转前的位置：外面在这里留一个「跳转前」书签。 */
  leave: [value: { progress?: number; line?: number; part?: number; offset?: number; dy?: number }, kept: (done: boolean) => void]
}>()
/** A framed region in the article's own (unzoomed) CSS pixels. */
type MarkdownRect = { space: 'markdown'; x: number; y: number; width: number; height: number }
const sections = ref<string[]>([])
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
let streaming = false // 首屏已交付，全文还在追加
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
// 再开一份时带来的那一行第一个字（offset）和标记线在那一行里往下几像素（dy）：和书签一样按字落位，不按块里的比例。
let startOffset = props.initialView?.offset, startDy = props.initialView?.dy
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
// 这一轮搜索已经留过「跳转前」：在结果之间来回跳不再一个个留，清空搜索后重新算。
let searchLeft = false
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
  // 正文滚走了，悬停的预览就对不上链接了：收起来（钉住的不动）。
  if (!inPeek) { clearTimeout(hoverTimer); hoverLink = null; dropHoverPeek() }
  if (widthDragging) return
  if (!progressFrame) progressFrame = requestAnimationFrame(() => { progressFrame = 0; progress() })
  if (ink.state.enabled) inkSchedule()
}
// 带行号的块：每次渲染后量一次就够了，不在每个滚动帧里重新查整篇。
let blockCache: HTMLElement[] | undefined
function sourceBlocks() { return blockCache ||= [...(body.value?.querySelectorAll<HTMLElement>('[data-source-line]') || [])].filter(block => Number(block.dataset.sourceLine) > 0) }
function blockForLine(line: number) {
  const blocks = sourceBlocks()
  let low = 0, high = blocks.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (Number(blocks[mid]!.dataset.sourceLine) <= line) low = mid + 1; else high = mid - 1
  }
  return blocks[high]
}
function blockAtTop(top: number) {
  const blocks = sourceBlocks()
  let low = 0, high = blocks.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (blocks[middle]!.getBoundingClientRect().top <= top) low = middle + 1; else high = middle - 1
  }
  return blocks[high] || blocks[0]
}
function progress() {
  const view = scroll.value
  if (!active || !rendered || !view || widthDragging) return
  const max = view.scrollHeight - view.clientHeight
  const at = anchorAt(view.scrollTop + MARK_LINE)
  currentLine = raw.value ? Math.max(1, Math.round((view.scrollTop / Math.max(1, max)) * (totalLines - 1)) + 1) : at.line || 1
  currentPart = at.part || 0
  emit('progress', { page: currentLine, pageCount: totalLines, progress: max > 0 ? Math.min(1, view.scrollTop / max) : 1 })
  // 目录开着才跟着找当前章节；收着的时候滚动不多做一点事。
  if (outlineOpen.value) currentHeading.value = readCurrentHeading()
  markCrowded()
}
// 构成主义：每个二级标题在页边有一个很高的大号节号（h2::before）。两个标题挨得近时两个数字会叠在一起：后一个不画（data-sec-crowded），
// 跟上一个画出来的数字比。长文分组排版时只看已经排出来的那几组（屏外的组不排版，滚到了再看），所以滚动时也看一遍（最多 200ms 一次）。
let crowdTimer: ReturnType<typeof setTimeout> | undefined
function markCrowded() {
  if (crowdTimer) return
  crowdTimer = setTimeout(() => {
    crowdTimer = undefined
    const article = body.value
    if (!article || !active) return
    const headings = [...article.querySelectorAll<HTMLElement>('h2')]
    if (!isConstructivist.value) { for (const heading of headings) heading.removeAttribute('data-sec-crowded'); return }
    const scale = zoom.value || 1
    let last = -Infinity
    for (const heading of headings) {
      if (heading.checkVisibility && !heading.checkVisibility({ contentVisibilityAuto: true } as any)) { last = -Infinity; continue }
      const top = heading.getBoundingClientRect().top / scale, tall = parseFloat(getComputedStyle(heading, '::before').height) || 0
      const crowded = top - last < tall
      heading.toggleAttribute('data-sec-crowded', crowded)
      if (!crowded) last = top
    }
  }, 200)
}
watch(isConstructivist, () => markCrowded())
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
// 构成主义：目录当前项的斜切块（M4）。点目录时滑过去，滚动带出来的变化直接就位。
watch([isConstructivist, outlinePanel], ([on, panel], _, onCleanup) => { if (on && panel) onCleanup(attachOutlineSlider(panel)) }, { flush: 'post' })
// ---- 目录里的当前章节：阅读位置以上的最后一个标题，和 PDF 目录一样高亮 ----
// 只在目录开着时算（打开那一下、开着时的滚动帧里顺带算一次），不给滚动和拖宽添活。
const currentHeading = ref(-1)
/** 各标题所在的源码行，和 headings 一一对应。 */
let headingLines: number[] = []
let headingReach = 0
function readCurrentHeading() {
  const view = scroll.value, article = body.value
  if (!active || !rendered || raw.value || !view || !article || !headingLines.length) return -1
  // 阅读位置取视口上沿往下 MARK_LINE；从目录跳过来的标题停在 scroll-margin-top 处，也算读到了。
  if (!headingReach) {
    const heading = article.querySelector<HTMLElement>('[id^="heading-"]')
    headingReach = Math.max(MARK_LINE, heading ? parseFloat(getComputedStyle(heading).scrollMarginTop) || 0 : 0) + 1
  }
  const top = view.getBoundingClientRect().top + headingReach
  const block = blockAtTop(top)
  if (!block || block.getBoundingClientRect().top > top) return -1
  const line = Number(block.dataset.sourceLine)
  let low = 0, high = headingLines.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (headingLines[middle]! <= line) low = middle + 1; else high = middle - 1
  }
  return high
}
// 目录一打开（或带着打开的目录恢复文档）就一下定位到当前章节，放在面板正中；之后读到哪儿不再跟着滚。
let centerPending = outlineOpen.value, outlineScroll = 0
function centerOutline() {
  if (!centerPending || !active || !rendered || !outlineOpen.value) return
  centerPending = false
  // 先定好当前章节再让面板画出来，打开的第一帧就是对的。
  currentHeading.value = readCurrentHeading()
  void nextTick(() => {
    const panel = outlinePanel.value, item = panel?.querySelector<HTMLElement>('button.current')
    if (panel && item) centerInPanel(panel, item)
  })
}
/** 把目录里的一项滚到面板正中（一下到位）。 */
function centerInPanel(panel: HTMLElement, item: HTMLElement) {
  const box = panel.getBoundingClientRect(), at = item.getBoundingClientRect(), ratio = box.height / panel.offsetHeight || 1
  panel.scrollTop += (at.top + at.height / 2 - box.top - box.height / 2) / ratio
}
function toggleOutline() {
  // 焦点在目录里时收起：焦点回到「目录」按钮。
  const focused = !!outlinePanel.value?.contains(document.activeElement)
  outlineOpen.value = !outlineOpen.value
  centerPending = outlineOpen.value
  if (!outlineOpen.value && focused) outlineButton.value?.focus({ preventScroll: true })
  centerOutline()
}
function outlineKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault(); event.stopPropagation()
  toggleOutline()
}
function movePosition(direction: number) {
  if (!scroll.value) return
  stopGlide()
  const view = scroll.value
  view.scrollTo({ top: readingScrollTarget(view.scrollTop, view.clientHeight, view.scrollHeight, direction), behavior: 'smooth' })
}
function nextPage() { movePosition(1) }
function previousPage() { movePosition(-1) }
/** 远跳才留「跳转前」：目标（视口坐标里的高度）已经在视口里就不留；不知道在哪就当远跳。返回外面真的留下了没有（书签满了就没留）。 */
function leaveFor(top?: number) {
  const view = scroll.value
  if (!view) return false
  const port = view.getBoundingClientRect()
  if (top !== undefined && top >= port.top && top <= port.bottom - 24) return false
  const here = getBookmarkPosition()
  let kept = false
  if (here) emit('leave', here, done => { kept = done })
  return kept
}
// ---- 跳转：每一帧按当时的排版重新瞄准 ----
// 屏外的块滚到眼前才按现在的宽度排版，路上每排一块，目标就挪一点：一次 scrollTo 会停在出发时算的旧位置。
// 所以自己一帧帧滚：每帧重新量这一个目标，剩下的路按缓动走一段；走完再对几帧，差不到 1px 才停。新的跳转会接替旧的。
let glide = 0
let pendingJump: (() => void) | undefined
function stopGlide() { glide++; pendingJump = undefined }
// 滚轮、按住滚动条、方向键翻页：读者自己在滚，别跟他抢。带修饰键的是快捷键（Alt + ← 回跳等），会自己开始新的跳转。
function glideKey(event: KeyboardEvent) { if (!event.altKey && !event.ctrlKey && !event.metaKey) stopGlide() }
/** 滚到 goal()（一个 scrollTop，每帧重新量）。smooth 为 false 时先一下跳到，再对准几帧。 */
function glideTo(goal: () => number, smooth = true) {
  const view = scroll.value!, run = ++glide, current = epoch, visible = activation
  const target = () => Math.max(0, Math.min(view.scrollHeight - view.clientHeight, goal()))
  // 时长照浏览器自己的平滑滚动：距离开方 / 60 秒，最多 1.5 秒。
  const duration = smooth ? Math.min(1500, Math.sqrt(Math.abs(target() - view.scrollTop)) * 1000 / 60) : 0
  let begin = 0, done = duration ? 0 : 1, still = 0, fixes = 0
  if (!duration) view.scrollTop = target()
  const step = (now: number) => {
    if (run !== glide || current !== epoch || visible !== activation) return
    const rest = target() - view.scrollTop
    begin ||= now
    if (done < 1) {
      const t = Math.min(1, (now - begin) / duration), eased = t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2
      view.scrollTop += rest * (eased - done) / (1 - done)
      done = eased
    } else if (Math.abs(rest) > 1) {
      // 落地后眼前几组才真正排版：再对准，几帧就稳。
      if (++fixes > 6) return
      still = 0; view.scrollTop += rest
    } else if (++still === 2) return
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
/** 视口坐标里的一个高度换成 scrollTop：让它停在视口上沿往下 margin 处。 */
function topAt(y: number, margin: number) { const view = scroll.value!; return y - view.getBoundingClientRect().top - view.clientTop + view.scrollTop - margin }
function goToHeading(id: string) {
  if (!rendered) { pendingJump = () => goToHeading(id); return }
  const heading = body.value?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`)
  if (!heading) return
  leaveFor(heading.getBoundingClientRect().top)
  // 和 scrollIntoView 一样留出标题的 scroll-margin-top。
  const margin = parseFloat(getComputedStyle(heading).scrollMarginTop) || 0
  glideTo(() => topAt(heading.getBoundingClientRect().top, margin))
}
function goToPage(line: number) {
  if (!rendered) { pendingJump = () => goToPage(line); return }
  const view = scroll.value
  if (!view || !body.value) return
  if (raw.value) { leaveFor(); glideTo(() => (view.scrollHeight - view.clientHeight) * (Math.max(1, line) - 1) / Math.max(1, totalLines - 1)); return }
  const target = blockForLine(line) || sourceBlocks()[0]
  if (!target) return
  leaveFor(target.getBoundingClientRect().top)
  // 块的中线对准视口中线（原来的 block: 'center'）。
  glideTo(() => { const box = target.getBoundingClientRect(); return topAt(box.top + box.height / 2, view.clientHeight / 2) })
  target.classList.add('source-highlight')
  const timer = setTimeout(() => { target.classList.remove('source-highlight'); transientMarkers.delete(clear) }, 4500)
  const clear = () => { clearTimeout(timer); target.classList.remove('source-highlight'); transientMarkers.delete(clear) }
  transientMarkers.add(clear)
}
function revealSearchMatch() {
  const range = searchRanges[searchCurrent.value - 1]
  if (!active || !range || !scroll.value) return
  const rectangle = range.getClientRects()[0] || range.getBoundingClientRect()
  const viewport = scroll.value.getBoundingClientRect()
  stopGlide()
  // 第一个结果就在眼前时没留「跳转前」：这一轮的那一个留给之后真正远跳的那一下。
  if (!searchLeft) searchLeft = leaveFor(rectangle.top)
  // 结果停在视口 38% 高处：一下跳到，再按排好的版对准。
  if (rectangle.top < viewport.top + 24 || rectangle.bottom > viewport.bottom - 24) glideTo(() => topAt((range.getClientRects()[0] || range.getBoundingClientRect()).top, viewport.height * .38), false)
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
  searchQuery.value = ''; searchLeft = false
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
  const view = scroll.value
  if (!view) return
  const target = blockForLine(line) || sourceBlocks()[0]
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
// 屏外沿用上次量到的高度，松手后按最终版心分批更新。
let measureRun = 0, measurePending = false, measuredKey = ''
let pausedBatch: (() => void) | undefined
const layoutKey = () => `${body.value?.clientWidth || 0}:${displayFontSize.value}`
function measureBlocks() {
  const run = ++measureRun, article = body.value
  pausedBatch = undefined
  // 停稳之后过了一阵才开始的这一轮（改宽度、字号）和那次落位无关。
  if (holding && performance.now() - holding.since > 1000) holding = undefined
  if (!heavy.value || raw.value || !article) { measurePending = false; holding = undefined; return }
  measurePending = true
  measuredKey = layoutKey()
  const blocks = [...article.querySelectorAll<HTMLElement>(':scope > div')]
  let index = 0, batchSize = 2
  const step = () => {
    if (run !== measureRun || !article.isConnected) return
    // 收起来的阅读器量不出高度：等回到前台再量（resume 里重来）。
    if (!active) return
    if (widthDragging) { pausedBatch = step; return }
    // 每批量完都让出主线程。公式密集时缩小下一批，排版轻时仍能一起量三组。
    const began = performance.now(), scale = zoom.value || 1
    const batch = blocks.slice(index, index + batchSize)
    for (const block of batch) block.style.contentVisibility = 'visible'
    const heights = batch.map(block => block.getBoundingClientRect().height / scale)
    batch.forEach((block, i) => {
      block.style.contentVisibility = ''
      block.style.containIntrinsicBlockSize = 'auto ' + heights[i] + 'px'
    })
    index += batch.length
    keepHolding()
    const elapsed = performance.now() - began
    if (elapsed > 32 && batchSize > 1) batchSize--
    else if (elapsed < 16 && batchSize < 3) batchSize++
    if (index < blocks.length) requestIdleCallback(step, { timeout: 120 })
    else { measurePending = false; holding = undefined; inkSchedule(); progress(); centerOutline() }
  }
  requestIdleCallback(step, { timeout: 120 })
}
// ---- 落位后守住那一行：长文的块高度还在一批批地量，屏外的估高换成真高时，眼前这一行会被挤走 ----
// 再开一份、按行号回到原处时用：每量完一批就对回去，量完为止；读者自己滚、跳（glide 变了）就不再管。
let holding: { goal: () => number; run: number; since: number } | undefined
function holdAt(goal: () => number) {
  glideTo(goal, false)
  holding = { goal, run: glide, since: performance.now() }
}
function keepHolding() {
  const view = scroll.value
  if (!holding) return
  if (holding.run !== glide || !active || !view) { holding = undefined; return }
  const target = Math.max(0, Math.min(view.scrollHeight - view.clientHeight, holding.goal()))
  if (Math.abs(target - view.scrollTop) > .5) view.scrollTop = target
}
watch(raw, () => { keepLine = currentLine }, { flush: 'sync' })
function toggleInk() { if (raw.value) raw.value = false; ink.toggle() }

// ---- 书签：钉在原文的某一块上（行号 + 块里的几分之几），正文换宽度重新断行时跟着那段文字走 ----
// 书签标的是「当时窗口顶端」那一行，和阅读位置一样取视口上沿往下 20px 处。
// 旧书签只记了整篇的滚动比例：宽度一变，同一个比例就落到别的段落上；它们在 App 里第一次排好版时补上行号。
// 长段落换宽度后高度不按比例变，part 会差一两行：书签另记那一行第一个字是块里第几个字（offset）和标记线在那一行里往下几像素（dy）。
// 排版没变就回到原来的像素；变了就停在那个字那一行的上沿。
type MarkdownMark = { progress?: number; line?: number; part?: number; offset?: number; dy?: number }
const MARK_LINE = 20
/** 滚动内容里的一个高度落在哪一块、块里的几分之几。precise：再记下那一行的第一个字（只在建书签、补旧书签时算）。 */
function anchorAt(y: number, precise = false) {
  const view = scroll.value
  if (!view) return {}
  const top = view.getBoundingClientRect().top + y - view.scrollTop
  // 初次打开停在文首留白里，别为了二分找行把屏外的公式也强制排一遍。
  if (!view.scrollTop) {
    const first = sourceBlocks()[0]
    if (first && first.getBoundingClientRect().top > top) return {}
  }
  const found = blockAtTop(top), first = found?.getBoundingClientRect()
  // 在第一块正文上面（文首的留白）：没有行可锚，按比例记，回来就是最顶上。
  if (!found || !first || first.top > top) return {}
  // 回来时按行号找块用的是 blockForLine（同一行上套着几层时取最里面那层）：比例和字都在那一块里算，两边才对得上。
  const line = Number(found.dataset.sourceLine), block = blockForLine(line)!, box = block === found ? first : block.getBoundingClientRect()
  const part = box.height ? Math.round(Math.max(0, Math.min(1, (top - box.top) / box.height)) * 10000) / 10000 : 0
  const char = precise ? charAt(block, top) : undefined
  // dy 按没缩放的像素记。
  return char ? { line, part, offset: char.offset, dy: Math.round((top - char.top) / zoom.value * 10) / 10 } : { line, part }
}
// 块里的正文按顺序一个个文字节点走。公式（KaTeX）跳过：它的字上下错落，不按行排，整段公式本来也不会重新断行。
function textWalker(block: HTMLElement) {
  return document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node instanceof Text ? NodeFilter.FILTER_ACCEPT : (node as Element).classList.contains('katex') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
  })
}
/** 视口高度 top 那一行的第一个字（第一个底边在 top 以下的字）：块里第几个字、它的上沿。块里没有字（图片、整段公式）就是 undefined。 */
function charAt(block: HTMLElement, top: number) {
  const walker = textWalker(block), range = document.createRange()
  let count = 0
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (box.height && box.bottom > top) {
      // 一个文字节点里的行从上往下排：二分找那个字，只量十来个字。被合并掉的空格量不出高度，算作在上面。
      let low = 0, high = node.length - 1
      while (low < high) {
        const middle = (low + high) >> 1
        range.setStart(node, middle); range.setEnd(node, middle + 1)
        const char = range.getBoundingClientRect()
        if (char.height && char.bottom > top) high = middle; else low = middle + 1
      }
      range.setStart(node, low); range.setEnd(node, low + 1)
      return { offset: count + low, top: range.getBoundingClientRect().top }
    }
    count += node.length
  }
}
/** 反过来：块里第 offset 个字那一行的上沿（视口坐标）。找不到（原文改过）就是 undefined。 */
function offsetTop(block: HTMLElement, offset: number) {
  const walker = textWalker(block), range = document.createRange()
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (offset < node.length) {
      range.setStart(node, offset); range.setEnd(node, offset + 1)
      const box = range.getBoundingClientRect()
      return box.height ? box.top : undefined
    }
    offset -= node.length
  }
}
/** 反过来：书签那一行现在在滚动内容里的高度。没有行号（旧书签）就是 undefined。 */
function anchorY(position: MarkdownMark) {
  const view = scroll.value
  if (!view || !position.line) return undefined
  const target = blockForLine(position.line)
  if (!target) return undefined
  const port = view.getBoundingClientRect(), box = target.getBoundingClientRect()
  // 那个字只给视口附近的书签找（看得见的页签、快到了的落点）；远处的按比例就够，省得每次都量一遍所有书签。
  const near = position.offset !== undefined && box.bottom > port.top - port.height && box.top < port.bottom + port.height
  const head = near ? offsetTop(target, position.offset!) : undefined
  let top = box.top + box.height * (position.part || 0)
  // 排版没变时，按比例算的高度正好落在「那一行 + dy」上：回到原来的像素。对不上（宽度、字号变过）就停在那一行的上沿。
  if (head !== undefined) top = position.dy !== undefined && Math.abs(head + position.dy * zoom.value - top) <= 1 ? head + position.dy * zoom.value : head
  return top - port.top + view.scrollTop
}
// 拖宽时只跟住眼前这块；段间留白也保留原来的像素距离。
let widthDragging = false
let widthAnchor: { block: HTMLElement | Range; part: number; offset: number } | undefined
function alignWidthAnchor() {
  const view = scroll.value
  if (!widthAnchor || !view) return
  const { block, part, offset } = widthAnchor, box = block.getBoundingClientRect()
  const delta = box.top + box.height * part - view.getBoundingClientRect().top - offset
  if (Math.abs(delta) >= .5) view.scrollTop += delta
}
function dragWidth(held: boolean) {
  const view = scroll.value
  if (!active || !view || held === widthDragging) return
  if (held) {
    stopGlide()
    const top = view.getBoundingClientRect().top
    // 源码整篇在同一个 pre 里，记住顶行的字符。
    const pre = raw.value && body.value?.querySelector('pre')
    const block = rendered && view.scrollTop > 0 && (pre
      ? document.caretRangeFromPoint(pre.getBoundingClientRect().left + 1, top + MARK_LINE)
      : blockAtTop(top + MARK_LINE))
    if (block) {
      const box = block.getBoundingClientRect()
      const part = box.height ? Math.max(0, Math.min(1, (top + MARK_LINE - box.top) / box.height)) : 0
      widthAnchor = { block, part, offset: box.top + box.height * part - top }
    }
    widthDragging = true
  } else {
    alignWidthAnchor()
    widthDragging = false; widthAnchor = undefined
    if (rendered && heavy.value && measuredKey !== layoutKey()) measureBlocks()
    else if (pausedBatch) { requestIdleCallback(pausedBatch, { timeout: 120 }); pausedBatch = undefined }
    inkSchedule()
    progress()
  }
}
/** 书签对应的滚动位置（scrollTop）。 */
function markTop(position: MarkdownMark) {
  const view = scroll.value!, y = rendered && !raw.value ? anchorY(position) : undefined
  return y === undefined ? Math.max(0, view.scrollHeight - view.clientHeight) * (position.progress ?? 0) : y - MARK_LINE
}
function getBookmarkPosition() {
  const view = scroll.value
  if (!active || !rendered || !view) return undefined
  return { progress: Math.max(0, Math.min(1, viewProgress())), ...(raw.value ? {} : anchorAt(view.scrollTop + MARK_LINE, true)) }
}
/** 一个阅读位置怎么回去：记了那一行的字，或者长文记了第几行（只记了比例的按比例折成行号），就按行落位；
 *  否则（文首之上、短文没记到字）按比例。新开的一栏和原来那一栏都按这一条，两边才落在同一处。 */
function lineTarget(position: MarkdownMark): MarkdownMark | undefined {
  const line = position.line || 0, part = position.part || 0, progress = position.progress || 0
  if (line > 0 && position.offset !== undefined) return { line, part, offset: position.offset, dy: position.dy }
  if (!heavy.value || line <= 0 || !(line > 1 || part > 0 || progress > 0)) return undefined
  return line <= 1 && progress > 0 ? { line: Math.round(progress * (totalLines - 1)) + 1, part } : { line, part }
}
/** 停到一个阅读位置：一下到位，再按排好的版对准，长文量高度期间守住；不留「跳转前」。再开一份时原来那一栏用它和新的一栏对齐。 */
function settleAt(position: MarkdownMark) {
  const view = scroll.value
  if (!active || !rendered || raw.value || !view) return
  const target = lineTarget(position)
  if (target) holdAt(() => markTop(target))
  else glideTo(() => (position.progress || 0) * (view.scrollHeight - view.clientHeight), false)
}
function bookmarkRatio(position: MarkdownMark) {
  const view = scroll.value
  if (!active || !view || !position.line) return Math.max(0, Math.min(1, position.progress ?? 0))
  return Math.max(0, Math.min(1, markTop(position) / Math.max(1, view.scrollHeight - view.clientHeight)))
}
/** 旧书签补行号：按它的比例在现在的排版里找到那一块。块的高度还在估（长文分批量高度没量完）时先不补。 */
function bookmarkAnchor(position: MarkdownMark) {
  const view = scroll.value
  if (!active || !rendered || raw.value || widthDragging || measurePending || !view || position.line) return undefined
  return anchorAt(Math.max(0, view.scrollHeight - view.clientHeight) * (position.progress ?? 0) + MARK_LINE, true)
}
/** 书签在纸这一层里的位置：挂在纸所在的那一层（host），坐标相对它的左上角；left 是纸的右边。shift 是这一层在滚动内容里的起点。 */
function bookmarkPlace(position: MarkdownMark) {
  const view = scroll.value, host = stage.value, sheet = body.value
  if (!active || !view || !host || !sheet || raw.value) return null
  const viewBox = view.getBoundingClientRect(), hostBox = host.getBoundingClientRect()
  const shift = hostBox.top - viewBox.top + view.scrollTop
  return {
    host, scroller: view, shift,
    top: markTop(position) - shift,
    left: sheet.getBoundingClientRect().right - hostBox.left,
    edge: sheet.getBoundingClientRect().left - hostBox.left,
    width: host.offsetWidth + 28, height: host.offsetHeight,
  }
}
/** 反过来：纸这一层里的一个高度对应的书签位置（拖动书签时用）。最后一屏里的位置比例超过 1。 */
function bookmarkAt(top: number) {
  const view = scroll.value, host = stage.value
  if (!active || !view || !host || raw.value) return undefined
  const y = top + host.getBoundingClientRect().top - view.getBoundingClientRect().top + view.scrollTop
  return { progress: Math.max(0, Math.min(3, y / Math.max(1, view.scrollHeight - view.clientHeight))), ...anchorAt(y + MARK_LINE, true) }
}
function goToBookmark(position: MarkdownMark) {
  const view = scroll.value
  if (!active || !view) return
  if (!rendered) { pendingJump = () => goToBookmark(position); return }
  if (raw.value) raw.value = false
  glideTo(() => markTop(position))
}

async function focusSearch() { if (active) { await nextTick(); searchControl.value?.focus() } }
async function renderDocument() {
  const targetProgress = rendered ? viewProgress() : cachedProgress
  const current = ++epoch
  widthAnchor = undefined
  ++measureRun
  rendered = false
  streaming = false
  resumeTarget = undefined
  stopGlide()
  blockCache = undefined
  searchIndex = undefined
  searchRanges = []
  searchHighlighter.clear()
  error.value = ''
  urls.forEach(url => URL.revokeObjectURL(url)); urls = []
  const text = new TextDecoder().decode(props.data)
  sourceText = text
  totalLines = text.split('\n').length
  headings.value = []; headingLines = []; headingReach = 0
  const tokens = markdown.parse(text, {})
  let headingCount = 0, h2Count = 0, blocks = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.block && token.level === 0 && token.nesting !== -1) blocks++
    if (token.map && token.type !== 'inline' && token.nesting !== -1) token.attrSet('data-source-line', String(token.map[0] + 1))
    if (token.type === 'heading_open') {
      const id = `heading-${++headingCount}`
      token.attrSet('id', id)
      // 二级标题的节序号（构成主义「印张」的大节号和节旁配件按它取：长文分组排版时 CSS 计数器只在组内计数）
      if (token.tag === 'h2') { token.attrSet('data-sec', String(++h2Count)); token.attrSet('data-sec-art', String((h2Count - 1) % 5)) }
      headings.value.push({ title: tokens[i + 1]?.content || '', id, level: Number(token.tag.slice(1)) })
      headingLines.push(token.map ? token.map[0] + 1 : 0)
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
    // 从头新开才边生成边追加。恢复位置、切换源码和图解都先铺好全文，避免挪动眼前的段落。
    const stream = current === 1 && startLine <= 1 && !startPart && startOffset === undefined && !targetProgress && !text.includes('```ui')
    // 屏外按组跳过排版，拖窄时只让眼前几组重新断行。
    const groups: string[] = []
    // 每次提交 Vue 都要比对前面的组，超长文限制在约 32 批。
    const batch = Math.max(1, Math.ceil(blocks / (8 * 32)))
    let html = '', count = 0, start = 0, depth = 0, began = performance.now()
    const env = {}
    for (let end = 1; end <= tokens.length; end++) {
      depth += tokens[end - 1]!.nesting
      if (depth !== 0) continue
      html += markdown.renderer.render(tokens.slice(start, end), markdown.options, env)
      if (++count === 8 || end === tokens.length) { groups.push(html); html = ''; count = 0 }
      start = end
      // 首屏先试两组，铺满后再放大批次，减少首帧的公式排版。
      const pending = stream && active ? groups.length - sections.value.length : 0
      if (end < tokens.length && (performance.now() - began > 6 || pending >= (streaming ? Math.max(8, batch) : 2))) {
        if (pending >= (streaming ? batch : 1)) {
          sections.value = groups.slice()
          blockCache = undefined
          if (!streaming) {
            await nextTick()
            if (current !== epoch) return
            const view = scroll.value!
            // 正文已越过视口底部、滚动条已占位再撤遮罩，避免露出临时页尾。
            if (active && body.value!.lastElementChild!.getBoundingClientRect().bottom >= view.getBoundingClientRect().bottom) {
              streaming = true
              emit('ready', { text, headings: headings.value })
              // 等首帧开始绘制后再申请空闲时间，避免同一帧继续追加屏外公式。
              await new Promise(requestAnimationFrame)
            }
          }
        }
        await new Promise<void>(resolve => requestIdleCallback(() => resolve(), { timeout: 80 }))
        if (current !== epoch) return
        began = performance.now()
      }
    }
    sections.value = groups
  } else sections.value = [raw.value ? text : markdown.renderer.render(tokens, markdown.options, {})]
  blockCache = undefined
  const shown = streaming
  if (active) {
    if (!shown) emit('ready', { text, headings: headings.value })
    emit('text', text)
  }
  await nextTick()
  if (epoch !== current) return
  // 文档里的 ui 代码块（总结文档里的图解、可交互界面）：先画出来再恢复滚动位置，它们会撑开高度。
  if (body.value && !raw.value && text.includes('```ui')) mountIntelligentUi(body.value)
  // 识别过的文档：每次画好都重新铺一遍书内链接（在下面重建搜索之前，搜索要按拆开以后的文字节点建）。
  if (refWanted && !raw.value) layReferences()
  const first = !keepLine && heavy.value && startLine > 0 && (startLine > 1 || startPart > 0 || targetProgress > 0)
  // 库里只存了比例、行号还停在开头的：按比例折成行号，仍旧不用高度比例。
  const begin = first && startLine <= 1 && targetProgress > 0 ? Math.round(targetProgress * (totalLines - 1)) + 1 : startLine
  const line = keepLine || (first ? begin : 0), part = first ? startPart : 0
  // 按行号回到原处（长文），或带着那一行的字来的（再开一份，长短文都算）：画好以后一下到位，排版一帧帧落定时再对准。
  // 一次算好的滚动会落偏：屏外的块滚到眼前才按真宽度排版，新开的一栏还带着入场的缩放。
  const settle = !keepLine && !raw.value && startLine > 0 ? lineTarget({ line: startLine, part: startPart, offset: startOffset, dy: startDy, progress: targetProgress }) : undefined
  keepLine = 0; startLine = 0; startPart = 0; startOffset = startDy = undefined
  if (line && active && scroll.value && body.value) {
    const view = scroll.value, room = Math.max(0, view.scrollHeight - view.clientHeight)
    if (raw.value) view.scrollTop = room * (Math.max(1, line) - 1) / Math.max(1, totalLines - 1)
    else if (!settle) {
      scrollToLine(line, part)
    }
    cachedProgress = room ? view.scrollTop / room : 0
  } else {
    if (active && scroll.value && !shown) scroll.value.scrollTop = targetProgress ? Math.max(0, scroll.value.scrollHeight - scroll.value.clientHeight) * targetProgress : 0
    else if (line) { cachedLine = line; cachedPart = part }
    cachedProgress = targetProgress
  }
  rendered = true
  streaming = false
  blockCache = undefined
  peekEpoch.value++
  measureBlocks()
  if (settle && active && scroll.value) holdAt(() => markTop(settle))
  if (body.value) restoreNotes(body.value, props.documentId)
  if (searchQuery.value.trim() && !searchTimer) runSearch(true, searchPending)
  // 首屏已可点击时，跳转目标可能还没挂载。
  pendingJump?.()
  pendingJump = undefined
  progress()
  // 长文还在分批量高度时，恢复的位置还会挪一点：量完再定位（measureBlocks 结束时）。
  if (!measurePending) centerOutline()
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
/** 文内链接（#…）指向哪个标题：标题原文、标题的 id，或者 GitHub 式的写法（小写、空格换成 -）。 */
function headingFor(href: string) {
  if (!href.startsWith('#') || href === '#') return undefined
  let id = href.slice(1)
  try { id = decodeURIComponent(id) } catch { /* 写坏了的 %：按原样比 */ }
  return headings.value.find(item => item.title === id || item.id === id || item.title.toLowerCase().replace(/\s+/g, '-') === id.toLowerCase())
}
function linkClick(event: MouseEvent) {
  const reference = (event.target as HTMLElement)?.closest?.<MdRefElement>(`.${REF_CLASS}`)
  if (reference?.refTarget) {
    event.preventDefault()
    // 拖着选字、在引用上松手也算一次点击：选着字就不跳。
    if (window.getSelection()?.isCollapsed === false) return
    clearTimeout(hoverTimer); hoverLink = null; dropHoverPeek()
    goToSpot({ block: reference.refTarget.block, label: reference.refTarget.label })
    return
  }
  const anchor = (event.target as HTMLElement)?.closest('a')
  const href = anchor?.getAttribute('href')
  // 指向本地文件的链接在这里打不开：点了要有回应，不能什么都不发生。
  const local = anchor?.getAttribute('data-local-link')
  if (local) { event.preventDefault(); emit('error', `「${local}」是本地文件，无法在这里打开。可先把它加入文档库。`); return }
  if (href?.startsWith('#')) {
    event.preventDefault()
    const heading = headingFor(href)
    if (heading) { clearTimeout(hoverTimer); hoverLink = null; dropHoverPeek(); goToHeading(heading.id) }
  }
}
// ---- 书内链接：点「识别」后，「定理 3.2」「式 (2.4)」这类编号引用带一道下划线，点了跳到被引的那一处 ----
// 识别规则和 PDF 是同一套（markdown-refs.ts）。识别过的文档在设置里记一笔，以后每次画好（打开、内容变了、从源码切回来）都自动识别：
// 很快，同步做完，不存结果。作者自己写的文内链接（#标题）不用识别，指上去就有预览。
const refState = ref<RefState>(refIdle)
const refKey = 'md.references.' + props.documentId
let refWanted = false
/** 上一次识别时按顺序取的叶子块：引用上记的是第几块，跳转、预览都从这里找。 */
let refBlocks: HTMLElement[] = []
void library.getSetting(refKey).then(value => { if (value === '1' && !refWanted) { refWanted = true; if (rendered && !raw.value) layReferences() } }).catch(() => {})
function layReferences() {
  const article = body.value
  if (!article || raw.value) return
  clearReferenceLinks(article)
  const collected = collectBlocks(article)
  refBlocks = collected.elements
  refState.value = { ...refIdle, phase: 'done', count: layReferenceLinks(article, collected) }
  // 文字节点拆开了：搜索按新的节点重建。
  searchIndex = undefined
  if (rendered && searchQuery.value.trim()) runSearch(true, false)
}
function startReferences() {
  if (raw.value) return
  refWanted = true
  clearTimeout(hoverTimer); hoverLink = null; dropHoverPeek()
  if (rendered) layReferences()
  void library.setSetting(refKey, '1').catch(() => {})
}
function refKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing) return
  const reference = (event.target as HTMLElement)?.closest?.<MdRefElement>(`.${REF_CLASS}`)
  if (!reference?.refTarget) return
  // 不让外面的滚动区把它当成读者自己在按键滚动、停掉刚开始的跳转。
  event.preventDefault(); event.stopPropagation()
  goToSpot({ block: reference.refTarget.block, label: reference.refTarget.label })
}
/** 卡片和跳转的目标：识别出来的引用记第几块，文内链接记标题的 id。 */
type MdSpot = { block?: number; heading?: string; label: string }
function spotElement(spot: MdSpot) {
  const element = spot.heading ? body.value?.querySelector<HTMLElement>(`[id="${CSS.escape(spot.heading)}"]`) : spot.block !== undefined ? refBlocks[spot.block] : undefined
  return element?.isConnected ? element : undefined
}
function goToSpot(spot: MdSpot) {
  if (!active || raw.value) return
  if (spot.heading) { goToHeading(spot.heading); return }
  const element = spotElement(spot)
  if (element) land(element)
}
// 落点离视口上沿留一段（和 PDF 一样）：目标那一行上面还看得到一点上文。
const LAND = 56
/** 跳到被引的那一块：远跳先留「跳转前」，那一块的第一行停在视口上方，亮一下。 */
function land(element: HTMLElement) {
  if (!scroll.value) return
  leaveFor(element.getBoundingClientRect().top)
  glideTo(() => topAt(element.getBoundingClientRect().top, LAND))
  markLanding(element)
}
/** 落点亮一下（样子和 PDF 的一样）：这一块的第一行，公式整块。亮框挂在它所在的顶层块里，跟着它走，一会儿就淡掉。 */
function markLanding(element: HTMLElement) {
  const holder = element.closest<HTMLElement>('.markdown-paper > div > *') || element
  const marker = document.createElement('div')
  marker.className = 'citation-highlight landing'
  holder.append(marker)
  const base = (marker.offsetParent || holder).getBoundingClientRect(), box = element.getBoundingClientRect(), scale = zoom.value || 1
  let top = box.top, bottom = box.bottom
  if (!element.matches('.markdown-math')) {
    const range = document.createRange()
    range.selectNodeContents(element)
    const rects = [...range.getClientRects()].filter(rect => rect.width > .5 && rect.height > .5), first = rects[0]
    if (first) {
      const row = rects.filter(rect => Math.abs(rect.top + rect.height / 2 - first.top - first.height / 2) < first.height / 2)
      top = Math.min(...row.map(rect => rect.top)); bottom = Math.max(...row.map(rect => rect.bottom))
    }
  }
  Object.assign(marker.style, { left: `${(box.left - base.left) / scale - 3}px`, top: `${(top - base.top) / scale - 2}px`, width: `${box.width / scale + 6}px`, height: `${(bottom - top) / scale + 4}px` })
  const timer = setTimeout(() => clear(), 2400)
  const clear = () => { clearTimeout(timer); marker.remove(); transientMarkers.delete(clear) }
  transientMarkers.add(clear)
}
// ---- 预览小卡片：指着引用或文内链接 0.3 秒弹出，可以钉住成小窗、拖动、同时钉好几张（和 PDF 的一样） ----
/** from：链接所在的那一块（带行号的最里面一层：段落、列表项……），记成「这一行开头的第几个块」，正文重画后按它找回来；anchor 是眼下找到的那个元素。
 *  dock：钉住后跟着这一块走还是停在屏幕上、离这一块多远（见 peek-follow）。font：卡片里的字号，出现时定下，之后正文改字号时卡片整张跟着缩放，不再另算。 */
type MdPeekItem = { id: number; spot: MdSpot; left: number; top: number; width: number; height: number; pinned: boolean; from?: { line: string; nth: number }; anchor?: HTMLElement; dock: PeekDock; font: number }
const peeks = ref<MdPeekItem[]>([])
// 阅读器切走（缓存起来）时把小窗一起卸掉，切回来重新挂上。
const awake = ref(true)
// 正文每画一遍加一：小窗按新的正文重新抄一份（旧的图片地址已经作废），滚到的位置照旧。
const peekEpoch = ref(0)
// 每个小窗里滚到的位置（按小窗 id）：重新挂上时原样回去。不做成响应式，滚动时不让整个阅读器跟着重排模板。
const peekScroll = new Map<number, number>()
watch(peeks, list => { for (const id of peekScroll.keys()) if (!list.some(item => item.id === id)) peekScroll.delete(id) })
// 小窗挂在工作区（.app-main）里专门的 .peek-layer 上，和 PDF 的一样（层级见 PdfReader 里的说明）。
const peekLayer = document.querySelector<HTMLElement>('.app-main > .peek-layer') || 'body'
// 卡片里的字比正文小一点。
const peekFont = computed(() => Math.round(Math.max(12, Math.min(16, displayFontSize.value * .85)) * 10) / 10)
// 钉住、跟着正文走的小窗改送进正文的滚动层（和 PDF 的一样），和正文一起滚、被工具栏和别的栏目正常遮住。查看源码时那一块不在，藏着的不留在里面。
const peekHost = (item: MdPeekItem) => item.pinned && item.dock.follow === 'page' && item.anchor && !raw.value ? scroll.value : undefined
const blocksAt = (line: string) => body.value?.querySelectorAll<HTMLElement>(`[data-source-line="${line}"]`)
// 正文重画后原来的元素都换了：按记下的行号把每张小窗的那一块找回来（查看源码时找不到，就没有）。
// 从源码切回来、正文还没画好的那一小会儿，跟着正文走的小窗还没有锚：先藏着，画好了再露出来。
const peekHidden = (item: MdPeekItem) => raw.value || (item.pinned && item.dock.follow === 'page' && !item.anchor)
watch(peekEpoch, () => { for (const item of peeks.value) item.anchor = item.from && blocksAt(item.from.line)?.[item.from.nth] }, { flush: 'sync' })
let peekId = 0, hoverLink: HTMLElement | null = null, hoverTimer: ReturnType<typeof setTimeout> | undefined, hideTimer: ReturnType<typeof setTimeout> | undefined, inPeek = false
const PEEK_LINKS = `.${REF_CLASS}, a[href^="#"]:not([data-local-link])`
function spotOf(link: HTMLElement): MdSpot | undefined {
  const target = (link as MdRefElement).refTarget
  if (target) return { block: target.block, label: target.label }
  const heading = headingFor(link.getAttribute('href') || '')
  return heading ? { heading: heading.id, label: heading.title } : undefined
}
function linkOver(event: PointerEvent) {
  if (raw.value) return
  const link = (event.target as HTMLElement).closest?.<HTMLElement>(PEEK_LINKS)
  if (!link || !body.value?.contains(link)) return
  clearTimeout(hideTimer)
  if (link === hoverLink) return
  hoverLink = link
  clearTimeout(hoverTimer)
  const { clientX: x, clientY: y } = event
  hoverTimer = setTimeout(() => openPeek(link, x, y), 300)
}
function linkOut(event: PointerEvent) {
  const link = (event.target as HTMLElement).closest?.(PEEK_LINKS)
  if (!link || link.contains(event.relatedTarget as Node)) return
  clearTimeout(hoverTimer); hoverLink = null
  hidePeekSoon()
}
function hidePeekSoon() { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (!inPeek) dropHoverPeek() }, 220) }
function dropHoverPeek() { if (peeks.value.some(item => !item.pinned)) peeks.value = peeks.value.filter(item => item.pinned) }
// Esc 归这张没钉住的预览时（点进了预览里面），App 来收起它（钉住的不动），收了返回 true。hoverLink 留着：鼠标还停在原链接上时不会马上又弹出来。
function dismissPeek() { if (!peeks.value.some(item => !item.pinned)) return false; clearTimeout(hoverTimer); clearTimeout(hideTimer); inPeek = false; dropHoverPeek(); return true }
function openPeek(link: HTMLElement, x: number, y: number) {
  const spot = spotOf(link)
  if (!spot || !spotElement(spot) || hoverLink !== link || !active || raw.value || !link.isConnected) return
  // 维基百科那样的小卡片，挂在链接上：左沿对着链接的左端，窗口太窄就收窄，不出窗口；下面放得下就放在链接下面，不然放上面。
  // 引用折成两行时按指着的那一行摆。head：标题栏 30 加上下两条边线。
  const rects = [...link.getClientRects()]
  const at = rects.find(rect => y >= rect.top - 1 && y <= rect.bottom + 1 && x >= rect.left - 1 && x <= rect.right + 1) || rects[0] || link.getBoundingClientRect()
  const head = 32, width = Math.min(420, window.innerWidth - 16), height = 240
  const left = Math.max(8, Math.min(at.left, window.innerWidth - width - 8))
  const below = at.bottom + 6, above = at.top - 6 - height - head
  const top = below + height + head <= window.innerHeight - 8 || above < 8 ? Math.max(8, Math.min(below, window.innerHeight - height - head - 8)) : above
  const anchor = link.closest<HTMLElement>('[data-source-line]') || undefined, line = anchor?.dataset.sourceLine
  peeks.value = [...peeks.value.filter(item => item.pinned), { id: ++peekId, spot, left, top, width, height, pinned: false, anchor, from: line ? { line, nth: [...blocksAt(line)!].indexOf(anchor!) } : undefined, dock: { follow: line ? 'page' : 'screen' }, font: peekFont.value }]
}
function peekGo(item: MdPeekItem) {
  if (!item.pinned) { inPeek = false; dropHoverPeek() }
  goToSpot(item.spot)
}
function peekPin(item: MdPeekItem) { item.pinned = true; inPeek = false }
function peekClose(item: MdPeekItem) { peeks.value = peeks.value.filter(other => other !== item) }
function peekEnter() { inPeek = true; clearTimeout(hideTimer) }
function peekLeave(item: MdPeekItem) { inPeek = false; if (!item.pinned) hidePeekSoon() }
function forgetHover() { clearTimeout(hoverTimer); clearTimeout(hideTimer); hoverLink = null; inPeek = false; dropHoverPeek() }
// 换了内容：引用的块号、标题都对不上了，小窗全收掉（和 PDF 换书时一样）。查看源码时悬停的收掉，钉住的藏起来，切回来原样回来。
watch(() => props.data, () => { forgetHover(); peeks.value = [] })
watch(raw, forgetHover)
onBeforeUnmount(() => { clearTimeout(hoverTimer); clearTimeout(hideTimer) })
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
  resize = new ResizeObserver(() => {
    if (widthDragging) { alignWidthAnchor(); return }
    inkSchedule()
    if (heavy.value && rendered && active && layoutKey() !== measuredKey) measureBlocks()
  })
  resize.observe(body.value)
})
onBeforeUnmount(() => { cancelAnimationFrame(progressFrame); cancelAnimationFrame(zoomFrame); ++measureRun; selector?.dispose(); resize?.disconnect(); active = false; ++activation; ++epoch; if (searchTimer) clearTimeout(searchTimer); searchIndex = undefined; searchRanges = []; searchHighlighter.dispose(); for (const clear of transientMarkers) clear(); urls.forEach(url => URL.revokeObjectURL(url)) })
function viewProgress() { return active && scroll.value ? scroll.value.scrollTop / Math.max(1, scroll.value.scrollHeight - scroll.value.clientHeight) : cachedProgress }
/** 标记线那一行的第一个字（行号、块里的几分之几、第几个字、dy）。页面还挂着才量得出来。 */
function readingAnchor() {
  const view = scroll.value
  if (!rendered || raw.value || !view?.isConnected) return undefined
  const at = anchorAt(view.scrollTop + MARK_LINE, true)
  return at?.line && at.offset !== undefined ? at : undefined
}
// 收起来时记下的那个字：之后再开一份也能按字落位。
let cachedAnchor: ReturnType<typeof readingAnchor>
let resumeTarget: (() => number) | undefined
function getViewState() {
  // 再开一份要落在同一个字那一行：带上 offset、dy（排版变了也找得到那一行）。
  const anchor = active ? readingAnchor() : cachedAnchor
  return { progress: viewProgress(), raw: raw.value, outlineOpen: outlineOpen.value, fontSize: displayFontSize.value, zoom: zoom.value, line: active ? currentLine : cachedLine, part: active ? currentPart : cachedPart, ...(anchor ? { line: anchor.line, part: anchor.part, offset: anchor.offset, dy: anchor.dy } : {}), search: { query: searchQuery.value, current: searchCurrent.value } }
}
function suspend() {
  if (!active) return
  pendingJump = undefined
  widthDragging = false; widthAnchor = undefined
  if (streaming || (rendered && measurePending && !raw.value)) {
    // 全文高度还在变，切走时直接量当前行（滚动事件可能还没到），连段间留白一起记。
    const top = scroll.value!.scrollTop
    const at = anchorAt(top + MARK_LINE, true)
    cachedLine = at.line || 1; cachedPart = at.part || 0
    cachedAnchor = at.offset !== undefined ? at : undefined
    cachedProgress = streaming ? 0 : viewProgress()
    const y = anchorY(at)
    resumeTarget = y === undefined ? () => top : () => top + anchorY(at)! - y
  } else if (rendered) { cachedProgress = viewProgress(); cachedLine = currentLine; cachedPart = currentPart; cachedAnchor = readingAnchor() }
  // 切走时目录整块收进缓存，滚动位置会丢：记下来，切回来原样放回。
  outlineScroll = outlinePanel.value?.scrollTop || 0
  active = false; ++activation
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = undefined; searchPending = true }
  searchBusy.value = false
  searchHighlighter.clear()
  for (const clear of transientMarkers) clear()
  cancelCapture()
  // 预览：悬停的收掉，钉住的随阅读器一起收起来，切回来原样挂回去。
  awake.value = false; forgetHover()
}
async function resume() {
  if (active) return
  active = true
  awake.value = true
  const visible = ++activation
  await nextTick()
  if (!active || visible !== activation) return
  if (error.value) { emit('error', error.value); return }
  if ((!rendered && !streaming) || !scroll.value) return
  // 块已量完且版心没变时，按原比例能连段间留白一起恢复。
  if (resumeTarget) { holdAt(resumeTarget); resumeTarget = undefined }
  else if (heavy.value && !raw.value && cachedLine > 0 && cachedProgress > 0 && (measurePending || layoutKey() !== measuredKey)) scrollToLine(cachedLine, cachedPart)
  else scroll.value.scrollTop = Math.max(0, scroll.value.scrollHeight - scroll.value.clientHeight) * cachedProgress
  if (streaming) { emit('ready', { text: sourceText, headings: headings.value }); return }
  if (measurePending) measureBlocks()
  if (searchPending) runSearch(true, false)
  else searchHighlighter.apply(searchRanges, searchCurrent.value - 1)
  emit('ready', { text: sourceText, headings: headings.value })
  emit('text', sourceText)
  progress()
  if (outlinePanel.value && !centerPending) outlinePanel.value.scrollTop = outlineScroll
  if (!measurePending) centerOutline()
}
onActivated(resume)
onDeactivated(suspend)
defineExpose({ dragWidth, getOutline: () => headings.value.map(item => ({ title: item.title, level: item.level - 1 })), bookmarkPlace, bookmarkAt, bookmarkAnchor, goToPage, goToHeading, isSuspended: () => !active, zoomIn, zoomOut, resetZoom, getZoom: () => zoom.value, toggleOutline, nextPage, previousPage, focusSearch, clearSearch, toggleCapture, cancelCapture, dismissPeek, getCaptureFrame, getCaptureElements, clearSelection, toggleInk, exitInk: ink.exit, pickInk: ink.pick, getPage: () => currentLine, getFontSize: () => displayFontSize.value, getViewState, getBookmarkPosition, bookmarkRatio, goToBookmark, settleAt, suspend, resume, getCacheStats: () => ({ suspended: !active, pages: 0, pixels: 0 }) })
</script>

<template>
  <div class="markdown-reader reader-engine">
    <div class="reader-tools">
      <button ref="outlineButton" class="quiet-button" :class="{ active: outlineOpen }" :aria-expanded="outlineOpen" data-tip="文档目录" :data-tip-key="shortcuts?.outline" @click="toggleOutline"><AppIcon name="list" :size="17" />目录</button>
      <span class="reader-format-label">Markdown</span>
      <div class="reader-zoom"><button @click="zoomOut()" data-tip="缩小" aria-label="缩小" :data-tip-key="shortcuts?.zoomOut" :disabled="zoom <= .5">−</button><ZoomChip :label="`${Math.round(zoom * 100)}%`" :percent="zoom * 100" :min="50" :max="300" :step="zoomStep * 100" tip="恢复 100%" @tap="resetZoom" @set="queueZoom($event / 100)" @step="emit('zoomStep', $event)" /><button @click="zoomIn()" data-tip="放大" aria-label="放大" :data-tip-key="shortcuts?.zoomIn" :disabled="zoom >= 3">＋</button></div>
      <button class="quiet-button crop-toggle" :class="{ active: capture }" @click="toggleCapture" data-tip="框选公式、图表或段落，发给阅读助手" :data-tip-key="shortcuts?.capture"><AppIcon name="crop" :size="17" />{{ capture ? '拖动框选' : '框选' }}</button>
      <InkButton :active="ink.state.enabled" :tip-key="shortcuts?.inkPen" @click="toggleInk" />
      <button class="quiet-button" :class="{ active: raw }" :aria-pressed="raw" :aria-label="raw ? '阅读视图' : '查看源码'" :data-tip="raw ? '阅读视图' : '查看源码'" @click="raw = !raw"><AppIcon name="code" :size="17" /></button>
      <ReferenceButton :state="refState" :disabled="raw || !!error" @start="startReferences" />
      <ReaderSearch ref="searchControl" v-model="searchQuery" :busy="searchBusy" :current="searchCurrent" :total="searchTotal" :status="searchStatus" :shortcut="props.findShortcut" @next="moveSearch(1)" @previous="moveSearch(-1)" @clear="clearSearch" />
    </div>
    <div class="reader-engine-body">
      <aside v-if="outlineOpen" ref="outlinePanel" class="document-outline" @keydown="outlineKeydown"><p class="outline-heading">目录</p><button v-for="(item, index) in headings" :key="item.id" :class="[`depth-${Math.min(3, Math.max(0, item.level - 1))}`, { current: index === currentHeading }]" :style="{ '--depth': Math.max(0, item.level - 1) }" :aria-current="index === currentHeading ? 'location' : undefined" @click="goToHeading(item.id)"><span class="outline-title">{{ item.title }}</span></button><p v-if="!headings.length" class="subtle">此文档没有目录。</p></aside>
      <div class="markdown-viewport">
        <div ref="scroll" class="markdown-scroll" @scroll="scrolled" @wheel.passive="stopGlide" @pointerdown="stopGlide" @keydown="glideKey" @pointerover="linkOver" @pointerout="linkOut"><div ref="stage" class="markdown-stage"><article ref="body" class="markdown-paper" tabindex="-1" :class="{ 'source-view': raw, heavy }" :style="{ fontSize: `${displayFontSize}px`, maxWidth: `${clampMarkdownContentWidth(props.contentWidth)}px`, zoom }" @mouseup="selectedText" @keyup="selectedText" @keydown="refKeydown" @click="linkClick"><pre v-if="raw" style="font-size: inherit">{{ sections[0] }}</pre><template v-else><div v-for="(html, index) in sections" :key="index" v-html="html"></div></template></article></div></div>
        <InkPalette v-if="ink.state.enabled" :mode="ink.state.mode" :colors="ink.state.colors" :last-tool="ink.state.lastTool" :can-undo="ink.state.canUndo" :page-has-ink="ink.state.pageHasInk" :selected="ink.state.selected" :status="ink.state.status" clear-label="清除全部标记（可撤销）" @mode="ink.setMode" @color="ink.setColor" @delete-selected="ink.deleteSelection" @undo="ink.undo" @clear="ink.clearPage" @close="ink.exit" />
      </div>
      <div v-if="error" class="reader-overlay error-state"><AppIcon name="file" :size="34" /><p>{{ error }}</p><button @click="render">重试</button></div>
    </div>
    <template v-if="awake">
      <Teleport v-for="item in peeks" :key="`${item.id}-${peekEpoch}`" :to="peekHost(item) || peekLayer">
        <MarkdownPeek :source="raw ? undefined : spotElement(item.spot)" :label="item.spot.label" :font-size="item.font" :left="item.left" :top="item.top" :width="item.width" :height="item.height" :pinned="item.pinned" :hidden="peekHidden(item)" :scroll="peekScroll.get(item.id)" :dock="item.dock" :anchor="item.anchor" :layer="peekHost(item)" :em="displayFontSize * zoom" @scroll="top => peekScroll.set(item.id, top)" @go="peekGo(item)" @pin="peekPin(item)" @close="peekClose(item)" @enter="peekEnter" @leave="peekLeave(item)" @move="(left, top) => { item.left = left; item.top = top }" />
      </Teleport>
    </template>
  </div>
</template>

<style scoped>
/* 指向本地文件的链接：灰一些、虚线下划线，一看就知道和能点开的链接不一样。 */
.markdown-paper :deep(a[data-local-link]) { color: var(--muted); text-decoration: underline dashed; cursor: help; }
/* 书内链接按钮紧挨搜索框左边（和 PDF 一样）。 */
.reader-tools > .ref-button-host { margin-left: auto; }
.reader-tools > .ref-button-host + .reader-search { margin-left: 0; }
/* 钉住、跟着正文走的预览小窗放在滚动层里（position: absolute），以它为准定位。 */
.markdown-scroll { position: relative; }
</style>

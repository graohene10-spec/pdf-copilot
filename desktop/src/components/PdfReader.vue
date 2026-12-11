<script setup lang="ts">
import { installTextSelection } from '../reader/text-selection'
import { restoreCards, releaseCards } from '../ai/explain'
installTextSelection()
import { ref, shallowRef, computed, watch, onMounted, onActivated, onDeactivated, onBeforeUnmount, nextTick } from 'vue'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import { ContinuousPdfViewer, SPREAD_GAP } from '../reader/continuous.mjs'
import { cropImageAsync } from '../reader/crop'
import { availableReadingWidth, shrinkToFitScale, clampPdfScale } from '../reader/layout.mjs'
import AppIcon from './AppIcon.vue'
import ZoomChip from './ZoomChip.vue'
import ReaderSearch from './ReaderSearch.vue'
import { normalizeSearchText, scanPdfMatches } from '../reader/search.mjs'
import { pacer } from '../reader/pace.mjs'
import { documentPassword, rememberPassword } from '../document/passwords.mjs'
import { floatLeavingPanel, restoreLeavingPanel } from '../ui/panel-transition'
import { usePdfInk } from '../reader/ink/use-ink'
import { useHorizontalScroll } from '../reader/hscroll'
import InkButton from './ink/InkButton.vue'
import InkPalette from './ink/InkPalette.vue'
import PagePeek from './PagePeek.vue'
import PresentRail from './PresentRail.vue'
import type { PeekDock } from '../reader/peek-follow'
import GeoLoader from './GeoLoader.vue'
import { buildReferenceIndex, drawReferenceLinks, type RefLink, type RefDefinition } from '../reader/ref-links'
import { deserializeReferences, packReferences, referenceCacheKey, referenceIdentity, serializeReferences, unpackReferences } from '../reader/reference-cache'
import { finishedState, indexingState, progressState, refIdle, refStatusText, restoredState, type RefState } from '../reader/reference-status'
import type { DetectedHeading } from '../reader/outline-detect'
import ReferenceButton from './ReferenceButton.vue'
import { createRefScan, type RefScan } from '../reader/ai-refscan-run'
import RefScanDialog from './RefScanDialog.vue'
import { library } from '../sdk'
import { isConstructivist, attachOutlineSlider } from '../ui/constructivist'
import { attachLeaves } from '../reader/print-leaves'

const props = withDefaults(defineProps<{
  data: Uint8Array
  documentId?: string
  initialPage?: number
  sidebarFitEnabled?: boolean
  initialZoom?: 'fit' | number
  zoomStep?: number
  fitRequest?: number
  findShortcut?: string
  shortcuts?: Record<string, string>
  initialView?: { page: number; fraction: number; scale: number | null; outlineOpen: boolean; search?: { query: string; current: number } }
  pageLayout?: 'single' | 'spread'
  assistantOpen?: boolean
  coverAlone?: boolean
  /** 这份文档开了「右键拖动截图」：按住右键拖出一块区域交给阅读助手（给没有文字层的扫描版用）。 */
  rightCapture?: boolean
}>(), { pageLayout: 'single', coverAlone: false, rightCapture: false, initialPage: 1, sidebarFitEnabled: true, initialZoom: 'fit', zoomStep: .1, fitRequest: 0 })
const emit = defineEmits<{
  ready: [value: { pdf: any; page: number }]
  progress: [value: { page: number; pageCount: number; progress: number }]
  selection: [value: { text: string; page: number; image?: string; imagePending?: Promise<string>; rect?: any; captureFrame?: { left: number; top: number; width: number; height: number } }]
  text: [value: string]
  error: [value: string]
  pageLayout: [value: { pageLayout: 'single' | 'spread'; coverAlone: boolean }]
  zoomStep: [value: number]
  present: [value: boolean]
  assistant: []
  /** 远距离跳转前的位置：外面在这里留一个「跳转前」书签。 */
  leave: [value: { page: number; fraction: number }, kept: (done: boolean) => void]
}>()
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const container = ref<HTMLElement>()
const viewportHost = ref<HTMLElement>()
const page = ref(props.initialPage)
const pageInput = ref(props.initialPage)
const total = ref(0)
const scale = ref(1)
const loading = ref(true)
// 书内链接的识别状态（工具条上的按钮）：只在读者点「识别」时读整本书，结果存在本地，之后打开直接用。
const refState = ref<RefState>(refIdle)
const error = ref('')
const capture = ref(false)
// 放映中：进放映前的缩放（退出时还原）、一屏的高度、连按翻页时已经瞄准的那一页。
const presenting = ref(false)
// 构成主义「印张」：每页一张页边版（版面画在页的边框图上）；放映时不画（第 6 题）。
const pageStack = shallowRef<HTMLElement>()
watch([isConstructivist, presenting, pageStack], ([on, present, stack], _, onCleanup) => { if (on && !present && stack) onCleanup(attachLeaves(stack)) }, { flush: 'post' })
let beforePresent: { fit: boolean; scale: number } | undefined
// 进放映时停在哪：一页没翻就退出，回到这个确切位置（页内的比例、横向滚动），当前章节（刚点的那一条）也照旧亮着。
// moved：进放映排好版以后页码变过（翻过页、跳过页，翻过去又翻回来也算），退出时照旧回到所在页的页顶。
let presentReturn: { page: number; fraction: number; left: number; pinned?: number; armed: boolean; moved: boolean } | undefined
let presentHeight = 0, presentAim = 0
// 放映中先不让浏览器整页吸附（见 holdPresentSnap）。
const snapHeld = ref(false)
// 工具条：鼠标靠近屏幕顶边就滑下来，离开工具条就收回。
const toolsShown = ref(false)
const readerRoot = ref<HTMLElement>()
const toolsBar = ref<HTMLElement>()
const outlineOpen = ref(props.initialView?.outlineOpen || false)
// 书自带的目录（PDF 书签）。识别书内链接时传进去的只能是它：认出来的目录不算自带的，重新识别时照样再认一遍。
const outline = ref<{ title: string; dest: any; depth: number; page?: number; at?: number }[]>([])
// 没有自带目录的书，识别书内链接时同一遍认出来的目录（见 ref-links.ts），存在本地。undefined：还没认过；items 空着：认过没认出；textless：扫描版。
// 只在识别成功时换上：中途停止，目录栏就还是识别前的样子。at：各条在页里的高度比例，换上以后再算。
const detected = shallowRef<{ items: DetectedHeading[]; textless: boolean; at?: number[] }>()
// 自带目录取到了、本地存的识别结果也读过了：这之前目录栏不放「识别目录」，有目录的书不会先闪一下按钮。
const outlineKnown = ref(false)
/** at：这一条在页里的高度比例（0 是页顶），和 land 的落点同一个算法；不知道页内位置的条目没有。 */
type OutlineEntry = { title: string; depth: number; page?: number; dest?: any; spot?: Spot; at?: number }
// 目录栏显示的：自带的不空就用自带的，否则用认出来的（跳到那一页标题那一行）。
const shownOutline = computed<OutlineEntry[]>(() => outline.value.length || !detected.value ? outline.value
  : detected.value.items.map(({ title, page, y, depth }, index) => ({ title, depth, page, spot: { page, y }, at: detected.value!.at?.[index] })))
// 自带目录还没取到时照旧写「此文档没有目录。」：带书签的扫描版不会在书签出来前先闪一下扫描版那句。
const outlineEmpty = computed(() => !outlineKnown.value ? '此文档没有目录。' : detected.value?.textless ? '扫描版没有文字，认不出目录。' : detected.value ? '没认出目录。' : '此文档没有目录。')
// 读到哪儿：视口上沿往下 LAND 处（跳过去时标题那一行停在这里）再留几像素，免得刚跳到时差一两像素算成上一条；滚到底时是视口下沿。
// page 是这一行的左页（双页时 last 是右页）；滚动时更新，放映时不按页内位置算（undefined）。
const reading = shallowRef<{ page: number; last: number; fraction: number }>()
// 刚点的那一条：跳过去以后一直亮它，直到读者滚开或跳到别处（mark 是那次跳转留下的位置记录）。
// 文末、文首那一屏滚不到落点，只按位置算会亮成上一条。
const pinned = shallowRef<{ index: number; mark?: object }>()
// 正在读的那一条：起点不晚于阅读位置的最后一条。有页内位置的条目按位置比，没有的照旧只比页码。
const currentOutline = computed(() => {
  const list = shownOutline.value, pin = pinned.value, at = reading.value
  if (pin && list[pin.index]) return pin.index
  let found = -1
  list.forEach((item, index) => {
    if (!item.page) return
    if (item.at === undefined || !at ? item.page <= page.value : item.page < at.page || (item.page <= at.last && item.at <= at.fraction)) found = index
  })
  return found
})
let viewer: any
let pdf: any
let task: any
let epoch = 0
let observer: ResizeObserver | undefined
let themeWatch: MutationObserver | undefined
let indexedText = new Map<number, string>()
let indexedCharacters = 0
let layoutTimer: ReturnType<typeof setTimeout> | undefined
let renderRevision = 0
let panelResizeHeld = false
let outlineResizeHeld = false
let frozenViewport: { left: number; top: number; width: number; height: number } | undefined
let fitMode = props.initialView ? props.initialView.scale === null : props.initialZoom === 'fit'
// 工具条上「适应宽度」按钮的按下状态（fitMode 本身不是响应式的）。
const fitting = ref(fitMode)
let pendingPanelFit = false
let lastAvailableWidth = 0
let prepareScheduled = false
let suppressPanelFit = false
const panelCommitWaiters = new Set<() => void>()
const transientMarkers = new Set<() => void>()
let active = true
let activation = 0
let cachedView: { page: number; fraction: number; scale: number | null; outlineOpen: boolean; search?: { query: string; current: number } } | undefined
type SearchMatch = { page: number; segments: { item: number; start: number; end: number }[] }
const searchControl = ref<InstanceType<typeof ReaderSearch>>()
const searchQuery = ref(props.initialView?.search?.query || '')
const searchMatches = shallowRef<SearchMatch[]>([])
const searchCurrent = ref(-1)
const searchBusy = ref(false)
const searchStatus = ref('')
const searchCount = computed(() => searchCurrent.value < 0 ? 0 : searchCurrent.value + 1)
let searchController: AbortController | undefined
let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchedPages = 0
let searchComplete = false
let searchNavigation = 0
// 这一轮搜索已经留过「跳转前」：在结果之间来回跳不再一个个留，清空搜索后重新算。
let searchLeft = false
let searchDesiredIndex = props.initialView?.search?.current ?? 0
let restoringSearch = !!props.initialView?.search?.query

function removeSearchHighlights() { container.value?.querySelectorAll('.pdf-search-highlights').forEach(node => node.remove()) }
function highlightSearch(view: any) {
  view.slot.querySelector('.pdf-search-highlights')?.remove()
  if (!active || !view.ready || view.disposed || !searchQuery.value || !view.layer?.textDivs) return
  const matches = searchMatches.value.map((match, index) => ({ match, index })).filter(({ match }) => match.page === view.number)
  if (!matches.length) return
  const overlay = document.createElement('div')
  overlay.className = 'pdf-search-highlights'
  overlay.setAttribute('aria-hidden', 'true')
  const bounds = view.slot.getBoundingClientRect()
  let markers = 0
  for (const { match, index } of matches) {
    // Dense single-letter searches must not turn one cached page into an
    // unbounded DOM layer. The selected result is always drawn in full.
    if (markers >= 1200 && index !== searchCurrent.value) continue
    for (const segment of match.segments) {
      const span = view.layer.textDivs[segment.item] as HTMLElement | undefined
      const text = span?.firstChild
      if (!text || text.nodeType !== Node.TEXT_NODE || !text.textContent) continue
      const range = document.createRange()
      const end = Math.min(segment.end, text.textContent.length), start = Math.min(segment.start, end)
      if (start === end) continue
      range.setStart(text, start); range.setEnd(text, end)
      for (const rectangle of range.getClientRects()) {
        if (rectangle.width < .1 || rectangle.height < .1) continue
        const marker = document.createElement('span')
        marker.className = `document-search-hit${index === searchCurrent.value ? ' document-search-current' : ''}`
        marker.dataset.match = String(index)
        Object.assign(marker.style, { left: `${rectangle.left - bounds.left}px`, top: `${rectangle.top - bounds.top}px`, width: `${rectangle.width}px`, height: `${rectangle.height}px` })
        overlay.append(marker)
        markers++
      }
    }
  }
  view.slot.append(overlay)
}
function highlightRenderedSearch() { for (const view of viewer?.views?.values() || []) highlightSearch(view) }
function stopSearch() { clearTimeout(searchTimer); searchTimer = undefined; searchController?.abort(); searchController = undefined; ++searchNavigation }
function clearSearch() {
  const hadSearch = !!searchQuery.value || document.activeElement === searchControl.value?.$el?.querySelector('input')
  stopSearch(); searchLeft = false; searchQuery.value = ''; searchMatches.value = []; searchCurrent.value = -1; searchBusy.value = false; searchStatus.value = ''; searchedPages = 0; searchComplete = false; searchDesiredIndex = 0
  removeSearchHighlights()
  return hadSearch
}
function focusSearch() { searchControl.value?.focus() }
async function revealSearch(index: number) {
  if (!active || !searchMatches.value.length || !viewer?.pdf) return
  const normalized = (index + searchMatches.value.length) % searchMatches.value.length
  const match = searchMatches.value[normalized], navigation = ++searchNavigation
  searchCurrent.value = normalized
  highlightRenderedSearch()
  const current = epoch, visible = activation
  // 第一个结果就在眼前时没留，这一轮的「跳转前」还留给后面的远跳。
  if (!searchLeft) searchLeft = leaveFor(match.page)
  const view = await viewer.goToPage(match.page)
  if (!view || !active || current !== epoch || visible !== activation || navigation !== searchNavigation || searchMatches.value[normalized] !== match) return
  highlightSearch(view)
  const marker = view.slot.querySelector('.document-search-current') as HTMLElement | null
  if (marker && container.value) {
    const hit = marker.getBoundingClientRect(), surface = container.value.getBoundingClientRect()
    container.value.scrollTop += hit.top - surface.top - container.value.clientHeight * .35
    const left = hit.left - surface.left, right = hit.right - surface.right
    if (left < 0) container.value.scrollLeft += left - 20
    else if (right > 0) container.value.scrollLeft += right + 20
    viewer.explicitPosition = { page: match.page, top: container.value.scrollTop }
  }
}
function nextSearch() { return revealSearch(searchCurrent.value + 1) }
function previousSearch() { return revealSearch(searchCurrent.value - 1) }
async function runSearch() {
  if (!active || !pdf || loading.value || !normalizeSearchText(searchQuery.value) || searchComplete) return
  searchController?.abort()
  const controller = searchController = new AbortController(), document = pdf, current = epoch
  searchBusy.value = true; searchStatus.value = '正在搜索文档…'
  try {
    const result = await scanPdfMatches(document, searchQuery.value, {
      signal: controller.signal, startPage: searchedPages + 1, limit: Math.max(0, 10000 - searchMatches.value.length),
      onPage(number: number, matches: Omit<SearchMatch, 'page'>[]) {
        if (controller.signal.aborted || !active || document !== pdf || current !== epoch) return
        searchedPages = number
        if (!matches.length) return
        searchMatches.value = [...searchMatches.value, ...matches.map(match => ({ ...match, page: number }))]
        const view = viewer?.views?.get(number)
        if (view) highlightSearch(view)
        if (searchCurrent.value < 0 && searchMatches.value.length > searchDesiredIndex) {
          if (restoringSearch) { searchCurrent.value = searchDesiredIndex; highlightRenderedSearch() }
          else void revealSearch(searchDesiredIndex)
        }
      },
      releasePage(number: number, page: any) { if (document === pdf && !viewer?.views?.has(number)) page.cleanup() },
    })
    if (controller.signal.aborted || !active || document !== pdf || current !== epoch) return
    searchComplete = true; searchBusy.value = false
    searchStatus.value = result.limited ? '仅显示前 10000 处匹配' : searchMatches.value.length ? '' : '没有找到匹配的文字（扫描版 PDF 无法搜索）'
    if (searchCurrent.value < 0 && searchMatches.value.length) {
      const index = Math.min(searchDesiredIndex, searchMatches.value.length - 1)
      if (restoringSearch) { searchCurrent.value = index; highlightRenderedSearch() }
      else void revealSearch(index)
    }
    restoringSearch = false
  } catch (reason: any) {
    if (controller.signal.aborted || current !== epoch || document !== pdf) return
    searchBusy.value = false; searchStatus.value = reason?.message || '无法搜索文档文字。'
  } finally { if (searchController === controller) searchController = undefined }
}
function changeSearch() {
  stopSearch(); searchedPages = 0; searchComplete = false; searchMatches.value = []; searchCurrent.value = -1; searchDesiredIndex = 0; restoringSearch = false; searchStatus.value = ''; removeSearchHighlights()
  searchBusy.value = !!normalizeSearchText(searchQuery.value)
  if (active && searchBusy.value) searchTimer = setTimeout(() => { searchTimer = undefined; void runSearch() }, 160)
}
watch(searchQuery, changeSearch)

function readingWidth() {
  if (!container.value) return 0
  const style = getComputedStyle(container.value)
  // The host follows the final panel layout while the visible scroll surface
  // keeps its old bounds until the new bitmap can be committed in one frame.
  const width = viewportHost.value?.clientWidth ?? container.value.clientWidth
  const gutter = container.value.offsetWidth - container.value.clientWidth
  return availableReadingWidth(Math.max(0, width - gutter), style.paddingLeft, style.paddingRight)
}
function positionFrozenViewport() {
  if (!frozenViewport || !container.value || !viewportHost.value) return
  const host = viewportHost.value.getBoundingClientRect()
  Object.assign(container.value.style, {
    left: `${frozenViewport.left - host.left}px`, top: `${frozenViewport.top - host.top}px`,
    right: 'auto', bottom: 'auto', width: `${frozenViewport.width}px`, height: `${frozenViewport.height}px`,
  })
}
function freezeViewport() {
  if (!frozenViewport && container.value) {
    const bounds = container.value.getBoundingClientRect()
    frozenViewport = { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }
  }
  positionFrozenViewport()
}
function releaseViewport() {
  frozenViewport = undefined
  for (const property of ['left', 'top', 'right', 'bottom', 'width', 'height']) container.value?.style.removeProperty(property)
}
// 阅读区变窄时为了不超出而自动缩小的：记下缩之前读者自己的比例，变宽以后回到它（放不下就尽量大）。
// 读者自己再调一次比例，这个记录就作废。
let wantedScale: number | null = null
// 读者定下那个比例时阅读区有多宽：回到这么宽，就原样回到那个比例（哪怕它本来就比页宽大）。
let wantedRoom = 0
// consume：回到原来的比例时把记录作废。面板动画开始时先按最终宽度备好一张（preparePanelLayout）只是预先算，不作废：
// 动画结束、真正排版时（refreshLayout）还要靠这个记录再回到它一次，否则备好的那张会被当成过时的取消掉，停在缩小后的比例。
function overflowScale(consume = true) {
  const active = viewer?.active
  if (!active?.ready) return null
  const width = active.slot.getBoundingClientRect().width, room = readingWidth(), now = viewer.displayScale
  if (wantedScale !== null && wantedScale > now * (1 + .000001)) {
    if (wantedRoom && room >= wantedRoom - 2) { const back = wantedScale; if (consume) wantedScale = null; return back }
    // 按原来的比例量一遍：放得下就回到原来的，放不下取放得下的最大值。
    const target = shrinkToFitScale(width * wantedScale / now, room, wantedScale) ?? wantedScale
    if (target >= wantedScale * (1 - .000001)) { const back = wantedScale; if (consume) wantedScale = null; return back }
    return Math.abs(target - now) < .000001 ? null : target
  }
  const next = shrinkToFitScale(width, room, now)
  if (next !== null && wantedScale === null) { wantedScale = now; wantedRoom = Math.max(zoomRoom, lastAvailableWidth || 0) }
  return next
}
async function renderZoom(value: number | null, deferLayout = false) {
  if (!active) return
  const current = epoch
  const document = pdf
  const revision = ++renderRevision
  if (!document) return
  const target = value ?? viewer.getFitScale(readingWidth())
  const stagedPage = viewer.currentPage
  try {
    await viewer.zoom(target, {
      deferLayout,
      waitBeforeCommit: deferLayout ? waitForPanelCommit : undefined,
      beforeCommit: () => {
        if (!active || current !== epoch || document !== pdf || (deferLayout && (panelResizeHeld || outlineResizeHeld || stagedPage !== viewer.currentPage))) return false
        // 侧栏、顶栏或面板开关之后，新尺寸的页面一次提交：从旧位置、旧大小弹性缩放到新位置，而不是跳过去。
        const from = deferLayout && container.value ? { box: container.value.getBoundingClientRect(), scale: viewer.displayScale } : null
        releaseViewport()
        if (from) queueMicrotask(() => springFromPrevious(from.box, from.scale))
        return true
      },
    })
    if (active && revision === renderRevision && current === epoch && document === pdf) {
      scale.value = viewer.displayScale || 1
      centerAcross()
      // Scrolling can release the staged page. Refit the new active page
      // rather than leaving a canceled resize as the last measured width.
      if (deferLayout && !panelResizeHeld && !outlineResizeHeld && !viewer.active?.failed && Math.abs(target - viewer.displayScale) > .000001) {
        if (!fitMode) pendingPanelFit = true
        scheduleLayout()
      }
      if (viewer.active?.failed && !panelResizeHeld && !outlineResizeHeld) releaseViewport()
    }
  } catch (reason: any) { if (active && revision === renderRevision && current === epoch) emit('error', reason?.message || '无法调整 PDF 缩放。') }
}
let morph: Animation | undefined
function springFromPrevious(box: DOMRect, previousScale: number) {
  const element = container.value
  if (!active || !element || !viewer?.displayScale || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const now = element.getBoundingClientRect()
  const ratio = previousScale / viewer.displayScale
  const dx = box.left - now.left, dy = box.top - now.top
  if (Math.abs(ratio - 1) < .01 && Math.abs(dx) < 2 && Math.abs(dy) < 2) return
  morph?.cancel()
  const spring = getComputedStyle(document.documentElement).getPropertyValue('--spring-snappy').trim() || 'cubic-bezier(.3, 1.18, .4, 1)'
  element.style.transformOrigin = '0 0'
  const animation = morph = element.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${ratio})` }, { transform: 'none' }], { duration: 520, easing: spring })
  animation.finished.then(() => { if (morph === animation && container.value) container.value.style.transformOrigin = '' }, () => {})
}
// 页宽不一的书适应宽度时：页面栈跟着最宽的一页变宽，各页在栈里居中，横向滚动却停在最左，窄页就被推到右边、一截在屏幕外。
// 适应宽度是按当前页算的：横向滚到正中，当前页就完整落在阅读区正中，比它宽的页向两边等量伸出（可以横向滚去看）。
// 每页都在栈里居中，所以翻到哪页哪页居中；读者自己横向滚过，翻页时也回到正中。缩放怎么算不变。
function centerAcross() {
  const element = container.value
  if (!element || !fitMode || presenting.value || panelResizeHeld || outlineResizeHeld) return
  const extra = element.scrollWidth - element.clientWidth
  if (extra > 1 && Math.abs(element.scrollLeft - extra / 2) > 1) element.scrollLeft = extra / 2
}
async function renderFit() {
  // The desktop viewer computes this once from the current page's measured
  // size, rather than rendering the first-page fit and correcting it later.
  await renderZoom(null)
}
function scheduleLayout() {
  if (!active) return
  clearTimeout(layoutTimer)
  layoutTimer = setTimeout(() => { void refreshLayout() }, 140)
}
function waitForPanelCommit(signal?: AbortSignal) {
  if ((!panelResizeHeld && !outlineResizeHeld) || signal?.aborted) return Promise.resolve()
  return new Promise<void>(resolve => {
    const finish = () => { panelCommitWaiters.delete(finish); signal?.removeEventListener('abort', finish); resolve() }
    panelCommitWaiters.add(finish)
    signal?.addEventListener('abort', finish, { once: true })
  })
}
function releaseCommitWaiters() {
  for (const finish of panelCommitWaiters) finish()
}
function preparePanelLayout() {
  if (!active || prepareScheduled || follow) return
  prepareScheduled = true
  const current = epoch
  void nextTick(() => {
    prepareScheduled = false
    if (!active || current !== epoch || loading.value || !viewer?.pdf || (!panelResizeHeld && !outlineResizeHeld)) return
    positionFrozenViewport()
    if (!viewer.active?.paintedScale) { viewer.cancelDeferredZoom(); return }
    const target = fitMode ? viewer.getFitScale(readingWidth()) : pendingPanelFit && props.sidebarFitEnabled ? overflowScale(false) : null
    // A rapid reverse can restore the already committed width. Cancel the
    // obsolete candidate, while retaining the pin through the remaining pop.
    if (target === null || Math.abs(target - viewer.displayScale) < .000001) { viewer.cancelDeferredZoom(); return }
    if (viewer.pendingZoom?.scale === target && viewer.pendingZoom.view === viewer.active) return
    if (!viewer.active?.failed) void renderZoom(target, true)
  })
}
function finishPanelLayout() {
  const current = epoch
  void nextTick(() => {
    if (!active || current !== epoch || panelResizeHeld || outlineResizeHeld) return
    // Popup bounds are already final. Reserve debounce for continuous window
    // resize instead of leaving the old fitted page pinned for another 140ms.
    clearTimeout(layoutTimer)
    void refreshLayout()
    suppressPanelFit = false
    // refreshLayout chooses/cancels the final target synchronously before its
    // first await. Only then may an already prepared bitmap pass the gate.
    releaseCommitWaiters()
  })
}
function requestPanelFit() {
  if (!props.sidebarFitEnabled || suppressPanelFit) return
  pendingPanelFit = true
  if (!active) return
  if (panelResizeHeld || outlineResizeHeld) preparePanelLayout()
  else scheduleLayout()
}
// 放映中一屏的高度在变（进放映时顶栏收起、进出全屏、拖窗口）：每页那一行还是旧的高度，浏览器的整页吸附（scroll-snap）
// 会在这几帧里把滚动位置一路拉到前面别的页上（输 300 再进放映，落在 287）。高度变着的时候先不吸附，
// 等 refreshLayout 按新高度重排、回到原来那一页之后再吸附。进放映那一下顶栏马上就要收起（第一帧就会拉偏），所以一进放映就先不吸附。
function holdPresentSnap() { if (presenting.value && Math.abs((viewportHost.value?.clientHeight || 0) - presentHeight) > .5) snapHeld.value = true }
function releasePresentSnap() { if (!presenting.value || Math.abs((viewportHost.value?.clientHeight || 0) - presentHeight) <= .5) snapHeld.value = false }
async function refreshLayout() {
  if (!active || loading.value || !viewer?.pdf) return
  // Keep the old screen bounds through a panel's pop/shrink animation.
  // One fitted bitmap and the final viewport replace them together.
  if (panelResizeHeld || outlineResizeHeld) return
  const width = readingWidth()
  const widthChanged = Math.abs(width - lastAvailableWidth) > .5
  lastAvailableWidth = width
  // Fit mode already covers overflow: choose one target, with no second
  // correction after the redraw. Size and bitmap commit together for panels.
  if (fitMode) {
    pendingPanelFit = false
    // 放映时一屏的高度、宽度都算：进出全屏、改窗口大小后，每页那一行跟着重排，每页各自的缩放也跟着变（宽度先记进阅读器）。
    if (presenting.value) { const height = viewportHost.value?.clientHeight || 0; viewer.getFitScale(width); if (widthChanged || Math.abs(height - presentHeight) > .5) { presentHeight = height; viewer.refreshPresent() } }
    try {
      const target = viewer.getFitScale(width)
      if (widthChanged || Math.abs(target - viewer.displayScale) > .000001) await renderZoom(target, true)
      else { viewer.cancelDeferredZoom(); releaseViewport(); centerAcross() }
    } finally { releasePresentSnap() }
    return
  }
  if (!pendingPanelFit || !props.sidebarFitEnabled) { viewer.cancelDeferredZoom(); releaseViewport(); return }
  if (!viewer.active?.ready) return
  pendingPanelFit = false
  const target = overflowScale()
  if (target !== null) await renderZoom(target, true)
  else { viewer.cancelDeferredZoom(); releaseViewport() }
}

async function destination(dest: any) {
  if (!active || !pdf) return
  const spot = await spotOf(dest)
  if (spot) await land(spot)
}
// ---- 书内跳转：落到目标那一行；目标不在屏幕上时，原处留一个「跳转前」书签 ----
/** kind、column：认出来的引用目标是哪一类、在哪一栏（式子编号落点时亮这一栏里的整行式子）。 */
type Spot = { page: number; x?: number; y?: number; label?: string; kind?: RefDefinition['kind']; column?: [number, number] }
/** 原书链接、目录项的目标（PDF 的 dest）换成「第几页、页面坐标里的哪一处」。 */
async function spotOf(dest: any): Promise<Spot | null> {
  if (!pdf) return null
  if (typeof dest === 'string') dest = await pdf.getDestination(dest)
  if (!Array.isArray(dest)) return null
  const page = typeof dest[0] === 'number' ? dest[0] + 1 : (await pdf.getPageIndex(dest[0])) + 1
  const [x, y] = ({ XYZ: [dest[2], dest[3]], FitH: [null, dest[2]], FitBH: [null, dest[2]], FitR: [dest[2], dest[5]] } as Record<string, any[]>)[dest[1]?.name] || []
  return { page, x: typeof x === 'number' ? x : undefined, y: typeof y === 'number' ? y : undefined }
}
/** 这一处在页面里的高度比例（0 是页顶）。 */
async function spotFraction(spot: Spot) {
  if (spot.y === undefined || !pdf) return 0
  const viewport = (await pdf.getPage(spot.page)).getViewport({ scale: 1 })
  const [, top] = viewport.convertToViewportPoint(spot.x ?? 0, spot.y)
  return Math.max(0, Math.min(1, top / viewport.height))
}
/** 远跳才留「跳转前」：给了高度就看那一处在不在视口里，只给页码就看那一页露没露出来。返回留没留。 */
function leaveFor(number: number, fraction?: number) {
  const view = container.value, index = number - 1
  if (!view || viewer.offsets?.[index] === undefined) return false
  const top = viewer.stack.offsetTop + viewer.offsets[index]
  const shown = fraction === undefined
    ? top < view.scrollTop + view.clientHeight && top + viewer.heights[index] > view.scrollTop
    : top + fraction * viewer.heights[index] >= view.scrollTop && top + fraction * viewer.heights[index] <= view.scrollTop + view.clientHeight - 24
  if (shown) return false
  const here = topSpot()
  if (!here) return false
  // 外面不一定真加了（这本书没在显示、书签已满）：由它回一声。
  let kept = false
  emit('leave', here, done => { kept = done })
  return kept
}
/** 视口上沿正对着书里哪一处：页码 + 页内比例，不夹到 0–1。「跳转前」记这个，回来时原样落回去。
 *  上一页只露出下面一截时 currentPage 已经算下一页，按它算比例是负的（书签那样夹成 0 就落到下一页页顶）：这里换成上一页里的比例。
 *  双页时取这一行的左页；放映时照旧用书签的位置。 */
function topSpot() {
  const view = container.value, count = viewer?.heights?.length || 0
  if (!active || loading.value || presenting.value || !viewer?.pdf || !view || !count || viewer.offsets?.[count - 1] === undefined) return getBookmarkPosition()
  const y = view.scrollTop - viewer.stack.offsetTop
  let index = 0
  while (index < count - 1 && viewer.offsets[index + 1] <= y) index++
  while (index > 0 && viewer.offsets[index - 1] === viewer.offsets[index]) index--
  return { page: index + 1, fraction: Math.max(-0.5, Math.min(1.5, (y - viewer.offsets[index]) / Math.max(1, viewer.heights[index]))) }
}
// 落点离视口上沿留一段：目标那一行上面还看得到一点上文。
const LAND = 56
/** 跳到书里的一处：那一行停在视口上方，亮一下。 */
async function land(spot: Spot) {
  if (!active || !viewer?.pdf || !container.value) return
  const document = viewer.pdf, fraction = await spotFraction(spot)
  // 没画过的页是按第 1 页的尺寸估着排的：页面大小不一样的书（封面小一号之类），目标页画好、量出真高度后，页内的落点就偏开了。
  // 先把目标页量准再定位，第一次跳和第二次跳落在同一处；之后量到的前后几页由 measure 按当前页对齐，不再挪落点。
  const target = await document.getPage(spot.page).catch(() => null)
  if (!active || !container.value || viewer.pdf !== document) return
  if (target) viewer.measure(spot.page, target)
  leaveFor(spot.page, fraction)
  const going = viewer.goToPage(spot.page), index = spot.page - 1
  if (spot.y !== undefined && viewer.offsets?.[index] !== undefined) {
    container.value.scrollTop = viewer.stack.offsetTop + viewer.offsets[index] + fraction * viewer.heights[index] - LAND
    viewer.explicitPosition = { page: viewer.explicitPosition?.page ?? spot.page, top: container.value.scrollTop }
  }
  const view = await going
  if (view && spot.y !== undefined) markLine(view, fraction, spot)
}
/** 点目录里的一条：跳过去，这一条马上亮起来并一直亮着，直到读者滚开。 */
async function openOutlineEntry(item: OutlineEntry, index: number) {
  const pin = pinned.value = { index }, before = viewer?.explicitPosition
  // 跳转出错（书签指向的页解析不出）也走 finally：没跳成，这一条就放开，错误照旧报出去。
  try { await (item.spot ? land(item.spot) : destination(item.dest)) }
  finally {
    if (pinned.value === pin) {
      const mark = viewer?.explicitPosition
      pinned.value = mark && mark !== before && container.value && Math.abs(mark.top - container.value.scrollTop) <= 1 ? { index, mark } : undefined
    }
  }
}
let readingFrame = 0
/** 滚动后（每帧最多一次）重新算读到哪儿；读者滚开了，刚点的那一条就不再一直亮。 */
function trackReading() {
  if (readingFrame) return
  readingFrame = requestAnimationFrame(() => {
    readingFrame = 0
    const view = container.value, count = viewer?.heights?.length || 0, pin = pinned.value
    if (pin?.mark && (viewer?.explicitPosition !== pin.mark || !view || Math.abs(viewer.explicitPosition.top - view.scrollTop) > 1)) pinned.value = undefined
    if (!active || presenting.value || !view || !count || viewer.offsets?.[count - 1] === undefined) { reading.value = undefined; return }
    // 最后一页的下沿露出来了（滚到底）：最后一屏里的条目滚不到落点那一行，露出来的都算读到了。
    const top = view.scrollTop - viewer.stack.offsetTop, end = top + view.clientHeight >= (viewer.offsets[count] ?? Infinity) - 2
    const y = top + (end ? view.clientHeight - 1 : LAND + 6)
    let index = 0
    while (index < count - 1 && viewer.offsets[index + 1] <= y) index++
    const last = index
    while (index > 0 && viewer.offsets[index - 1] === viewer.offsets[index]) index--
    reading.value = { page: index + 1, last: last + 1, fraction: (y - viewer.offsets[index]) / Math.max(1, viewer.heights[index]) }
  })
}
onBeforeUnmount(() => cancelAnimationFrame(readingFrame))
// 切回这份文档时（标签页、文档库回来）不一定有滚动：重新算一次读到哪儿。
onActivated(() => trackReading())
/** 落点那一行亮一下：从落点往下找最近的一行字（给了横坐标就从那里起，不连到另一栏去），一会儿就淡掉。 */
function markLine(view: any, fraction: number, spot: Spot) {
  const box = view.slot.getBoundingClientRect(), y = box.top + fraction * box.height
  const x = spot.x === undefined ? box.left : box.left + view.viewport.convertToViewportPoint(spot.x, spot.y)[0] * box.width / view.viewport.width - 3
  const all = ((view.layer?.textDivs || []) as HTMLElement[]).map(div => div.getBoundingClientRect()).filter(rect => rect.width > .5 && rect.height > .5)
  const rects = all.filter(rect => rect.left >= x && rect.top >= y - rect.height * .6 && rect.top < y + rect.height * 3).sort((a, b) => a.top - b.top)
  const first = rects[0]
  if (!first) return
  const level = (rect: DOMRect) => Math.abs(rect.top + rect.height / 2 - first.top - first.height / 2) < first.height / 2
  let row = rects.filter(level).sort((a, b) => a.left - b.left), right = row[0]!.right
  for (const rect of row.slice(1)) { if (rect.left - right > first.height * 2.5) break; right = Math.max(right, rect.right) }
  if (spot.kind === 'equation' && spot.column) {
    // 式子编号在这一栏右端，式子在它左边：这一栏里的这一行整行都亮，双栏页另一栏同一行的字不算。
    // 按字的起点分栏，和认编号时一样；左沿让 2px 给坐标换算的零头。
    const [from, to] = spot.column.map(edge => box.left + view.viewport.convertToViewportPoint(edge, spot.y)[0] * box.width / view.viewport.width)
    row = all.filter(rect => level(rect) && rect.left >= from - 2 && rect.left < to)
    right = Math.max(...row.map(rect => rect.right))
  }
  const left = Math.min(...row.map(rect => rect.left)), top = Math.min(...row.map(rect => rect.top)), bottom = Math.max(...row.map(rect => rect.bottom))
  const marker = document.createElement('div')
  marker.className = 'citation-highlight landing'
  Object.assign(marker.style, { left: `${left - box.left - 3}px`, top: `${top - box.top - 2}px`, width: `${right - left + 6}px`, height: `${bottom - top + 4}px` })
  view.slot.append(marker)
  const timer = setTimeout(() => clear(), 2400)
  const clear = () => { clearTimeout(timer); marker.remove(); transientMarkers.delete(clear) }
  transientMarkers.add(clear)
}
// ---- 书内超链接：认出来的编号引用画下划线；指着原书链接或引用 0.3 秒弹出预览，可以钉住成小窗 ----
let references: Map<number, RefLink[]> | null = null
// 规则认出的链接；铺的是它和 AI 扫过的页合起来的结果（见 ai-refscan.ts 的 mergeLinks），linkCount 是铺出来的处数。
let ruleLinks: Map<number, RefLink[]> | null = null
const linkCount = ref(0)
// AI 识别引用（菜单里「用 AI 识别…」打开它的确认框）；用得上时把进度交给按钮。
const refScan = shallowRef<RefScan>()
const aiScanState = computed(() => refScan.value?.state.ready && !refScan.value.state.empty ? refScan.value.state : null)
function showReferences(links: Map<number, RefLink[]>) {
  ruleLinks = links
  refreshReferences()
}
function refreshReferences() {
  const links = refScan.value ? refScan.value.links(ruleLinks) : ruleLinks
  if (!links) return
  references = links; linkCount.value = [...links.values()].reduce((sum, list) => sum + list.length, 0)
  for (const view of viewer?.views?.values() || []) if (view.ready && !view.disposed) underlineSoon(view, links)
}
// 本书的身份（打开时算一次）和目录页码就绪：识别要用。
let identityReady: Promise<string | null> = Promise.resolve(null), outlineReady: Promise<void> = Promise.resolve()
let refRun = 0, refBefore = refIdle
async function restoreReferences(current: number, key: string) {
  const [identity, raw] = await Promise.all([
    referenceIdentity(pdf, props.data), library.getSetting(key).then(unpackReferences).catch(() => null),
  ])
  if (current === epoch && refState.value.phase === 'none') {
    const stored = deserializeReferences(raw, identity, pdfjs.version, pdf.numPages)
    if (stored) {
      showReferences(stored.links); refState.value = restoredState(stored)
      // 以前存下的扫描版记录没有目录这一项：直接按扫描版说，和工具条的「没有文字层」一致。
      if (stored.outline || stored.textless) void showDetected({ items: stored.outline ?? [], textless: stored.textless })
    }
  }
  if (current === epoch) {
    refScan.value = createRefScan({ pdf, documentId: props.documentId!, identity, pdfjs: pdfjs.version, changed: () => { if (current === epoch) refreshReferences() }, error: message => emit('error', message) })
    void refScan.value.restore()
  }
  return identity
}
/** 识别（或重新识别）：读完整本书才换上新结果并存起来；中途停止或换了文档就丢掉，回到之前的状态，旧链接一直留着。 */
async function startReferences() {
  if (!pdf || refState.value.phase === 'indexing') return
  const current = epoch, run = ++refRun, document = pdf, key = props.documentId && referenceCacheKey(props.documentId)
  refBefore = refState.value
  refState.value = indexingState(refBefore)
  const identity = await identityReady
  await outlineReady
  const stale = () => run !== refRun || current !== epoch
  if (stale()) return
  const outlineSpots = outline.value.map(item => ({ title: item.title, page: item.page ?? null, depth: item.depth }))
  const result = await buildReferenceIndex(document, outlineSpots, stale, pages => { if (!stale()) refState.value = progressState(refState.value, pages, document.numPages) }).catch(() => null)
  if (stale()) return
  if (!result) { refState.value = refBefore; return }
  showReferences(result.links)
  refState.value = finishedState(result.links, result.textless)
  if (result.outline) void showDetected({ items: result.outline, textless: result.textless })
  if (key && identity) {
    try {
      const value = await packReferences(serializeReferences(result.links, identity, pdfjs.version, result.textless, result.outline))
      if (value && current === epoch) await library.setSetting(key, value)
    } catch { /* 本次阅读继续使用刚建好的索引。 */ }
  }
}
function stopReferences() { ++refRun; refState.value = refBefore }
/** 换上认出来的目录。目录栏开着、还没滚过：像打开目录时那样把当前章节摆到正中。 */
async function showDetected(value: { items: DetectedHeading[]; textless: boolean }) {
  detected.value = value; pinned.value = undefined
  // 各条在页里的高度比例（当前章节按它比）：算好再换上，这之前只比页码。
  void Promise.all(value.items.map(({ page, y }) => spotFraction({ page, y }).catch(() => undefined))).then(at => {
    if (detected.value === value) detected.value = { ...value, at: at as number[] }
  })
  if (!outlineOpen.value) return
  centerPending = true
  await nextTick(); centerOutline()
}
/** 下划线等空下来再铺：页面刚提交的那一帧里量文字位置会逼浏览器把整页重排一遍，晚一点出现不要紧。
 *  到时这一页又重画了（换了链接层）或索引重建了，就不铺这一回。 */
function underlineSoon(view: any, index: Map<number, RefLink[]>) {
  const layer = view.links
  requestIdleCallback(() => { if (!view.disposed && view.links === layer && references === index) drawReferenceLinks(view, index.get(view.number)) }, { timeout: 300 })
}
/** fraction：目标那一处在页面里的高度比例；原书链接只给了页码时没有，卡片从这页第一行字开始。
 *  anchor：链接所在的那一页（不是目标页）；dock：钉住后跟着这一页走还是停在屏幕上、在这一页的什么位置（见 peek-follow）。 */
type Peek = { id: number; page: number; fraction?: number; label?: string; spot: Spot; left: number; top: number; width: number; height: number; pinned: boolean; anchor?: HTMLElement; dock: PeekDock }
const peeks = ref<Peek[]>([])
// 阅读器切走（缓存起来）时把小窗一起卸掉（画好的页随之释放），切回来重新挂上。
const awake = ref(true)
// 每个小窗里滚到的位置（按小窗 id）：重新挂上时原样回去。不做成响应式，滚动时不让整个阅读器跟着重排模板。
const peekScroll = new Map<number, number>()
watch(peeks, list => { for (const id of peekScroll.keys()) if (!list.some(item => item.id === id)) peekScroll.delete(id) })
// 小窗挂在工作区（.app-main）这一层，靠 --z-peek 压在书页、面板上面，工作区里的下拉、弹出层（--z-popover）下面；
// 外壳里的对话框、提示条和 body 上的浮层整个在工作区上面。挂到外壳或 body 上，工作区里的菜单就被关在它下面了。
// 落点是 .app-main 里专门的 .peek-layer（不生成盒子），不直接挂进 .app-main：见 App.vue 里那一层的注释。
const peekLayer = document.querySelector<HTMLElement>('.app-main > .peek-layer') || 'body'
// 钉住、跟着书页走的小窗改送进书页的滚动层（和快速解释的卡片一样），和书页一起滚、被工具栏和别的栏目正常遮住。
// 放映时藏着的不留在里面：藏着也会把滚动范围撑大。
const peekHost = (item: Peek) => item.pinned && item.dock.follow === 'page' && item.anchor && !presenting.value ? container.value : undefined
let peekId = 0, hoverLink: HTMLElement | null = null, hoverTimer: ReturnType<typeof setTimeout> | undefined, hideTimer: ReturnType<typeof setTimeout> | undefined, inPeek = false
const LINKS = '.ref-link, button.pdf-link'
function linkOver(event: PointerEvent) {
  // 放映时不弹预览。
  if (presenting.value) return
  const link = (event.target as HTMLElement).closest?.<HTMLElement>(LINKS)
  if (!link) return
  clearTimeout(hideTimer)
  if (link === hoverLink) return
  hoverLink = link
  clearTimeout(hoverTimer)
  hoverTimer = setTimeout(() => void openPeek(link), 300)
}
function linkOut(event: PointerEvent) {
  const link = (event.target as HTMLElement).closest?.(LINKS)
  if (!link || link.contains(event.relatedTarget as Node)) return
  clearTimeout(hoverTimer); hoverLink = null
  hidePeekSoon()
}
function hidePeekSoon() { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (!inPeek) dropHoverPeek() }, 220) }
function dropHoverPeek() { if (peeks.value.some(item => !item.pinned)) peeks.value = peeks.value.filter(item => item.pinned) }
// Esc：先收起没钉住的悬停预览（钉住的不动），收了返回 true。hoverLink 留着：鼠标还停在原链接上时不会马上又弹出来。
function dismissPeek() { if (!peeks.value.some(item => !item.pinned)) return false; clearTimeout(hoverTimer); clearTimeout(hideTimer); inPeek = false; dropHoverPeek(); return true }
async function openPeek(link: HTMLElement) {
  const target = (link as any).refTarget as RefDefinition | undefined
  const spot: Spot | null = target || await spotOf((link as any).pdfDest).catch(() => null)
  if (!spot || hoverLink !== link || !active || presenting.value || !link.isConnected) return
  const fraction = spot.y === undefined ? undefined : await spotFraction(spot)
  if (hoverLink !== link || !active || presenting.value || !link.isConnected) return
  // 维基百科那样的小卡片，挂在链接上：左沿对着链接的左端，窗口太窄就收窄，不出窗口；下面放得下就放在链接下面，不然放上面。
  // head：标题栏 30 加上下两条边线。
  const at = link.getBoundingClientRect(), head = 32
  const width = Math.min(420, window.innerWidth - 16), height = 240
  const left = Math.max(8, Math.min(at.left, window.innerWidth - width - 8))
  const below = at.bottom + 6, above = at.top - 6 - height - head
  const top = below + height + head <= window.innerHeight - 8 || above < 8 ? Math.max(8, Math.min(below, window.innerHeight - height - head - 8)) : above
  peeks.value = [...peeks.value.filter(item => item.pinned), { id: ++peekId, page: spot.page, fraction, label: spot.label, spot, left, top, width, height, pinned: false, anchor: link.closest<HTMLElement>('.page-slot') || undefined, dock: { follow: 'page' } }]
}
function referenceClick(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest?.<HTMLElement>('.ref-link') as (HTMLElement & { refTarget?: RefDefinition }) | null
  if (!link?.refTarget) return
  event.preventDefault()
  clearTimeout(hoverTimer); hoverLink = null; dropHoverPeek()
  void land(link.refTarget)
}
function peekGo(item: Peek) {
  if (!item.pinned) { inPeek = false; dropHoverPeek() }
  void land(item.spot)
}
function peekPin(item: Peek) { item.pinned = true; inPeek = false }
function peekClose(item: Peek) { peeks.value = peeks.value.filter(other => other !== item) }
function peekEnter() { inPeek = true; clearTimeout(hideTimer) }
function peekLeave(item: Peek) { inPeek = false; if (!item.pinned) hidePeekSoon() }
// 正文滚走了，悬停的预览就对不上链接了：收起来（钉住的不动）。
function scrolledAway() { if (!inPeek) { clearTimeout(hoverTimer); hoverLink = null; dropHoverPeek() } }
// 页码框：空的、不是数字的不跳；跳完把框里的数改回真正到的那一页（输 999 不会一直留着 999）。
async function typedPage() {
  const wanted = Number(pageInput.value)
  if (Number.isFinite(wanted) && wanted >= 1) { const number = Math.min(total.value || wanted, Math.trunc(wanted)); leaveFor(number); await goToPage(number) }
  pageInput.value = page.value
}
/** leave：从外面（阅读助手的引用）跳过来，算远跳。 */
async function goToPage(number: number, rect?: any, leave = false) {
  if (!active) return
  if (leave) leaveFor(number)
  const view = await viewer?.goToPage(number)
  if (rect && view) {
    const [x1, y1] = view.viewport.convertToViewportPoint(rect.x, rect.y)
    const [x2, y2] = view.viewport.convertToViewportPoint(rect.x + rect.width, rect.y + rect.height)
    const marker = document.createElement('div')
    marker.className = 'citation-highlight'
    Object.assign(marker.style, { left: `${Math.min(x1, x2)}px`, top: `${Math.min(y1, y2)}px`, width: `${Math.abs(x2 - x1)}px`, height: `${Math.abs(y2 - y1)}px` })
    view.slot.append(marker)
    const timer = setTimeout(() => { marker.remove(); transientMarkers.delete(clear) }, 4500)
    const clear = () => { clearTimeout(timer); marker.remove(); transientMarkers.delete(clear) }
    transientMarkers.add(clear)
  }
}
let zoomRoom = 0
async function zoom(value: number | null) {
  if (presenting.value && value !== null) return
  pendingPanelFit = false; wantedScale = null; zoomRoom = readingWidth()
  if (panelResizeHeld || outlineResizeHeld) suppressPanelFit = true
  fitMode = value === null; fitting.value = fitMode
  releaseViewport()
  if (value === null) await renderFit()
  else await renderZoom(clampPdfScale(value))
  lastAvailableWidth = readingWidth()
}
// 缩放的上下限和 clampPdfScale 一致：到头了按钮变灰，不再无声地什么也不做。
const atMinZoom = computed(() => scale.value <= .25 + 1e-6), atMaxZoom = computed(() => scale.value >= 4 - 1e-6)
function zoomIn() { if (!atMaxZoom.value) return zoom(scale.value + Math.max(.05, Math.min(.5, props.zoomStep))) }
function zoomOut() { if (!atMinZoom.value) return zoom(scale.value - Math.max(.05, Math.min(.5, props.zoomStep))) }
function fitWidth() { return zoom(null) }
function actualSize() { return zoom(1) }
function nextPage() { return presenting.value ? turnPage(1) : goToPage(page.value + 1) }
function previousPage() { return presenting.value ? turnPage(-1) : goToPage(page.value - 1) }
const outlineButton = ref<HTMLButtonElement>()
const outlinePanel = ref<HTMLElement>()
// 构成主义：目录当前项的斜切块（M4）。点目录时滑过去，翻页带出来的变化直接就位。
watch([isConstructivist, outlinePanel], ([on, panel], _, onCleanup) => { if (on && panel) onCleanup(attachOutlineSlider(panel)) }, { flush: 'post' })
// 目录一打开（或带着打开的目录恢复文档）就一下定位到当前章节，放在面板正中；之后读到哪儿不再跟着滚。
// 页码还在后台解析时当前章节还定不下来，解析完再定；那之前读者自己滚过目录就不动了。
let centerPending = outlineOpen.value, outlineResolved = false, outlineScroll = 0
function centerOutline() {
  const panel = outlinePanel.value
  if (!centerPending || !active || !panel || !outlineResolved) return
  centerPending = false
  const item = panel.querySelector<HTMLElement>('button.current')
  if (item && !panel.scrollTop) centerInPanel(panel, item)
}
async function toggleOutline() {
  // 焦点在目录里时收起：焦点回到「目录」按钮，不掉到页面外面。
  // 放映中焦点在缩略图栏里时收起：焦点放到书页上（阅读区的滚动层），不去「目录」按钮——放映时工具条藏在屏幕外，
  // 焦点一到按钮上它就会滑下来、冒出提示。之后方向键照常翻页，再按 Esc 退出放映。
  const inRail = presenting.value && !!document.activeElement?.closest('.present-rail')
  const focused = inRail || !!outlinePanel.value?.contains(document.activeElement)
  holdOutlineResize(true)
  outlineOpen.value = !outlineOpen.value
  centerPending = outlineOpen.value
  if (!outlineOpen.value && focused) (inRail ? container.value : outlineButton.value)?.focus({ preventScroll: true })
  if (outlineOpen.value) { await nextTick(); centerOutline(); if (outlineOpen.value) requestPanelFit() }
}
function outlineKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return
  // 页面上有没钉住的快速解释卡片、划词翻译的小窗：它们更临时，这一下不拦，照焦点在书页时的规矩先关它们。
  if (document.querySelector('.selection-translation:not(.pinned)')) return
  event.preventDefault(); event.stopPropagation()
  // 按住 Esc 只算一下：自动重复的那几下到不了这里（ui/escape.ts），收起以后栏不会又被打开。
  void toggleOutline()
}
/** 把目录里的一项滚到面板正中（一下到位）。面板弹出时带着缩放，量出来的距离按比例还原成滚动像素。 */
function centerInPanel(panel: HTMLElement, item: HTMLElement) {
  const box = panel.getBoundingClientRect(), at = item.getBoundingClientRect(), ratio = box.height / panel.offsetHeight || 1
  panel.scrollTop += (at.top + at.height / 2 - box.top - box.height / 2) / ratio
}
// 横向滚动条也能用键盘：方向键挪一点，Home / End 到两头。
function hscrollKey(event: KeyboardEvent) {
  const element = container.value
  if (!element) return
  const step = event.key === 'ArrowLeft' ? -60 : event.key === 'ArrowRight' ? 60 : event.key === 'PageUp' ? -element.clientWidth * .8 : event.key === 'PageDown' ? element.clientWidth * .8 : 0
  if (step) element.scrollLeft += step
  else if (event.key === 'Home') element.scrollLeft = 0
  else if (event.key === 'End') element.scrollLeft = element.scrollWidth
  else return
  event.preventDefault(); event.stopPropagation()
}
function toggleCapture() {
  capture.value = !capture.value
  viewer?.capture(capture.value)
}
function cancelCapture() {
  if (!capture.value) return false
  capture.value = false; viewer?.capture(false)
  return true
}
const ink = usePdfInk({ container, viewer: () => viewer, documentId: () => props.documentId, page, capture, cancelCapture })
const hscroll = useHorizontalScroll(container)
function getCaptureElements(selection: { page: number; image?: string; imagePending?: Promise<string> }) {
  if (!active || !(selection?.image || selection?.imagePending)) return []
  const view = viewer?.views?.get(selection.page)
  if (!view || view.disposed) return []
  return [viewportHost.value, container.value, view.slot, view.canvas].filter((element): element is HTMLElement => !!element?.isConnected)
}
function getCaptureFrame(selection: { page: number; image?: string; imagePending?: Promise<string>; rect?: any }) {
  if (!active || !(selection?.image || selection?.imagePending) || selection.rect?.space !== 'pdf-points') return
  const rect = selection.rect
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return
  const view = viewer?.views?.get(selection.page)
  // 不要求 view.ready：重画期间旧位图还在原位，换算比例取自画布的实际尺寸，位置照样准确。
  if (!view || view.disposed || !view.viewport || !view.canvas?.isConnected || !container.value) return
  const canvas = view.canvas.getBoundingClientRect()
  const visible = container.value.getBoundingClientRect()
  if (!canvas.width || !canvas.height || !view.viewport.width || !view.viewport.height) return
  const [x1, y1] = view.viewport.convertToViewportPoint(rect.x, rect.y)
  const [x2, y2] = view.viewport.convertToViewportPoint(rect.x + rect.width, rect.y + rect.height)
  const scaleX = canvas.width / view.viewport.width, scaleY = canvas.height / view.viewport.height
  const left = Math.max(0, visible.left, canvas.left + Math.min(x1, x2) * scaleX)
  const top = Math.max(0, visible.top, canvas.top + Math.min(y1, y2) * scaleY)
  const right = Math.min(window.innerWidth, visible.right, canvas.left + Math.max(x1, x2) * scaleX)
  const bottom = Math.min(window.innerHeight, visible.bottom, canvas.top + Math.max(y1, y2) * scaleY)
  if (right <= left || bottom <= top) return
  return { left, top, width: right - left, height: bottom - top }
}
/* Freeze before Vue changes the panel layout, then commit one fitted frame. */
// 面板（侧栏、顶栏、阅读助手）弹簧伸缩或拖动助手宽度时，阅读区每一帧跟着变：适应宽度时整摞页面按实时宽度缩放，
// 阅读位置钉在视口顶端；动画结束后按最终宽度排版、重画一次。不再先冻住画面、结束时再跳过去。
let follow: { observer: ResizeObserver; origin: number; overflow: string; width?: number } | undefined
// ResizeObserver 在每一帧排版之后、绘制之前回调：缩放和面板宽度在同一帧生效，不会落后一帧来回抖。
function followLayout() {
  const stack = viewer?.stack as HTMLElement | undefined
  if (!follow || !stack || !viewer?.displayScale || !active) return
  const width = readingWidth()
  if (follow.width === width) return
  follow.width = width
  const ratio = fitMode ? viewer.getFitScale(width) / viewer.displayScale : 1
  if (Math.abs(ratio - 1) <= .0005) { stack.style.transform = ''; return }
  // 页面在整摞里居中，整摞又至少和阅读区一样宽：以当前页的左缘为原点缩放，再把它平移到最终排版时的位置
  // （比阅读区窄就居中，否则贴着左内边距），结束时提交真正的排版不会横向跳。
  const element = container.value!, slot = (viewer.active?.slot || stack.firstElementChild) as HTMLElement | null
  if (!slot) return
  const style = getComputedStyle(element)
  const left = parseFloat(style.paddingLeft) || 0, room = element.clientWidth - left - (parseFloat(style.paddingRight) || 0)
  // 加了 transform 的整摞会成为页面的 offsetParent，两种情况都换算成「页面在整摞里的位置」。
  const inStack = (page: HTMLElement) => page.offsetParent === stack ? page.offsetLeft : page.offsetLeft - stack.offsetLeft
  // 双页时以整行（两页加中缝）为准；落单的封面或末页按两栏宽算，和适应宽度的算法一致。
  const row: HTMLElement[] = viewer.rowSlots?.() || [slot]
  const first = row[0] || slot, last = row.at(-1) || slot
  let start = inStack(first), end = inStack(last) + last.offsetWidth
  if (viewer.spread?.enabled && row.length === 1) { if (first.style.gridColumn === '2') start -= first.offsetWidth + SPREAD_GAP; else end += first.offsetWidth + SPREAD_GAP }
  const shift = left + Math.max(0, (room - (end - start) * ratio) / 2) - (stack.offsetLeft + start - element.scrollLeft)
  stack.style.transformOrigin = `${start}px ${follow.origin}px`
  stack.style.transform = `translateX(${shift}px) scale(${ratio})`
}
function startFollow() {
  if (follow || !viewer?.stack || !container.value) return
  releaseViewport()
  const element = container.value
  follow = { observer: new ResizeObserver(followLayout), origin: Math.max(0, element.scrollTop - viewer.stack.offsetTop), overflow: element.style.overflowX }
  // 动画中旧宽度的页面比阅读区宽，不让横向滚动条闪一下。
  element.style.overflowX = 'hidden'
  follow.observer.observe(element)
  if (viewportHost.value) follow.observer.observe(viewportHost.value)
  followLayout()
}
function stopFollow() {
  if (!follow) return false
  follow.observer.disconnect()
  if (container.value) container.value.style.overflowX = follow.overflow
  follow = undefined
  const stack = viewer?.stack as HTMLElement | undefined
  if (stack) { stack.style.transform = ''; stack.style.transformOrigin = '' }
  return true
}
function holdPanelResize(held: boolean, fitOverflow = false) {
  if (!active) return
  if (held && !panelResizeHeld && !outlineResizeHeld) suppressPanelFit = false
  panelResizeHeld = held
  if ((fitOverflow || wantedScale !== null) && props.sidebarFitEnabled && !suppressPanelFit) pendingPanelFit = true
  clearTimeout(layoutTimer)
  if (held) { viewer?.cancelDeferredZoom?.(); startFollow(); return }
  const followed = stopFollow()
  if (followed && fitMode && !outlineResizeHeld && viewer?.pdf && !loading.value) {
    // 画面已经按最终宽度缩放到位：在同一帧里换成真正的排版（位置不变），再重画清晰的页面。
    const target = viewer.getFitScale(readingWidth())
    pendingPanelFit = false; suppressPanelFit = false
    lastAvailableWidth = readingWidth()
    releaseCommitWaiters()
    if (Math.abs(target - viewer.displayScale) > .000001) void renderZoom(target)
    else centerAcross()
    return
  }
  finishPanelLayout()
}
function holdOutlineResize(held: boolean, fitOverflow = false) {
  if (!active) return
  if (held && !panelResizeHeld && !outlineResizeHeld) suppressPanelFit = false
  outlineResizeHeld = held
  if ((fitOverflow || wantedScale !== null) && props.sidebarFitEnabled && !suppressPanelFit) pendingPanelFit = true
  clearTimeout(layoutTimer)
  if (held) { freezeViewport(); void nextTick(positionFrozenViewport); preparePanelLayout() }
  else { positionFrozenViewport(); if (outlineOpen.value && props.sidebarFitEnabled && !suppressPanelFit) pendingPanelFit = true; finishPanelLayout() }
}
function outlineResizeStart(element: Element, entering: boolean) {
  holdOutlineResize(true, entering)
  if (entering) restoreLeavingPanel(element)
  else floatLeavingPanel(element)
}
function outlineResizeEnd(element: Element) {
  restoreLeavingPanel(element)
  holdOutlineResize(false)
}
function selectedText() {
  if (!active) return
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !container.value?.contains(selection.anchorNode)) return
  const text = selection.toString().trim().slice(0, 16000)
  const selectedPage = Number((selection.anchorNode?.parentElement?.closest('.page-slot') as HTMLElement | null)?.dataset.page) || page.value
  if (text) emit('selection', { text, page: selectedPage })
}
async function load() {
  stopSearch(); searchedPages = 0; searchComplete = false; searchMatches.value = []; searchCurrent.value = -1; removeSearchHighlights()
  const current = ++epoch
  const restorePage = props.initialView?.page || props.initialPage
  loading.value = true; error.value = ''; indexedText.clear(); indexedCharacters = 0; outline.value = []; outlineResolved = false; centerPending = outlineOpen.value
  detected.value = undefined; outlineKnown.value = false; pinned.value = reading.value = undefined
  references = null; refState.value = refIdle; ++refRun; peeks.value = []; searchLeft = false
  refScan.value?.dispose(); refScan.value = undefined; ruleLinks = null; linkCount.value = 0
  let outlineDone = () => {}
  outlineReady = new Promise(resolve => { outlineDone = resolve })
  releaseViewport()
  releaseCommitWaiters()
  viewer?.reset()
  await task?.destroy()
  pdf = null
  try {
    task = pdfjs.getDocument({ data: props.data.slice(), password: documentPassword(props.documentId), cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/', wasmUrl: '/vendor/pdfjs/wasm/' })
    task.onPassword = (update: (password: string) => void) => {
      const value = window.prompt('这份 PDF 需要密码，请输入：')
      if (value === null) { task.destroy(); error.value = '已取消打开加密文档。'; loading.value = false }
      else { rememberPassword(props.documentId, value); update(value) }
    }
    const document = await task.promise
    if (epoch !== current) return
    pdf = document; total.value = pdf.numPages
    const cacheKey = props.documentId && referenceCacheKey(props.documentId)
    identityReady = cacheKey ? restoreReferences(current, cacheKey).catch(() => null) : Promise.resolve(null)
    await viewer.setDocument(pdf)
    if (epoch !== current) return
    fitMode = props.initialView ? props.initialView.scale === null : props.initialZoom === 'fit'; fitting.value = fitMode
    if (!fitMode && active) await renderZoom(props.initialView?.scale ?? clampPdfScale(props.initialZoom))
    await viewer.goToPage(Math.max(1, Math.min(restorePage, total.value)))
    if (epoch !== current) return
    if (fitMode && active) {
      const target = overflowScale()
      if (target !== null) await renderZoom(target)
    }
    if (epoch !== current) return
    if (props.initialView && container.value && active) {
      const number = viewer.currentPage
      container.value.scrollTop = viewer.stack.offsetTop + viewer.offsets[number - 1] + props.initialView.fraction * viewer.heights[number - 1]
      viewer.explicitPosition = { page: number, top: container.value.scrollTop }
    }
    if (active) lastAvailableWidth = readingWidth()
    loading.value = false
    if (pendingPanelFit) scheduleLayout()
    if (!active) cachedView = props.initialView || { page: restorePage, fraction: 0, scale: fitMode ? null : clampPdfScale(props.initialZoom), outlineOpen: outlineOpen.value }
    if (active) {
      emit('progress', { page: page.value, pageCount: total.value, progress: page.value / total.value })
      emit('ready', { pdf, page: page.value })
      if (container.value && props.documentId) restoreCards(container.value, props.documentId)
      if (searchQuery.value) void runSearch()
    }
    const entries = await pdf.getOutline()
    const flat: any[] = []
    // Many PDFs space out CJK titles ("经 典 力 学"); join them back for a clean table of contents.
    const tidy = (title: string) => String(title || '').replace(/\s+/g, ' ').trim().replace(/(?<=[\u3400-\u9fff\u3000-\u303f\uff00-\uffef])\s+(?=[\u3400-\u9fff\u3000-\u303f\uff00-\uffef])/g, '')
    function flatten(items: any[], depth = 0) { for (const item of items || []) { if (flat.length >= 1000 || depth > 20) break; flat.push({ title: tidy(item.title), dest: item.dest, depth }); flatten(item.items, depth + 1) } }
    flatten(entries); if (epoch === current) outline.value = flat
    // 本地存的识别结果（含认出来的目录）先读回来，目录栏再决定放不放「识别目录」。
    await identityReady
    if (epoch === current) outlineKnown.value = true
    // Resolve page numbers in the background so the outline can show them and follow the reading position.
    const pause = pacer()
    for (const [index, item] of outline.value.slice(0, 800).entries()) {
      if (epoch !== current) break
      try {
        const spot = await spotOf(item.dest)
        if (!spot || epoch !== current || outline.value[index] !== item) continue
        item.page = spot.page
        // 书签给了页内高度（XYZ、FitH 之类）：当前章节按位置比，和点它时的落点一致。
        if (spot.y !== undefined) { const at = await spotFraction(spot); if (epoch === current && outline.value[index] === item) item.at = at }
      } catch { /* An unresolved entry simply shows no page number. */ }
      await pause()
    }
    if (epoch === current) { outlineResolved = true; await nextTick(); centerOutline() }
    outlineDone()
  } catch (reason: any) {
    outlineDone()
    if (current !== epoch) return
    error.value = reason?.message || '无法读取 PDF。'
    loading.value = false; if (active) emit('error', error.value)
  }
}
onMounted(async () => {
  await nextTick()
  viewer = new ContinuousPdfViewer({
    container: container.value, pdfjs,
    onPageChange(number: number, zoom: number) { if (!active) return; page.value = pageInput.value = number; centerAcross(); scale.value = presenting.value ? viewer.pageScale(number) : zoom; container.value?.querySelectorAll('.pdf-search-highlights').forEach(node => { if (!viewer.views.has(Number((node.parentElement as HTMLElement)?.dataset.page))) node.remove() }); if (panelResizeHeld || outlineResizeHeld) preparePanelLayout(); if (!loading.value) emit('progress', { page: number, pageCount: total.value, progress: total.value ? number / total.value : 0 }) },
    async onPageReady(view: any) {
      if (!active) return
      highlightSearch(view)
      if (references) underlineSoon(view, references)
      if ((panelResizeHeld || outlineResizeHeld) && view.number === viewer.currentPage) preparePanelLayout()
      if (pendingPanelFit && view.number === viewer.currentPage) scheduleLayout()
      if (indexedText.has(view.number) || indexedCharacters >= 2000000) return
      const current = epoch
      const visible = activation
      // 搜索索引直接用文字层已经取到的文字，不再向 worker 再要一遍整页文字。
      let strings: string[] | undefined = view.layer?.textContentItemsStr
      if (!strings?.length) {
        try { strings = (await view.page.getTextContent()).items.map((item: any) => item.str || '') }
        catch (reason: any) { if (active && visible === activation && current === epoch && !view.disposed) emit('error', reason?.message || '无法读取页面文字。'); return }
      }
      if (current !== epoch || view.disposed) return
      const text = strings!.join(' ').slice(0, 2000000 - indexedCharacters)
      indexedText.set(view.number, text); indexedCharacters += text.length
      if (active && visible === activation) emit('text', collectedText())
    },
    onSelect(view: any, rect: any) {
      if (!active) return
      const [x1, y1] = view.viewport.convertToPdfPoint(rect.x, rect.y)
      const [x2, y2] = view.viewport.convertToPdfPoint(rect.x + rect.width, rect.y + rect.height)
      const area = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), space: 'pdf-points' }
      // 选区立刻发出去，提问卡片马上弹出；截图在后台编码，好了再补进同一个选区（imagePending 期间位置照常可算）。
      const current = epoch
      const selected: { text: string; page: number; image: string; rect: any; imagePending?: Promise<string>; captureFrame?: any } = { text: '', page: view.number, image: '', rect: area }
      selected.imagePending = cropImageAsync(view.canvas, rect, view.viewport.width, view.viewport.height).then(image => { selected.image = image; delete selected.imagePending; return image })
      selected.imagePending.catch((reason: any) => { if (active && current === epoch) emit('error', reason?.message || '无法截取选区。') })
      selected.captureFrame = getCaptureFrame(selected)
      emit('selection', selected)
      capture.value = false; viewer.capture(false)
    },
    onDestination: destination,
    onSelectionPending() {},
    onError(reason: any) { if (active) emit('error', reason?.message || String(reason)) },
  })
  pageStack.value = viewer.stack
  viewer.secondaryCapture(props.rightCapture)
  viewer.setSpread(props.pageLayout === 'spread', props.coverAlone)
  observer = new ResizeObserver(() => { if (active) { holdPresentSnap(); positionFrozenViewport(); scheduleLayout() } })
  container.value?.addEventListener('scrollend', () => { presentAim = 0 })
  container.value?.addEventListener('pointerover', linkOver)
  container.value?.addEventListener('pointerout', linkOut)
  container.value?.addEventListener('click', referenceClick)
  container.value?.addEventListener('scroll', scrolledAway, { passive: true })
  container.value?.addEventListener('scroll', trackReading, { passive: true })
  // 切到深色主题时给已经画好的页面补上彩色图片层（浅色主题里不做任何像素判断）。
  themeWatch = new MutationObserver(() => { if (active) viewer?.refreshPhotos?.() })
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  if (active) observer.observe(viewportHost.value!)
  else viewer.suspend()
  await load()
})
watch(() => props.data, () => { if (viewer) load() })
// ---- 页面视图：单页 / 双页（封面可单独一页）——偏好在全局保存，切换后适应宽度会按新排版重新铺满 ----
const pageMenu = ref(false)
const pageMenuHost = ref<HTMLElement>()
const pageMenuPanel = ref<HTMLElement>()
// 工具条会裁掉溢出的内容：弹层挂到 body 上，按按钮的位置摆在它正下方。
const pageMenuAt = ref({ left: 0, top: 0 })
function togglePageMenu() {
  const box = pageMenuHost.value?.getBoundingClientRect()
  if (box) pageMenuAt.value = { left: Math.max(146, Math.min(window.innerWidth - 146, box.left + box.width / 2)), top: box.bottom + 8 }
  pageMenu.value = !pageMenu.value
}
const pageMenuButton = ref<HTMLButtonElement>()
function shutPageMenu() { pageMenu.value = false; pageMenuButton.value?.focus({ preventScroll: true }) }
// 弹层开着时 Esc 在哪儿按都先收起它（焦点不必在弹层里），不连带取消框选、退出全屏。
function pageMenuKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault(); event.stopPropagation()
  shutPageMenu()
}
function setPageLayout(pageLayout: 'single' | 'spread', coverAlone = props.coverAlone) { emit('pageLayout', { pageLayout, coverAlone }) }
async function choosePageLayout(pageLayout: 'single' | 'spread') { if (presenting.value) await stopPresenting(); setPageLayout(pageLayout) }
function closePageMenu(event: PointerEvent) { const target = event.target as Node; if (!pageMenuHost.value?.contains(target) && !pageMenuPanel.value?.contains(target)) pageMenu.value = false }
watch(pageMenu, async open => {
  if (open) {
    document.addEventListener('pointerdown', closePageMenu, true); document.addEventListener('keydown', pageMenuKey, true)
    // 弹层是对话框：焦点进去，落在当前选中的那一项上。
    await nextTick()
    if (pageMenu.value) pageMenuPanel.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
  } else { document.removeEventListener('pointerdown', closePageMenu, true); document.removeEventListener('keydown', pageMenuKey, true) }
})
onBeforeUnmount(() => { clearTimeout(hoverTimer); clearTimeout(hideTimer); document.removeEventListener('pointerdown', closePageMenu, true); document.removeEventListener('keydown', pageMenuKey, true) })
// 切换时页面先按旧比例排成新版式，要等新比例画好才铺满：这段时间先把页面藏起来，排好后淡入，不让它飞到一边。
watch(() => props.rightCapture, value => viewer?.secondaryCapture(value))
watch(() => [props.pageLayout, props.coverAlone] as const, async ([layout, cover]) => {
  const stack: HTMLElement | undefined = viewer?.stack
  const hide = Boolean(stack && fitMode && active && !loading.value && viewer?.pdf)
  if (hide) stack!.classList.add('relayout')
  try {
    if (!viewer?.setSpread(layout === 'spread', cover) || !active || loading.value || !viewer.pdf) return
    if (fitMode) { lastAvailableWidth = readingWidth(); await renderZoom(viewer.getFitScale(readingWidth())) }
  } finally { if (hide) requestAnimationFrame(() => stack!.classList.remove('relayout')) }
})
watch(() => props.initialZoom, value => { if (active && !loading.value && viewer?.pdf) void zoom(value === 'fit' ? null : value) })
watch(() => props.fitRequest, requestPanelFit)
watch(() => props.sidebarFitEnabled, enabled => { if (!enabled) pendingPanelFit = false; else requestPanelFit() })
onBeforeUnmount(() => { if (container.value) releaseCards(container.value); stopFollow(); themeWatch?.disconnect(); stopSearch(); removeSearchHighlights(); active = false; ++activation; ++epoch; clearTimeout(layoutTimer); observer?.disconnect(); releaseViewport(); viewer?.reset(); releaseCommitWaiters(); for (const clear of transientMarkers) clear(); task?.destroy() })
function getViewState() {
  if (!active) return cachedView
  if (loading.value || !viewer?.pdf || !container.value) return undefined
  const number = viewer.currentPage
  return { page: number, fraction: presenting.value ? 0 : (container.value.scrollTop - viewer.stack.offsetTop - viewer.offsets[number - 1]) / viewer.heights[number - 1], scale: presenting.value ? (beforePresent && !beforePresent.fit ? beforePresent.scale : null) : fitMode ? null : viewer.displayScale, outlineOpen: outlineOpen.value, search: { query: searchQuery.value, current: Math.max(0, searchCurrent.value) } }
}

// ---- 书签：位置是页码 + 页内比例；在右侧细条上的位置是它在整本书滚动范围里的比例。
function getBookmarkPosition() {
  const view = getViewState()
  return view ? { page: view.page, fraction: Math.max(0, Math.min(1, view.fraction || 0)) } : undefined
}
function bookmarkRatio(position: { page?: number; fraction?: number }) {
  const index = Math.max(0, (position.page || 1) - 1), fraction = position.fraction || 0
  if (!active || !viewer?.pdf || !container.value || viewer.offsets?.[index] === undefined) return Math.min(1, (index + fraction) / Math.max(1, total.value || 1))
  const top = viewer.stack.offsetTop + viewer.offsets[index] + fraction * viewer.heights[index]
  return Math.max(0, Math.min(1, top / Math.max(1, container.value.scrollHeight)))
}
/** 书签在书页这一层里的位置：挂在滚动内容里（host），坐标相对它的左上角；left / edge 是书的右边和左边（双页时是这一行两页合起来的外沿）。书签跟书页一起滚，滚到工具栏下面就被挡住。 */
function bookmarkPlace(position: { page?: number; fraction?: number }) {
  const index = Math.max(0, (position.page || 1) - 1), view = container.value
  if (!active || !viewer?.pdf || !view || viewer.offsets?.[index] === undefined) return null
  const slot = view.querySelector<HTMLElement>(`.page-slot[data-page="${index + 1}"]`)
  if (!slot) return null
  const stack = viewer.stack as HTMLElement, row = bookmarkRow(index + 1, slot)
  // 书签的尺寸回调可能先到，先让页栈跟上这次宽度，再读缩放后的页边。
  if (follow) followLayout()
  const frame = view.getBoundingClientRect(), box = slot.getBoundingClientRect()
  const base = -frame.left - view.clientLeft + view.scrollLeft
  const origin = view.scrollTop - frame.top - view.clientTop
  return {
    host: view, scroller: view, shift: 0,
    top: origin + box.top + (position.fraction || 0) * box.height,
    left: row[row.length - 1]!.getBoundingClientRect().right + base,
    edge: row[0]!.getBoundingClientRect().left + base,
    width: Math.max(view.clientWidth, stack.offsetLeft + stack.offsetWidth + 30), height: origin + stack.getBoundingClientRect().bottom + 24,
  }
}
// 和这一页并排的那几页（单页时只有它自己），从左到右。
function bookmarkRow(number: number, own: HTMLElement): HTMLElement[] {
  const row = (viewer.rowSlots?.(number) || []).filter((item: HTMLElement | undefined) => item?.isConnected) as HTMLElement[]
  return row.length ? row : [own]
}
/** 反过来：书页这一层里的一个位置，对应哪一页的什么地方（拖动书签时用）。双页时看横向落在哪一页；贴边的归靠边的那一页。 */
function bookmarkAt(top: number, left?: number, dock?: 'right' | 'left' | 'free') {
  const view = container.value
  if (!active || !viewer?.pdf || !view || !viewer.offsets?.length) return undefined
  const y = top - viewer.stack.offsetTop
  let index = 0
  while (index < viewer.offsets.length - 1 && viewer.offsets[index + 1] <= y) index++
  const row = (viewer.rowSlots?.(index + 1) || []) as HTMLElement[]
  if (row.length > 1) {
    const base = -view.getBoundingClientRect().left - view.clientLeft + view.scrollLeft
    const gap = (slot: HTMLElement) => { const box = slot.getBoundingClientRect(), from = box.left + base, to = box.right + base; return left === undefined ? 0 : Math.max(0, from - left, left - to) }
    const chosen = dock === 'left' ? row[0]! : dock === 'right' ? row[row.length - 1]! : row.reduce((best, slot) => gap(slot) < gap(best) ? slot : best)
    const number = Number(chosen.dataset.page)
    if (number >= 1 && viewer.offsets[number - 1] !== undefined) index = number - 1
  }
  return { page: index + 1, fraction: Math.max(-0.5, Math.min(1.5, (y - viewer.offsets[index]) / Math.max(1, viewer.heights[index]))) }
}
function goToBookmark(position: { page?: number; fraction?: number }) {
  if (!active || !viewer?.pdf || !container.value) return
  const index = Math.max(0, Math.min((total.value || 1) - 1, (position.page || 1) - 1))
  if (viewer.offsets?.[index] === undefined) { void goToPage(index + 1); return }
  container.value.scrollTo({ top: viewer.stack.offsetTop + viewer.offsets[index] + (position.fraction || 0) * viewer.heights[index], behavior: 'smooth' })
}

function collectedText() { return [...indexedText.entries()].sort(([a], [b]) => a - b).map(([n, text]) => `第 ${n} 页\n${text}`).join('\n\n') }
// ---- 放映：一屏一页、整页放进屏幕，一次翻一页。还是这个阅读器，划选、框选、标记、搜索、阅读助手照常用。 ----
// 全屏、收起顶栏和侧栏由外面（App）跟着 present 事件做。
async function startPresenting() {
  if (presenting.value || !active || loading.value || !viewer?.pdf) return
  // 页码框里输了数、还没按回车就按 F5：先照回车那样用上它（不合法、超出页数的照回车时的办法），从那一页开始放映。
  // 跳页的前半截（滚过去、记下当前页）是同步做完的，不用等那一页画好。
  if (Number(pageInput.value) !== page.value) void typedPage()
  pageMenu.value = false
  // 悬停的预览收掉；钉住的只是藏起来（PagePeek 的 hidden），退出放映时原样回来。
  clearTimeout(hoverTimer); clearTimeout(hideTimer); hoverLink = null; inPeek = false; dropHoverPeek()
  const number = viewer.currentPage, stack: HTMLElement = viewer.stack
  beforePresent = { fit: fitMode, scale: viewer.displayScale }
  const view = container.value, index = number - 1
  presentReturn = view && viewer.offsets?.[index] !== undefined
    ? { page: number, fraction: (view.scrollTop - stack.offsetTop - viewer.offsets[index]) / Math.max(1, viewer.heights[index]), left: view.scrollLeft, pinned: pinned.value?.index, armed: false, moved: false }
    : undefined
  // 换排版的这一下先把页面藏起来，按新大小排好、画好再淡入，不让它从旧位置飞过去。
  stack.classList.add('relayout')
  presenting.value = true
  snapHeld.value = true
  presentListeners(true)
  emit('present', true)
  try {
    await nextTick()
    if (!presenting.value || !active) return
    viewer.setSpread(false)
    viewer.setPresent(true)
    // 适应宽度时横向滚在正中（centerAcross）；放映每页各自占满一屏，横向从最左排起，不带着刚才的横向位置。退出时回到进放映前的位置。
    if (container.value) container.value.scrollLeft = 0
    presentHeight = viewportHost.value?.clientHeight || 0
    fitMode = true; fitting.value = true; pendingPanelFit = false; wantedScale = null
    lastAvailableWidth = readingWidth()
    await renderZoom(viewer.getFitScale(lastAvailableWidth))
    if (presenting.value && active) await viewer.goToPage(number)
    if (presentReturn) presentReturn.armed = true
    // 窗口大小没再变时也要放开吸附：排一次版（refreshLayout），一屏高度对上了就放开。
    scheduleLayout()
  } finally { requestAnimationFrame(() => stack.classList.remove('relayout')) }
}
async function stopPresenting() {
  if (!presenting.value) return
  presentListeners(false)
  const before = beforePresent, stack: HTMLElement | undefined = viewer?.stack, back = presentReturn
  beforePresent = undefined; presentAim = 0; presentReturn = undefined
  presenting.value = false
  snapHeld.value = false
  emit('present', false)
  if (!viewer?.pdf || !stack) return
  const number = viewer.currentPage
  stack.classList.add('relayout')
  try {
    await nextTick()
    viewer.setPresent(false)
    viewer.setSpread(props.pageLayout === 'spread', props.coverAlone)
    fitMode = before?.fit ?? true; fitting.value = fitMode
    if (!active) return
    lastAvailableWidth = readingWidth()
    await renderZoom(fitMode || !before ? viewer.getFitScale(lastAvailableWidth) : clampPdfScale(before.scale))
    if (active && !presenting.value) await viewer.goToPage(number)
    // 一页没翻：回到进放映之前的确切位置；刚点过的目录条目照旧亮着（和点目录时一样，记下这个落点，读者滚开才放开）。
    const view = container.value, index = number - 1
    if (back && !back.moved && back.page === number && active && !presenting.value && view && viewer.offsets?.[index] !== undefined) {
      view.scrollTop = stack.offsetTop + viewer.offsets[index] + back.fraction * viewer.heights[index]
      view.scrollLeft = back.left
      viewer.explicitPosition = { page: number, top: view.scrollTop }
      if (back.pinned !== undefined && shownOutline.value[back.pinned]) pinned.value = { index: back.pinned, mark: viewer.explicitPosition }
    }
  } finally { requestAnimationFrame(() => stack.classList.remove('relayout')) }
}
watch(page, value => { if (presentReturn?.armed && value !== presentReturn.page) presentReturn.moved = true })
/** F5：开始或退出放映（由 App 发给当前那个阅读器）。 */
function togglePresenting() { return presenting.value ? stopPresenting() : startPresenting() }
// 放映时目录的位置换成页面缩略图栏（PresentRail），目录面板卸下：退出放映、面板重新挂上时回到原来滚到的地方；放映中才打开的，照打开目录的规矩定位到当前章节。
let outlineBefore = 0
watch(presenting, async on => {
  if (on) { outlineBefore = outlinePanel.value?.scrollTop || 0; return }
  await nextTick()
  if (outlinePanel.value && !centerPending) outlinePanel.value.scrollTop = outlineBefore
  centerOutline()
})
// 方向键、空格、Page Up / Down 翻一页，Home / End 到头尾。输入框里打字、按钮上按空格不算。
function presentKey(event: KeyboardEvent) {
  if (!presenting.value || !active || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return
  if (event.key === ' ' && target?.closest('button, a, [role="button"]')) return
  const step = ({ ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Home: -Infinity, End: Infinity } as Record<string, number>)[event.key]
  if (!step) return
  event.preventDefault()
  turnPage(step)
}
// 滑到那一页（不是跳过去）。滑的途中再按，从已经瞄准的那页接着数。
function turnPage(step: number) {
  const view = container.value
  if (!presenting.value || !view || !viewer?.offsets || !total.value) return
  const from = presentAim || viewer.currentPage
  const to = Math.max(1, Math.min(total.value, step === Infinity ? total.value : step === -Infinity ? 1 : from + step))
  presentAim = to
  view.scrollTo({ top: viewer.stack.offsetTop + viewer.offsets[to - 1], behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}
function presentListeners(on: boolean) {
  const method = on ? 'addEventListener' : 'removeEventListener'
  window[method]('keydown', presentKey as EventListener)
  window[method]('pointermove', presentPointer as EventListener)
  viewportHost.value?.[method]('wheel', presentWheel as EventListener, { passive: false } as AddEventListenerOptions)
  if (!on) toolsShown.value = false
}
function presentPointer(event: PointerEvent) {
  const root = readerRoot.value, bar = toolsBar.value
  if (!presenting.value || !root || !bar) return
  toolsShown.value = event.clientY <= root.getBoundingClientRect().top + (toolsShown.value ? bar.offsetHeight + 12 : 14)
}
// 滚轮一下翻一页。同一阵滚动（快速连拨、触控板的惯性）只算一下：停一停，或者滚满 0.6 秒，才接着翻。
let wheelSum = 0, wheelLast = 0, wheelTurned = 0, wheelLocked = false
function presentWheel(event: WheelEvent) {
  if (!presenting.value || !active || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  const now = performance.now(), gap = now - wheelLast
  wheelLast = now
  if (wheelLocked && (gap > 150 || now - wheelTurned > 600)) wheelLocked = false
  if (wheelLocked) return
  if (gap > 200) wheelSum = 0
  const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1
  wheelSum += (Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX) * unit
  if (Math.abs(wheelSum) < 50) return
  turnPage(Math.sign(wheelSum))
  wheelSum = 0; wheelLocked = true; wheelTurned = now
}
onBeforeUnmount(() => presentListeners(false))
onBeforeUnmount(() => refScan.value?.dispose())
function suspend() {
  if (!active) return
  // 放映中切走：全屏和收起的顶栏先还回去，阅读器自己的排版等切回来再恢复。
  if (presenting.value) { presentListeners(false); emit('present', false) }
  stopFollow()
  cachedView = getViewState()
  // 切走时目录整块收进缓存，滚动位置会丢：记下来，切回来原样放回。
  outlineScroll = outlinePanel.value?.scrollTop || 0
  stopSearch(); removeSearchHighlights()
  active = false; ++activation; ++renderRevision
  clearTimeout(layoutTimer); observer?.disconnect()
  for (const clear of transientMarkers) clear()
  capture.value = false
  awake.value = false; clearTimeout(hoverTimer); hoverLink = null; inPeek = false; dropHoverPeek()
  viewer?.suspend()
  panelResizeHeld = outlineResizeHeld = false
  pendingPanelFit = false; prepareScheduled = false; suppressPanelFit = false; wantedScale = null
  releaseViewport(); releaseCommitWaiters()
}
// 屏幕缩放比例变了（窗口拖到另一块屏幕、在系统里改了缩放）：页面是按原来的倍率画的，得按新的重画，不然是糊的。
// 媒体查询只在「不再等于当前这个值」时通知一次，所以每次变化后按新值重新挂一个。
let paintedDpr = window.devicePixelRatio || 1, dprQuery: MediaQueryList | undefined
function watchDpr() {
  dprQuery?.removeEventListener('change', dprChanged)
  dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
  dprQuery.addEventListener('change', dprChanged)
}
function dprChanged() { watchDpr(); repaintForDpr() }
function repaintForDpr() {
  const now = window.devicePixelRatio || 1
  if (!active || loading.value || now === paintedDpr) return
  paintedDpr = now
  viewer?.repaint?.()
}
onMounted(watchDpr)
onBeforeUnmount(() => dprQuery?.removeEventListener('change', dprChanged))
async function resume() {
  if (active) return
  active = true
  awake.value = true
  const visible = ++activation
  await nextTick()
  if (!active || visible !== activation || !viewer) return
  if (outlinePanel.value && !centerPending) outlinePanel.value.scrollTop = outlineScroll
  centerOutline()
  viewer.resume()
  observer?.observe(viewportHost.value!)
  if (loading.value) return
  repaintForDpr()
  if (error.value) { emit('error', error.value); return }
  if (!pdf) return
  if (presenting.value) { await stopPresenting(); if (!active || visible !== activation) return }
  if (cachedView && container.value && viewer.heights) {
    const number = Math.max(1, Math.min(total.value, cachedView.page))
    viewer.currentPage = number
    container.value.scrollTop = viewer.stack.offsetTop + viewer.offsets[number - 1] + cachedView.fraction * viewer.heights[number - 1]
    viewer.explicitPosition = { page: number, top: container.value.scrollTop }
  }
  // Rebind the parent's active-document API immediately without parsing the
  // file again. The existing current-page bitmap stays visible during refit.
  emit('ready', { pdf, page: viewer.currentPage })
  if (container.value && props.documentId) restoreCards(container.value, props.documentId)
  if (indexedText.size) emit('text', collectedText())
  if (cachedView?.scale != null && Math.abs(cachedView.scale - viewer.displayScale) > .000001) await renderZoom(cachedView.scale, true)
  // 缓存页已经就位，等它先画出来，再按新栏宽适配和预取邻页。
  await new Promise<void>(resolve => requestIdleCallback(() => resolve(), { timeout: 80 }))
  if (!active || visible !== activation) return
  pendingPanelFit = props.sidebarFitEnabled && (readingWidth() < lastAvailableWidth - .5 || wantedScale !== null)
  await refreshLayout()
  if (!active || visible !== activation) return
  viewer.updateWindow(viewer.currentPage)
  highlightRenderedSearch()
  if (searchQuery.value && !searchComplete) void runSearch()
}
onActivated(resume)
onDeactivated(suspend)
defineExpose({ togglePresenting, getOutline: () => shownOutline.value.map(item => ({ title: item.title, level: item.depth, page: item.page })), bookmarkPlace, bookmarkAt, goToPage, getPage: () => page.value, getPdf: () => pdf, isSuspended: () => !active, clearSelection: () => viewer?.clearOverlays(), getCaptureFrame, getCaptureElements, zoomIn, zoomOut, fitWidth, nextPage, previousPage, toggleOutline, toggleCapture, cancelCapture, dismissPeek, toggleInk: ink.toggle, exitInk: ink.exit, pickInk: ink.pick, focusSearch, clearSearch, getDisplayScale: () => scale.value, getViewState, getBookmarkPosition, bookmarkRatio, goToBookmark, holdPanelResize, suspend, resume, startPresenting, stopPresenting, getCacheStats: () => viewer?.getCacheStats() })
</script>

<template>
  <div ref="readerRoot" class="pdf-reader reader-engine" :class="{ presenting }">
    <div ref="toolsBar" class="reader-tools" :class="{ pinned: pageMenu, shown: toolsShown }">
      <button ref="outlineButton" class="quiet-button" :class="{ active: outlineOpen }" :aria-expanded="outlineOpen" @click="toggleOutline" data-tip="文档目录" :data-tip-key="shortcuts?.outline"><AppIcon name="list" :size="17" />目录</button>
      <div class="reader-page-control"><button @click="previousPage" :disabled="page <= 1" data-tip="上一页" aria-label="上一页" :data-tip-key="shortcuts?.previousPage">‹</button><input aria-label="页码" v-model.number="pageInput" type="number" min="1" :max="total" @change="typedPage" /><span>/ {{ total || '—' }}</span><button @click="nextPage" :disabled="page >= total" data-tip="下一页" aria-label="下一页" :data-tip-key="shortcuts?.nextPage">›</button></div>
      <div class="reader-zoom"><button data-tip="缩小" aria-label="缩小" :data-tip-key="shortcuts?.zoomOut" :disabled="atMinZoom || presenting" @click="zoomOut">−</button><ZoomChip :label="`${scale >= .01 ? Math.round(scale * 100) : Math.round(scale * 1000) / 10}%`" :percent="scale * 100" :min="25" :max="400" :step="zoomStep * 100" :pressed="fitting" tip="适应宽度" :tip-key="shortcuts?.fitWidth" @tap="fitWidth" @set="zoom($event / 100)" @step="emit('zoomStep', $event)" /><button data-tip="放大" aria-label="放大" :data-tip-key="shortcuts?.zoomIn" :disabled="atMaxZoom || presenting" @click="zoomIn">＋</button></div>
      <button class="quiet-button crop-toggle" :class="{ active: capture }" @click="toggleCapture" data-tip="框选公式或图表，发给阅读助手" :data-tip-key="shortcuts?.capture"><AppIcon name="crop" :size="17" />{{ capture ? '拖动框选' : '框选' }}</button>
      <InkButton :active="ink.state.enabled" @click="ink.toggle" />
      <button type="button" class="quiet-button present-toggle" :class="{ active: presenting }" :aria-pressed="presenting" :aria-label="presenting ? '退出放映' : '放映'" :data-tip="presenting ? '退出放映' : '一屏一页放映'" data-tip-key="F5" :disabled="loading" @click="presenting ? stopPresenting() : startPresenting()"><AppIcon name="present" :size="17" /></button>
      <div ref="pageMenuHost" class="page-view-host">
        <button ref="pageMenuButton" type="button" class="quiet-button" :class="{ active: pageMenu }" aria-haspopup="dialog" :aria-expanded="pageMenu" aria-label="页面视图" data-tip="页面视图" @click="togglePageMenu"><AppIcon :name="pageLayout === 'spread' ? 'book' : 'doc'" :size="17" /></button>
        <Teleport to="body"><Transition name="history-pop">
          <div v-if="pageMenu" ref="pageMenuPanel" class="page-view-menu" role="dialog" aria-label="页面视图" :style="{ left: `${pageMenuAt.left}px`, top: `${pageMenuAt.top}px` }">
            <p class="page-view-title">页面视图</p>
            <div class="page-view-options">
              <button type="button" :aria-pressed="!presenting && pageLayout !== 'spread'" @click="choosePageLayout('single')"><span class="page-view-icon"><AppIcon name="doc" :size="20" /></span>单页</button>
              <button type="button" :aria-pressed="!presenting && pageLayout === 'spread'" @click="choosePageLayout('spread')"><span class="page-view-icon"><AppIcon name="book" :size="20" /></span>双页</button>
            </div>
            <label class="page-view-cover" :class="{ off: pageLayout !== 'spread' || presenting }"><span>单独显示封面</span><input type="checkbox" role="switch" :checked="coverAlone" :disabled="pageLayout !== 'spread' || presenting" @change="setPageLayout('spread', ($event.target as HTMLInputElement).checked)" /><i aria-hidden="true" /></label>
          </div>
        </Transition></Teleport>
      </div>
      <button v-if="presenting" type="button" class="quiet-button" :class="{ active: assistantOpen }" :aria-expanded="assistantOpen" :data-tip="assistantOpen ? '关闭阅读助手' : '打开阅读助手'" :data-tip-key="shortcuts?.ai" @click="emit('assistant')"><AppIcon name="sparkle" :size="17" />阅读助手</button>
      <ReferenceButton :state="{ ...refState, count: linkCount }" :ai="aiScanState" :disabled="loading" @start="startReferences" @stop="stopReferences" @ai="refScan?.open()" @pause="refScan?.pause()" />
      <RefScanDialog v-if="refScan" :scan="refScan" />
      <ReaderSearch ref="searchControl" v-model="searchQuery" :busy="searchBusy" :current="searchCount" :total="searchMatches.length" :status="searchStatus" :shortcut="findShortcut" @next="nextSearch" @previous="previousSearch" @clear="clearSearch" />
    </div>
    <div class="reader-engine-body">
      <Transition name="pane" @before-enter="outlineResizeStart($event, true)" @before-leave="outlineResizeStart($event, false)" @after-enter="outlineResizeEnd" @after-leave="outlineResizeEnd" @enter-cancelled="outlineResizeEnd" @leave-cancelled="outlineResizeEnd">
        <PresentRail v-if="outlineOpen && presenting" :viewer="viewer" :page="page" @go="number => goToPage(number, undefined, true)" @keydown="outlineKeydown" />
        <aside v-else-if="outlineOpen" ref="outlinePanel" class="document-outline" @keydown="outlineKeydown"><p class="outline-heading">目录</p><button v-for="(item, index) in shownOutline" :key="index" :class="[`depth-${Math.min(item.depth, 3)}`, { current: index === currentOutline }]" :style="{ '--depth': item.depth }" :aria-current="index === currentOutline ? 'location' : undefined" @click="openOutlineEntry(item, index)"><span class="outline-title">{{ item.title }}</span><span v-if="item.page" class="outline-page">{{ item.page }}</span></button>
          <template v-if="!shownOutline.length">
            <p class="subtle">{{ outlineEmpty }}</p>
            <!-- 没有自带目录、还没认过：识别目录就是工具条上书内链接的「识别」，同一遍；识别中这里写进度（和那个菜单的第一行同一句话）。 -->
            <template v-if="outlineKnown">
              <p v-if="refState.phase === 'indexing'" class="subtle outline-progress">{{ refStatusText({ ...refState, count: linkCount }, aiScanState) }}</p>
              <button v-else-if="!detected" type="button" class="outline-detect" :disabled="loading || aiScanState?.status === 'scanning'" @click="startReferences"><AppIcon name="search" :size="15" />识别目录</button>
            </template>
          </template>
        </aside>
      </Transition>
      <div ref="viewportHost" class="pdf-viewport"><div ref="container" class="pdf-scroll" :class="{ presenting, 'snap-held': snapHeld }" tabindex="0" aria-label="PDF 阅读区域" @mouseup="selectedText" @keyup="selectedText"></div>
        <div v-show="hscroll.bar.visible && !presenting" class="pdf-hscroll" :class="{ dragging: hscroll.bar.dragging }" role="scrollbar" tabindex="0" aria-orientation="horizontal" aria-label="左右滚动页面" :aria-valuenow="Math.round(hscroll.bar.left / Math.max(1, 100 - hscroll.bar.width) * 100)" aria-valuemin="0" aria-valuemax="100" @pointerdown="hscroll.down" @pointermove="hscroll.move" @pointerup="hscroll.up" @pointercancel="hscroll.up" @keydown="hscrollKey"><span class="pdf-hscroll-thumb" :style="{ left: `${hscroll.bar.left}%`, width: `${hscroll.bar.width}%` }" /></div>
        <InkPalette v-if="ink.state.enabled" :mode="ink.state.mode" :colors="ink.state.colors" :last-tool="ink.state.lastTool" :can-undo="ink.state.canUndo" :page-has-ink="ink.state.pageHasInk" :selected="ink.state.selected" :status="ink.state.status" @mode="ink.setMode" @color="ink.setColor" @delete-selected="ink.deleteSelection" @undo="ink.undo" @clear="ink.clearPage" @close="ink.exit" />
      </div>
      <div v-if="loading" class="reader-overlay"><GeoLoader /><p>正在打开文档…</p></div>
      <div v-if="error" class="reader-overlay error-state"><AppIcon name="file" :size="34" /><p>{{ error }}</p><button @click="load">重试</button></div>
    </div>
    <template v-if="awake">
      <Teleport v-for="item in peeks" :key="item.id" :to="peekHost(item) || peekLayer">
        <PagePeek :pdf="pdf" :page="item.page" :fraction="item.fraction" :column="item.spot.column" :label="item.label" :left="item.left" :top="item.top" :width="item.width" :height="item.height" :pinned="item.pinned" :hidden="presenting" :scroll="peekScroll.get(item.id)" :dock="item.dock" :anchor="item.anchor" :layer="peekHost(item)" @scroll="top => peekScroll.set(item.id, top)" @go="peekGo(item)" @pin="peekPin(item)" @close="peekClose(item)" @enter="peekEnter" @leave="peekLeave(item)" @move="(left, top) => { item.left = left; item.top = top }" />
      </Teleport>
    </template>
  </div>
</template>

<style scoped>
.page-view-host { position: relative; display: flex; }
/* 适应宽度开着时，按钮像被按下去一样留着一层底。 */
.reader-zoom .zoom-fit[aria-pressed='true'] { background: var(--control-hover); }
.page-view-menu { position: fixed; z-index: 120; width: 260px; padding: 16px 16px 12px; border: 1px solid var(--line-soft); border-radius: var(--r-lg); background: var(--surface); color: var(--surface-ink); box-shadow: 0 18px 44px -18px rgb(0 0 0 / .32), 0 2px 6px rgb(0 0 0 / .06); transform: translateX(-50%); transform-origin: 50% 0; }
.page-view-title { margin: 0 0 12px; font-size: 13px; font-weight: 600; }
.page-view-options { display: flex; gap: 14px; }
.page-view-options button { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 0; border: 0; background: none; box-shadow: none; color: var(--surface-ink); font-size: 12.5px; }
.page-view-options button:hover:not(:disabled) { background: none; }
.page-view-icon { display: grid; place-items: center; width: 64px; height: 48px; border: 1px solid var(--line-soft); border-radius: var(--r-md); background: color-mix(in srgb, var(--surface-ink) 3%, var(--surface)); transition: border-color var(--dur-1) var(--ease-soft), background var(--dur-1) var(--ease-soft); }
.page-view-options button:hover .page-view-icon { background: color-mix(in srgb, var(--surface-ink) 7%, var(--surface)); }
.page-view-options button[aria-pressed='true'] .page-view-icon { border: 1.5px solid var(--surface-ink); background: color-mix(in srgb, var(--surface-ink) 8%, var(--surface)); }
.page-view-cover { position: relative; display: flex; align-items: center; justify-content: space-between; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line-soft); font-size: 13px; cursor: pointer; }
.page-view-cover.off { opacity: .45; cursor: default; }
.page-view-cover input { position: absolute; opacity: 0; pointer-events: none; }
.page-view-cover i { position: relative; width: 36px; height: 20px; border-radius: 999px; background: color-mix(in srgb, var(--surface-ink) 18%, transparent); transition: background var(--dur-1) var(--ease-soft); }
.page-view-cover i::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / .25); transition: transform var(--dur-2) var(--spring-snappy); }
.page-view-cover input:checked + i { background: var(--surface-ink); }
.page-view-cover input:checked + i::after { transform: translateX(16px); }
.page-view-cover input:focus-visible + i { outline: 2px solid var(--accent); outline-offset: 2px; }
/* 放映：工具条浮在页面上方、平时收起，鼠标靠近顶边就滑下来；页面一屏一页，翻页时停在整页上。 */
.pdf-reader.presenting { position: relative; }
/* 目录栏空着时的「识别目录」：和目录项一样的一行，前面一个放大镜（同书内链接菜单里的「识别」）；识别中换成一行进度。 */
.document-outline .outline-detect { justify-content: flex-start; align-items: center; color: var(--surface-ink); }
.document-outline .outline-detect svg { flex: none; color: var(--surface-muted); }
.document-outline .outline-progress { font-variant-numeric: tabular-nums; }
/* 书内链接按钮紧挨搜索框左边。 */
.reader-tools > .ref-button-host { margin-left: auto; }
.reader-tools > .ref-button-host + .reader-search { margin-left: 0; }
.pdf-reader.presenting > .reader-tools { position: absolute; top: 0; left: 0; right: 0; z-index: 30; box-shadow: 0 10px 30px -18px rgb(0 0 0 / .4); transform: translateY(calc(-100% - 12px)); transition: transform var(--dur-2) var(--ease-soft); }
.pdf-reader.presenting > .reader-tools.shown, .pdf-reader.presenting > .reader-tools:has(:focus-visible), .pdf-reader.presenting > .reader-tools.pinned { transform: none; }
.pdf-viewport > .pdf-scroll.presenting { padding: 0; scroll-snap-type: y mandatory; scrollbar-width: none; scrollbar-gutter: auto; }
.pdf-viewport > .pdf-scroll.presenting.snap-held { scroll-snap-type: none; }
:deep(.page-stack.present) { display: grid; width: 100%; grid-template-columns: 100%; grid-auto-rows: var(--present-row, 100%); align-items: center; justify-items: center; }
:deep(.page-stack.present > .page-slot) { margin: 0; scroll-snap-align: center; scroll-snap-stop: always; }
.pdf-viewport { position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
.pdf-viewport > .pdf-scroll { position: absolute; inset: 0; }
/* 页面放大后超出阅读区时，底部出现一条玻璃横向滚动条；系统的横向滚动条隐藏，避免出现两条。 */
.pdf-viewport > .pdf-scroll::-webkit-scrollbar:horizontal { height: 0; }
.pdf-hscroll { position: absolute; left: 14px; right: 64px; bottom: 3px; z-index: 6; height: 14px; cursor: default; touch-action: none; }
.pdf-hscroll-thumb { position: absolute; top: 50%; height: 6px; margin-top: -3px; min-width: 28px; border-radius: var(--r-full); background: color-mix(in srgb, var(--surface-ink) 34%, transparent); box-shadow: inset 0 0 0 .5px rgb(255 255 255 / .35), 0 1px 3px rgb(0 0 0 / .18); transition: height var(--dur-2) var(--spring-snappy), margin-top var(--dur-2) var(--spring-snappy), background var(--dur-1) var(--ease-soft); }
.pdf-hscroll:hover .pdf-hscroll-thumb, .pdf-hscroll.dragging .pdf-hscroll-thumb, .pdf-hscroll:focus-visible .pdf-hscroll-thumb { height: 9px; margin-top: -4.5px; background: color-mix(in srgb, var(--surface-ink) 52%, transparent); }
:deep(.pdf-search-highlights) { position: absolute; inset: 0; pointer-events: none; z-index: 2; overflow: hidden; }
:deep(.document-search-hit) { position: absolute; background: rgba(235, 181, 44, .32); mix-blend-mode: multiply; }
:deep(.document-search-current) { background: rgba(245, 138, 33, .5); outline: 1px solid rgba(155, 83, 15, .75); }
:global(:root[data-theme='dark'] .document-search-hit) { mix-blend-mode: normal; background: rgba(241, 194, 69, .32); }
:global(:root[data-theme='dark'] .document-search-current) { background: rgba(244, 150, 50, .5); outline-color: rgba(255, 210, 128, .8); }
</style>

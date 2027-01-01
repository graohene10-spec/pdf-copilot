<script setup lang="ts">
import { ref, shallowRef, computed, watch, provide, onMounted, onBeforeUnmount, nextTick, defineAsyncComponent, toRaw, triggerRef, type ComponentPublicInstance, type Directive } from 'vue'
import { library, isDesktop, importDroppedDocuments, renderGuard } from './sdk'
import { groups, members, groupFilter, currentGroup, loadGroups, TEMPORARY, folded, loadFolds, toggleFold, createGroup, renameGroup, removeGroup, assignGroup, snapshotGroups, restoreGroups } from './library/groups'
import { buildRows, replaceVisibleOrder } from './library/sections'
import GroupHeading from './components/GroupHeading.vue'
import { byRecent, SORTS, sortValue, type SortKey } from './library/sort'
import { size, progressPercent, stemOf, documentIcon, formatName, documentKind } from './library/document-display'
import type { Doc, Imported, ImportMode } from './sdk/types'
import { connectImports, importAndOpen, importNotice, openExternal, switchImport, type ImportBatch } from './library/imports'
import { browserPdf } from './sdk/browserPdf'
import { createBrowserPdfReader } from './library/browserPdf'
import ImportNotice from './components/ImportNotice.vue'
import { applyDocument, isTemporary, loadTemporary, setTemporary, temporaryDocuments, temporaryShelf, updateMetadata } from './library/temporary'
import { purgeTemporary, sweepTemporary } from './library/purge'
import { forgetLocal, forgetSetting, removeId } from './library/shared'
import AppIcon from './components/AppIcon.vue'
import WebAssistantPane from './components/WebAssistantPane.vue'
import { assistantOnOpen, assistantToPreload, isCurrentWebAction, offerWebSelection, rememberWebSite, routeAssistant, selectAssistant, writeWebClipboard, type Mode } from './ai/web-assistant'
import { createWebSession } from './ai/web-session'
import * as webApi from './sdk/web-assistant'
import ClockChip from './components/ClockChip.vue'
import AutoReadMenu from './components/AutoReadMenu.vue'
import { useAutoRead } from './reader/auto-read'
import FileTabs from './components/FileTabs.vue'
import GeoLoader from './components/GeoLoader.vue'
import CaptureQuickPrompt from './components/CaptureQuickPrompt.vue'
import { bookProgress, sessions, sessionsReady } from './ai/learning-map'
import { allConversations, organizeBacklog, chatPhase, chatState, sendChat, closeChat, closeAllChats, configureRequests, stopChat, notices, dismissNotice, selectConversation, keepImage, pendingImages, setPendingImages, type Notice } from './ai/workspace'
import { forgetPassword, forgetAllPasswords } from './document/passwords.mjs'
import { sourceId, isCopy, readerPaneStyle, MAX_PANES, MAX_AI_PANELS, type CaptureFrame, type DocumentSelection, type SelectionPayload, type OpenTab, type ReaderEntry, type AiPanel } from './document/workspace'
import { installFormulaCopy } from './reader/selection-text'
import { useSettings, matchShortcut, matchWheelShortcut, shortcutFromEvent, shortcutLabel, UI_FONTS, READING_FONTS, SKETCH_ANSWER_FONTS, fontChoices, isGlassStyle } from './settings'
import type { Jump, ReaderInstance, Start } from './reader/contract'
import { createReaderBindings } from './reader/bindings'
import { captureLabel } from './reader/format'
import { isCaptureButton, isReaderScroller, isToolbarDragTarget, readerBodyPaneId } from './reader/hit-test'
import { graphMarkdown, graphPointer } from './graph/document'
import type { Anchor } from './graph/types'
import { peekHostKey } from './reader/peek-host'
import { createReaderRegistry } from './reader/registry'
import { createReaderProgress } from './reader/progress'
import { usePanelMotion } from './reader/panel-motion'
import { installGlassContrast, materialColor } from './ui/glass-contrast'
import { useAssistantWidth } from './ui/use-assistant-width'
import { hold, holdFilePicker } from './ui/webview-occlusion'
import { listenExplainEvents, type ExplainMenuEvent } from './ui/explain-events'
import { watchGridReflow } from './ui/grid-reflow'
import BookmarkRail from './components/BookmarkRail.vue'
import ClaudeBurst from './components/ClaudeBurst.vue'
import { nudgeGlassMotion } from './ui/glass-motion'
import { bookmarks, loadBookmarks, addBookmark, removeBookmark, clearBookmarks, restoreBookmarks, renameBookmark, restyleBookmark, neighbour, type Bookmark, type BookmarkPosition, placeBookmark, anchorBookmarks, addReturnMark, keepReturnMark } from './library/bookmarks'
import { BOOKMARK_ARTS, artOf, addCustomArt, customArtList, loadCustomArts, removeCustomArt } from './library/bookmark-art'
import { useFullscreen } from './ui/fullscreen'
import { createEscapeOwner, escapeRoot, looseCard } from './ui/escape'
import { vLiquidSelection } from './ui/liquid-selection'
import { useReorder } from './ui/reorder'
import { useRubberBand } from './ui/rubber-band'
import { translator, translate, stopTranslation, type Translation } from './ai/translate'
import { loadTour } from './tour/lessons'
import { explainCards, closeCard, closeLooseCards, explainTarget, runExplain, rerunExplain, shownNotes, type Explain } from './ai/explain'
import { selectionImage } from './reader/selection-image'
import { forgetOcr } from './reader/ocr/cache'
import { currentHint, dismissHint, hintLearned, offerHint, offerSpaced } from './ui/hints'
import { webSlot } from './ui/webview-layout'
import { bottomHintPlace } from './ui/web-slot'
const hintButton = ref<HTMLButtonElement>()
// 说的是某一处的提醒（见 Hint.above）：出现那一刻量一下那一处，放在它正上方。
const hintPlace = computed(() => {
  const above = currentHint.value?.above
  if (!above) return webSlot.value && hintButton.value ? bottomHintPlace(webSlot.value, hintButton.value) : undefined
  const rect = above()?.getBoundingClientRect()
  return rect?.width ? { left: `${Math.round(rect.left + rect.width / 2)}px`, bottom: `${Math.round(window.innerHeight - rect.top + 12)}px` } : undefined
})
import ExplainCard from './components/ExplainCard.vue'
import SelectionTranslation from './components/SelectionTranslation.vue'
import { startAutoCheck, stopAutoCheck } from './ui/updater'
import { registerCustomFonts } from './ui/custom-fonts'
import { covers, loadCovers, setCover, imageCover, pageCover, type Cover } from './library/covers'
import { referenceCacheKey } from './reader/reference-cache'
import { starBurst } from './ui/constructivist'
import { backdropScene } from './background/visibility'
const PdfReader = defineAsyncComponent(() => import('./components/PdfReader.vue'))
const HtmlOriginal = defineAsyncComponent(() => import('./components/HtmlOriginal.vue'))
const MarkdownReader = defineAsyncComponent(() => import('./components/MarkdownReader.vue'))
const AiPane = defineAsyncComponent(() => import('./components/AiPane.vue'))
const GraphView = defineAsyncComponent(() => import('./components/GraphView.vue'))
const GraphDraft = defineAsyncComponent(() => import('./components/GraphDraft.vue'))
const SummaryDraft = defineAsyncComponent(() => import('./components/SummaryDraft.vue'))
const SettingsDialog = defineAsyncComponent(() => import('./components/SettingsDialog.vue'))
const ConversationManager = defineAsyncComponent(() => import('./components/ConversationManager.vue'))
const managerOpen = ref(false)
// 管理对话是不透明的一整页：它淡入完、背景图案完全看不见以后，图案才停画；一关掉马上接着画。
const sceneCovered = ref(false)
let sceneCoverTimer: ReturnType<typeof setTimeout> | undefined
watch(managerOpen, open => { clearTimeout(sceneCoverTimer); if (open) sceneCoverTimer = setTimeout(() => { sceneCovered.value = true }, 380); else sceneCovered.value = false })
const TourPlayer = defineAsyncComponent(() => import('./components/TourPlayer.vue'))
const SplitPicker = defineAsyncComponent(() => import('./components/SplitPicker.vue'))
const UpdateCard = defineAsyncComponent(() => import('./components/UpdateCard.vue'))
const ContextMenu = defineAsyncComponent(() => import('./components/ContextMenu.vue'))
const ManifoldDoodle = defineAsyncComponent(() => import('./components/ManifoldDoodle.vue'))
const ConstructivistBackground = defineAsyncComponent(() => import('./components/ConstructivistBackground.vue'))
const TranslatePane = defineAsyncComponent(() => import('./components/TranslatePane.vue'))
const LearningBoard = defineAsyncComponent(() => import('./components/LearningBoard.vue'))
const { preferences, effectiveAppearance, load: loadPreferences, save: savePreferences } = useSettings()

const documents = ref<Doc[]>([])
// 学习对话的名册是后来才有的：第一次用时把已有的对话读一遍补上，文档库和学习进度页才看得到以前的学习。
let backfilled = false
watch(documents, list => { if (backfilled || !list.length) return; backfilled = true; void sessionsReady.then(existed => { if (!existed) void allConversations(list.map(doc => doc.id)) }) })
const tabs = ref<OpenTab[]>([])
const active = ref<Doc | null>(null)
const currentTab = computed(() => tabs.value.find(tab => tab.doc.id === active.value?.id))
type HtmlMode = NonNullable<OpenTab['htmlMode']>
const skipHtmlQuestion = ref(false)
const htmlQuestion = computed(() => {
  const tab = currentTab.value
  return tab?.doc.kind === 'html' && !tab.htmlMode ? tab : undefined
})
const originalView = (id: string) => tabs.value.find(tab => tab.doc.id === id)?.htmlMode === 'original'
function chooseHtml(mode: HtmlMode, remember = false) {
  const tab = htmlQuestion.value
  if (!tab) return
  tab.htmlMode = mode
  skipHtmlQuestion.value = false
  if (remember) void savePreferences({ ...preferences.value, html: { mode, ask: false } }).catch(error => notify(reason(error)))
}
function changeHtmlView(id: string, mode: HtmlMode) {
  const tab = tabs.value.find(item => item.doc.id === id)
  if (!tab || tab.doc.kind !== 'html' || tab.htmlMode === mode) return
  if (mode === 'original') {
    const instance = readerInstances.get(id)
    tab.view = instance?.getViewState?.() || tab.view
    clearPaneSelection(id)
    instance?.suspend?.()
    void flushProgress()
  }
  tab.htmlMode = mode
}
const fileTabs = computed(() => tabs.value.map(tab => ({ id: tab.doc.id, name: isCopy(tab.doc.id) ? `${tab.doc.name}（${tab.doc.id.split('~')[1]}）` : tab.doc.name, kind: tab.doc.kind, temporary: isTemporary(tab.doc.id), phase: chatPhase(sourceId(tab.doc.id)) })))
/* 工作区布局
   - group：一组并排阅读的文档（至少两份，按显示顺序）。去文档库再回来，这一组仍在；
     点组内任一标签就整组显示，点组外标签单独显示那一份。
   - aiPanels：阅读助手窗口，可以开多个。doc 为空的跟随焦点文档，否则固定在某份文档上。
   - order：工作区里所有窗口（文档栏与助手）的左右顺序，用户拖动调整。 */
const group = ref<string[]>([])
const aiPanels = ref<AiPanel[]>([])
const order = ref<string[]>([])
function inGroup(id?: string | null) { return !!id && group.value.length > 1 && group.value.includes(id) }
const paneIds = computed(() => !active.value ? [] : inGroup(active.value.id) ? group.value : [active.value.id])
const splitView = computed(() => paneIds.value.length > 1)
function paneVisible(id: string) { return paneIds.value.includes(id) }
function hasPanelFit() {
  return paneIds.value.some(id => {
    const instance = readerInstances.get(id)
    return instance ? !!instance.holdPanelResize : tabDoc(id)?.kind === 'pdf'
  })
}
const visibleAi = computed(() => !active.value ? [] : aiPanels.value.filter(panel => !panel.doc || paneVisible(panel.doc)))
// 去文档库时阅读工作区只是藏起来：文档栏与阅读助手原样留着，回来时不必重新加载。
const lastActive = ref<Doc | null>(null)
watch(active, value => { if (value) lastActive.value = value })
watch(() => tabs.value.map(tab => tab.doc.id).join(), () => { if (lastActive.value && !tabs.value.some(tab => tab.doc.id === lastActive.value!.id)) lastActive.value = tabs.value.at(-1)?.doc || null })
const stageDoc = computed(() => active.value || lastActive.value)
const stagePaneIds = computed(() => !stageDoc.value ? [] : inGroup(stageDoc.value.id) ? group.value : [stageDoc.value.id])
const stageAi = computed(() => active.value ? visibleAi.value : aiPanels.value.filter(panel => !panel.doc || stagePaneIds.value.includes(panel.doc)))
const following = computed(() => aiPanels.value.find(panel => panel.doc === null))
const choice = ref<{ mode: Mode; defaultAssistant: Mode }>()
const assistantMode = computed(() => following.value && choice.value ? choice.value.mode : assistantOnOpen(preferences.value.assistant, choice.value))
const aiOpen = computed(() => !!active.value && routeAssistant(aiPanels.value, active.value.id, assistantMode.value).kind === 'reuse')
const web = createWebSession(webApi, () => {
  const { backgroundColor } = getComputedStyle(document.querySelector('.web-slot') ?? document.body)
  const { rgb: [r, g, b] } = materialColor(backgroundColor)
  return [Math.round(r), Math.round(g), Math.round(b)]
})
provide('warmWebAssistant', web.warm)
const webSite = computed(() => active.value && following.value && assistantMode.value !== 'builtin' ? assistantMode.value : null)
watch([webSite, () => preferences.value.assistant.customUrl], ([site, url]) => {
  if (site === 'custom' && !url) { chooseAssistant('builtin'); return }
  void web.select(site, url)
})
onBeforeUnmount(() => { void web.dispose() })
// 跟随标签的助手窗口：并排时在两栏之间点击不会让它来回切换；切到别的标签或组时才跟过去。
const followDoc = ref<string | null>(null)
watch(() => [stageDoc.value?.id, stagePaneIds.value.join()] as const, ([id]) => {
  if (!id) return
  if (followDoc.value && stagePaneIds.value.length > 1 && stagePaneIds.value.includes(followDoc.value)) return
  followDoc.value = id
}, { immediate: true })
function followedId(panel: AiPanel) { return panel.doc || (followDoc.value && tabDoc(followDoc.value) ? followDoc.value : stageDoc.value?.id) || '' }
// 同一本书多开的几份共用一套对话。
function aiDocument(panel: AiPanel) { const doc = documentById(followedId(panel)); return doc ? { id: sourceId(doc.id), title: doc.name, kind: doc.kind } : null }
/** The other documents on screen, offered in the assistant's header to switch which one it reads. */
function aiAlternatives(panel: AiPanel) { const id = followedId(panel); return panel.doc ? [] : stagePaneIds.value.filter(item => sourceId(item) !== sourceId(id)).map(item => tabDoc(item)).filter(Boolean).map(doc => ({ id: doc!.id, title: doc!.name })) }
function switchAiDocument(panel: AiPanel, id: string) { if (!panel.doc) followDoc.value = id }
const libraryIndex = computed(() => documents.value.map(doc => ({ id: doc.id, title: doc.name })))
const managerBooks = computed(() => documents.value.map(doc => ({ id: doc.id, title: doc.name, kind: doc.kind })))
function documentById(id: string) {
  return tabDoc(id) || temporaryDocuments.get(id) || documents.value.find(item => item.id === id)
}
function openDocumentById(id: string) { const doc = documentById(id); if (doc) void openDocument(doc) }
async function openConversationAt(target: { documentId: string; conversationId: string }) {
  const shown = stagePaneIds.value.find(id => sourceId(id) === target.documentId)
  const doc = documentById(shown || target.documentId)
  if (!doc) return
  if (!paneVisible(doc.id)) await openDocument(doc)
  const panel = openBuiltin(doc.id)
  if (!panel) return
  selectConversation(target.documentId, target.conversationId)
  if (panel.doc) panel.conversation = target.conversationId
  whenBound(panel, instance => instance.focusPrompt())
}
function aiContext(panel: AiPanel) {
  const id = followedId(panel)
  const tab = tabs.value.find(tab => tab.doc.id === id)
  return { page: documentById(id)?.page || 1, selection: id === active.value?.id ? selection.value : tab?.selection }
}
/** Display order of the visible windows; new ones join on the right. */
const panels = computed(() => {
  const keys = [...paneIds.value.map(id => `doc:${id}`), ...visibleAi.value.map(panel => panel.key)]
  const ordered = order.value.filter(key => keys.includes(key))
  for (const key of keys) if (!ordered.includes(key)) ordered.push(key)
  return ordered
})
const multiPanel = computed(() => panels.value.length > 1)
function panelOrder(key: string) { return Math.max(0, panels.value.indexOf(key)) }
const splitPicker = ref<{ left: number; top: number; right: number; bottom: number }>()
const enteringPane = ref<string>()
let enteringTimer: ReturnType<typeof setTimeout> | undefined
const splitCandidates = computed(() => {
  const shown = new Set(paneIds.value)
  const open = tabs.value.filter(tab => !shown.has(tab.doc.id)).map(tab => ({ id: tab.doc.id, name: tab.doc.name, kind: tab.doc.kind, open: true }))
  const library = [...documents.value].filter(doc => !shown.has(doc.id) && !tabs.value.some(tab => tab.doc.id === doc.id)).sort(byRecent).map(doc => ({ id: doc.id, name: doc.name, kind: doc.kind, open: false }))
  return [...open, ...library]
})
// Tabs of the group sit next to each other in display order, so the strip can frame them.
watch(group, value => {
  if (value.length < 2) return
  const members = value.map(id => tabs.value.find(tab => tab.doc.id === id)).filter(Boolean) as OpenTab[]
  const first = tabs.value.findIndex(tab => value.includes(tab.doc.id))
  const rest = tabs.value.filter(tab => !value.includes(tab.doc.id))
  const next = [...rest.slice(0, first), ...members, ...rest.slice(first)]
  if (next.some((tab, index) => tab !== tabs.value[index])) tabs.value = next
}, { flush: 'sync' })
/* 阅读位置胶囊：平时是一颗进度环，滚动、翻页时不再弹开；鼠标移上去（或并排阅读时）才展开页码 / 百分比。 */
function tabDoc(id: string) { return tabs.value.find(tab => tab.doc.id === id)?.doc }
function openCopy(id: string) {
  contextMenu.value = undefined
  const doc = tabDoc(id)
  if (!doc) return
  const source = sourceId(id)
  let number = 2
  while (tabDoc(`${source}~${number}`)) number++
  const copy = { ...doc, id: `${source}~${number}` }
  const index = tabs.value.findIndex(tab => tab.doc.id === id)
  const tab = tabs.value[index]!
  const view = readerInstances.get(id)?.getViewState?.() || tab.view
  tabs.value.splice(index + 1, 0, { doc: copy, view })
  // 两栏停在同一个字那一行：新的一栏按这个字落位；原来那一栏变窄、重新断行后也回到这个字（Markdown；PDF 两边本来就按页里的位置对齐）。
  const align = () => readerInstances.get(id)?.settleAt?.(view!)
  if (active.value?.id !== id) { void openDocument(doc).then(() => openBeside(copy.id, 'right')).then(align); return }
  void openBeside(copy.id, 'right').then(align)
}
const readerInstances = createReaderRegistry(() => active.value?.id, () => paneIds.value)
const { reader, readerCache, retainReaders, evictReader, visibleReaders, getReaderCacheStats } = readerInstances
const peekHost = ref<HTMLElement>()
provide(peekHostKey, peekHost)
function supportsShortcut(action: 'fitWidth' | 'togglePresenting') {
  return !!active.value && (reader.value ? !!reader.value[action] : active.value.kind === 'pdf')
}
function bindReader(id: string, value: Element | ComponentPublicInstance | null) {
  readerInstances.bind(id, value as ReaderInstance | null)
}
const pendingReads = new Map<string, Promise<Uint8Array>>()
const selectionAction = ref<{ left: number; top: number }>()
const selection = shallowRef<DocumentSelection>()
let webSequence = 0
const offering = shallowRef<DocumentSelection>()
function cancelWebOffer() { ++webSequence; offering.value = undefined }
watch([() => active.value?.id, () => !!active.value?.temporary, assistantMode, () => preferences.value.assistant.customUrl,
  web.clearing, web.navigation, () => toRaw(selection.value)], cancelWebOffer, { flush: 'sync' })
onBeforeUnmount(cancelWebOffer)
type CaptureQuick = SelectionPayload & { frame: CaptureFrame; pending: boolean; status: string; ownedRequest?: ReturnType<typeof chatState>['request'] }
const captureQuick = shallowRef<CaptureQuick>()
let captureQuickFrame = 0
let captureQuickMissing = 0
let stopCaptureWatch: (() => void) | undefined
const captureQuickBusy = computed(() => Boolean(captureQuick.value && (captureQuick.value.pending || chatState(sourceId(captureQuick.value.documentId)).request)))
const captureQuickStatus = computed(() => captureQuick.value?.status || (captureQuick.value && chatState(sourceId(captureQuick.value.documentId)).request ? '阅读助手正在回答这份文档的上一个问题，点「自己提问」查看。' : ''))
const settingsOpen = ref(false)
const tourOpen = ref(false), tourFull = ref(false)
const settingsTab = ref<'appearance' | 'reading' | 'shortcuts' | 'ai' | 'updates'>('appearance')
const panelMotion = usePanelMotion({ visibleReaders, hasPanelFit })
const { fitRequest, sideAnimating, panelResizeStart, panelResizeEnd, refitReaders } = panelMotion
const query = ref('')
const category = ref('all')
const display = ref<'grid' | 'list'>('grid')
const loading = ref(true)
const pendingImports = ref(0)
const importing = computed(() => pendingImports.value > 0)
const draggingFiles = ref(false)
const opening = ref(false)
const sidebarOpen = ref(true)
// 全屏时把顶栏和侧栏一起收成屏幕左上角的小标签，阅读区占满整屏；点标签或按 Ctrl+B 再一起展开。
const chromeCollapsed = ref(false)
function collapseChrome() { chromeCollapsed.value = true; sidebarOpen.value = false }
function expandChrome() { chromeCollapsed.value = false; sidebarOpen.value = true }
function toggleSidebar() { if (chromeCollapsed.value) expandChrome(); else sidebarOpen.value = !sidebarOpen.value }
// 文档详情：从文档库或标签的右键菜单打开，是一张居中的卡片，不占阅读区。
const detailsId = ref('')
const detailsDoc = computed(() => detailsId.value ? documentById(sourceId(detailsId.value)) : null)
const removeTarget = ref<Doc | null>(null)
/** 文档库里一次移除多份（框选后的批量操作）。 */
const removeBatch = ref<Doc[] | null>(null)
// 对话框打开时把焦点放进来，Tab 只在里面转；关上后焦点回到打开它之前的那个控件（从一个对话框换到另一个时，回到最早的那个）。
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
type Trapped = HTMLElement & { trapReturn?: HTMLElement | null; trapKey?: (event: KeyboardEvent) => void }
const vTrap: Directive<Trapped, string | undefined> = {
  mounted(el, binding) {
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const host = from?.closest<Trapped>('[data-trap]')
    el.trapReturn = host && host !== el ? host.trapReturn : from
    el.dataset.trap = ''
    el.trapKey = event => {
      if (event.key !== 'Tab') return
      const list = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!list.length) { event.preventDefault(); return }
      const first = list[0]!, last = list[list.length - 1]!, now = document.activeElement
      if (event.shiftKey ? now === first || now === el : now === last) { event.preventDefault(); (event.shiftKey ? last : first).focus() }
    }
    el.addEventListener('keydown', el.trapKey)
    void nextTick(() => { if (el.isConnected) (el.querySelector<HTMLElement>(binding.value || FOCUSABLE) || el).focus({ preventScroll: true }) })
  },
  beforeUnmount(el) {
    if (el.trapKey) el.removeEventListener('keydown', el.trapKey)
    const now = document.activeElement
    if ((!now || now === document.body || el.contains(now)) && el.trapReturn?.isConnected) el.trapReturn.focus({ preventScroll: true })
  },
}
const theme = ref('light')
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
const tagInput = ref('')
// 没加成的半截标签不带到下一份文档的详情里。
watch(detailsId, () => { tagInput.value = '' })
const toast = ref('')
const toastAction = shallowRef<{ label: string; run: () => void }>()
const search = ref<HTMLInputElement>()
let focusSearchPending = false
let findPendingDocument: string | undefined
let toastTimer: ReturnType<typeof setTimeout>
let queryTimer: ReturnType<typeof setTimeout>
let openEpoch = 0
let listEpoch = 0
const indexTimers = new Map<string, ReturnType<typeof setTimeout>>()

const starredCount = computed(() => documents.value.filter(doc => doc.starred).length)
// 文档库排列：默认按最近阅读；用户拖动过后按自己排好的位置固定，新加入的文档排在最前。
const LIBRARY_ORDER_KEY = 'library.order.v1'
const libraryOrder = ref<string[]>([])
const readSort = () => { try { const value = JSON.parse(localStorage.getItem('kaizhi.librarySort.v1') || '{}'); return { key: SORTS.some(item => item.key === value.key) ? value.key as SortKey : 'default', descending: value.descending !== false } } catch { return { key: 'default' as SortKey, descending: true } } }
const librarySort = ref(readSort())
watch(librarySort, value => { try { localStorage.setItem('kaizhi.librarySort.v1', JSON.stringify(value)) } catch { /* 无法保存时只在本次生效 */ } }, { deep: true })
// 排序菜单用应用自己的液态玻璃菜单，不用系统下拉框；当前那一项标出方向。
// 点按钮弹出来的菜单：再点同一个按钮是收起。菜单自己在按下的那一刻就关了（点在它外面），紧跟着的这一下点击
// 如果照常处理，就成了「关了又开」，看起来像点不掉。所以记下菜单是哪个按钮弹的；按下时它还开着，这一下点击就不再打开。
let menuAnchor: { anchor: Element; menu: unknown } | null = null, menuShutBy: Element | null = null
function menuPointerDown(event: PointerEvent) {
  const anchored = menuAnchor && contextMenu.value === menuAnchor.menu ? menuAnchor.anchor : null
  menuShutBy = anchored && event.target instanceof Node && anchored.contains(event.target) ? anchored : null
}
/** 这一下点击是不是只用来收起菜单的（是就别再打开）。 */
function closesMenu(event: MouseEvent) {
  const shut = menuShutBy === event.currentTarget
  menuShutBy = null
  return shut
}
function anchorMenu(event: MouseEvent) { menuAnchor = { anchor: event.currentTarget as Element, menu: contextMenu.value } }
function openSortMenu(event: MouseEvent) {
  if (closesMenu(event)) return
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const arrow = librarySort.value.descending ? '↓' : '↑'
  contextMenu.value = { x: box.left, y: box.bottom + 6, items: SORTS.map(item => ({ label: item.label, icon: item.key === librarySort.value.key ? 'check' : undefined, hint: item.key === librarySort.value.key && item.key !== 'default' ? arrow : undefined, action: () => chooseSort(item.key) })) }
  anchorMenu(event)
}
function chooseSort(key: SortKey) {
  // Picking the active key again flips the direction; names and kinds start A→Z, the rest newest / largest first.
  if (librarySort.value.key === key && key !== 'default') librarySort.value = { key, descending: !librarySort.value.descending }
  else librarySort.value = { key, descending: !['name', 'kind'].includes(key) }
}
function arranged(list: Doc[]) {
  const { key, descending } = librarySort.value
  if (key !== 'default') return list.sort((a, b) => (descending ? -1 : 1) * sortValue(a, b, key) || byRecent(a, b))
  if (!libraryOrder.value.length || category.value === 'recent') return list.sort(byRecent)
  const rank = new Map(libraryOrder.value.map((id, index) => [id, index]))
  return list.sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1) || byRecent(a, b))
}
const matchingDocuments = computed(() => {
  let list = [...documents.value]
  if (category.value === 'starred') list = list.filter(doc => doc.starred)
  if (category.value === 'recent') list = list.filter(doc => doc.lastOpenedAt)
  if (groupFilter.value) list = list.filter(doc => members.value[doc.id] === groupFilter.value)
  list = arranged(list)
  // 同一分组的书挨在一起（排在组里第一本的位置）；搜索结果、最近阅读的顺序是算出来的，不动。
  if (query.value || category.value === 'recent' || groupFilter.value) return list
  const first = new Map<string, number>()
  list.forEach((doc, index) => { const group = members.value[doc.id]; if (group && !first.has(group)) first.set(group, index) })
  return list.map((doc, index) => ({ doc, index, at: first.get(members.value[doc.id] || '') ?? index })).sort((a, b) => a.at - b.at || a.index - b.index).map(item => item.doc)
})
const groupNames = computed(() => new Map(groups.value.map(group => [group.id, group.name])))
const libraryRows = computed(() => buildRows(matchingDocuments.value, members.value, folded.value))
const visibleDocuments = computed(() => libraryRows.value.flatMap(row => row.type === 'document' ? [row.doc] : []))
const shelf = computed(() => temporaryShelf(category.value, query.value, groupFilter.value))
const changingTemporary = ref(new Set<string>())
async function changeTemporary(id: string, action: 'add' | 'delete') {
  changingTemporary.value.add(id)
  const batch = importNotice.value
  try {
    if (action === 'add') await setTemporary([id], false)
    else await purgeTemporary(id)
    batch?.targets.delete(id)
  } catch { notify(action === 'add' ? '保存失败' : '删除失败') }
  finally { changingTemporary.value.delete(id) }
}
function toggleHeading(id: string) {
  void toggleFold(id).catch(error => notify(reason(error)))
  if (folded.value.has(id)) void nextTick(() => collection.value?.querySelector<HTMLButtonElement>(`[data-fold-id="${CSS.escape(id)}"]`)?.focus())
}
// 搜索结果和「最近阅读」的顺序是算出来的，不能手排；其余时候都可以拖——正按名称、大小等排序时，一拖就改成自己排的顺序。
const canArrange = computed(() => !query.value && category.value !== 'recent' && visibleDocuments.value.length > 1)
function beginArrange() {
  if (librarySort.value.key === 'default') return
  libraryOrder.value = replaceVisibleOrder(arranged([...documents.value]), visibleDocuments.value.map(doc => doc.id))
  librarySort.value = { key: 'default', descending: true }
  notify('已改为手动排序，可在排序菜单里改回。')
}
const collection = ref<HTMLElement>()
let stopGridReflow: (() => void) | undefined
watch(collection, element => { stopGridReflow?.(); stopGridReflow = element ? watchGridReflow(element) : undefined })
const libraryView = ref<HTMLElement>()
// 文档库的框选：空白处按住左键拖框选中，Ctrl / Shift 点卡片增减；选中后底部浮出批量操作条。
const picked = ref(new Set<string>())
let pickAnchor: string | undefined
const band = useRubberBand({
  container: () => libraryView.value,
  items: () => [...(collection.value?.querySelectorAll<HTMLElement>('[data-reorder-id]') || [])].map(element => ({ id: element.dataset.reorderId!, element })),
  selected: picked,
  ignore: target => !!target.closest('.document-card, button, input, textarea, select, a, [role=menu], .batch-bar, .library-search'),
})
const pickedDocs = computed(() => visibleDocuments.value.filter(doc => picked.value.has(doc.id)))
function clearPicked() { if (picked.value.size) picked.value = new Set(); pickAnchor = undefined }
function cardClick(event: MouseEvent, doc: Doc) {
  // Ctrl / ⌘ 点击加减一份，Shift 点击选中一段；普通点击仍是打开。
  if (event.ctrlKey || event.metaKey) {
    const next = new Set(picked.value)
    if (next.has(doc.id)) next.delete(doc.id); else next.add(doc.id)
    picked.value = next; pickAnchor = doc.id
    return
  }
  if (event.shiftKey) {
    const ids = visibleDocuments.value.map(item => item.id)
    const from = Math.max(0, ids.indexOf(pickAnchor || doc.id)), to = ids.indexOf(doc.id)
    picked.value = new Set([...picked.value, ...ids.slice(Math.min(from, to), Math.max(from, to) + 1)])
    window.getSelection()?.removeAllRanges()
    return
  }
  if (picked.value.size) clearPicked()
  void openDocument(doc)
}
async function openPicked() {
  const docs = pickedDocs.value
  if (!docs.length) return
  // 第一份打开，其余作为标签页排在后面，切过去时才读取。
  for (const doc of docs.slice(1)) if (!tabs.value.some(tab => tab.doc.id === doc.id)) tabs.value.push({ doc })
  clearPicked()
  await openDocument(docs[0]!)
}
async function starPicked() {
  const docs = pickedDocs.value, value = docs.some(doc => !doc.starred)
  try { for (const doc of docs) if (doc.starred !== value) updateMetadata(await library.update(sourceId(doc.id), { starred: value })) }
  catch (error) { notify(reason(error)) }
}
const batchTag = ref<string | null>(null)
// 点到别处：写了字就照样加上，没写就收起——不把打好的标签悄悄丢掉。
function blurBatchTag() { if (document.hasFocus() && batchTag.value !== null) void tagPicked() }
async function tagPicked() {
  const value = (batchTag.value || '').trim().slice(0, 40)
  if (!value) { batchTag.value = null; return }
  try { for (const doc of pickedDocs.value) if (!doc.tags.includes(value)) updateMetadata(await library.update(sourceId(doc.id), { tags: [...doc.tags, value] })); notify(`已给 ${pickedDocs.value.length} 份文档加上标签「${value}」。`) }
  catch (error) { notify(reason(error)) }
  batchTag.value = null
}
function removePicked() { if (pickedDocs.value.length) removeBatch.value = [...pickedDocs.value] }
function pickAll() { picked.value = new Set(visibleDocuments.value.map(doc => doc.id)) }
function arrangeLibrary(visible: string[]) {
  beginArrange()
  libraryOrder.value = replaceVisibleOrder(arranged([...documents.value]), visible)
}
function saveLibraryOrder() { void library.setSetting(LIBRARY_ORDER_KEY, JSON.stringify(libraryOrder.value)).catch(error => notify(reason(error))) }
async function loadLibraryOrder() {
  try { const parsed = JSON.parse(await library.getSetting(LIBRARY_ORDER_KEY) || '[]'); if (Array.isArray(parsed)) libraryOrder.value = parsed.filter(id => typeof id === 'string') } catch { /* 没有保存过顺序 */ }
}
function resetLibraryOrder() { libraryOrder.value = []; void library.setSetting(LIBRARY_ORDER_KEY, '[]').catch(() => {}) }
const reorderLibrary = useReorder({
  container: () => collection.value,
  ids: () => visibleDocuments.value.map(doc => doc.id),
  apply: arrangeLibrary,
  commit: saveLibraryOrder,
  enabled: () => canArrange.value,
  // 长按卡片或列表里的一行，它就浮起来，可以直接拖到新位置。
  hold: 320,
  prepare: beginArrange,
})
watch(visibleDocuments, docs => {
  if (!picked.value.size && !pickAnchor) return
  const ids = new Set(docs.map(doc => doc.id))
  if (pickAnchor && !ids.has(pickAnchor)) pickAnchor = undefined
  if ([...picked.value].some(id => !ids.has(id))) picked.value = new Set([...picked.value].filter(id => ids.has(id)))
})
watch(active, value => { if (value) { clearPicked(); batchTag.value = null } })
const currentTitle = computed(() => currentGroup.value?.name || (category.value === 'starred' ? '我的收藏' : category.value === 'recent' ? '最近阅读' : category.value === 'learn' ? '学习进度' : '文档库'))
const totalPages = computed(() => documents.value.filter(doc => doc.kind === 'pdf' && doc.lastOpenedAt).reduce((sum, doc) => sum + (doc.pageCount || 0), 0))

/** 提示条；带 action 时右边多一个按钮（点了就做、提示收起）。 */
function notify(message: string, action?: { label: string; run: () => void }) { toast.value = message; toastAction.value = action; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.value = ''; toastAction.value = undefined }, action ? 7000 : 4800) }
const { fullscreen, fullscreenPending, toggleFullscreen, exitFullscreen } = useFullscreen(isDesktop, notify)
watch(fullscreen, value => { if (!value && chromeCollapsed.value) expandChrome() })
// 放映：PDF 阅读器进入一屏一页时，这里全屏、收起顶栏和侧栏；退出时还原成进去之前的样子。
// 放映中退出全屏（F11、系统），放映也跟着结束。
const presenting = ref(false)
const autoRead = useAutoRead(reader, () => active.value?.id, presenting,
  () => settingsOpen.value || managerOpen.value || !!captureQuick.value || !!htmlQuestion.value || !!splitPicker.value)
const { running: autoRunning, options: autoOptions, menu: autoMenu, mode: autoMode } = autoRead
function readingSettings(id: string) {
  focusPane(id)
  if (autoMenu.value) autoRead.closeMenu()
  else autoMenu.value = true
}
let presentRestore: { fullscreen: boolean; chrome: boolean; sidebar: boolean } | undefined
function onPresent(value: boolean) {
  if (value === presenting.value) return
  presenting.value = value
  if (value) {
    presentRestore = { fullscreen: !fullscreen.value, chrome: !chromeCollapsed.value, sidebar: sidebarOpen.value }
    if (!chromeCollapsed.value) collapseChrome()
    if (!fullscreen.value) void toggleFullscreen()
    return
  }
  const restore = presentRestore
  presentRestore = undefined
  if (!restore) return
  if (restore.fullscreen && fullscreen.value) void exitFullscreen()
  if (restore.chrome) { chromeCollapsed.value = false; sidebarOpen.value = restore.sidebar }
}
watch(fullscreen, value => { if (!value && presenting.value) void reader.value?.stopPresenting?.() })
function reason(error: any) { return error?.message || String(error) }
// ---- 撤销（Ctrl + Z）：删分组、删书签、移出文档库 ----
const undoSteps: { label: string; run: () => void | Promise<void> }[] = []
/** 做完一件可以反悔的事：提示里带上怎么撤销。 */
function undoable(label: string, run: () => void | Promise<void>) { undoSteps.push({ label, run }); if (undoSteps.length > 30) undoSteps.shift(); notify(`${label}　Ctrl + Z 撤销`) }
async function undoLast() {
  const step = undoSteps.pop()
  if (!step) return
  try { await step.run(); notify(`已撤销：${step.label}`) } catch (error) { notify(reason(error)) }
}
/** 删书签之前记下这几份文档的书签，撤销时整个放回去。 */
function dropMarks(pairs: [string, string][]) {
  if (!pairs.length) return
  const before = new Map<string, Bookmark[]>()
  for (const [id] of pairs) if (!before.has(id)) before.set(id, [...(bookmarks.get(id) || [])])
  for (const [id, markId] of pairs) removeBookmark(id, markId)
  bookmarkTick.value++
  undoable(pairs.length > 1 ? `已删除 ${pairs.length} 个书签` : '已删除书签', () => { for (const [id, list] of before) restoreBookmarks(id, list); bookmarkTick.value++ })
}
// 移出文档库：先从列表里拿掉，过一会儿才真的删记录——这段时间里 Ctrl + Z 能原样拿回来（阅读进度、标签、书签都在）。
const leaving = new Map<string, { timer: number; kind: Doc['kind'] }>()
const REMOVE_AFTER = 30000
function reallyRemove(id: string) {
  const entry = leaving.get(id)
  if (!entry) return
  clearTimeout(entry.timer)
  leaving.delete(id)
  if (entry.kind === 'pdf') {
    void library.setSetting(referenceCacheKey(id), '').catch(() => {})
    if (isDesktop) void forgetOcr(id)
  }
  void library.remove(id).catch(() => { /* 下次打开它还在，不算丢 */ })
}
window.addEventListener('pagehide', () => { for (const id of [...leaving.keys()]) reallyRemove(id) })
function date(value: number) {
  if (!value) return '尚未阅读'
  const timestamp = value < 100000000000 ? value * 1000 : value
  const day = new Date(timestamp)
  const now = new Date()
  if (day.toDateString() === now.toDateString()) return '今天'
  return `${day.getMonth() + 1} 月 ${day.getDate()} 日`
}
function updateLocal(doc: Doc) {
  const open = tabs.value.find(tab => tab.doc.id === doc.id)?.doc
  const pending = getPendingProgress(doc.id)
  // A completed database write may contain an older position than the reader.
  const current = { ...doc, ...(open ? { page: open.page, pageCount: open.pageCount, progress: open.progress, lastOpenedAt: Math.max(open.lastOpenedAt, doc.lastOpenedAt) } : {}), ...pending }
  const index = documents.value.findIndex(item => item.id === doc.id)
  if (index >= 0) {
    if (current.temporary) documents.value.splice(index, 1)
    else documents.value[index] = current
  }
  for (const tab of tabs.value) if (tab.doc.id === doc.id) tab.doc = current
    else if (isCopy(tab.doc.id) && sourceId(tab.doc.id) === doc.id) tab.doc = { ...current, id: tab.doc.id, page: tab.doc.page, pageCount: tab.doc.pageCount, progress: tab.doc.progress }
  if (active.value && sourceId(active.value.id) === doc.id) active.value = tabDoc(active.value.id) || active.value
  if (lastActive.value && sourceId(lastActive.value.id) === doc.id) lastActive.value = tabDoc(lastActive.value.id) || lastActive.value
  for (const entry of readerCache.value) if (sourceId(entry.id) === doc.id) entry.doc = tabDoc(entry.id)!
  return current
}
async function refresh() {
  const epoch = ++listEpoch
  try { const list = await library.list(query.value); if (epoch === listEpoch) documents.value = leaving.size ? list.filter((doc: Doc) => !leaving.has(doc.id)) : list }
  catch (error) { notify(`文档库加载失败：${reason(error)}`) }
  finally { loading.value = false }
}
function searchDocuments() { clearTimeout(queryTimer); queryTimer = setTimeout(refresh, 180) }
function chooseCategory(value: string) { category.value = value; groupFilter.value = ''; closeReader() }
// ---- 分组：侧栏里新建、改名、删除；书通过右键菜单或多选后的「分组」放进去 ----
function chooseGroup(id: string) { groupFilter.value = id; category.value = 'all'; closeReader() }
/** 正在输入名字的分组：'new' 是新建，其余是改名的那一个。 */
const groupEditing = ref('')
const groupName = ref('')
/** 新建分组后要放进去的书。 */
let groupPending: string[] = []
function editGroup(id: string, name = '', pending: string[] = []) { groupEditing.value = id; groupName.value = name; groupPending = pending; if (id === 'new' && !sidebarOpen.value) sidebarOpen.value = true; if (id !== 'new') hintLearned('group-rename') }
/** 把键盘焦点放回某个分组按钮上（回车 / Esc 结束输入后，输入框没了，焦点不该掉到页面最上面）。 */
function focusGroup(id: string) { void nextTick(() => sidebarEl.value?.querySelector<HTMLElement>(`[data-group-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })) }
async function commitGroup(keyboard = false) {
  const id = groupEditing.value, name = groupName.value.trim(), pending = groupPending
  if (!id) return
  groupEditing.value = ''; groupPending = []
  if (!name) { if (keyboard && id !== 'new') focusGroup(id); return }
  try {
    if (id === 'new') { const group = await createGroup(name); if (group && pending.length) { await assignGroup(pending, group.id); notify(`已将 ${pending.length} 份文档放入「${group.name}」。`) } if (group && keyboard) focusGroup(group.id) }
    else { await renameGroup(id, name); if (keyboard) focusGroup(id) }
  } catch (error) { notify(reason(error)) }
}
function cancelGroup() { const id = groupEditing.value; groupEditing.value = ''; groupPending = []; if (id && id !== 'new') focusGroup(id) }
// 点到别处：新建时没写名字就当没开过，改名时名字没变也不写库；写了新名字才保存。切到别的窗口不算点到别处，草稿留着。
function blurGroup() {
  const id = groupEditing.value, name = groupName.value.trim()
  if (!id || !document.hasFocus()) return
  if (!name || (id !== 'new' && name === groups.value.find(item => item.id === id)?.name)) { groupEditing.value = ''; groupPending = []; return }
  void commitGroup()
}
// 「+」开着输入框时再点一下是收起：按下时输入框先失焦收起，紧跟着的这一下点击就别再打开它。
let groupAddShut = false
function groupAddDown() { groupAddShut = groupEditing.value === 'new' }
function toggleNewGroup() { if (groupAddShut) { groupAddShut = false; return } editGroup('new') }
function groupCount(id: string) { return documents.value.filter(doc => members.value[doc.id] === id).length }
function moveToGroup(ids: string[], group: string) { void assignGroup(ids, group).then(() => { const name = groups.value.find(item => item.id === group)?.name; notify(name ? `已将 ${ids.length} 份文档放入「${name}」。` : `已把 ${ids.length} 份文档移出分组。`) }).catch(error => notify(reason(error))) }
function groupMenuItems(ids: string[]) {
  const single = ids.length === 1 ? members.value[ids[0]] : undefined, items: any[] = []
  groups.value.forEach((group, index) => items.push({ label: `放入「${group.name}」`, icon: 'folder', hint: single === group.id ? '当前' : undefined, disabled: single === group.id, separator: index === 0, action: () => moveToGroup(ids, group.id) }))
  items.push({ label: '新建分组…', icon: 'plus', separator: !groups.value.length, action: () => editGroup('new', '', ids) })
  if (ids.some(id => members.value[id])) items.push({ label: '移出分组', icon: 'close', action: () => moveToGroup(ids, '') })
  return items
}
function groupPickedMenu(event: MouseEvent) { if (closesMenu(event)) return; const box = (event.currentTarget as HTMLElement).getBoundingClientRect(); contextMenu.value = { x: box.left, y: box.top - 8, items: groupMenuItems(pickedDocs.value.map(doc => doc.id)).map((item, index) => ({ ...item, separator: index ? item.separator : false })) }; anchorMenu(event) }
// ---- 机翻：左侧的翻译栏 ----------------------------------------------------
const translatePane = ref<{ focus: () => void }>()
// 翻译栏宽度可拖：记在本机；开合或拖完后让 PDF 重新适应宽度，书紧贴着翻译栏铺满，不留空白。
const TRANSLATE_WIDTH_KEY = 'kaizhi.translate.width'
const translateWidth = ref((() => { try { const value = Number(localStorage.getItem(TRANSLATE_WIDTH_KEY)); return value >= 280 && value <= 720 ? value : 340 } catch { return 340 } })())
let translateDrag: { x: number; width: number } | undefined
// 翻译栏可以放在阅读区的左边或右边：按住它的标题栏拖过窗口中线再松手就换边，位置记在本机。
const TRANSLATE_SIDE_KEY = 'kaizhi.translate.side'
const translateSide = ref<'left' | 'right'>((() => { try { return localStorage.getItem(TRANSLATE_SIDE_KEY) === 'right' ? 'right' : 'left' } catch { return 'left' } })())
const translateMove = ref<{ x: number; dx: number; target: 'left' | 'right' }>()
function startTranslateMove(event: PointerEvent) {
  const header = event.currentTarget as HTMLElement
  if (event.isTrusted) header.setPointerCapture(event.pointerId)
  translateMove.value = { x: event.clientX, dx: 0, target: translateSide.value }
  const move = (next: PointerEvent) => { const current = translateMove.value; if (current) translateMove.value = { ...current, dx: next.clientX - current.x, target: next.clientX > window.innerWidth / 2 ? 'right' : 'left' } }
  const end = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end)
    header.removeEventListener('lostpointercapture', end)
    const current = translateMove.value
    translateMove.value = undefined
    if (!current || Math.abs(current.dx) < 8 || current.target === translateSide.value) return
    translateSide.value = current.target
    try { localStorage.setItem(TRANSLATE_SIDE_KEY, current.target) } catch { /* 只在这次有效 */ }
    void nextTick(refitReaders)
  }
  header.addEventListener('lostpointercapture', end)
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end)
}
function startTranslateDrag(event: PointerEvent) {
  if (translateDrag) return
  translateDrag = { x: event.clientX, width: translateWidth.value }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  document.documentElement.classList.add('resizing-panels')
}
function moveTranslateDrag(event: PointerEvent) { if (translateDrag) translateWidth.value = Math.round(Math.min(720, Math.max(280, translateDrag.width + (event.clientX - translateDrag.x) * (translateSide.value === 'right' ? -1 : 1)))) }
function endTranslateDrag() {
  if (!translateDrag) return
  translateDrag = undefined; document.documentElement.classList.remove('resizing-panels')
  try { localStorage.setItem(TRANSLATE_WIDTH_KEY, String(translateWidth.value)) } catch { /* 只在这次有效 */ }
  refitReaders()
}
function resetTranslateWidth() { translateWidth.value = 340; try { localStorage.removeItem(TRANSLATE_WIDTH_KEY) } catch { /* 忽略 */ } refitReaders() }
watch(() => translator.open, () => { endTranslateDrag(); panelMotion.scheduleTranslateFit() })
function toggleTranslate() { translator.open = !translator.open; if (translator.open) void nextTick(() => translatePane.value?.focus()) }
/** 选中的文字（阅读区、Markdown、阅读助手的回答）：有就翻译它，没有就开关翻译栏。 */
function translateSelection(text = window.getSelection()?.toString() || '') {
  if (text.trim()) { void translate(text, undefined, false, { image: selectionImage(text) }); return }
  toggleTranslate()
}
// 文档库可以收起，只留桌面上的底板（铅笔草稿风格下是慢慢自转的流形）。「文档库」再点一次就打开 / 收起。
const libraryShown = ref(true)
// openExternal 已创建批次，浏览器收件要等阅读器就绪且回执成功才显示。
const browserNotice = ref<{ key: number; ready: boolean }>()
const visibleNotice = computed(() => {
  const batch = importNotice.value
  if (batch && browserNotice.value?.key === batch.key && !browserNotice.value.ready) return
  return batch
})
const browserTabs = new Set<string>()
const externalPdf = createBrowserPdfReader(browserPdf, {
  open: openExternal,
  activeId: () => active.value?.id,
  opened(doc) {
    const batch = importNotice.value
    if (batch && browserNotice.value?.key === batch.key && batch.targets.has(doc.id) && tabDoc(doc.id) && isTemporary(doc.id)) {
      browserNotice.value.ready = true
    }
  },
  discard(id, previous) { closeTab(id, previous ?? null) },
})
watch(() => active.value?.id, (_, previous) => {
  if (previous) externalPdf.settle(previous, false)
}, { flush: 'sync' })
onBeforeUnmount(externalPdf.stop)
function toggleLibrary() {
  if (active.value) { closeReader(); return }
  libraryShown.value = !libraryShown.value
  if (!libraryShown.value) { clearPicked(); batchTag.value = null }
}
function switchBatch(batch: ImportBatch) {
  const browser = browserNotice.value?.key === batch.key
  void switchImport(batch).catch(() => { if (!browser) notify('保存失败') })
}
async function addDocuments(load: (mode: ImportMode) => Promise<Imported[]>) {
  libraryShown.value = true
  pendingImports.value++
  try {
    await importAndOpen(async () => {
      const mode = preferences.value.importMode
      return { docs: await load(mode), mode }
    })
  } catch { notify('导入失败') }
  finally { pendingImports.value-- }
}
async function openImported(imported: Imported[], external: boolean) {
  let incomingPdf = false
  if (external && imported[0].kind === 'pdf') {
    if (importNotice.value) browserNotice.value = { key: importNotice.value.key, ready: false }
    incomingPdf = externalPdf.attach(imported[0].id)
    if (incomingPdf) browserTabs.add(imported[0].id)
    else browserNotice.value = undefined
  }
  const changed = new Set<string>()
  for (const { previous, ...doc } of imported) {
    const pendingRemoval = leaving.get(doc.id)
    if (pendingRemoval) {
      clearTimeout(pendingRemoval.timer)
      leaving.delete(doc.id)
    }
    const tab = tabs.value.find(tab => tab.doc.id === doc.id)
    const old = readerCache.value.find(entry => entry.id === doc.id)?.doc || tab?.doc
    if (old && (old.size !== doc.size || old.modifiedAt !== doc.modifiedAt)) {
      changed.add(doc.id)
      if (active.value?.id === doc.id) { pauseReader(); ++openEpoch; opening.value = true; selection.value = undefined; active.value = doc }
      evictReader(doc.id); pendingReads.delete(doc.id); forgetPassword(doc.id)
      clearTimeout(indexTimers.get(doc.id)); indexTimers.delete(doc.id)
      if (tab) tab.selection = undefined
    }
    if (!tab) tabs.value.push({ doc })
    applyDocument(doc)
  }
  const first = tabDoc(imported[0].id)!
  if (incomingPdf) {
    if (active.value?.id === first.id && !changed.has(first.id)) {
      if (readerCache.value.some(entry => entry.id === first.id && readyReaders.has(entry))) externalPdf.settle(first.id, true)
    } else void showDocument(first)
    return
  }
  query.value = ''
  void refresh()
  if (first.temporary && active.value?.id === first.id && !changed.has(first.id)) recordOpened(first)
  await openDocument(first, changed.has(first.id))
  if (external && !tabDoc(first.id)) throw new Error('打开失败')
}
function importDocuments() {
  if (importing.value) return
  return addDocuments(mode => {
    const release = hold()
    return library.importDocuments(mode).finally(release)
  })
}
function dropDocuments(files: string[] | File[]) { draggingFiles.value = false; return addDocuments(mode => importDroppedDocuments(files, mode)) }
const {
  markdownAnchorsReady, markdownStart, flushProgress, writeReadingUpdate,
  queueProgress, onWidthDrag, getPendingProgress, getProgressWrite, forgetDocument: forgetProgress,
} = createReaderProgress({
  library, getDocument: documentById, getReader: readerInstances.get, updateLocal: updateMetadata,
  reportError: (message, error) => notify(`${message}：${reason(error)}`),
})
function rememberReader() {
  const tab = currentTab.value
  if (tab) { tab.view = reader.value?.getViewState?.() || tab.view; tab.selection = selection.value }
  selectionAction.value = undefined
  window.getSelection()?.removeAllRanges()
}
function pauseReader() { dismissCaptureQuick(); reader.value?.suspend?.(); rememberReader(); reader.value = undefined; findPendingDocument = undefined; clearWheelZoom() }
// 焦点移到另一栏时，原阅读器仍在屏幕上，只交出键盘与 AI 的焦点，不挂起渲染。
function leaveFocus() { dismissCaptureQuick(); rememberReader(); reader.value = undefined; findPendingDocument = undefined; clearWheelZoom() }
function readDocument(id: string) {
  let promise = pendingReads.get(id)
  if (!promise) {
    promise = library.read(sourceId(id)); pendingReads.set(id, promise)
    const current = promise
    void promise.finally(() => { if (pendingReads.get(id) === current) pendingReads.delete(id) }).catch(() => {})
  }
  return promise
}
const readyReaders = new WeakSet<ReaderEntry>()
const htmlJumps = new WeakMap<ReaderEntry, Jump>()
const graphJumps = new WeakMap<ReaderEntry, { epoch: number; spot: Anchor }>()
function readerReady(entry: ReaderEntry) {
  readyReaders.add(entry)
  if (active.value?.id === entry.id && readerCache.value.includes(entry) && tabDoc(entry.id)) {
    opening.value = false
    externalPdf.settle(entry.id, true)
    const htmlTarget = htmlJumps.get(entry)
    if (htmlTarget && !originalView(entry.id)) {
      htmlJumps.delete(entry)
      void readerInstances.get(entry.id)?.jump?.(htmlTarget)
    }
    const pending = graphJumps.get(entry)
    if (pending?.epoch === openEpoch) {
      graphJumps.delete(entry)
      void readerInstances.get(entry.id)!.goToSpot!(pending.spot)
    }
  }
}
function cacheReader(doc: Doc, bytes: Uint8Array, view: Start | undefined) {
  let captureSequence: number
  const present = () => readerCache.value.includes(entry) && tabs.value.some(tab => tab.doc.id === entry.id)
  const focused = () => present() && active.value?.id === entry.id
  const shown = () => present() && paneVisible(entry.id)
  const bindings = createReaderBindings(doc, bytes, view, {
    get preferences() { return preferences.value },
    get fitRequest() { return fitRequest.value },
    get findShortcut() { return preferences.value.shortcuts.find ? shortcut('find') : '' },
    get shortcuts() { return tipKeys.value },
    get rightCapture() { return rightCaptureDocs.value.has(sourceId(entry.id)) },
    get assistantOpen() { return aiOpen.value },
    get externalPending() { return externalPdf.waiting(doc.id) },
  }, {
    onReady: () => readerReady(entry),
    onProgress: value => { if (shown()) { readingProgress(entry.id, value); if (doc.kind !== 'pdf') anchorOldBookmarks(entry.id) } },
    onCaptureStart: source => {
      if (!shown()) return
      if (source === 'right') focusPane(entry.id)
      cancelWebOffer()
      captureSequence = webSequence
      if (assistantMode.value !== 'builtin') window.getSelection()?.removeAllRanges()
    },
    onSelection: value => {
      if (focused() && (!value.captureSource || captureSequence === webSequence)) selectedContext(value)
    },
    onText: value => { if (shown()) indexText(entry.id, value, doc.kind) },
    onError: message => {
      if (present() && externalPdf.settle(entry.id, false)) return
      if (shown()) { if (focused()) opening.value = false; notify(message) }
    },
    onFontSizeChange: value => { if (focused()) setMarkdownFontSize(value) },
    // 阅读器要知道这一个「跳转前」真的留下了没有（这本书没在显示、书签已满就没留）：直接回它一声。
    keepReturn: position => { const done = shown() && !!addReturnMark(sourceId(entry.id), position); if (done) bookmarkTick.value++; return done },
    onPageLayout: setPageLayout, onZoomStep: setZoomStep, onPresent, onAssistant: toggleAssistant,
  })
  const graph = doc.kind === 'markdown' ? graphPointer(bytes) : undefined
  const entry: ReaderEntry = { id: doc.id, doc, size: bytes.byteLength, bindings, graph }
  return entry
}
// 旧版 WebView 可能没有视图过渡 API。
function bindViewTransition(): Document['startViewTransition'] | undefined {
  return document.startViewTransition?.bind(document)
}
/**
 * 从文档库打开文档用视图过渡：只在合成层对两张快照做淡入淡出，
 * 不必每一帧重算整片玻璃的背景模糊，也不受 PDF 首次解析占用主线程的影响。
 */
function switchView<T>(change: () => T): Promise<Awaited<T>> | T {
  const start = bindViewTransition()
  const root = document.documentElement
  if (!start || root.dataset.themeTransition || root.dataset.viewSwitch || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return change()
  root.dataset.viewSwitch = 'open'
  const release = hold()
  let result: T
  // 回调要等下一帧才执行；期间若已打开了别的文档，这次切换作废，免得把旧请求盖到新文档上。
  const epoch = openEpoch
  const transition = start(async () => { if (epoch === openEpoch) result = change(); await nextTick() })
  void transition.finished.catch(() => {}).finally(() => { delete root.dataset.viewSwitch; release() })
  return transition.updateCallbackDone.catch(() => {}).then(() => result) as Promise<Awaited<T>>
}
async function openDocument(doc: Doc, reload = false) {
  if (active.value?.id === doc.id && !reload) return
  if (!active.value && !reload && document.querySelector('.library-view:not(.view-leave-active)')) return switchView(() => showDocument(doc))
  // 同一组里已经在屏幕上的文档：只移交焦点。
  if (!reload && inGroup(active.value?.id) && inGroup(doc.id) && readerCache.value.some(entry => entry.id === doc.id)) { focusPane(doc.id); return }
  return showDocument(doc)
}
/** Suspend readers that are about to leave the screen while their DOM can still report a scroll position. */
function suspendLeaving(next: string[]) {
  for (const id of paneIds.value) {
    if (id === active.value?.id || next.includes(id)) continue
    const tab = tabs.value.find(tab => tab.doc.id === id), instance = readerInstances.get(id)
    instance?.suspend?.()
    if (tab) tab.view = instance?.getViewState?.() || tab.view
  }
}
function recordOpened(doc: Doc) {
  void writeReadingUpdate(isTemporary(doc.id) ? sourceId(doc.id) : doc.id, { lastOpenedAt: Date.now() }, '阅读记录更新失败')
}
async function showDocument(doc: Doc) {
  const previous = active.value?.id
  const nextVisible = inGroup(doc.id) ? group.value : [doc.id]
  suspendLeaving(nextVisible)
  // 上一份文档仍留在屏幕上（同组）时只交出焦点，否则先挂起，趁它还在页面上记下阅读位置。
  if (previous && previous !== doc.id && nextVisible.includes(previous)) leaveFocus()
  else pauseReader()
  const epoch = ++openEpoch
  void flushProgress()
  let tab = tabs.value.find(tab => tab.doc.id === doc.id)
  if (!tab) { tab = { doc }; tabs.value.push(tab) }
  if (doc.kind === 'html' && !tab.htmlMode && !preferences.value.html.ask) tab.htmlMode = preferences.value.html.mode
  active.value = tab.doc; selection.value = tab.selection
  opening.value = true
  try {
    const cached = readerCache.value.find(entry => entry.id === doc.id)
    if (cached) retainReaders(readerCache.value, doc.id)
    else {
      const [bytes] = await Promise.all([readDocument(doc.id), markdownAnchorsReady])
      if (epoch !== openEpoch || !tabs.value.includes(tab)) return
      retainReaders([...readerCache.value, cacheReader(tab.doc, bytes, tab.view || markdownStart(tab.doc))], doc.id)
    }
    await nextTick()
    if (epoch !== openEpoch) return
    const instance = readerInstances.get(doc.id)
    if (instance) {
      reader.value = instance
      // 并排时这一栏可能一直在屏幕上：没有挂起过就不会再发 ready。
      if (instance.isSuspended?.() === false) opening.value = false
      void instance.resume?.()
    }
    void loadGroupReaders(epoch)
    // Reading must not wait for a database write or an older position save.
    recordOpened(doc)
  } catch (error) {
    if (epoch === openEpoch && !externalPdf.settle(doc.id, false)) {
      notify(`无法打开文档：${reason(error)}`); closeTab(doc.id)
    }
  }
}
/** Bring the other visible documents of the group back on screen (after the library, a restart of the view…). */
async function loadGroupReaders(epoch: number) {
  for (const id of paneIds.value) {
    if (readerCache.value.some(entry => entry.id === id)) continue
    const tab = tabs.value.find(tab => tab.doc.id === id)
    if (!tab) continue
    try {
      const bytes = await readDocument(id)
      if (epoch !== openEpoch || !paneVisible(id) || readerCache.value.some(entry => entry.id === id) || !active.value) return
      retainReaders([...readerCache.value, cacheReader(tab.doc, bytes, tab.view || markdownStart(tab.doc))], active.value.id)
    } catch (error) { notify(`无法打开 ${tab.doc.name}：${reason(error)}`); removeFromGroup(id) }
  }
}
function closeReader() {
  libraryShown.value = true
  suspendLeaving([]); pauseReader(); ++openEpoch; void flushProgress(); splitPicker.value = undefined; active.value = null; opening.value = false; selection.value = undefined;
  // 没有打开的文件时才真正清空工作区；否则读者与助手留在原处，回来即用。
  if (!tabs.value.length) clearWorkspace()
  void refresh()
}
function clearWorkspace() { lastActive.value = null; readerCache.value = []; readerInstances.clear() }
function focusPane(id: string) {
  if (active.value?.id === id || !paneVisible(id)) return
  const tab = tabs.value.find(tab => tab.doc.id === id)
  if (!tab) return
  leaveFocus()
  active.value = tab.doc; selection.value = tab.selection
  const instance = readerInstances.get(id)
  if (instance) reader.value = instance
  opening.value = false
}
function pointerFocusPane(event: PointerEvent, id: string) {
  if (event.button === 0 || event.button === 1 || event.pointerType === 'touch') focusPane(id)
}
/** Put a document beside another one in the group (right of the anchor by default). */
async function openBeside(id: string, side: 'left' | 'right' = 'right', anchor?: string) {
  splitPicker.value = undefined; contextMenu.value = undefined
  const doc = documentById(id)
  if (!doc || !active.value) return
  if (inGroup(active.value.id) && inGroup(id)) { focusPane(id); return }
  const base = inGroup(active.value.id) ? [...group.value] : [active.value.id]
  if (base.includes(id)) return
  if (base.length >= MAX_PANES) { notify(`一组最多并排 ${MAX_PANES} 份文档。`); return }
  const pivot = anchor && base.includes(anchor) ? anchor : active.value.id
  const at = base.indexOf(pivot) + (side === 'right' ? 1 : 0)
  base.splice(at, 0, id)
  if (!tabs.value.some(tab => tab.doc.id === doc.id)) tabs.value.push({ doc })
  // The new window takes its place beside its anchor in the visible order too.
  const keys = panels.value.filter(key => key !== `doc:${id}`)
  const anchorIndex = keys.indexOf(`doc:${pivot}`)
  keys.splice(anchorIndex < 0 ? keys.length : anchorIndex + (side === 'right' ? 1 : 0), 0, `doc:${id}`)
  order.value = keys
  group.value = base
  enteringPane.value = id; clearTimeout(enteringTimer); enteringTimer = setTimeout(() => { enteringPane.value = undefined }, 600)
  // 新栏出现时其余阅读器的宽度变化，交给各自的 ResizeObserver 重新适应。
  await showDocument(tabDoc(id) || doc)
}
function removeFromGroup(id: string) {
  if (!inGroup(id)) return
  contextMenu.value = undefined
  const index = group.value.indexOf(id)
  const rest = group.value.filter(item => item !== id)
  const shown = paneVisible(id)
  if (shown && active.value?.id === id) focusPane(rest[Math.min(index, rest.length - 1)])
  if (shown) {
    // 在移出页面之前挂起，阅读器才能记下这一栏的滚动位置。
    const tab = tabs.value.find(tab => tab.doc.id === id), instance = readerInstances.get(id)
    if (tab) tab.view = instance?.getViewState?.() || tab.view
    instance?.suspend?.()
  }
  group.value = rest.length > 1 ? rest : []
}
const closePane = removeFromGroup
function ungroup() {
  contextMenu.value = undefined
  if (!active.value || !inGroup(active.value.id)) { group.value = []; return }
  suspendLeaving([active.value.id])
  group.value = []
}
function toggleSplitPicker(event?: Event) {
  if (splitPicker.value || !active.value) { splitPicker.value = undefined; return }
  const anchor = (event?.currentTarget as HTMLElement | undefined) || document.querySelector<HTMLElement>('[data-split-anchor]')
  const bounds = anchor?.getBoundingClientRect()
  splitPicker.value = bounds ? { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom } : { left: window.innerWidth - 340, top: 12, right: window.innerWidth - 12, bottom: 56 }
}
function selectTab(id: string) { const tab = tabs.value.find(tab => tab.doc.id === id); if (tab) void openDocument(tab.doc) }
function closeTab(id: string, restore?: string | null) {
  const index = tabs.value.findIndex(tab => tab.doc.id === id)
  if (index < 0) return
  contextMenu.value = undefined
  const selected = active.value?.id === id
  const paneIndex = inGroup(id) && paneVisible(id) ? group.value.indexOf(id) : -1
  const rest = paneIndex >= 0 ? group.value.filter(item => item !== id) : []
  if (inGroup(id)) group.value = group.value.length > 2 ? group.value.filter(item => item !== id) : []
  aiPanels.value = aiPanels.value.filter(panel => panel.doc !== id)
  if (selected) { pauseReader(); ++openEpoch; void flushProgress(); active.value = null; selection.value = undefined; opening.value = false }
  evictReader(id)
  // 另一份同书标签还开着时，对话与密码留给它。
  const source = sourceId(id)
  if (!tabs.value.some(tab => tab.doc.id !== id && sourceId(tab.doc.id) === source)) {
    const batch = importNotice.value
    if (batch?.targets.delete(source) && browserNotice.value?.key === batch.key) importNotice.value = undefined
    browserTabs.delete(source)
    closeChat(source)
    forgetPassword(source)
  }
  tabs.value.splice(index, 1)
  if (selected && restore !== undefined) {
    if (restore && tabDoc(restore)) selectTab(restore)
    else if (!tabs.value.length) clearWorkspace()
    return
  }
  // 关闭并排中的焦点文件时，焦点落到相邻的一栏，其余栏保持不动。
  if (selected && rest.length) selectTab(rest[Math.min(paneIndex, rest.length - 1)])
  else if (selected && tabs.value.length) selectTab(tabs.value[Math.min(index, tabs.value.length - 1)].doc.id)
  else if (selected) closeReader()
}
function closeOtherTabs(id: string) { for (const tab of [...tabs.value]) if (tab.doc.id !== id) closeTab(tab.doc.id) }
function moveTab(direction: number) {
  if (!tabs.value.length) return
  const index = tabs.value.findIndex(tab => tab.doc.id === active.value?.id)
  selectTab(tabs.value[(index + direction + tabs.value.length) % tabs.value.length].doc.id)
}
// ---- Bookmarks ----------------------------------------------------------------
// 每本书的书签列表（同一本书的副本共用）；右侧细条上的位置由阅读器按当前排版换算，翻页、缩放后重算。
const bookmarkTick = ref(0)
const editingBookmark = ref<string | null>(null)
// 翻译模式：在文档里选中文字后自动翻译，译文浮在鼠标旁（不打开翻译栏）。
const hoverTranslation = shallowRef<{ item: Translation; x: number; y: number }>()
let hoverSource = ''
function autoTranslate(event: MouseEvent) {
  if (!translator.auto || event.button !== 0) return
  const target = event.target as HTMLElement | null
  if (!target?.closest?.('.reader-pane') || target.closest('.selection-translation, input, textarea, button')) return
  const x = event.clientX, y = event.clientY
  // 等浏览器把这次拖选落定再读选区。
  setTimeout(() => {
    const text = window.getSelection()?.toString().trim() || ''
    if (!text || text.length > 3000) { hoverSource = ''; return }
    if (text === hoverSource && hoverTranslation.value) return
    hoverSource = text
    void translate(text, translator.target, false, { quiet: true, image: selectionImage(text), onItem: item => { closeLooseCards(); hoverTranslation.value = { item, x, y } } })
  }, 0)
}
function closeHoverTranslation() { hoverTranslation.value = undefined; hoverSource = '' }
// 快速解释：选中文字后按鼠标中键。按下时拦住浏览器的中键滚动，松开时解释。
// 在正文里选中了文字：提一句中键可以解释（一共只提两次，用过就不提了）。
// 在书里选中了文字：多半接下来要解释它。用 Codex 的话先把会话备好，中键按下去时不用再等建会话和握手。
function prepareExplanation() {
  void import('./ai/complete').then(module => module.prewarmExplain(Boolean(preferences.value.assistant.explainVisual)))
}
watch(() => active.value?.id, id => { if (id && isDesktop) prepareExplanation() })
function prewarmOnSelection(event: MouseEvent) {
  if (event.button !== 0 || !(event.target as HTMLElement | null)?.closest?.('.reader-pane') || (window.getSelection()?.toString().trim().length || 0) < 2) return
  prepareExplanation()
}
function hintOnSelection(event: MouseEvent) { if (event.button === 0 && (event.target as HTMLElement | null)?.closest?.('.reader-pane') && (window.getSelection()?.toString().trim().length || 0) >= 2) offerHint('explain', ['中键'], '快速解释选中的文字') }
function middleDown(event: MouseEvent) { if (event.button === 1 && (event.target as HTMLElement | null)?.closest?.('.reader-pane') && window.getSelection()?.toString().trim()) event.preventDefault() }
function middleClick(event: MouseEvent) {
  if (event.button !== 1) return
  if (window.getSelection()?.toString().trim()) hintLearned('explain')
  const target = explainTarget()
  if (!target) return
  event.preventDefault()
  // Shift + 中键：直接用图解讲。没用过的话，普通中键解释时提一句（一共两次）。
  const visual = event.shiftKey
  if (visual) hintLearned('visual-explain')
  else if (!preferences.value.assistant.explainVisual) setTimeout(() => offerHint('visual-explain', ['Shift', '中键'], '用图解释'), 1200)
  // 翻译卡片正开着：解释卡片出现在同一个位置，内容从译文换成解释。
  const shown = hoverTranslation.value
  if (shown) { runExplain(target, shown.x, shown.y, shown.item.result || undefined, visual); closeHoverTranslation() }
  else runExplain(target, event.clientX, event.clientY, undefined, visual)
}
const openAiSettings = () => openSettings('ai')
let stopExplainEvents: () => void
// 解释卡片 / Markdown 释义的右键菜单。
function explainMenu(event: ExplainMenuEvent) {
  const { kind, id, x, y } = event.detail
  const card = kind === 'card' ? explainCards.find(item => item.id === id) : undefined, note = kind === 'note' ? shownNotes.get(id) : undefined
  const item: Explain | undefined = card?.item || note?.item
  if (!item) return
  const picked = window.getSelection()?.toString().trim()
  const running = item.status === 'running'
  const again = (mode: 'deeper' | 'simpler' | 'example' | 'visual') => () => rerunExplain(item, mode)
  const items: MenuItem[] = [
    { label: picked ? '复制选中的文字' : '复制解释', icon: 'copy', disabled: !picked && !item.text, action: () => { void navigator.clipboard.writeText(picked || item.text).then(() => notify('已复制')) } },
    { label: '深入', icon: 'deeper', separator: true, disabled: running, action: again('deeper') },
    { label: '简化', icon: 'simpler', disabled: running, action: again('simpler') },
    { label: '举例', icon: 'example', disabled: running, action: again('example') },
    { label: '用图解释', icon: 'visual', hint: 'Shift + 中键', disabled: running, action: again('visual') },
  ]
  if (card) {
    items.push({ label: card.pinned ? '取消钉住' : '钉住', icon: 'pin', separator: true, action: () => { card.pinned = !card.pinned } })
    if (card.pinned && card.anchor) items.push({ label: card.follow === 'page' ? '改为固定在屏幕上' : '改为随页面滚动', icon: card.follow === 'page' ? 'fullscreen' : 'doc', action: () => { card.follow = card.follow === 'page' ? 'screen' : 'page'; hintLearned('explain-layer') } })
    items.push({ label: '关闭', icon: 'close', separator: !card.pinned, action: () => closeCard(card) })
  }
  if (note) items.push({ label: '删除这条释义', icon: 'trash', danger: true, separator: true, action: () => note.remove() })
  contextMenu.value = { x, y, items }
}
watch(() => translator.auto, value => { if (!value) closeHoverTranslation() })
// 右键拖动截图：按文档单独开启（给没有文字层的扫描版 PDF 用），记在本机。
const RIGHT_CAPTURE_KEY = 'kaizhi.rightCapture.v1'
const rightCaptureDocs = ref(new Set<string>((() => { try { const value = JSON.parse(localStorage.getItem(RIGHT_CAPTURE_KEY) || '[]'); return Array.isArray(value) ? value.filter(item => typeof item === 'string').slice(0, 500) : [] } catch { return [] } })()))
function toggleRightCapture(id: string) {
  const next = new Set(rightCaptureDocs.value)
  if (!next.delete(id)) next.add(id)
  rightCaptureDocs.value = next
  try { localStorage.setItem(RIGHT_CAPTURE_KEY, JSON.stringify([...next].filter(key => !isTemporary(key)))) } catch { /* 存不下也照常用到关闭为止 */ }
  if (next.has(id)) hintLearned('right-capture')
  notify(next.has(id) ? '已开启：在这份文档里按住右键拖动即可截图给阅读助手。' : '已关闭右键拖动截图。')
}
// 框选后是否先弹出快捷提问；关掉后截图直接进阅读助手。
async function setZoomStep(value: number) {
  try { await savePreferences({ ...preferences.value, pdf: { ...preferences.value.pdf, zoomStep: value } }) } catch { /* 存不上就保持原步长 */ }
}
async function toggleCaptureQuickAsk() {
  const on = !preferences.value.pdf.quickAskOnCapture
  try { await savePreferences({ ...preferences.value, pdf: { ...preferences.value.pdf, quickAskOnCapture: on, openAssistantOnCapture: on ? preferences.value.pdf.openAssistantOnCapture : true } }) }
  catch (error) { notify(reason(error)) }
}
/** 文档里右键菜单中与截图有关的两项。 */
function captureMenuItems(target: HTMLElement): MenuItem[] {
  const pane = target.closest<HTMLElement>('[data-pane-id]')?.dataset.paneId
  const id = sourceId(pane || active.value?.id)
  const items: MenuItem[] = []
  if (id) items.push({ label: rightCaptureDocs.value.has(id) ? '关闭右键拖动截图' : '开启右键拖动截图', icon: 'crop', separator: true, action: () => toggleRightCapture(id) })
  items.push({ label: preferences.value.pdf.quickAskOnCapture ? '关闭框选快捷提问' : '开启框选快捷提问', icon: 'sparkle', separator: !id, action: () => { void toggleCaptureQuickAsk() } })
  return items
}
watch(() => paneIds.value.join(), () => { for (const id of paneIds.value) void loadBookmarks(sourceId(id)).then(() => bookmarkTick.value++) }, { immediate: true })
function paneBookmarks(id: string) {
  void bookmarkTick.value
  const instance = readerInstances.get(id), doc = tabDoc(id)
  return (bookmarks.get(sourceId(id)) || []).map(mark => ({ id: mark.id, name: mark.name, art: artOf(mark), flip: mark.flip, x: mark.x, hollow: mark.kind === 'return', ratio: instance?.bookmarkRatio?.(mark.position) ?? 0, hint: mark.position.page ? `第 ${mark.position.page} 页` : `${Math.round(Math.min(1, mark.position.progress || 0) * 100)}% 处` }))
    .filter(() => !!doc)
}
/** 旧的 Markdown 书签只记了整篇的滚动比例，正文换宽度就漂到别处：阅读器排好版后按当时的位置补上原文行号。 */
function anchorOldBookmarks(id: string) {
  const list = bookmarks.get(sourceId(id)), instance = readerInstances.get(id)
  if (!instance?.bookmarkAnchor || !list?.some(mark => mark.position.progress !== undefined && !mark.position.line)) return
  const anchors = new Map<string, { line: number; part: number }>()
  for (const mark of list) if (!mark.position.line) { const at = instance.bookmarkAnchor(mark.position); if (at?.line) anchors.set(mark.id, at as { line: number; part: number }) }
  if (anchors.size) { anchorBookmarks(sourceId(id), anchors); bookmarkTick.value++ }
}
function addBookmarkHere(id = active.value?.id) {
  if (!id) return
  const instance = readerInstances.get(id), position: BookmarkPosition | undefined = instance?.getBookmarkPosition?.()
  if (!position) return
  if (!addBookmark(sourceId(id), position)) { notify('这份文档的书签已达上限，先删掉一些再加。'); return }
  bookmarkTick.value++
}
// 平滑滚动还没停下时再按 Ctrl + ↑ / ↓：以正在去的那个书签为当前位置，接着往下一个跳，不必等上一次滚完。
let bookmarkTarget: { id: string; position: BookmarkPosition; run: { readonly moving: boolean } } | undefined
function jumpBookmark(id: string, markId: string) {
  const mark = bookmarks.get(sourceId(id))?.find(item => item.id === markId)
  if (!mark) return
  if (active.value?.id !== id && paneVisible(id)) focusPane(id)
  if (originalView(id)) {
    const doc = tabDoc(id)
    if (doc) void openBookmark(doc, mark.position)
    return
  }
  const run = readerInstances.get(id)?.goToBookmark?.(mark.position)
  bookmarkTarget = run && { id, position: mark.position, run }
  if (mark.kind === 'return') { hintLearned('jump-back'); removeBookmark(sourceId(id), markId); bookmarkTick.value++ }
}
/** Alt + ←：回到最近一次远距离跳转之前的地方。 */
function jumpBack() {
  const id = active.value?.id, mark = id ? (bookmarks.get(sourceId(id)) || []).filter(item => item.kind === 'return').at(-1) : undefined
  if (id && mark) jumpBookmark(id, mark.id)
}
function stepBookmark(direction: 1 | -1) {
  const id = active.value?.id, instance = id ? readerInstances.get(id) : undefined
  if (!id || !instance?.getBookmarkPosition) return
  const here = instance.getBookmarkPosition()
  if (!here) return
  const list = (bookmarks.get(sourceId(id)) || []).map(mark => ({ id: mark.id, ratio: instance.bookmarkRatio(mark.position) }))
  const from = bookmarkTarget?.id === id && bookmarkTarget.run.moving ? bookmarkTarget.position : here
  const next = neighbour(list, instance.bookmarkRatio(from), direction)
  if (next) jumpBookmark(id, next.id)
}
function bookmarkMenu(id: string, markId: string, event: MouseEvent) {
  const source = sourceId(id), count = bookmarks.get(source)?.length || 0
  const x = event.clientX, y = event.clientY
  if (bookmarks.get(source)?.find(item => item.id === markId)?.kind === 'return') {
    contextMenu.value = { x, y, items: [
      { label: '留作书签', icon: 'bookmark', action: () => { keepReturnMark(source, markId); bookmarkTick.value++ } },
      { label: '删除', icon: 'trash', danger: true, separator: true, action: () => dropMarks([[source, markId]]) },
    ] }
    return
  }
  contextMenu.value = { x, y, items: [
    { label: '命名…', icon: 'edit', action: () => { editingBookmark.value = markId } },
    { label: '换画风…', icon: 'image', action: () => chooseBookmarkArt(source, markId, x, y) },
    { label: '删除书签', icon: 'trash', danger: true, separator: true, action: () => dropMarks([[source, markId]]) },
    ...(count > 1 ? [{ label: `删除全部 ${count} 个书签…`, icon: 'trash', danger: true, action: () => confirmClearBookmarks(source, count, x, y) }] : []),
  ] }
}
// 换画风：列出艺术史上的各个流派（按年代），当前那种打勾。
function chooseBookmarkArt(source: string, target: string | string[], x: number, y: number) {
  const ids = Array.isArray(target) ? target : [target], markId = ids[0]
  const mark = bookmarks.get(source)?.find(item => item.id === markId)
  if (!mark) return
  const current = ids.length > 1 ? '' : artOf(mark).id
  void nextTick(() => {
    const pick = (item: { id: string; name: string; era: string; svg: string }, separator = false) => ({ label: item.name, swatch: item.svg, separator, hint: item.id === current ? `${item.era} ✓` : item.era, action: () => { for (const id of ids) restyleBookmark(source, id, item.id); bookmarkTick.value++ } })
    const custom = customArtList()
    contextMenu.value = { x, y, items: [
      // 自己的图片排在最前；再选一张新的，或删掉正在用的这一张。
      ...custom.map(item => pick(item)),
      { label: '用自己的图片…', icon: 'image', action: () => pickBookmarkImage(source, ids) },
      ...(current.startsWith('custom:') ? [{ label: '删除这张自定义图片', icon: 'trash', danger: true, action: () => { removeCustomArt(current); bookmarkTick.value++ } }] : []),
      ...BOOKMARK_ARTS.map((item, index) => pick(item, index === 0)),
    ] }
  })
}
// 自定义书签：选一张图片，裁成书签的比例存下来（各本书通用，最多 12 张）。
function pickBookmarkImage(source: string, target: string | string[]) {
  const input = document.createElement('input')
  input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    if (file.size > 40 * 1024 * 1024) { notify('图片超过 40 MB，请换一张。'); return }
    const id = await addCustomArt(file)
    if (!id) { notify(customArtList().length >= 12 ? '自定义图片最多 12 张，先删掉一张再加。' : '无法读取这张图片，请换一张。'); return }
    for (const markId of [target].flat()) restyleBookmark(source, markId, id)
    bookmarkTick.value++
  }
  holdFilePicker(input)
  input.click()
}
// 侧栏里的书签汇总：每本有书签的书一组，按书里的先后排；点一枚就打开那本书、跳到那里。
// 书的先后可以拖：按住书名拖动，像手机主屏上挪图标那样，别的书让出位置。顺序单独记着，没排过的书按文档库的顺序排在后面。
const MARK_ORDER_KEY = 'bookmarks.order.v1'
const markOrder = ref<string[]>([])
const markOrderReady = library.getSetting(MARK_ORDER_KEY).then(value => { try { const parsed = JSON.parse(value || '[]'); if (Array.isArray(parsed)) markOrder.value = parsed.filter(id => typeof id === 'string') } catch { /* 没排过 */ } }).catch(() => {})
const markNav = ref<HTMLElement>()
const reorderMarks = useReorder({
  container: () => markNav.value,
  ids: () => bookmarkGroups.value.map(group => group.doc.id),
  apply: ids => { markOrder.value = ids },
  commit: ids => { void library.setSetting(MARK_ORDER_KEY, JSON.stringify(ids)).catch(() => {}) },
  hold: 280,
})
/** 只有按在书名上才是挪这本书；按在书签上是点它，按在空白处是框选。 */
function markGroupDown(event: PointerEvent, id: string) {
  if (!(event.target as Element).closest('.mark-book')) return
  event.stopPropagation()
  reorderMarks.pointerdown(event, id)
}
const bookmarkGroups = computed(() => {
  void bookmarkTick.value
  const rank = new Map(markOrder.value.map((id, index) => [id, index]))
  return [...documents.value].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)).map(doc => ({ doc, marks: (bookmarks.get(doc.id) || []).filter(mark => mark.kind !== 'return')
    .sort((a, b) => (a.position.page ?? 0) - (b.position.page ?? 0) || (a.position.fraction ?? a.position.progress ?? 0) - (b.position.fraction ?? b.position.progress ?? 0))
    .map(mark => ({ mark, art: artOf(mark), where: mark.position.page ? `第 ${mark.position.page} 页` : `${Math.round(Math.min(1, mark.position.progress || 0) * 100)}% 处` })) }))
    .filter(group => group.marks.length)
})
const bookmarkTotal = computed(() => bookmarkGroups.value.reduce((sum, group) => sum + group.marks.length, 0))
// 文档库读出来之后，空闲时把每本书的书签读一遍（一本一次很小的读取），侧栏才知道哪些书有书签。
watch(() => documents.value.map(doc => doc.id).join(), () => {
  void loadCustomArts().then(() => bookmarkTick.value++)
  const ids = documents.value.map(doc => doc.id)
  void (async () => { for (const id of ids) { await loadBookmarks(id); await new Promise(resolve => setTimeout(resolve, 4)) } bookmarkTick.value++ })()
}, { immediate: true })
// 侧栏书签的选中与删除：按住左键拖出一个框（或 Ctrl + 单击）选中，Delete 删除；右键一枚可以换画风、删除。
const pickedMarks = ref(new Set<string>())
const markBand = ref<{ left: number; top: number; width: number; height: number } | null>(null)
const markKey = (doc: string, id: string) => `${doc}:${id}`
let markDragged = false
// 分组也能这样选：框选 / Ctrl + 单击，Delete 删除（书留在文档库）。
const pickedGroups = ref(new Set<string>())
const sidebarEl = ref<HTMLElement>()
const clearSidePicks = () => { if (pickedMarks.value.size) pickedMarks.value = new Set(); if (pickedGroups.value.size) pickedGroups.value = new Set() }
// 整条侧栏都是操作区：在侧栏任何空白处（一直到边缘）按下左键拖动就是框选，框到的书签和分组都选上；
// 在空白处单击一下取消选中。侧栏里别的按钮（加入文档、分类、设置……）照常点。
function sidePointerDown(event: PointerEvent) {
  const host = sidebarEl.value, target = event.target as HTMLElement
  if (event.button !== 0 || !host) return
  const row = target.closest<HTMLElement>('.mark-row, [data-group-id]')
  if (!row && target.closest('button, a, input, textarea, select, form')) return
  const sx = event.clientX, sy = event.clientY
  const additive = event.ctrlKey || event.metaKey
  const keepMarks = additive ? new Set(pickedMarks.value) : new Set<string>(), keepGroups = additive ? new Set(pickedGroups.value) : new Set<string>()
  markDragged = false
  // 每帧最多算一次；各行的位置拖动开始时量一次，侧栏里滚动了再重新量。
  let frame = 0, pointer = { x: sx, y: sy }
  let layout: { bounds: DOMRect; marks: [string, DOMRect][]; folders: [string, DOMRect][] } | undefined
  const forget = () => { layout = undefined }
  const step = () => {
    frame = 0
    layout ||= {
      bounds: host.getBoundingClientRect(),
      marks: [...host.querySelectorAll<HTMLElement>('.mark-row')].map(item => [item.dataset.key!, item.getBoundingClientRect()]),
      folders: [...host.querySelectorAll<HTMLElement>('[data-group-id]')].map(item => [item.dataset.groupId!, item.getBoundingClientRect()]),
    }
    const { bounds } = layout
    const x = Math.min(bounds.right, Math.max(bounds.left, pointer.x)), y = Math.min(bounds.bottom, Math.max(bounds.top, pointer.y))
    const band = { left: Math.min(x, sx), top: Math.min(y, sy), width: Math.abs(x - sx), height: Math.abs(y - sy) }
    markBand.value = band
    const inside = (r: DOMRect) => r.left < band.left + band.width && r.right > band.left && r.top < band.top + band.height && r.bottom > band.top
    const marks = new Set(keepMarks), folders = new Set(keepGroups)
    for (const [key, rect] of layout.marks) if (inside(rect)) marks.add(key)
    for (const [key, rect] of layout.folders) if (inside(rect)) folders.add(key)
    pickedMarks.value = marks; pickedGroups.value = folders
  }
  const move = (next: PointerEvent) => {
    // 拖出 5 像素才算框选；没拖就是普通的点击。
    if (!markDragged && Math.hypot(next.clientX - sx, next.clientY - sy) < 5) return
    if (!markDragged && next.isTrusted) host.setPointerCapture(next.pointerId)
    markDragged = true
    pointer = { x: next.clientX, y: next.clientY }
    if (!frame) frame = requestAnimationFrame(step)
  }
  host.addEventListener('scroll', forget, true)
  const end = () => {
    // 松手前最后一下还没来得及算：先算完，选中的才和框对得上。
    if (frame) { cancelAnimationFrame(frame); step() }
    host.removeEventListener('scroll', forget, true)
    window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end)
    markBand.value = null; window.removeEventListener('pointermove', move)
    if (markDragged) { host.focus({ preventScroll: true }); if (!row) markDragged = false }
    // 在空白处点了一下：取消选中。
    else if (!row) clearSidePicks()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end, { once: true }); window.addEventListener('pointercancel', end, { once: true })
}
// 点到侧栏外面也取消选中（右键菜单除外）。
function sideOutside(event: PointerEvent) {
  const target = event.target as HTMLElement | null
  // 侧栏和窗口边缘之间那一条空隙也算侧栏的操作区：从那里按下去同样能拖框。
  const side = sidebarEl.value?.getBoundingClientRect()
  if (side && target?.classList?.contains('app-shell') && event.clientX <= side.right) { sidePointerDown(event); return }
  if (!pickedMarks.value.size && !pickedGroups.value.size) return
  if (!target?.closest?.('.app-sidebar, .context-menu')) clearSidePicks()
}
function groupClick(id: string, event: MouseEvent) {
  if (markDragged) { markDragged = false; return }
  if (event.ctrlKey || event.metaKey) { const next = new Set(pickedGroups.value); if (next.has(id)) next.delete(id); else next.add(id); pickedGroups.value = next; sidebarEl.value?.focus({ preventScroll: true }); return }
  clearSidePicks()
  chooseGroup(id)
  offerSpaced('group-rename', ['F2'], '重命名分组（也可双击）')
}
function removeGroups(ids: string[]) {
  pickedGroups.value = new Set()
  if (!ids.length) return
  const before = snapshotGroups()
  void Promise.all(ids.map(id => removeGroup(id))).then(() => undoable(ids.length > 1 ? `已删除 ${ids.length} 个分组，文档仍在文档库` : '已删除分组，文档仍在文档库', () => restoreGroups(before))).catch(error => notify(reason(error)))
}
function markClick(doc: Doc, mark: { id: string; position: BookmarkPosition }, event: MouseEvent) {
  // 刚拖完框松手时落在某一行上的那一下不算点击。
  if (markDragged) { markDragged = false; return }
  const key = markKey(doc.id, mark.id)
  if (event.ctrlKey || event.metaKey) { const next = new Set(pickedMarks.value); if (next.has(key)) next.delete(key); else next.add(key); pickedMarks.value = next; sidebarEl.value?.focus({ preventScroll: true }); return }
  clearSidePicks()
  void openBookmark(doc, mark.position)
}
function removeMarks(keys: string[]) {
  dropMarks(keys.map(key => { const at = key.lastIndexOf(':'); return [key.slice(0, at), key.slice(at + 1)] as [string, string] }))
  pickedMarks.value = new Set()
}
function sideKeydown(event: KeyboardEvent) {
  if ((event.target as HTMLElement).closest('input, textarea, select')) return
  const marks = [...pickedMarks.value], folders = [...pickedGroups.value]
  if ((event.key === 'Delete' || event.key === 'Backspace') && (marks.length || folders.length)) { event.preventDefault(); if (marks.length) removeMarks(marks); if (folders.length) removeGroups(folders) }
  else if (event.key === 'Escape' && (marks.length || folders.length)) { event.stopPropagation(); clearSidePicks() }
}
function markMenu(doc: Doc, mark: { id: string; position: BookmarkPosition }, event: MouseEvent) {
  const key = markKey(doc.id, mark.id), x = event.clientX, y = event.clientY
  // 右键的这一枚不在选中的里面：只管它自己。
  if (!pickedMarks.value.has(key)) pickedMarks.value = new Set([key])
  const many = pickedMarks.value.size > 1
  contextMenu.value = { x, y, items: [
    ...(many ? [] : [
      { label: '打开', icon: 'book', action: () => { pickedMarks.value = new Set(); void openBookmark(doc, mark.position) } },
      { label: '换画风…', icon: 'image', action: () => chooseBookmarkArt(doc.id, mark.id, x, y) },
    ]),
    { label: many ? `删除所选 ${pickedMarks.value.size} 个书签` : '删除书签', icon: 'trash', danger: true, separator: !many, action: () => removeMarks([...pickedMarks.value]) },
  ] }
}
async function openBookmark(doc: Doc, position: BookmarkPosition) {
  // 从书签明确要求定位正文，直接使用阅读模式。
  if (doc.kind === 'html') {
    if (!tabs.value.some(tab => tab.doc.id === doc.id)) tabs.value.push({ doc })
    changeHtmlView(doc.id, 'reader')
  }
  await openDocument(doc)
  for (let tries = 0; tries < 25; tries++) {
    await new Promise(resolve => setTimeout(resolve, 120))
    // 等阅读器真的把书读出来（能报出当前位置）再跳，否则这一跳落空。
    if (active.value?.id === doc.id && reader.value?.goToBookmark && reader.value.getBookmarkPosition?.()) { reader.value.goToBookmark(position); return }
  }
}
// 一次清掉整本书的书签：再确认一步，免得误点。
function confirmClearBookmarks(source: string, count: number, x: number, y: number) {
  void nextTick(() => {
    contextMenu.value = { x, y, items: [
      { label: `确定删除全部 ${count} 个书签`, icon: 'trash', danger: true, action: () => { const before = [...(bookmarks.get(source) || [])]; clearBookmarks(source); bookmarkTick.value++; undoable(`已删除 ${count} 个书签`, () => { restoreBookmarks(source, before); bookmarkTick.value++ }) } },
      { label: '取消', icon: 'close', separator: true, action: () => {} },
    ] }
  })
}
function deleteBookmark(id: string, markId: string) { dropMarks([[sourceId(id), markId]]) }
function deleteBookmarks(id: string, markIds: string[]) { dropMarks(markIds.map(markId => [sourceId(id), markId] as [string, string])) }
/** 书签在书页那一层里的位置（阅读器还没排好版时没有）。 */
function bookmarkPlace(id: string, markId: string) {
  const mark = bookmarks.get(sourceId(id))?.find(item => item.id === markId)
  return mark ? readerInstances.get(id)?.bookmarkPlace?.(mark.position) ?? null : null
}
// 拖动书签松手：竖向换成它标记的位置，横向是贴右边、贴左边（掉头）还是自己摆的比例。
function moveBookmark(id: string, markId: string, to: { top: number; left: number; dock: 'right' | 'left' | 'free'; flip: boolean }) {
  const instance = readerInstances.get(id), position: BookmarkPosition | undefined = instance?.bookmarkAt?.(to.top, to.left, to.dock)
  if (!position) return
  let x: number | undefined
  if (to.dock === 'free') { const at = instance!.bookmarkPlace?.(position); if (at && at.left > at.edge) x = Math.round((to.left - at.edge) / (at.left - at.edge) * 1000) / 1000 }
  placeBookmark(sourceId(id), markId, { position, flip: to.flip, x })
  bookmarkTick.value++
}
function bookmarkBatchMenu(id: string, markIds: string[], event: MouseEvent) {
  const source = sourceId(id), x = event.clientX, y = event.clientY
  contextMenu.value = { x, y, items: [
    { label: `所选 ${markIds.length} 个换画风…`, icon: 'image', action: () => chooseBookmarkArt(source, markIds, x, y) },
    { label: `删除所选 ${markIds.length} 个书签`, icon: 'trash', danger: true, separator: true, action: () => deleteBookmarks(id, markIds) },
  ] }
}
function finishRename(id: string, markId: string, name: string) {
  if (editingBookmark.value !== markId) return
  editingBookmark.value = null
  renameBookmark(sourceId(id), markId, name)
}
// ---- Assistant windows ------------------------------------------------------
type AssistantInstance = InstanceType<typeof AiPane>
const aiInstances = new Map<string, AssistantInstance>()
const pendingAssistant = new Map<string, (instance: AssistantInstance) => void>()
function bindAi(key: string, value: any) {
  if (!value) { aiInstances.delete(key); return }
  aiInstances.set(key, value)
  pendingAssistant.get(key)?.(value)
}
function whenBound(panel: AiPanel, run: (instance: AssistantInstance) => void) {
  const doc = followedId(panel)
  function ready(instance: AssistantInstance) {
    pendingAssistant.delete(panel.key)
    void nextTick(() => {
      if (aiInstances.get(panel.key) === instance && followedId(panel) === doc) run(instance)
    })
  }
  const instance = aiInstances.get(panel.key)
  if (instance) ready(instance)
  else pendingAssistant.set(panel.key, ready)
}
// ---- 命题关系图 ----
const graphDraft = ref<{ pane: string; panel: string; source: string; open: boolean; saved?: string }>()
const graphPane = ref<InstanceType<typeof GraphDraft>>()
provide('dismissGraphPeek', () => graphPane.value?.dismissPeek())
const graphSaving = ref(false)
function toggleGraph(panel: AiPanel, open: boolean) {
  const pane = followedId(panel)
  if (!open) {
    if (graphDraft.value?.panel === panel.key) graphDraft.value.open = false
    return
  }
  draft.value = null
  focusPane(pane)
  if (graphDraft.value?.pane === pane && graphDraft.value.panel === panel.key) graphDraft.value.open = true
  else graphDraft.value = { pane, panel: panel.key, source: sourceId(pane), open: true }
}
watch([paneIds, stageAi, followDoc, assistantMode], () => {
  const graph = graphDraft.value
  if (!graph) return
  const panel = stageAi.value.find(item => item.key === graph.panel)
  if (!panel || followedId(panel) !== graph.pane || !paneVisible(graph.pane) || (!panel.doc && assistantMode.value !== 'builtin')) graphDraft.value = undefined
})
function readerPdf(source: string) {
  for (const entry of readerCache.value) {
    if (sourceId(entry.id) !== source) continue
    const pdf = readerInstances.get(entry.id)?.getPdf?.()
    if (pdf) return { pdf, data: entry.bindings().data }
  }
}
async function saveGraph(content: string) {
  const graph = graphDraft.value!
  graphSaving.value = true
  try {
    const name = stemOf(documentById(graph.source)!.name) + ' · 命题关系图'
    const doc = await library.saveSummary(graph.source, graphMarkdown({ source: graph.source, content }), undefined, name)
    documents.value = [doc, ...documents.value]
    graph.saved = doc.id
  } catch (error) { notify(reason(error)) }
  finally { graphSaving.value = false }
}
async function jumpFromGraph(source: string, spot: Anchor, beside?: string) {
  const visible = paneIds.value.find(id => sourceId(id) === source)
  const id = beside ? visible || source : graphDraft.value!.pane
  if (!beside) graphDraft.value!.open = false
  if (paneVisible(id)) focusPane(id)
  else if (paneIds.value.length < MAX_PANES) await openBeside(id, 'right', beside)
  else await openDocument(documentById(id)!)
  if (active.value?.id !== id) return
  const entry = readerCache.value.find(item => item.id === id)!
  // 新开的 PDF 在恢复旧阅读位置后才发 ready，这时再留「跳转前」。
  if (readyReaders.has(entry)) await readerInstances.get(id)!.goToSpot!(spot)
  else graphJumps.set(entry, { epoch: openEpoch, spot })
}

// ---- 总结 ----
// 草稿面板：盖在阅读区上，显示某一段总结对话写出来的文档。只是一个开关，内容在对话里。
const draft = ref<{ documentId: string; conversationId: string } | null>(null)
const showDraft = computed(() => {
  const id = draft.value?.documentId
  return paneIds.value.some(tab => sourceId(tab) === id) &&
    (assistantMode.value === 'builtin' || visibleAi.value.some(panel => panel.doc && sourceId(panel.doc) === id))
})
const draftSaving = ref(false)
const draftSummary = computed(() => draft.value ? chatState(draft.value.documentId, draft.value.conversationId).summary : undefined)
const savedDraftDoc = computed(() => { const id = draftSummary.value?.savedId; return id ? documentById(id) : undefined })
const draftSaved = computed(() => savedDraftDoc.value?.name || '')
function toggleDraft(documentId: string, value: { conversationId: string; open?: boolean }) {
  const same = draft.value?.documentId === documentId && draft.value.conversationId === value.conversationId
  if (value.open === false || (value.open === undefined && same)) { if (same || value.open === undefined) draft.value = null; return }
  graphDraft.value = undefined
  draft.value = { documentId, conversationId: value.conversationId }
}
async function summaryName(documentId: string, text: string) {
  const controller = new AbortController(), limit = window.setTimeout(() => controller.abort(), 12000)
  try {
    const [{ complete }, { fileNamePrompt, cleanFileName }] = await Promise.all([import('./ai/complete'), import('./ai/summary')])
    const source = documentById(sourceId(documentId))?.name || ''
    return cleanFileName(await complete({ kind: 'memory', fast: true, signal: controller.signal, messages: [{ role: 'user', content: fileNamePrompt(source, text) }] }))
  } catch { return '' }
  finally { clearTimeout(limit) }
}
// 在文档库里改文件名：卡片上的名字变成输入框，回车或点到别处生效，Esc 取消。
const renamingDoc = ref(''), renameText = ref('')
function startRename(doc: Doc) { renamingDoc.value = doc.id; renameText.value = stemOf(doc.name) }
// 从右键菜单进来时，菜单关掉会把焦点还给卡片：稍后再拿一次。
function grabRename(el: HTMLInputElement) { const take = () => { if (el.isConnected) { el.focus(); el.select() } }; take(); window.setTimeout(take, 60) }
async function commitRename() {
  const id = renamingDoc.value
  if (!id) return
  renamingDoc.value = ''
  const doc = documentById(id), name = renameText.value.trim()
  if (!doc || !name || name === stemOf(doc.name)) return
  const before = stemOf(doc.name), source = sourceId(id)
  try {
    updateMetadata(await library.rename(source, name))
    undoable('已改名', async () => { updateMetadata(await library.rename(source, before)) })
  } catch (error) { notify(reason(error)) }
}
/** 存入文档库：写成 Markdown 放在原文档的文件夹里。同一段对话再存是覆盖上次那份。 */
async function saveDraft(text: string) {
  const target = draft.value, summary = draftSummary.value
  if (!target || !summary || draftSaving.value) return
  draftSaving.value = true
  try {
    // 第一次存：让助手照内容起个名字；起不出来（没连服务、超时）就用「原名 · 总结」。再存是覆盖，名字不动。
    const again = !!savedDraftDoc.value
    const doc = await library.saveSummary(target.documentId, text, summary.savedId, again ? undefined : await summaryName(target.documentId, text))
    summary.savedId = doc.id
    if (isTemporary(doc.id)) applyDocument(doc)
    const at = documents.value.findIndex(item => item.id === doc.id)
    if (at >= 0) documents.value[at] = doc; else documents.value = [doc, ...documents.value]
    notify(`已存为「${doc.name}」，在原文档的文件夹里。`)
  } catch (error) { notify(reason(error)) }
  finally { draftSaving.value = false }
}
/** 草稿上划选一段、写了怎么改：交给正显示这份文档的那个助手窗口发出去。 */
function reviseDraft(value: { quote: string; instruction: string }) {
  const target = draft.value
  if (!target) return
  reviseInAssistant(target, `修改草稿里的这一段：\n> ${value.quote.replace(/\s*\n+\s*/g, '\n> ')}\n\n要求：${value.instruction}`)
}
async function retryDraftEdits() {
  const target = draft.value
  const { RETRY_EDITS } = await import('./ai/summary')
  if (target && draft.value === target) reviseInAssistant(target, RETRY_EDITS)
}
function reviseInAssistant(target: { documentId: string; conversationId: string }, prompt: string) {
  const id = paneIds.value.find(id => sourceId(id) === target.documentId)
  const panel = id && openBuiltin(id)
  if (panel) whenBound(panel, instance => instance.revise(target.conversationId, prompt))
}
function openSavedDraft() {
  const doc = savedDraftDoc.value
  if (!doc) { notify('保存的总结已不在文档库里。'); return }
  draft.value = null
  void openDocument(doc)
}
/** 一份正开着的文档的目录，给总结的表格按章节选范围。读一下 reader：阅读器装好之后会重新取。 */
function outlineOf(documentId: string) {
  void reader.value
  const pane = paneIds.value.find(id => sourceId(id) === documentId)
  return (pane && readerInstances.get(pane)?.getOutline?.()) || []
}
/** 三个入口（文档库右键、阅读区右键、/summary）最后都到这里：打开这份文档的阅读助手，开一段总结对话。 */
async function summarizeDocument(doc?: Doc) {
  if (doc && active.value?.id !== doc.id) await openDocument(doc)
  const id = doc?.id ?? active.value?.id
  const panel = id && openBuiltin(id)
  if (panel) whenBound(panel, instance => instance.summarize())
}
function assistantFor(element: EventTarget | null) {
  const key = element instanceof Element ? element.closest<HTMLElement>('[data-panel-key^="ai:"]')?.dataset.panelKey : undefined
  return key ? aiInstances.get(key) : undefined
}
const { aiWidth, startWidthDrag, moveWidthDrag, endWidthDrag, resetPanelWidth } = useAssistantWidth(aiPanels, {
  onDragChange(dragging) {
    for (const instance of visibleReaders()) instance.dragWidth?.(dragging)
    onWidthDrag(dragging)
  },
  ...panelMotion.widthHooks,
})
function rememberMode(mode: Mode) {
  choice.value = { mode, defaultAssistant: preferences.value.assistant.defaultAssistant }
  if (mode !== 'builtin') rememberWebSite(mode)
}
function chooseAssistant(mode: Mode) {
  const next = selectAssistant(mode, preferences.value.assistant.customUrl)
  if (next === 'settings') { openSettings('ai'); return }
  if (next === assistantMode.value) return
  const panel = following.value
  if (panel && next !== 'builtin') setPanelSide(panel.key, 0)
  rememberMode(next)
  if (panel && next === 'builtin') whenBound(panel, instance => instance.focusPrompt())
}
async function clearWebLogin() {
  await web.clear()
  rememberMode('builtin')
}
function openAssistant(focus = false, pinned: string | null = null, mode = assistantMode.value, tabId = active.value?.id) {
  if (!tabId) return
  const route = routeAssistant(aiPanels.value, tabId, mode, pinned)
  if (route.kind === 'full') { notify(`最多同时打开 ${MAX_AI_PANELS} 个阅读助手。`); return }
  let panel: AiPanel
  if (route.kind === 'create') {
    panel = { key: `ai:${crypto.randomUUID()}`, doc: route.doc, width: aiWidth() }
    if (!panel.doc) rememberMode(route.mode)
    aiPanels.value = [...aiPanels.value, panel]
  } else panel = route.panel
  if (focus && route.mode === 'builtin') whenBound(panel, instance => instance.focusPrompt())
  return panel
}
function openBuiltin(id: string) {
  if (!paneVisible(id)) return
  const pinned = visibleAi.value.find(item => item.doc === id)
  if (pinned) return pinned
  const panel = following.value || openAssistant(false, null, 'builtin', id)
  if (!panel) return
  followDoc.value = id
  rememberMode('builtin')
  return panel
}
function closeAiPanel(key: string) {
  if (key === following.value?.key) cancelWebOffer()
  pendingAssistant.delete(key)
  aiPanels.value = aiPanels.value.filter(panel => panel.key !== key)
  aiInstances.delete(key)
}
function toggleAssistant() {
  if (!active.value) return
  const route = routeAssistant(aiPanels.value, active.value.id, assistantMode.value)
  if (route.kind === 'reuse') closeAiPanel(route.panel.key)
  else openAssistant(true)
}
// A window pinned to one document remembers its own conversation; a window that follows the
// active tab shows each document's current conversation instead.
function setPanelConversation(key: string, id: string) { const panel = aiPanels.value.find(item => item.key === key); if (panel?.doc) panel.conversation = id }
// 侧边对话展开 / 收起：窗口加宽或收回侧栏那一截，用弹簧动画；PDF 在动画期间跟着缩放，停下后按最终宽度重画。
function setPanelSide(key: string, width: number) {
  const panel = aiPanels.value.find(item => item.key === key)
  if (!panel || (panel.side || 0) === width) return
  panelMotion.animateSide(key, width)
  panel.side = width
}
// ---- Dragging windows to rearrange (lift, others slide aside) ---------------
let panelDrag: { key: string; element: HTMLElement; grab: number; startX: number; startY: number; moved: boolean; pointer: number } | undefined
// 指针移动只记下位置，排版的读写合到下一帧里做一次。
let panelFrame = 0, panelPoint = { x: 0, y: 0 }
const draggingPanel = ref<string>()
onBeforeUnmount(() => {
  cancelAnimationFrame(panelFrame)
  window.removeEventListener('pointermove', movePanelDrag)
  window.removeEventListener('pointerup', endPanelDrag)
  window.removeEventListener('pointercancel', endPanelDrag)
  window.removeEventListener('blur', endPanelDrag)
  panelDrag?.element.removeEventListener('lostpointercapture', endPanelDrag)
})
function startPanelDrag(event: PointerEvent, key: string) {
  if (event.button !== 0 || !multiPanel.value) return
  const element = document.querySelector<HTMLElement>(`[data-panel-key="${CSS.escape(key)}"]`)
  if (!element) return
  panelDrag = { key, element, grab: event.clientX - element.getBoundingClientRect().left, startX: event.clientX, startY: event.clientY, moved: false, pointer: event.pointerId }
  window.addEventListener('pointermove', movePanelDrag)
  window.addEventListener('pointerup', endPanelDrag)
  window.addEventListener('pointercancel', endPanelDrag)
  window.addEventListener('blur', endPanelDrag)
  element.addEventListener('lostpointercapture', endPanelDrag)
}
// 文档栏与助手窗口一样可拖：按住工具条空白处（不是按钮、输入框）即可拖动换位。
function paneToolbarGrab(event: PointerEvent, id: string) {
  const target = event.target as Element
  if (!multiPanel.value || !isToolbarDragTarget(target)) return
  event.preventDefault()
  startPanelDrag(event, `doc:${id}`)
}
function panelElements() { return panels.value.map(key => document.querySelector<HTMLElement>(`[data-panel-key="${CSS.escape(key)}"]`)).filter(Boolean) as HTMLElement[] }
function movePanelDrag(event: PointerEvent) {
  const drag = panelDrag
  if (!drag || event.pointerId !== drag.pointer) return
  if (!drag.moved) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return
    if (event.isTrusted) drag.element.setPointerCapture(event.pointerId)
    drag.moved = true; draggingPanel.value = drag.key
    document.documentElement.classList.add('dragging-panels')
  }
  panelPoint = { x: event.clientX, y: event.clientY }
  if (!panelFrame) panelFrame = requestAnimationFrame(stepPanelDrag)
}
function stepPanelDrag() {
  panelFrame = 0
  const drag = panelDrag, point = panelPoint
  if (!drag) return
  const container = drag.element.parentElement!.getBoundingClientRect()
  const natural = container.left + drag.element.offsetLeft
  const left = point.x - drag.grab
  drag.element.style.transform = `translate(${left - natural}px, ${Math.max(-10, Math.min(10, (point.y - drag.startY) * .15))}px) scale(1.015)`
  // Swap with a neighbour once the dragged window's centre crosses that neighbour's centre.
  const centre = left + drag.element.offsetWidth / 2
  const keys = panels.value
  const others = panelElements().filter(element => element !== drag.element)
  let index = 0
  for (const other of others) if (centre > container.left + other.offsetLeft + other.offsetWidth / 2) index++
  const without = keys.filter(key => key !== drag.key)
  const next = [...without.slice(0, index), drag.key, ...without.slice(index)]
  if (next.join() === keys.join()) return
  const before = new Map(others.map(element => [element, element.getBoundingClientRect().left]))
  applyPanelOrder(next)
  void nextTick(() => {
    for (const [element, left] of before) {
      const delta = left - element.getBoundingClientRect().left
      if (Math.abs(delta) < 1) continue
      animatePanel(element, `translateX(${delta}px)`, 420, '--spring-snappy')
    }
    const natural = drag.element.parentElement!.getBoundingClientRect().left + drag.element.offsetLeft
    if (panelDrag !== drag) return
    drag.element.style.transform = `translate(${panelPoint.x - drag.grab - natural}px, 0) scale(1.015)`
  })
}
function applyPanelOrder(next: string[]) {
  order.value = next
  // Document windows of a group follow the same left-to-right order.
  const docs = next.filter(key => key.startsWith('doc:')).map(key => key.slice(4))
  if (group.value.length > 1 && docs.length > 1 && docs.every(id => group.value.includes(id))) group.value = [...docs, ...group.value.filter(id => !docs.includes(id))]
}
function animatePanel(element: HTMLElement, transform: string, duration: number, spring: string) {
  element.animate([{ transform }, { transform: 'none' }], { duration, easing: getComputedStyle(document.documentElement).getPropertyValue(spring).trim() || 'ease-out' })
}
function endPanelDrag() {
  const drag = panelDrag
  panelDrag = undefined
  cancelAnimationFrame(panelFrame); panelFrame = 0
  window.removeEventListener('pointermove', movePanelDrag)
  window.removeEventListener('pointerup', endPanelDrag)
  window.removeEventListener('pointercancel', endPanelDrag)
  window.removeEventListener('blur', endPanelDrag)
  drag?.element.removeEventListener('lostpointercapture', endPanelDrag)
  if (!drag?.moved) return
  // 现在标题也能当把手：拖完松手时别把这一下算成点击（不然会弹出对话记录）。点击事件紧跟在松手后面，下一轮就把拦截撤掉。
  const swallow = (event: Event) => { event.stopPropagation(); event.preventDefault() }
  window.addEventListener('click', swallow, { capture: true, once: true })
  setTimeout(() => window.removeEventListener('click', swallow, true))
  const from = drag.element.style.transform
  drag.element.style.transform = ''
  animatePanel(drag.element, from, 460, '--spring-bouncy')
  draggingPanel.value = undefined
  document.documentElement.classList.remove('dragging-panels')
}
// ---- Tab context menu -------------------------------------------------------
type MenuItem = { label: string; icon?: string; action: () => void; danger?: boolean; disabled?: boolean; separator?: boolean; hint?: string }
const contextMenu = ref<{ x: number; y: number; items: MenuItem[] }>()
// 整个应用不出现 WebView 自带的右键菜单（返回、刷新、另存为……），按点到的位置给出自己的玻璃菜单。
// 没在看的对话答完时，右下角浮出一张小玻璃卡，几秒后自己收拢消失。
const noticeTimers = new Map<string, ReturnType<typeof setTimeout>>()
watch(() => notices.map(item => item.id).join(), () => {
  for (const notice of notices) if (!noticeTimers.has(notice.id)) noticeTimers.set(notice.id, setTimeout(() => { noticeTimers.delete(notice.id); dismissNotice(notice.id) }, 9000))
})
function holdNotice(id: string, hold: boolean) {
  clearTimeout(noticeTimers.get(id)); noticeTimers.delete(id)
  if (!hold) noticeTimers.set(id, setTimeout(() => { noticeTimers.delete(id); dismissNotice(id) }, 4000))
}
async function openNotice(notice: Notice) {
  dismissNotice(notice.id)
  await openConversationAt(notice)
}
// 右键按下后拖了一段：开了「右键拖动截图」的书里是截图（菜单由框选那边拦下）；没开的书里松手时 Windows 照样弹右键菜单，
// 这时换成一条提示，可以一键开启。只算在页面上（PDF 页、Markdown 正文）拖的；工具条等别处照常是右键菜单。
let rightGesture: { x: number; y: number; moved: boolean; pane?: string } | undefined
function rightDown(event: PointerEvent) {
  const target = event.target as Element
  rightGesture = event.button === 2 ? { x: event.clientX, y: event.clientY, moved: false, pane: readerBodyPaneId(target) } : undefined
}
function rightMove(event: PointerEvent) { if (rightGesture && !rightGesture.moved && event.buttons & 2 && Math.hypot(event.clientX - rightGesture.x, event.clientY - rightGesture.y) >= 6) rightGesture.moved = true }
function appContextMenu(event: MouseEvent) {
  if (event.defaultPrevented) return
  event.preventDefault()
  const target = event.target as HTMLElement
  const pane = rightGesture?.moved ? rightGesture.pane : undefined
  rightGesture = undefined
  if (pane && !rightCaptureDocs.value.has(sourceId(pane))) {
    const id = sourceId(pane)
    notify('这本书还没开启右键拖动截图。', { label: '开启', run: () => { if (!rightCaptureDocs.value.has(id)) toggleRightCapture(id) } })
    return
  }
  const items: MenuItem[] = []
  const field = target.closest<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])')
  const text = window.getSelection()?.toString() || ''
  if (field) {
    const editable = !field.readOnly && !field.disabled, selected = (field.selectionEnd ?? 0) > (field.selectionStart ?? 0)
    field.focus()
    items.push({ label: '剪切', icon: 'crop', hint: 'Ctrl+X', disabled: !editable || !selected, action: () => { field.focus(); document.execCommand('cut') } })
    items.push({ label: '复制', icon: 'copy', hint: 'Ctrl+C', disabled: !selected, action: () => { field.focus(); document.execCommand('copy') } })
    items.push({ label: '粘贴', icon: 'doc', hint: 'Ctrl+V', disabled: !editable, action: () => { void navigator.clipboard.readText().then(value => { field.focus(); document.execCommand('insertText', false, value) }).catch(() => notify('无法读取剪贴板，请用 Ctrl+V 粘贴。')) } })
    items.push({ label: '全选', icon: 'check', hint: 'Ctrl+A', separator: true, action: () => { field.focus(); field.select() } })
  } else if (target.closest('.ai-toggle')) {
    // 右键「阅读助手」：开关助手，或者去管理全部对话和记忆。
    items.push({ label: aiOpen.value ? '关闭阅读助手' : '打开阅读助手', icon: 'sparkle', hint: shortcut('ai'), action: () => toggleAssistant() })
    items.push({ label: '管理对话…', icon: 'list', separator: true, action: () => { managerOpen.value = true } })
  } else if (isCaptureButton(target)) {
    // 右键「框选」按钮：选择框选后要不要先弹出快捷提问。
    items.push(...captureMenuItems(target))
  } else if (text.trim()) {
    items.push({ label: '复制', icon: 'copy', hint: 'Ctrl+C', action: () => { void navigator.clipboard.writeText(text).catch(() => document.execCommand('copy')) } })
    const shot = selectionImage(text)
    items.push({ label: '翻译', icon: 'translate', hint: shortcut('translate'), action: () => { void translate(text, undefined, false, { image: shot }) } })
    const explainAt = target.closest('.reader-pane') ? explainTarget() : undefined
    if (explainAt) items.push({ label: '解释', icon: 'book', hint: '鼠标中键', action: () => runExplain(explainAt, event.clientX, event.clientY) })
    if (explainAt) items.push({ label: '用图解释', icon: 'visual', hint: 'Shift + 中键', action: () => runExplain(explainAt, event.clientX, event.clientY, undefined, true) })
    const pane = target.closest<HTMLElement>('.reader-pane')
    const doc = active.value
    if (doc && pane) {
      const ownsText = pane.contains(window.getSelection()!.getRangeAt(0).commonAncestorContainer)
      const sequence = webSequence
      items.push({ label: '问阅读助手', icon: 'sparkle', action: () => {
        if (assistantMode.value === 'builtin') { openAssistant(true); return }
        if (!ownsText || sequence !== webSequence || pane.dataset.paneId !== doc.id) return
        if (!selection.value || selection.value.captureSource) selectedContext({ text, page: doc.page })
        void askSelection(text)
      } })
    }
    if (active.value && target.closest('.reader-pane')) items.push({ label: '总结这份文档…', icon: 'doc', action: () => { void summarizeDocument() } })
    if (active.value && target.closest('.reader-pane')) { const pane = target.closest<HTMLElement>('[data-pane-id]')?.dataset.paneId; items.push({ label: '在这里加书签', icon: 'star', hint: shortcut('bookmark'), action: () => addBookmarkHere(pane || active.value?.id) }) }
    if (active.value && target.closest('.reader-pane')) items.push(...captureMenuItems(target))
  } else if (target.closest('[data-group-id]')) {
    const id = target.closest<HTMLElement>('[data-group-id]')!.dataset.groupId!, group = groups.value.find(item => item.id === id)
    if (!group) return
    // 右键的这个分组在选中的几个里面：一起删。
    if (pickedGroups.value.has(id) && pickedGroups.value.size > 1) items.push({ label: `删除所选 ${pickedGroups.value.size} 个分组`, icon: 'trash', danger: true, hint: '文档仍在文档库', action: () => removeGroups([...pickedGroups.value]) })
    else {
      clearSidePicks()
      items.push({ label: '重命名', icon: 'edit', action: () => editGroup(id, group.name) })
      items.push({ label: '删除分组', icon: 'trash', danger: true, hint: '文档仍在文档库', action: () => removeGroups([id]) })
    }
  } else if (!active.value && target.closest('.document-card')) {
    const card = target.closest<HTMLElement>('.document-card')!
    const doc = visibleDocuments.value.find(item => item.id === card.dataset.reorderId)
    if (!doc) return
    const cover = covers.get(sourceId(doc.id))?.kind ?? 'icon'
    items.push({ label: '打开', icon: 'book', action: () => { void openDocument(doc) } })
    items.push({ label: doc.starred ? '取消收藏' : '收藏', icon: 'star', action: () => { void toggleStar(doc) } })
    items.push({ label: '总结…', icon: 'doc', action: () => { void summarizeDocument(doc) } })
    items.push({ label: '重命名', icon: 'edit', hint: 'F2', action: () => startRename(doc) })
    items.push({ label: '详情与标签…', icon: 'tag', action: () => { detailsId.value = doc.id } })
    items.push({ label: '打开所在文件夹', icon: 'folder', action: () => { void library.reveal(doc.id).catch(error => notify(reason(error))) } })
    items.push(...groupMenuItems(picked.value.has(doc.id) && picked.value.size > 1 ? pickedDocs.value.map(item => item.id) : [doc.id]))
    // 显示封面：首页预览、自己的图片或默认图标；当前用的那一种标「当前」。
    items.push({ label: '封面：首页预览', icon: 'doc', hint: cover === 'page' ? '当前' : undefined, separator: true, action: () => { void changeCover(doc, 'page') } })
    items.push({ label: '封面：选择图片…', icon: 'image', hint: cover === 'image' ? '当前' : undefined, action: () => { void changeCover(doc, 'image') } })
    items.push({ label: '封面：默认图标', icon: documentIcon(doc.kind), hint: cover === 'icon' ? '当前' : undefined, disabled: cover === 'icon', action: () => { void changeCover(doc, 'icon') } })
    items.push({ label: '从文档库移除', icon: 'trash', danger: true, separator: true, action: () => { removeTarget.value = doc } })
  } else if (active.value) {
    if (target.closest('.reader-pane')) { const pane = target.closest<HTMLElement>('[data-pane-id]')?.dataset.paneId; items.push({ label: '在这里加书签', icon: 'star', hint: shortcut('bookmark'), action: () => addBookmarkHere(pane || undefined) }) }
    if (!aiOpen.value) items.push({ label: '打开阅读助手', icon: 'sparkle', hint: shortcut('ai'), action: () => openAssistant(true) })
    if (target.closest('.reader-pane')) items.push({ label: '总结这份文档…', icon: 'doc', action: () => { void summarizeDocument() } })
    items.push({ label: '并排阅读…', icon: 'split', hint: shortcut('split'), action: () => toggleSplitPicker() })
    items.push({ label: fullscreen.value ? '退出全屏' : '进入全屏', icon: fullscreen.value ? 'exit-fullscreen' : 'fullscreen', hint: shortcut('fullscreen'), separator: true, action: () => { void toggleFullscreen() } })
    if (target.closest('.reader-pane')) items.push(...captureMenuItems(target))
    items.push({ label: '设置', icon: 'settings', hint: shortcut('settings'), separator: Boolean(target.closest('.reader-pane')), action: () => openSettings() })
  } else {
    items.push({ label: '加入文档', icon: 'plus', hint: shortcut('import'), action: () => { void importDocuments() } })
    items.push({ label: theme.value === 'dark' ? '切换浅色主题' : '切换深色主题', icon: theme.value === 'dark' ? 'sun' : 'moon', action: () => { void toggleTheme() } })
    items.push({ label: '设置', icon: 'settings', hint: shortcut('settings'), separator: true, action: () => openSettings() })
  }
  contextMenu.value = { x: event.clientX, y: event.clientY, items }
}
function pickImageFile(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp'
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => resolve(null), { once: true })
    holdFilePicker(input)
    input.click()
  })
}
async function changeCover(doc: Doc, kind: 'page' | 'image' | 'icon') {
  try {
    let cover: Cover | null = null
    if (kind === 'image') { const file = await pickImageFile(); if (!file) return; cover = await imageCover(file) }
    else if (kind === 'page') { notify('正在生成首页封面…'); cover = await pageCover(doc) }
    await setCover(sourceId(doc.id), cover)
    notify(cover ? '已更换封面。' : '已恢复默认图标。')
  } catch (error) { notify(`更换封面失败：${reason(error)}`) }
}
function tabMenu(payload: { id: string; x: number; y: number }) {
  const tab = tabs.value.find(item => item.doc.id === payload.id)
  if (!tab) return
  const id = payload.id, onScreen = paneVisible(id), grouped = inGroup(id)
  const items: MenuItem[] = []
  if (active.value && !onScreen) {
    const full = (inGroup(active.value.id) ? group.value.length : 1) >= MAX_PANES
    items.push({ label: '在右侧并排打开', icon: 'split-add', action: () => openBeside(id, 'right'), disabled: full, hint: full ? `最多 ${MAX_PANES} 份` : undefined })
    items.push({ label: '在左侧并排打开', icon: 'split', action: () => openBeside(id, 'left'), disabled: full })
  }
  if (grouped) items.push({ label: '移出并排', icon: 'close', action: () => removeFromGroup(id) })
  if (group.value.length > 1) items.push({ label: '取消整组并排', icon: 'panel', action: ungroup })
  items.push({ label: '为这份文档单独开阅读助手', icon: 'sparkle', separator: items.length > 0, action: () => { contextMenu.value = undefined; if (!paneVisible(id)) selectTab(id); void nextTick(() => openAssistant(true, id)) } })
  {
    const full = (inGroup(active.value?.id) ? group.value.length : 1) >= MAX_PANES
    items.push({ label: '在右侧再开一份', icon: 'split-add', action: () => openCopy(id), disabled: full, hint: full ? `最多 ${MAX_PANES} 份` : undefined })
  }
  items.push({ label: '详情与标签…', icon: 'tag', separator: true, action: () => { detailsId.value = id } })
  items.push({ label: '打开所在文件夹', icon: 'folder', action: () => { void library.reveal(sourceId(id)).catch(error => notify(reason(error))) } })
  items.push({ label: '关闭标签', icon: 'close', action: () => closeTab(id) })
  if (tabs.value.length > 1) items.push({ label: '关闭其他标签', action: () => closeOtherTabs(id) })
  if (isTemporary(id)) {
    const source = sourceId(id)
    items[0].separator = true
    items.unshift({ label: '加入文档库', icon: 'plus', disabled: changingTemporary.value.has(source), action: () => changeTemporary(source, 'add') })
  }
  contextMenu.value = { x: payload.x, y: payload.y, items }
}
// ---- Dragging a tab: reorder the strip, or drop beside a window ---------------
const tabDrop = ref<{ id: string; target: string; side: 'left' | 'right'; left: number; top: number; width: number; height: number }>()
function tabDrag(payload: { id: string; x: number; y: number; phase: 'move' | 'end' | 'cancel' }) {
  if (payload.phase !== 'move') {
    const drop = tabDrop.value
    tabDrop.value = undefined
    if (payload.phase === 'end' && drop) {
      if (paneVisible(drop.id) && inGroup(drop.id)) {
        // Move a window of the group to the other side of the target.
        const keys = panels.value.filter(key => key !== `doc:${drop.id}`)
        const at = keys.indexOf(`doc:${drop.target}`) + (drop.side === 'right' ? 1 : 0)
        applyPanelOrder([...keys.slice(0, at), `doc:${drop.id}`, ...keys.slice(at)])
      } else void openBeside(drop.id, drop.side, drop.target)
    }
    return
  }
  const element = document.elementFromPoint(payload.x, payload.y)?.closest<HTMLElement>('.reader-pane[data-pane-id]')
  const target = element?.dataset.paneId
  if (!element || !target || target === payload.id) { tabDrop.value = undefined; return }
  const bounds = element.getBoundingClientRect()
  const side = payload.x < bounds.left + bounds.width / 2 ? 'left' : 'right'
  tabDrop.value = { id: payload.id, target, side, left: side === 'left' ? bounds.left : bounds.left + bounds.width / 2, top: bounds.top, width: bounds.width / 2, height: bounds.height }
}
function reorderTabs(payload: { from: string; to: string; after: boolean }) {
  const list = [...tabs.value]
  const moving = list.find(tab => tab.doc.id === payload.from)
  if (!moving || payload.from === payload.to) return
  const rest = list.filter(tab => tab !== moving)
  const at = rest.findIndex(tab => tab.doc.id === payload.to) + (payload.after ? 1 : 0)
  rest.splice(at, 0, moving)
  tabs.value = rest
  // Within a visible group the windows follow the new tab order.
  if (inGroup(payload.from) && inGroup(payload.to)) {
    const docs = rest.map(tab => tab.doc.id).filter(id => group.value.includes(id))
    const queue = docs.map(id => `doc:${id}`)
    order.value = panels.value.map(key => key.startsWith('doc:') ? queue.shift() || key : key)
    group.value = docs
  }
}
// 按住 Shift 框选（或 Shift + 右键拖动）：上一张截图留在输入框里，这一张是新增的。
let shiftCapture = false
function trackShift(event: PointerEvent) { shiftCapture = event.shiftKey }
window.addEventListener('pointerdown', trackShift, true)
onBeforeUnmount(() => window.removeEventListener('pointerdown', trackShift, true))
async function askSelection(text?: string) {
  const mode = assistantMode.value
  if (mode === 'builtin' || routeAssistant(aiPanels.value, active.value!.id, mode).kind === 'full') { openAssistant(true); return }
  const tabId = active.value!.id, selected = toRaw(selection.value!)
  dismissHint()
  const action = { tabId, mode, sequence: ++webSequence, selection: selected }
  const current = () => isCurrentWebAction(action, {
    tabId: active.value?.id, mode: assistantMode.value, sequence: webSequence, selection: toRaw(selection.value),
  })
  offering.value = selected
  await offerWebSelection(action, {
    current, write: writeWebClipboard, failed: () => notify('复制失败'),
    async paste() {
      if (!openAssistant()) return
      await nextTick()
      await web.paste(mode, current)
    },
    consume: () => consumeSelection({ documentId: tabId, selection: selected }),
  }, text)
  if (current()) offering.value = undefined
}
function selectedContext(value: typeof selection.value) {
  dismissCaptureQuick()
  const previous = selection.value
  const builtin = assistantMode.value === 'builtin'
  // 截了一张图：提一句右键拖动截图（这份文档没开的话），或者按住 Shift 可以再加一张。
  if (builtin && active.value && (value?.image || value?.imagePending)) {
    if (shiftCapture) hintLearned('shift-capture')
    else if (!rightCaptureDocs.value.has(sourceId(active.value.id))) offerHint('right-capture', ['右键菜单'], '可开启「右键拖动截图」')
    else offerHint('shift-capture', ['Shift'], '按住后框选，保留上一张截图')
  }
  if (builtin && shiftCapture && active.value && previous && (value?.image || value?.imagePending) && toRaw(previous) !== toRaw(value)) {
    const key = sourceId(active.value.id)
    if (previous.image) keepImage(key, previous.image)
    else void previous.imagePending?.then(image => { if (image) keepImage(key, image) }, () => { /* 那张没截成 */ })
  }
  selection.value = value
  if (currentTab.value) currentTab.value.selection = value
  // 截图在后台编码：好了补进同一个选区，再通知界面刷新（卡片和输入框上方的截图预览）。
  if (value?.imagePending) {
    const pending = value
    void pending.imagePending!.then(image => {
      if (toRaw(selection.value) !== toRaw(pending)) return
      if (!image && (!builtin || !pending.text)) { clearSelection(); if (builtin) notify('这块区域没有可发给阅读助手的内容，请换个位置框选。'); return }
      triggerRef(selection)
    }, () => { if (toRaw(selection.value) === toRaw(pending)) clearSelection() })
  }
  // A framed region: a PDF crop, or a Markdown region (its screenshot plus the text under it).
  if (value?.image || value?.imagePending || value?.rect?.space === 'markdown') {
    selectionAction.value = undefined
    if (!builtin) {
      if (value.captureSource === 'right') void askSelection()
      return
    }
    if (preferences.value.pdf.quickAskOnCapture && active.value) {
      const frame = reader.value?.getCaptureFrame?.(value) || value.captureFrame
      if (frame) {
        captureQuick.value = { documentId: active.value.id, selection: value, frame, pending: false, status: '' }
        monitorCaptureQuick()
      } else notify('选区位置已变化，可在阅读助手中继续提问。')
    } else if (preferences.value.pdf.openAssistantOnCapture) openAssistant(true)
  }
  // 选中文字不再浮出「问 AI」按钮：右键菜单里有「问阅读助手」。
}
function dismissCaptureQuick(clear = false) {
  const current = captureQuick.value
  captureQuick.value = undefined
  if (captureQuickFrame) cancelAnimationFrame(captureQuickFrame)
  captureQuickFrame = 0
  stopCaptureWatch?.(); stopCaptureWatch = undefined
  if (current?.pending && current.ownedRequest && chatState(sourceId(current.documentId)).request === current.ownedRequest) stopChat(sourceId(current.documentId))
  if (clear && current && active.value?.id === current.documentId && toRaw(selection.value) === toRaw(current.selection)) clearSelection()
}
function checkCaptureQuick() {
  captureQuickFrame = 0
  const current = captureQuick.value
  if (!current) return
  if (active.value?.id !== current.documentId || toRaw(selection.value) !== toRaw(current.selection)) { dismissCaptureQuick(); return }
  // Settings covers the capture without changing the underlying attachment.
  if (settingsOpen.value) return
  const frame = reader.value?.getCaptureFrame?.(current.selection)
  // 页面重画、重新排版的一两帧里拿不到位置：稍等再看，确实移出视野（或选区没了）才收起。
  if (!frame) {
    captureQuickMissing ||= performance.now()
    if (performance.now() - captureQuickMissing > 400) dismissCaptureQuick(); else scheduleCaptureCheck()
    return
  }
  captureQuickMissing = 0
  // 排版或窗口尺寸变了（全屏切换、重绘、面板开合）：卡片跟着选区走，而不是直接消失。
  if ([frame.left, frame.top, frame.width, frame.height].some((value, index) => Math.abs(value - [current.frame.left, current.frame.top, current.frame.width, current.frame.height][index]) > .5)) captureQuick.value = { ...current, frame }
}
function scheduleCaptureCheck() { if (!captureQuickFrame) captureQuickFrame = requestAnimationFrame(checkCaptureQuick) }
function monitorCaptureQuick() {
  captureQuickMissing = 0
  if (captureQuickFrame) cancelAnimationFrame(captureQuickFrame)
  captureQuickFrame = 0
  stopCaptureWatch?.()
  const resize = new ResizeObserver(scheduleCaptureCheck)
  const main = document.querySelector('.reading-main')
  if (main) resize.observe(main)
  const stop = reader.value?.watchCapture?.(captureQuick.value!.selection, scheduleCaptureCheck)
  stopCaptureWatch = () => { resize.disconnect(); stop?.() }
  scheduleCaptureCheck()
}
// 窗口尺寸变化（包括全屏切换）、正文滚动（包括重新排版时程序设置的滚动位置）：都只重新定位卡片，
// 选区真的移出视野时由上面的检查收起。
// 阅读区的滚动条只在滚动时显示：滚动中的容器带上 data-scrolling，停下约一秒后去掉。
const scrollingTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>()
const SCROLLEND = 'onscrollend' in window
function markScrolling(event: Event) {
  const element = event.target
  if (!isReaderScroller(element)) return
  // 滚动中只做一件事：第一下打上标记。计时等浏览器报「滚动停了」（scrollend）再开始，不必每个滚动事件都重设一次定时器。
  if (event.type === 'scroll') {
    if (element.dataset.scrolling === undefined) element.dataset.scrolling = ''
    if (scrollingTimers.has(element)) { clearTimeout(scrollingTimers.get(element)); scrollingTimers.delete(element) }
    if (SCROLLEND) return
  }
  clearTimeout(scrollingTimers.get(element))
  scrollingTimers.set(element, setTimeout(() => { scrollingTimers.delete(element); delete element.dataset.scrolling }, 1000))
}
function captureViewportChanged() { if (captureQuick.value) scheduleCaptureCheck() }
function continueCaptureQuick() { dismissCaptureQuick(); openAssistant(true) }
async function askCaptureQuick(question: string) {
  const current = captureQuick.value
  if (!current || current.pending || active.value?.id !== current.documentId) return
  const tabId = current.documentId
  const state = chatState(sourceId(tabId))
  if (state.request) { current.status = '阅读助手正在回答这份文档的上一个问题，点「自己提问」查看。'; captureQuick.value = { ...current }; return }
  const doc = { id: sourceId(tabId), title: active.value.name, kind: active.value.kind }
  const context = { page: current.selection.page, selection: current.selection }
  current.pending = true; current.status = '准备提问…'; captureQuick.value = { ...current }
  // 卡片是在截图编码完成之前弹出的：点得很快时先等截图好。
  if (current.selection.imagePending) {
    await current.selection.imagePending.catch(() => '')
    if (toRaw(captureQuick.value?.selection) !== toRaw(current.selection)) return
  }
  // A quick question is about the framed region only: it sends the screenshot,
  // without the page context, document search or earlier references.
  let accepted = false
  // 输入框里留住的图片（之前的截图）和这一张一起发。
  const keptImages = [...pendingImages(doc.id)]
  const sending = sendChat(doc, context, () => {
    if (active.value?.id === tabId && toRaw(selection.value) === toRaw(context.selection)) openSettings('ai')
  }, () => {
    accepted = true; current.pending = false
    // Do not abort an accepted queued request when removing its capture UI.
    if (captureQuick.value?.documentId === tabId && toRaw(captureQuick.value.selection) === toRaw(context.selection)) {
      captureQuick.value.pending = false; captureQuick.value.ownedRequest = undefined; dismissCaptureQuick()
    }
    consumeSelection({ documentId: tabId, selection: context.selection })
    if (keptImages.length) setPendingImages(doc.id, pendingImages(doc.id).filter(image => !keptImages.includes(image)))
    if (active.value?.id === tabId) openAssistant()
  }, question, { includeSelection: true, includeDocument: false, selectionOnly: true, attachments: keptImages })
  if (captureQuick.value?.documentId === current.documentId) captureQuick.value.ownedRequest = state.request
  try { await sending }
  finally {
    const retained = captureQuick.value
    if (!accepted && retained?.documentId === tabId && toRaw(retained.selection) === toRaw(context.selection)) {
      retained.pending = false; retained.ownedRequest = undefined; retained.status = state.status || '未能发送，请重试。'; captureQuick.value = { ...retained }
    }
  }
}
function selectionChanged() { if (window.getSelection()?.isCollapsed) selectionAction.value = undefined }
function dismissSelectionAction() { selectionAction.value = undefined }
// star：卡片上的星星按钮。构成主义下收藏写入成功后，在它周围迸出几块小方块（M8）。
// 卡片上星星「弹一下」的动画（refine.css 的 .card-star.flash）只在点它收藏的那一下播：挂上 flash，播完摘掉；
// 回到文档库、换分类时重新画出来的已收藏星星没有 flash，不播。
const starFlash = ref(new Set<string>())
async function toggleStar(doc: Doc, star?: EventTarget | null) {
  try {
    const updated = await library.update(sourceId(doc.id), { starred: !doc.starred }); updateMetadata(updated)
    if (updated.starred && star instanceof Element) { starBurst(star); starFlash.value = new Set(starFlash.value).add(doc.id); setTimeout(() => { const next = new Set(starFlash.value); next.delete(doc.id); starFlash.value = next }, 700) }
  }
  catch (error) { notify(reason(error)) }
}
function readingProgress(id: string, value: { page: number; pageCount: number; progress: number }) {
  const tab = tabs.value.find(tab => tab.doc.id === id)
  if (!tab || !value.pageCount) return
  if (captureQuick.value?.documentId === id && captureQuick.value.selection.page !== value.page) dismissCaptureQuick()
  // 排版变了（换页、缩放后重新布局）时，书签在细条上的位置跟着重算。
  if (bookmarks.get(sourceId(id))?.length) bookmarkTick.value++
  const patch = { page: value.page, pageCount: value.pageCount, progress: value.progress }
  // 进度不改变标签内容，保留文档对象，标签条就不用重测位置。
  Object.assign(tab.doc, patch)
  if (active.value?.id === id) active.value = tab.doc
  const local = temporaryDocuments.get(id) || documents.value.find(doc => doc.id === id)
  if (local) Object.assign(local, patch)
  queueProgress(id, patch)
}
function indexText(id: string, text: string, kind: Doc['kind']) {
  if (isCopy(id)) return
  clearTimeout(indexTimers.get(id))
  indexTimers.set(id, setTimeout(() => {
    indexTimers.delete(id)
    if (kind === 'pdf' && isTemporary(id)) return
    void library.index(id, text.slice(0, 2000000)).catch(error => notify(`正文搜索更新失败：${reason(error)}`))
  }, 1200))
}
function clearSelection() { dismissCaptureQuick(); selection.value = undefined; selectionAction.value = undefined; if (currentTab.value) currentTab.value.selection = undefined; window.getSelection()?.removeAllRanges(); reader.value?.clearSelection?.() }
/** 清掉某一栏自己的选区或截图（阅读助手里换掉、留住、删掉截图时）。并排时那一栏不一定是焦点：只动它自己，不碰焦点那一栏。 */
function clearPaneSelection(id: string) {
  if (active.value?.id === id) { clearSelection(); return }
  const tab = tabs.value.find(tab => tab.doc.id === id)
  if (!tab) return
  tab.selection = undefined
  readerInstances.get(id)?.clearSelection?.()
}
function consumeSelection(value: SelectionPayload) {
  // 助手按原编号报告，选区可能来自同书的任一份。
  const tab = tabs.value.find(tab => (tab.doc.id === value.documentId || sourceId(tab.doc.id) === value.documentId) && toRaw(tab.selection) === toRaw(value.selection))
  if (!tab) return
  if (active.value?.id !== tab.doc.id) { clearPaneSelection(tab.doc.id); return }
  tab.selection = undefined
  if (toRaw(selection.value) === toRaw(value.selection)) clearSelection()
}
/** 阅读助手里的引用、参考原文、大纲节点：跳的是助手所属那一栏（并排时不一定是焦点那栏），「跳转前」也记在那一栏上。
 *  和点书签一样，焦点随之移到那一栏，紧接着按 Alt + ← 就回到这本书跳转前的地方。 */
function jump(value: Jump, id = active.value?.id) {
  if (!id) return
  if (active.value?.id !== id && paneVisible(id)) focusPane(id)
  const target = active.value?.id === id ? reader.value : readerInstances.get(id)
  if (originalView(id)) {
    const entry = readerCache.value.find(item => item.id === id)
    if (entry) htmlJumps.set(entry, value)
    changeHtmlView(id, 'reader')
    return
  }
  void target?.jump?.(value)
}
async function addTag() {
  const value = tagInput.value.trim().slice(0, 40)
  const doc = detailsDoc.value
  if (!value || !doc) return
  try { updateMetadata(await library.update(doc.id, { tags: [...new Set([...doc.tags, value])] })); tagInput.value = '' }
  catch (error) { notify(reason(error)) }
}
async function removeTag(value: string) {
  const doc = detailsDoc.value
  if (!doc) return
  try { updateMetadata(await library.update(doc.id, { tags: doc.tags.filter(tag => tag !== value) })) }
  catch (error) { notify(reason(error)) }
}
async function removeDocuments() {
  const targets = removeBatch.value
  if (!targets?.length) return
  removeBatch.value = null
  for (const target of targets) await removeDocument(true, target)
  clearPicked()
  const ids = targets.map(target => target.id)
  undoable(`已移出 ${targets.length} 份文档，原文件还在`, () => bringBack(ids))
}
/** 撤销移出：还没真删的直接拿回来。已经过了时限的拿不回来，说一声。 */
async function bringBack(ids: string[]) {
  let back = 0
  for (const id of ids) if (leaving.has(id)) { clearTimeout(leaving.get(id)?.timer); leaving.delete(id); back++ }
  await refresh()
  if (back < ids.length) throw new Error(back ? `只恢复了 ${back} 份，其余已彻底移出，可重新加入文档库。` : '已彻底移出，可重新加入文档库。')
}
async function removeDocument(quiet = false, target = removeTarget.value) {
  if (!target) return
  try { if (active.value?.id === target.id) rememberReader(); await flushProgress(); await getProgressWrite(target.id); clearTimeout(indexTimers.get(target.id)); indexTimers.delete(target.id); for (const tab of [...tabs.value]) if (sourceId(tab.doc.id) === target.id) closeTab(tab.doc.id); removeTarget.value = null; const id = target.id; leaving.set(id, { kind: target.kind, timer: window.setTimeout(() => reallyRemove(id), REMOVE_AFTER) }); documents.value = documents.value.filter(doc => doc.id !== id); if (!quiet) undoable('已移出文档库，原文件还在', () => bringBack([id])) }
  catch (error) { notify(reason(error)) }
}
let appliedBackground: string | undefined
let glassContrast: ReturnType<typeof installGlassContrast> | undefined
// 铅笔草稿与暖色极简的底板上那个自转的流形 / 训练中的神经网络；构成主义是几个轮换的循环动画（ConstructivistBackground），两者互斥。
// 文档库默认显示，阅读时默认不显示，都听设置里「背景动画」「阅读时也显示」（background/visibility.ts）。液态玻璃不画。
const manifoldVisible = computed(() => backdropScene(effectiveAppearance.value, Boolean(active.value)) === 'manifold')
const machineVisible = computed(() => backdropScene(effectiveAppearance.value, Boolean(active.value)) === 'machine')
function applyTheme() {
  const appearance = effectiveAppearance.value
  const selected = appearance.theme
  theme.value = selected === 'system' ? (systemTheme.matches ? 'dark' : 'light') : selected
  const root = document.documentElement
  if (root.dataset.theme !== theme.value) root.dataset.theme = theme.value
  // 暖色极简与铅笔草稿不用玻璃：按实色材质处理，玻璃运行时（折射、字色采样、镜面环）随之停下。
  const glass = isGlassStyle(appearance.style)
  // 新液态玻璃沿用液态玻璃的全部样式与运行时，只多一个材质标记。
  // 构成主义叠在暖色极简上（主人批过的样子就是这样）：data-style 写 warm，另挂 data-cx；别的风格摘掉 data-cx。
  const constructivist = appearance.style === 'constructivist'
  const style = glass ? 'glass' : constructivist ? 'warm' : appearance.style
  if (root.dataset.style !== style) root.dataset.style = style
  if (constructivist) { if (root.dataset.cx !== 'constructivist') root.dataset.cx = 'constructivist' }
  else if ('cx' in root.dataset) delete root.dataset.cx
  root.dataset.material = appearance.style === 'crystal' ? 'crystal' : 'classic'
  root.dataset.glass = !glass || appearance.glassTransparency === 0 ? 'solid' : 'custom'
  root.style.setProperty('--glass-transparency', String(appearance.glassTransparency / 100))
  // 模糊程度 50% 是默认强度；0 不模糊，100% 为两倍。
  root.style.setProperty('--glass-blur-scale', String(appearance.glassBlur / 50))
  // 边缘高光 100% 是以前的强度，默认 50%。
  root.style.setProperty('--glass-highlight', String(appearance.glassHighlight / 100))
  root.dataset.refraction = glass && appearance.glassRefraction ? 'on' : 'off'
  glassContrast?.setOptions({ legibility: appearance.glassLegibility, compensation: appearance.glassCompensation, tint: appearance.glassTint })
  root.dataset.background = glass && appearance.background ? 'custom' : 'default'
  root.dataset.backdrop = appearance.backdrop
  // Fonts: the interface font replaces the base stack; the reading font defaults to it.
  void registerCustomFonts(appearance.customFonts)
  const uiFont = fontChoices(UI_FONTS, appearance.customFonts).find(item => item.id === appearance.uiFont)
  const readingFont = fontChoices(READING_FONTS, appearance.customFonts).find(item => item.id === appearance.readingFont)
  if (uiFont && uiFont.id !== 'system') { root.style.setProperty('--font', uiFont.stack); root.style.setProperty('--font-display', uiFont.stack) }
  else { root.style.removeProperty('--font'); root.style.removeProperty('--font-display') }
  if (readingFont?.stack) root.style.setProperty('--font-reading', readingFont.stack); else root.style.removeProperty('--font-reading')
  const answerFont = SKETCH_ANSWER_FONTS.find(item => item.id === appearance.sketchAnswerFont)
  if (appearance.style === 'sketch' && answerFont?.stack) root.style.setProperty('--font-answer', answerFont.stack); else root.style.removeProperty('--font-answer')
  const background = glass ? appearance.background?.dataUrl : undefined
  if (background !== appliedBackground) {
    // The settings model accepts only bounded, locally encoded raster data URLs.
    if (background) root.style.setProperty('--custom-workspace-image', `url("${background}")`)
    else root.style.removeProperty('--custom-workspace-image')
    appliedBackground = background
    glassContrast?.setBackground(background ?? null)
  }
  glassContrast?.refresh()
}
async function toggleTheme(event?: MouseEvent) {
  const next = { ...preferences.value, appearance: { ...preferences.value.appearance, theme: theme.value === 'dark' ? 'light' as const : 'dark' as const } }
  const save = async () => { await savePreferences(next); await nextTick() }
  // 主题切换：新主题从按钮处以圆形扩散覆盖旧画面（视图过渡，仅快照，不重排）。
  const start = bindViewTransition()
  if (!start || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    try { await save() } catch (error) { notify(reason(error)) }
    return
  }
  const target = event?.currentTarget instanceof Element ? event.currentTarget.getBoundingClientRect() : undefined
  const x = target ? target.left + target.width / 2 : window.innerWidth - 40, y = target ? target.top + target.height / 2 : 40
  const root = document.documentElement
  root.style.setProperty('--reveal-x', `${x}px`); root.style.setProperty('--reveal-y', `${y}px`)
  root.style.setProperty('--reveal-r', `${Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))}px`)
  let failure: unknown
  // 过渡期间页面不可点击；标记在根元素上，便于界面与检查脚本等待它结束。
  root.dataset.themeTransition = 'running'
  const release = hold()
  const transition = start(async () => { try { await save() } catch (error) { failure = error } })
  try { await transition.finished } catch { /* An interrupted transition still applied the theme. */ }
  finally { delete root.dataset.themeTransition; release() }
  if (failure) notify(reason(failure))
}
async function setDisplay(value: 'grid' | 'list') {
  try { await savePreferences({ ...preferences.value, appearance: { ...preferences.value.appearance, libraryView: value } }) }
  catch (error) { notify(reason(error)) }
}
// 页面视图（单页 / 双页、封面是否单独一页）：所有 PDF 共用一个偏好。
async function setPageLayout(value: { pageLayout: 'single' | 'spread'; coverAlone: boolean }) {
  try { await savePreferences({ ...preferences.value, pdf: { ...preferences.value.pdf, ...value } }) }
  catch (error) { notify(reason(error)) }
}
async function setMarkdownFontSize(value: number) {
  try { await savePreferences({ ...preferences.value, markdown: { ...preferences.value.markdown, fontSize: value } }) }
  catch (error) { notify(reason(error)) }
}
/* 在 Vue 改变面板布局之前锁定阅读区的屏幕位置；新位图与最终布局一起提交。
   窄屏下右侧面板是浮层，不占阅读宽度。 */
watch([sidebarOpen, () => visibleAi.value.length, chromeCollapsed], panelMotion.beforePanelChange, { flush: 'sync' })
function paneResizeStart(element: Element, entering: boolean) { panelMotion.paneResizeStart(element, entering) }
function paneResizeEnd(element: Element, cancelled = false) { panelMotion.paneResizeEnd(element, cancelled) }
function openSettings(tab: typeof settingsTab.value = 'appearance') { settingsTab.value = tab; settingsOpen.value = true }
function aiSettingsSaved(value: any) { configureRequests(value); for (const instance of aiInstances.values()) instance.applySettings?.(value) }
function shortcut(action: keyof typeof preferences.value.shortcuts) { return shortcutLabel(preferences.value.shortcuts[action]) }
// Bound shortcuts only, for the hover tooltips (data-tip-key); disabled ones show no key.
const tipKeys = computed<Record<string, string>>(() => Object.fromEntries(Object.entries(preferences.value.shortcuts).filter(([, value]) => value).map(([action, value]) => [action, shortcutLabel(value)])))
function tipKey(action: keyof typeof preferences.value.shortcuts) { return tipKeys.value[action] || undefined }
// 发布到 GitHub Releases 的新版本：启动后与每隔几小时检查一次，可在设置里关闭或改收测试版。
watch(() => `${preferences.value.updates.autoCheck}|${preferences.value.updates.prerelease}`, () => startAutoCheck({ enabled: isDesktop && preferences.value.updates.autoCheck, includePrerelease: preferences.value.updates.prerelease }), { immediate: true })
// 换界面风格时整屏交叉淡化（视图过渡，只合成两张快照）；其余外观改动直接生效。
let appliedStyle: string | undefined
function applyAppearance() {
  const style = effectiveAppearance.value.style, root = document.documentElement
  const start = bindViewTransition()
  const animate = appliedStyle !== undefined && appliedStyle !== style && start && !root.dataset.themeTransition && !root.dataset.viewSwitch && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  appliedStyle = style
  if (!animate) { applyTheme(); return }
  root.dataset.viewSwitch = 'style'
  const transition = start(async () => { applyTheme(); await nextTick() })
  void transition.finished.catch(() => {}).finally(() => { delete root.dataset.viewSwitch })
}
watch(effectiveAppearance, () => { applyAppearance(); display.value = effectiveAppearance.value.libraryView }, { immediate: true })
// A tab may mount its reader while several panels are still transitioning.
watch(reader, value => {
  panelMotion.holdMountedReader(value)
  if (!value) splitPicker.value = undefined
  if (value && active.value?.id === findPendingDocument) { value.focusSearch?.(); findPendingDocument = undefined }
})
watch(search, value => {
  if (value && focusSearchPending) { value.focus(); focusSearchPending = false }
})
// 教程每次启动在右下角弹出一个小的提醒窗，点它展开成完整的教程；直到在教程里勾上「不再自动弹出」。平时从设置里打开。
let tourTimer: ReturnType<typeof setTimeout> | undefined
// 有功能用着本机 Codex：打开应用就自己检查登录、读模型名单，不用每次去设置里点。没连上只提示一次。
onMounted(() => setTimeout(async () => {
  const { loadAiSettings, translationSettings, explainSettings, visualSettings, askSettings, predictSettings } = await import('./ai/settings.mjs')
  const main: any = loadAiSettings()
  const used = (provider: string) => [main, translationSettings(main), explainSettings(main), visualSettings(main), askSettings(main), predictSettings(main)].some((item: any) => item?.provider === provider)
  const { checkCodex, codexCheck, checkAntigravity, antigravityCheck } = await import('./ai/native-models')
  if (used('codex') && !(await checkCodex()) && codexCheck.state === 'failed') notify(codexCheck.text)
  if (used('antigravity') && !(await checkAntigravity()) && antigravityCheck.state === 'failed') notify(antigravityCheck.text)
}, 1200))
onMounted(() => { if (!loadTour().hidden) tourTimer = setTimeout(() => { if (!tourOpen.value) { tourFull.value = false; tourOpen.value = true } }, 1400) })
async function openTour() { settingsOpen.value = false; tourOpen.value = false; await nextTick(); tourFull.value = true; tourOpen.value = true }
onBeforeUnmount(() => clearTimeout(tourTimer))
watch(settingsOpen, value => { nudgeGlassMotion(560); if (!value && captureQuick.value) monitorCaptureQuick() })
watch(assistantMode, mode => { if (mode !== 'builtin') dismissCaptureQuick() })
watch(() => preferences.value.pdf.quickAskOnCapture, value => { if (!value) dismissCaptureQuick() })

// ---- Esc 停止回答 ----
// 只有 Esc 算在助手栏（主对话或附属对话）、翻译栏头上时才停它：焦点在它里面，或者焦点掉到了 body、而最近一次点 / 聚焦的是它
// （ui/escape.ts 的 createEscapeOwner）。焦点在书页、缩略图栏、目录、文档库这些地方时，Esc 只做那一块自己的事，回答接着写。
const escapeOwner = createEscapeOwner<EventTarget>(node => !(node instanceof Element) || node === document.body || node === document.documentElement, (outer, inner) => outer instanceof Node && inner instanceof Node && outer.contains(inner), node => node instanceof Node && !node.isConnected)
// 点在助手栏、附属对话、翻译栏、小卡片里，记它们的根（ui/escape.ts 的 escapeRoot）：里面的编辑框、菜单被 Esc 收掉、焦点掉到 body 以后，仍算这一块的。
const touchEscape = (event: Event) => escapeOwner.touch(event.target instanceof Element ? escapeRoot(event.target) : event.target, event.type === 'focusin')
// 返回停它的办法（还没停），没有可停的返回 null。助手收起、看不见时在后台写的回答不算。
function answerStopper(owner: EventTarget | null): (() => void) | null {
  const element = owner instanceof Element ? owner : null
  if (!element) return null
  const translateEl = element.closest<HTMLElement>('.translate-pane')
  if (translateEl) {
    const running = translator.items.filter(item => item.status === 'running')
    return translator.open && translateEl.offsetParent && running.length ? () => { for (const item of running) stopTranslation(item.id) } : null
  }
  const key = element.closest<HTMLElement>('[data-panel-key^="ai:"]')?.dataset.panelKey
  return (key && aiInstances.get(key)?.escapeStop?.(element)) || null
}
/** 这一下 Esc 归一张没钉住的小卡片（焦点在卡片里，或最近一次点 / 聚焦的是它）：关掉它，返回 true。
 *  光是鼠标悬停不算：悬停预览照旧鼠标移开自己收，点进预览里面再按 Esc 才收。钉住的不受 Esc 影响。 */
function escapeCard(event: KeyboardEvent) {
  const owner = escapeOwner.owner(event.target), card = owner instanceof Element ? looseCard(owner) : null
  if (!(card instanceof HTMLElement)) return false
  if (card.classList.contains('page-peek')) {
    const id = card.closest<HTMLElement>('.reader-pane[data-pane-id]')?.dataset.paneId
    ;(id ? readerInstances.get(id) : reader.value)?.dismissPeek?.()
  } else if (card.classList.contains('explain-card')) {
    const item = explainCards.find(item => item.id === card.dataset.cardId)
    if (item) closeCard(item)
  } else closeHoverTranslation()
  return true
}
/** Esc 的第二级（在关菜单、弹层、改名、取消框选这些之后，退出放映、全屏之前）：停正在生成的回答。返回 true 表示这一下 Esc 到此为止。
 *  按住 Esc 时自动重复的那几下到不了这里（ui/escape.ts 的 installEscapeRepeatGuard 先拦下了），停下之后一直按着也不会去退出放映、全屏。 */
function escapeAnswer(event: KeyboardEvent) {
  const stop = answerStopper(escapeOwner.owner(event.target))
  if (!stop) return false
  event.preventDefault(); stop()
  return true
}
/** 并排阅读时 Esc 先问 Esc 算在头上的那一侧（焦点在它里面，或最近一次点的是它），它没事可做再问当前那一侧。 */
function askReaders(event: KeyboardEvent, ask: (reader: any) => boolean | undefined) {
  const owner = escapeOwner.owner(event.target), id = owner instanceof Element ? owner.closest<HTMLElement>('.reader-pane[data-pane-id]')?.dataset.paneId : undefined
  const side = id ? readerInstances.get(id) : undefined
  return !!(side && ask(side)) || (reader.value !== side && !!reader.value && !!ask(reader.value))
}
function keydown(event: KeyboardEvent) {
  if (htmlQuestion.value) {
    if (event.key === 'Escape') { event.preventDefault(); chooseHtml(preferences.value.html.mode) }
    return
  }
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    if (autoMenu.value) { autoRead.closeMenu(); event.preventDefault() }
    else if (settingsOpen.value) { settingsOpen.value = false; event.preventDefault() }
    else if (splitPicker.value) { splitPicker.value = undefined; event.preventDefault() }
    // 收起卡片但保留截图：之后自己在阅读助手里提问，截图仍在输入框上方。
    else if (captureQuick.value) { dismissCaptureQuick(); event.preventDefault() }
    // 两个确认框同时有时，屏幕上显示的是批量那一个：先关它。
    else if (removeBatch.value) { removeBatch.value = null; event.preventDefault() }
    else if (removeTarget.value) { removeTarget.value = null; event.preventDefault() }
    else if (detailsId.value) { detailsId.value = ''; event.preventDefault() }
    else if (!active.value && batchTag.value !== null) { batchTag.value = null; event.preventDefault() }
    else if (!active.value && picked.value.size) { clearPicked(); event.preventDefault() }
    else if (askReaders(event, item => item.cancelCapture?.())) event.preventDefault()
    // 没钉住的小卡片（快速解释、划词翻译、书内链接的预览）：只有这一下 Esc 归它才关它；焦点在书页、助手、栏里时不碰。
    else if (escapeCard(event)) event.preventDefault()
    // 助手栏 / 翻译栏有焦点、正在生成：这一下只停它（和点「停止」一样，写好的部分留着），不再去退出放映、全屏。
    else if (escapeAnswer(event)) return
    else if (presenting.value) { event.preventDefault(); void reader.value?.stopPresenting?.() }
    else if (fullscreen.value) { event.preventDefault(); void exitFullscreen() }
    return
  }
  // Ctrl + Z：撤销刚才的删除。输入框里是它自己的撤销；标记工具开着时归它管（它会先拦下这一下）。
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyZ' && undoSteps.length && !managerOpen.value && !settingsOpen.value && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) { setTimeout(() => { if (!event.defaultPrevented) void undoLast() }, 0); return }
  // F5 和演示软件一样：开始 / 退出放映（只对 PDF）；在别处也拦下，不让它刷新整个界面。
  if (event.key === 'F5' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    event.preventDefault()
    if (!event.repeat && supportsShortcut('togglePresenting') && !settingsOpen.value) void reader.value?.togglePresenting?.()
    return
  }
  const binding = shortcutFromEvent(event)
  // 文档库：Ctrl+A 全选，Delete 移除选中的文档（焦点在输入框里时不管）。
  if (!active.value && !settingsOpen.value && !detailsId.value && !removeTarget.value && !removeBatch.value && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyA' && libraryRows.value.length) { event.preventDefault(); pickAll(); return }
    if (event.key === 'Delete' && picked.value.size) { event.preventDefault(); removePicked(); return }
  }
  if (settingsOpen.value || removeTarget.value || removeBatch.value || detailsId.value) {
    if (binding && ['Ctrl+KeyF', 'F11', preferences.value.shortcuts.find, preferences.value.shortcuts.fullscreen].includes(binding)) event.preventDefault()
    return
  }
  if (captureQuick.value) {
    if (binding || ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) event.preventDefault()
    return
  }
  let action = matchShortcut(event, preferences.value)
  if (!action && active.value) {
    const candidate = matchShortcut(event, preferences.value, { scope: 'ai' })
    if (candidate === 'aiStop' || (event.target instanceof Element && event.target.closest('.ai-pane:not(.web-pane)'))) action = candidate
  }
  if (!action) {
    if (binding === 'Ctrl+KeyF' || binding === 'F11') event.preventDefault()
    return
  }
  if (event.repeat && !['zoomIn', 'zoomOut', 'previousPage', 'nextPage'].includes(action)) { event.preventDefault(); return }
  if (['outline', 'fitWidth', 'zoomOut', 'zoomIn', 'previousPage', 'nextPage', 'capture', 'split', 'inkPen', 'inkHighlighter', 'inkUnderline', 'bookmark', 'bookmarkPrev', 'bookmarkNext', 'jumpBack'].includes(action) && !active.value) return
  if (action === 'fitWidth' && !supportsShortcut('fitWidth')) return
  if (action === 'autoRead' && !reader.value?.autoReadTarget) return
  if (action === 'nextPage' || action === 'previousPage') autoRead.manual()
  event.preventDefault()
  switch (action) {
    case 'import': void importDocuments(); break
    case 'fullscreen': void toggleFullscreen(); break
    case 'find':
      if (active.value) {
        if (reader.value) reader.value.focusSearch?.()
        else findPendingDocument = active.value.id
      } else search.value?.focus()
      break
    case 'search':
      focusSearchPending = true
      libraryShown.value = true
      if (active.value) closeReader()
      else if (search.value) { search.value.focus(); focusSearchPending = false }
      break
    case 'settings': openSettings(); break
    case 'translate': translateSelection(); break
    case 'sidebar': toggleSidebar(); break
    case 'chrome': if (chromeCollapsed.value) expandChrome(); else collapseChrome(); break
    case 'ai': if (active.value) toggleAssistant(); break
    case 'nextTab': moveTab(1); break
    case 'previousTab': moveTab(-1); break
    case 'closeTab': if (active.value) closeTab(active.value.id); break
    case 'split': toggleSplitPicker(); break
    case 'outline': reader.value?.toggleOutline?.(); break
    case 'autoRead': autoRead.toggle(); break
    case 'fitWidth': reader.value?.fitWidth?.(); break
    case 'zoomOut': reader.value?.zoomOut?.(); break
    case 'zoomIn': reader.value?.zoomIn?.(); break
    case 'previousPage': reader.value?.previousPage?.(); break
    case 'nextPage': reader.value?.nextPage?.(); break
    case 'capture': reader.value?.toggleCapture?.(); break
    // 标记工具：按一次进入标记并选中这支笔，再按同一个键退出标记。
    case 'bookmark': addBookmarkHere(); break
    case 'bookmarkPrev': stepBookmark(-1); break
    case 'bookmarkNext': stepBookmark(1); break
    case 'jumpBack': jumpBack(); break
    case 'inkPen': reader.value?.pickInk?.('pen'); break
    case 'inkHighlighter': reader.value?.pickInk?.('highlighter'); break
    case 'inkUnderline': reader.value?.pickInk?.('underline'); break
    case 'aiSend': assistantFor(event.target)?.send(); break
    case 'aiStop': if (active.value) stopChat(sourceId(active.value.id)); break
  }
}
let wheelTimer: ReturnType<typeof setTimeout> | undefined
let wheelAction: 'zoomIn' | 'zoomOut' | undefined
let wheelTime = 0
// Markdown zooms around the cursor; the PDF reader ignores the point.
let wheelPoint: { x: number; y: number } | undefined
function clearWheelZoom() { clearTimeout(wheelTimer); wheelTimer = undefined; wheelAction = undefined; wheelTime = 0 }
function applyWheelZoom() {
  wheelTimer = undefined
  const action = wheelAction; wheelAction = undefined
  if (!action || !active.value || !reader.value || settingsOpen.value || removeTarget.value) return
  wheelTime = performance.now(); reader.value[action]?.(wheelPoint)
}
// 触控板（两指捏合、按住 Ctrl 两指滑）到页面里是一串很小的 Ctrl+滚轮：攒够一档再缩放一次，手指张开多少就放大多少，不会一捏就飞出去。
const PINCH_STEP = 8
let pinch = 0, pinchAt = 0
function wheel(event: WheelEvent) {
  if (captureQuick.value && !settingsOpen.value) { event.preventDefault(); return }
  if (event.target instanceof Element && event.target.closest('.graph-stage')) return
  const inReader = active.value && reader.value && !settingsOpen.value && !removeTarget.value && event.target instanceof Element && event.target.closest('.reading-main')
  const action = inReader ? matchWheelShortcut(event, preferences.value) : null
  // 捏合手势一律由页面自己接住：不处理的话浏览器会把整个界面放大。
  if (event.ctrlKey && event.cancelable) event.preventDefault()
  if (!action || !active.value) return
  event.preventDefault()
  if (Math.abs(event.deltaY) < 40) {
    const now = performance.now()
    if (now - pinchAt > 400 || pinch * event.deltaY < 0) pinch = 0
    pinchAt = now; pinch += event.deltaY
    if (Math.abs(pinch) < PINCH_STEP) return
    pinch = 0
  }
  const pane = (event.target as Element).closest<HTMLElement>('[data-pane-id]')?.dataset.paneId
  if (pane && pane !== active.value.id) focusPane(pane)
  wheelAction = action
  wheelPoint = { x: event.clientX, y: event.clientY }
  const elapsed = performance.now() - wheelTime
  if (elapsed >= 60) { clearTimeout(wheelTimer); applyWheelZoom() }
  else if (!wheelTimer) wheelTimer = setTimeout(applyWheelZoom, 60 - elapsed)
}
let dragDepth = 0
let stopDropListening: (() => void) | undefined
let disposed = false
function fileDrag(event: DragEvent) { return !isDesktop && [...(event.dataTransfer?.types || [])].includes('Files') }
function dragEnter(event: DragEvent) { if (fileDrag(event)) { event.preventDefault(); dragDepth++; draggingFiles.value = true } }
function dragOver(event: DragEvent) { if (fileDrag(event)) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; draggingFiles.value = true } }
function dragLeave(event: DragEvent) { if (fileDrag(event) && (--dragDepth <= 0 || !event.relatedTarget)) { dragDepth = 0; draggingFiles.value = false } }
function fileDrop(event: DragEvent) {
  if (!fileDrag(event)) return
  event.preventDefault(); dragDepth = 0; draggingFiles.value = false
  void dropDocuments([...(event.dataTransfer?.files || [])])
}
async function listenForFileDrop() {
  if (!isDesktop) return
  try {
    const { getCurrentWebview } = await import('@tauri-apps/api/webview')
    const unlisten = await getCurrentWebview().onDragDropEvent(event => {
      if (disposed) return
      const value = event.payload
      if (value.type === 'enter') draggingFiles.value = value.paths.some(path => documentKind(path))
      else if (value.type === 'leave') draggingFiles.value = false
      // 桌面版拖放只给文件路径：图片请走阅读助手的「添加图片」或粘贴，不当成文档导入。
      else if (value.type === 'drop') {
        if (value.paths.length && value.paths.every(path => /\.(png|jpe?g|webp|gif)$/i.test(path))) { draggingFiles.value = false; notify('图片不能加入文档库。要发给阅读助手，请在输入框旁点「添加图片」，或复制后粘贴。') }
        else void dropDocuments(value.paths)
      }
    })
    if (disposed) unlisten(); else stopDropListening = unlisten
  } catch (error) { notify(`无法接收拖入的文件：${reason(error)}`) }
}
defineExpose({ reader, getReaderCacheStats })
// 复制带公式的文字时，剪贴板里放 TeX 源码，不是一列拆开的符号。
const stopFormulaCopy = installFormulaCopy()
onBeforeUnmount(stopFormulaCopy)
onMounted(async () => {
  glassContrast = installGlassContrast(document.getElementById('app')!)
  glassContrast.setOptions({ legibility: effectiveAppearance.value.glassLegibility, compensation: effectiveAppearance.value.glassCompensation, tint: effectiveAppearance.value.glassTint })
  glassContrast.setBackground(appliedBackground ?? null)
  document.addEventListener('keydown', keydown)
  document.addEventListener('pointerdown', touchEscape, true); document.addEventListener('focusin', touchEscape, true)
  document.addEventListener('contextmenu', appContextMenu)
  document.addEventListener('pointerdown', rightDown, true)
  document.addEventListener('pointermove', rightMove, true)
  document.addEventListener('mouseup', autoTranslate)
  document.addEventListener('mousedown', middleDown)
  document.addEventListener('auxclick', middleClick)
  document.addEventListener('mouseup', hintOnSelection)
  document.addEventListener('mouseup', prewarmOnSelection)
  document.addEventListener('pointerdown', sideOutside, true)
  document.addEventListener('pointerdown', menuPointerDown, true)
  stopExplainEvents = listenExplainEvents(openAiSettings, explainMenu)
  document.addEventListener('wheel', wheel, { capture: true, passive: false })
  document.addEventListener('dragenter', dragEnter)
  document.addEventListener('dragover', dragOver)
  document.addEventListener('dragleave', dragLeave)
  document.addEventListener('drop', fileDrop)
  void listenForFileDrop()
  document.addEventListener('selectionchange', selectionChanged)
  document.addEventListener('scroll', dismissSelectionAction, true)
  document.addEventListener('scroll', captureViewportChanged, true)
  document.addEventListener('scroll', markScrolling, true)
  document.addEventListener('scrollend', markScrolling, true)
  window.addEventListener('resize', dismissSelectionAction)
  window.addEventListener('resize', captureViewportChanged)
  systemTheme.addEventListener('change', applyTheme)
  try { await loadPreferences() } catch (error) { notify(`设置加载失败：${reason(error)}`) }
  // 打开应用时先只看到底板（流形或机器），文档库收着；点「文档库」再展开。
  if (!active.value && (manifoldVisible.value || machineVisible.value)) libraryShown.value = false
  const recovering = await recoveryIds()
  await Promise.all([loadLibraryOrder(), markOrderReady, loadGroups(), loadFolds()])
  try {
    await loadTemporary({ updateLocal, refresh, isOpen: id => tabs.value.some(tab => sourceId(tab.doc.id) === id), forgetDocument })
    await sweepTemporary(Date.now(), new Set(recovering))
  } catch (error) { notify(`文档库加载失败：${reason(error)}`) }
  void loadCovers()
  await refresh()
  if (recovering) await recoverSession(recovering)
  connectImports(openImported)
  void externalPdf.start()
  setTimeout(() => { void organizeBacklog() }, 12000)
  // 空闲时载入常用面板的代码和样式，首次打开时只挂载内容。
  const preload = () => {
    const assistant = preferences.value.assistant
    const site = assistantToPreload(assistant)
    if (site) void web.preload(site, assistant.customUrl)
    void import('./components/AiPane.vue')
    void import('./components/ExplainCard.vue')
    void import('./components/SettingsDialog.vue')
    void import('./components/MarkdownReader.vue')
  }
  if ('requestIdleCallback' in window) requestIdleCallback(preload, { timeout: 4000 }); else setTimeout(preload, 2500)
})
// ---- 页面崩溃后的恢复 ----
// 打开着哪些文档记在 sessionStorage：它在页面重新载入后还在，正常关掉再打开应用时是空的。
// 页面进程崩溃、宿主自动重新载入后，按这份记录把文档重新打开（阅读位置本来就按文档存着）。
const SESSION_KEY = 'kaizhi.session.v1'
const sessionTabs = computed(() => [...new Set(tabs.value.map(tab => sourceId(tab.doc.id)))]
  .filter(id => !browserTabs.has(id) || !isTemporary(id)))
watch([sessionTabs, () => sourceId(active.value?.id)], ([ids, selected]) => {
  const active = selected && ids.includes(selected) ? selected : null
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ tabs: ids, active })) } catch { /* 存不了就算了 */ }
})
function readSession(): { tabs: string[]; active: string | null } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || '{}')
    return {
      tabs: Array.isArray(saved?.tabs) ? saved.tabs.filter((id: unknown) => typeof id === 'string') : [],
      active: typeof saved?.active === 'string' ? saved.active : null,
    }
  } catch { return { tabs: [], active: null } }
}
async function forgetDocument(id: string) {
  clearTimeout(indexTimers.get(id))
  indexTimers.delete(id)
  forgetPassword(id)
  rightCaptureDocs.value.delete(id)
  forgetLocal(RIGHT_CAPTURE_KEY, id)
  const saved = readSession()
  const removed = removeId(saved.tabs, id)
  if (removed || saved.active === id) {
    if (saved.active === id) saved.active = null
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(saved))
  }
  removeId(libraryOrder.value, id)
  removeId(markOrder.value, id)
  await forgetSetting(LIBRARY_ORDER_KEY, id)
  await forgetSetting(MARK_ORDER_KEY, id)
  await forgetProgress(id)
}
async function recoveryIds() {
  const failure = await renderGuard.recovered()
  if (!failure) return
  const saved = readSession()
  const ids = saved.tabs.filter(id => id !== saved.active)
  if (saved.active) ids.push(saved.active)
  return ids
}
async function recoverSession(ids: string[]) {
  for (const id of ids) { const doc = documentById(id); if (doc) await openDocument(doc) }
  notify(ids.length ? '页面出错后已重新载入，文档已重新打开。' : '页面出错后已重新载入。')
}
onBeforeUnmount(() => { document.removeEventListener('pointerdown', rightDown, true); document.removeEventListener('pointermove', rightMove, true); document.removeEventListener('mouseup', autoTranslate); document.removeEventListener('mousedown', middleDown); document.removeEventListener('auxclick', middleClick); document.removeEventListener('mouseup', hintOnSelection); document.removeEventListener('mouseup', prewarmOnSelection); document.removeEventListener('pointerdown', sideOutside, true); stopExplainEvents(); closeLooseCards(); stopAutoCheck(); clearTimeout(enteringTimer); disposed = true; ++openEpoch; dismissCaptureQuick(); stopDropListening?.(); clearWheelZoom(); readerInstances.clear(); glassContrast?.dispose(); document.removeEventListener('keydown', keydown); document.removeEventListener('pointerdown', touchEscape, true); document.removeEventListener('focusin', touchEscape, true); document.removeEventListener('contextmenu', appContextMenu); document.removeEventListener('wheel', wheel, true); document.removeEventListener('dragenter', dragEnter); document.removeEventListener('dragover', dragOver); document.removeEventListener('dragleave', dragLeave); document.removeEventListener('drop', fileDrop); document.removeEventListener('selectionchange', selectionChanged); document.removeEventListener('scroll', dismissSelectionAction, true); document.removeEventListener('scroll', captureViewportChanged, true); window.removeEventListener('resize', dismissSelectionAction); window.removeEventListener('resize', captureViewportChanged); closeAllChats(); forgetAllPasswords(); systemTheme.removeEventListener('change', applyTheme); flushProgress(); for (const timer of indexTimers.values()) clearTimeout(timer); clearTimeout(queryTimer); clearTimeout(toastTimer) })
</script>

<template>
  <div class="app-shell" :class="{ 'sidebar-collapsed': !sidebarOpen, 'has-reader': active, 'chrome-collapsed': chromeCollapsed }">
    <i v-if="markBand" class="mark-band" :style="{ left: `${markBand.left}px`, top: `${markBand.top}px`, width: `${markBand.width}px`, height: `${markBand.height}px` }"></i>
    <ManifoldDoodle v-if="manifoldVisible" :shapes="effectiveAppearance.manifold.shapes" :covered="sceneCovered" />
    <ConstructivistBackground v-if="machineVisible" :loops="effectiveAppearance.manifold.loops" :covered="sceneCovered" />
    <Transition name="chrome-tag"><button v-if="chromeCollapsed" class="chrome-tag" data-tip="展开顶栏与侧栏" :data-tip-key="tipKey('chrome')" aria-label="展开顶栏与侧栏" @click="expandChrome"><AppIcon name="chevron-right" :size="14" /></button></Transition>
    <Transition name="sidebar" @before-enter="paneResizeStart($event, true)" @before-leave="paneResizeStart($event, false)" @after-enter="paneResizeEnd" @after-leave="paneResizeEnd" @enter-cancelled="paneResizeEnd($event, true)" @leave-cancelled="paneResizeEnd($event, true)">
    <aside ref="sidebarEl" class="app-sidebar" v-if="sidebarOpen" tabindex="-1" data-glass-interactive="panel" @pointerdown="sidePointerDown" @keydown="sideKeydown">
      <button class="brand" @click="chooseCategory('all')" aria-label="返回文档库"><span class="brand-symbol"><svg width="26" height="26" viewBox="200 130 624 700" aria-hidden="true"><path d="M220 418c118-52 214-44 278 22v372c-66-56-162-66-278-24z" fill="#fff" /><path d="M804 418c-118-52-214-44-278 22v372c66-56 162-66 278-24z" fill="#fff" fill-opacity=".62" /><path d="M512 150c11 92 41 122 133 133-92 11-122 41-133 133-11-92-41-122-133-133 92-11 122-41 133-133z" fill="#fff" /></svg></span><span>开智</span></button>
      <button class="import-button" data-tip="加入 PDF / Markdown / HTML 文档" :data-tip-key="tipKey('import')" @click="importDocuments" :disabled="importing" aria-label="加入文档"><AppIcon name="plus" :size="18" />{{ importing ? '正在加入…' : '加入文档' }}<kbd v-if="preferences.shortcuts.import">{{ shortcut('import') }}</kbd></button>
      <nav v-liquid-selection="{ radius: 'var(--r-control)' }" class="workspace-nav" aria-label="文档分类">
        <button :class="{ selected: category === 'all' && !groupFilter }" @click="chooseCategory('all')"><AppIcon name="library" :size="18" />全部文档<span>{{ documents.length }}</span></button>
        <button :class="{ selected: category === 'recent' }" @click="chooseCategory('recent')"><AppIcon name="clock" :size="18" />最近阅读</button>
        <button :class="{ selected: category === 'starred' }" @click="chooseCategory('starred')"><AppIcon name="star" :size="18" />我的收藏<span>{{ starredCount }}</span></button>
        <button :class="{ selected: category === 'learn' }" @click="chooseCategory('learn')"><AppIcon name="sparkle" :size="18" />学习进度<span>{{ Object.keys(sessions).length }}</span></button>
      </nav>
      <div class="tag-heading group-heading"><p class="sidebar-label">分组</p><button type="button" class="group-add" aria-label="新建分组" data-tip="新建分组" :aria-expanded="groupEditing === 'new'" @pointerdown="groupAddDown" @click="toggleNewGroup"><AppIcon name="plus" :size="14" /></button></div>
      <nav v-liquid-selection="{ radius: 'var(--r-control)' }" class="tag-nav group-nav" aria-label="文档分组">
        <template v-for="group in groups" :key="group.id">
          <form v-if="groupEditing === group.id" class="group-edit" @submit.prevent="commitGroup(true)"><input v-model="groupName" maxlength="40" aria-label="分组名称" @vue:mounted="({ el }: any) => { el.focus(); el.select() }" @blur="blurGroup" @keydown.esc.stop="cancelGroup" /></form>
          <button v-else :class="{ selected: groupFilter === group.id, picked: pickedGroups.has(group.id) }" :data-group-id="group.id" @click="groupClick(group.id, $event)" @dblclick="editGroup(group.id, group.name)" @keydown.f2.prevent="editGroup(group.id, group.name)"><AppIcon name="folder" :size="16" />{{ group.name }}<span>{{ groupCount(group.id) }}</span></button>
        </template>
        <form v-if="groupEditing === 'new'" class="group-edit" @submit.prevent="commitGroup(true)"><input v-model="groupName" maxlength="40" placeholder="分组名称" aria-label="新分组的名称" @vue:mounted="({ el }: any) => el.focus()" @blur="blurGroup" @keydown.esc.stop="cancelGroup" /></form>
        <p v-else-if="!groups.length" class="tag-empty" data-tip="单击 + 新建分组，右键文档放入分组">还没有分组</p>
      </nav>
      <div class="tag-heading"><p class="sidebar-label">书签<span v-if="bookmarkTotal" class="mark-total">{{ bookmarkTotal }}</span></p><AppIcon name="bookmark" :size="14" /></div>
      <nav ref="markNav" class="mark-nav" aria-label="全部书签">
        <section v-for="group in bookmarkGroups" :key="group.doc.id" class="mark-group" :class="{ 'reorder-lifted': reorderMarks.dragging.value === group.doc.id }" :data-reorder-id="group.doc.id" @pointerdown="markGroupDown($event, group.doc.id)">
          <p class="mark-book" :data-tip="`${group.doc.name} · 按住拖动调整顺序`">{{ stemOf(group.doc.name) }}</p>
          <button v-for="item in group.marks" :key="item.mark.id" type="button" class="mark-row" :class="{ picked: pickedMarks.has(markKey(group.doc.id, item.mark.id)) }" :data-key="markKey(group.doc.id, item.mark.id)" :data-tip="`${item.art.name} · ${item.where}`" @click="markClick(group.doc, item.mark, $event)" @contextmenu.prevent.stop="markMenu(group.doc, item.mark, $event)"><svg class="mark-art" viewBox="0 0 96 40" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" v-html="item.art.svg" /><small>{{ item.where }}</small><span class="mark-name">{{ item.mark.name }}</span></button>
        </section>
        <p v-if="!bookmarkGroups.length" class="tag-empty" :data-tip="shortcut('bookmark') ? `阅读时按 ${shortcut('bookmark')} 加书签` : '阅读时右键加书签'">还没有书签</p>
      </nav>
      <div class="sidebar-spacer"></div>
      <div v-if="effectiveAppearance.style === 'sketch'" class="sidebar-doodle" aria-hidden="true"></div>
      <div class="sidebar-bottom"><button @click="openSettings()" aria-label="设置"><AppIcon name="settings" :size="17" /><span>设置</span></button><button class="icon-button" @click="toggleTheme($event)" :data-tip="theme === 'dark' ? '切换浅色主题' : '切换深色主题'" :aria-label="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"><AppIcon :name="theme === 'dark' ? 'sun' : 'moon'" :size="17" /></button></div>
    </aside>
    </Transition>

    <Transition name="translate-pane" @before-enter="paneResizeStart($event, true)" @before-leave="paneResizeStart($event, false)" @after-enter="paneResizeEnd" @after-leave="paneResizeEnd" @enter-cancelled="paneResizeEnd($event, true)" @leave-cancelled="paneResizeEnd($event, true)">
      <div v-if="translator.open" class="translate-column" :class="{ right: translateSide === 'right', moving: translateMove && Math.abs(translateMove.dx) >= 8, 'drop-other': translateMove && translateMove.target !== translateSide }" :style="{ '--translate-width': `${translateWidth}px`, '--translate-dx': `${translateMove?.dx || 0}px` }"><div class="translate-resizer" role="separator" aria-orientation="vertical" aria-label="拖动调整翻译栏宽度" data-tip="拖动调整宽度，双击恢复" @pointerdown.stop="startTranslateDrag" @pointermove="moveTranslateDrag" @pointerup="endTranslateDrag" @pointercancel="endTranslateDrag" @lostpointercapture="endTranslateDrag" @dblclick="resetTranslateWidth" /><TranslatePane ref="translatePane" :shortcut="preferences.shortcuts.translate ? shortcut('translate') : ''" @close="translator.open = false" @settings="openSettings('ai')" @grab="startTranslateMove" /></div>
    </Transition>

    <main class="app-main">
      <Transition name="topbar" @before-enter="paneResizeStart($event, true)" @before-leave="paneResizeStart($event, false)" @after-enter="paneResizeEnd" @after-leave="paneResizeEnd" @enter-cancelled="paneResizeEnd($event, true)" @leave-cancelled="paneResizeEnd($event, true)">
      <header v-show="!chromeCollapsed" class="app-topbar" :class="{ 'with-tabs': tabs.length }" data-glass-interactive="panel">
        <button class="icon-button sidebar-toggle" @click="toggleSidebar" data-tip="显示 / 隐藏侧栏" :data-tip-key="tipKey('sidebar')" aria-label="切换侧栏" :aria-expanded="sidebarOpen"><AppIcon name="panel" :size="18" /></button>
        <FileTabs v-if="tabs.length" :tabs="fileTabs" :active-id="active?.id" :group="group" :visible="paneIds" @select="selectTab" @close="closeTab" @library="toggleLibrary" :library-open="libraryShown" @menu="tabMenu" @drag="tabDrag" @reorder="reorderTabs" />
        <button v-else class="breadcrumb breadcrumb-toggle" :class="{ open: libraryShown }" :aria-pressed="libraryShown" :data-tip="libraryShown ? '收起文档库' : '打开文档库'" @click="toggleLibrary"><AppIcon name="library" :size="15" /><b>{{ libraryShown ? currentTitle : '文档库' }}</b></button>
        <div class="topbar-actions">
          <ClockChip :collapsed="chromeCollapsed" />
          <!-- 阅读助手居中，左右各两枚：左边是和这份文档有关的（收藏、翻译），右边是和窗口有关的（收起顶栏、全屏）；设置单独放在最右。 -->
          <template v-if="active"><button class="icon-button" :class="{ 'is-starred': active.starred }" @click="toggleStar(active)" :data-tip="active.starred ? '取消收藏' : '收藏文档'" :aria-label="active.starred ? '取消收藏' : '收藏文档'"><AppIcon name="star" :size="18" /></button><button class="icon-button translate-toggle" :class="{ active: translator.open }" @click="toggleTranslate" data-tip="翻译" :data-tip-key="tipKey('translate')" aria-label="翻译" :aria-pressed="translator.open"><AppIcon name="translate" :size="18" /></button><button class="ai-toggle" :data-tip="aiOpen ? '关闭阅读助手' : '打开阅读助手'" :data-tip-key="tipKey('ai')" :class="{ active: aiOpen }" @click="toggleAssistant" :aria-expanded="aiOpen"><ClaudeBurst :size="17" />阅读助手</button></template>
          <template v-else><button class="icon-button" @click="toggleTheme" :data-tip="theme === 'dark' ? '切换浅色主题' : '切换深色主题'" :aria-label="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"><AppIcon :name="theme === 'dark' ? 'sun' : 'moon'" :size="18" /></button><button class="icon-button translate-toggle" :class="{ active: translator.open }" @click="toggleTranslate" data-tip="翻译" :data-tip-key="tipKey('translate')" aria-label="翻译" :aria-pressed="translator.open"><AppIcon name="translate" :size="18" /></button></template>
          <button class="icon-button" @click="collapseChrome" data-tip="收起顶栏与侧栏，阅读区占满窗口" :data-tip-key="tipKey('chrome')" aria-label="收起顶栏与侧栏"><AppIcon name="collapse-up" :size="18" /></button>
          <button class="icon-button" @click="toggleFullscreen" :disabled="fullscreenPending" :aria-label="fullscreen ? '退出全屏' : '进入全屏'" :aria-pressed="fullscreen" :data-tip="fullscreen ? '退出全屏' : '进入全屏'" :data-tip-key="tipKey('fullscreen')"><AppIcon :name="fullscreen ? 'exit-fullscreen' : 'fullscreen'" :size="18" /></button>
          <button class="icon-button" @click="openSettings()" data-tip="设置" :data-tip-key="tipKey('settings')" aria-label="打开设置"><AppIcon name="settings" :size="18" /></button>
        </div>
      </header>
      </Transition>

      <Transition name="view">
      <div v-if="!active && libraryShown" ref="libraryView" class="library-view" :class="{ 'rubber-banding': band.active.value, 'ui-mode': category === 'learn' }" key="library" data-reorder-scroll @pointerdown="band.pointerdown">
        <header class="library-header">
          <div class="library-heading"><h1>{{ currentTitle }}<span class="heading-count">{{ category === 'learn' ? Object.keys(sessions).length : matchingDocuments.length }}</span></h1></div>
          <div class="library-tools">
            <div class="library-search"><AppIcon name="search" :size="17" /><input ref="search" v-model="query" @input="searchDocuments" placeholder="搜索标题、标签或打开过的正文" aria-label="搜索文档" /><button v-if="query" @click="query = ''; refresh()" data-tip="清除搜索" aria-label="清除搜索"><AppIcon name="close" :size="14" /></button><kbd v-else-if="preferences.shortcuts.search">{{ shortcut('search') }}</kbd></div>
            <button v-if="libraryOrder.length && canArrange" class="icon-button arrange-reset" @click="resetLibraryOrder" data-tip="恢复按最近阅读排列" aria-label="恢复按最近阅读排列"><AppIcon name="clock" :size="16" /></button><button class="library-sort" data-tip="排序方式（再选一次切换升降序）" aria-label="排序方式" aria-haspopup="menu" @click="openSortMenu($event)"><AppIcon name="list" :size="15" /><span>{{ SORTS.find(item => item.key === librarySort.key)?.label }}</span><AppIcon name="down" :size="12" /></button><button v-if="librarySort.key !== 'default'" class="icon-button sort-direction" :data-tip="librarySort.descending ? '降序（单击改为升序）' : '升序（单击改为降序）'" :aria-label="librarySort.descending ? '降序' : '升序'" @click="chooseSort(librarySort.key)"><span aria-hidden="true">{{ librarySort.descending ? '↓' : '↑' }}</span></button><div v-liquid-selection class="view-switch"><button :class="{ selected: display === 'grid' }" @click="setDisplay('grid')" data-tip="卡片视图" aria-label="卡片视图"><AppIcon name="grid" :size="16" /></button><button :class="{ selected: display === 'list' }" @click="setDisplay('list')" data-tip="列表视图" aria-label="列表视图"><AppIcon name="list" :size="17" /></button></div>
          </div>
        </header>
        <div class="library-summary"><div><AppIcon name="book" :size="15" /><strong>{{ documents.length }}</strong><span>份文档</span></div><span class="summary-divider"></span><div><AppIcon name="star" :size="15" /><strong>{{ starredCount }}</strong><span>份收藏</span></div><span class="summary-divider"></span><div><AppIcon name="file" :size="15" /><strong>{{ totalPages }}</strong><span>页 · 打开过的 PDF</span></div><span v-if="!isDesktop" class="summary-note">浏览器预览</span></div>
        <LearningBoard v-if="category === 'learn'" :documents="documents" :query="query" @open="openConversationAt" />
        <template v-else>
        <div v-if="query || category === 'recent'" class="library-list-heading"><span>{{ query ? `搜索「${query}」` : '按最近阅读排列' }}</span></div>
        <div v-if="loading" class="library-empty"><span class="spinner"></span><p>正在读取文档库…</p></div>
        <div v-else-if="!libraryRows.length && !shelf.length" class="library-empty"><div class="empty-art"><svg viewBox="0 0 120 96" aria-hidden="true"><path class="ea-shade" d="M14 80c16-5 30-5 45 1 16-6 30-6 47-1l1 6c-17-4-31-4-47 2-16-6-30-6-45-2z" /><path class="ea-page" d="M15 22c14-6 29-6 44 2v56c-15-7-30-7-45-2z" /><path class="ea-page ea-right" d="M59 24c15-8 30-8 46-3l1 57c-16-5-31-5-47 2z" /><path class="ea-line" d="M15 22c14-6 29-6 44 2 15-8 30-8 46-3l1 57c-16-5-31-5-47 2-15-7-30-7-45-2z M59 24.500c.4 18 .2 37 .1 55.300 M24 35c8-2.500 17-2 26 1 M24 46.500c8-2.400 17-2 26 1.200 M24.500 58c7-2 14-2 21 .300 M69 36c9-3.200 18-3.400 27-1.400 M69 47.500c9-3 18-3.300 27-1.300 M69.500 59c6-2 12-2.400 18-1.500" /><path class="ea-star" d="M97 6.500c1 5 3 7.200 8 8.500-5 1.200-7 3.400-8.200 8.500-1-5-3.200-7.300-8.300-8.500 5-1.300 7.300-3.500 8.500-8.500z" /><path class="ea-line" d="M112 21.500l.4 5 M109.500 24l5.400.200 M83 4.500l.300 3.600 M81.200 6.300l3.900.100" /></svg></div><h2>{{ query ? '没有匹配的文档' : category === 'starred' ? '暂无收藏' : groupFilter ? '这个分组还是空的' : '暂无文档' }}</h2><button v-if="query" @click="query = ''; refresh()">查看全部文档</button><template v-else-if="!documents.length"><button @click="importDocuments" :disabled="importing">加入文档</button><small>加入不会移动或修改原文件</small></template></div>
        <div v-else-if="libraryRows.length" ref="collection" class="document-collection" :class="[display, { arrangeable: canArrange }]" :aria-description="canArrange ? '拖动卡片或按 Alt+方向键调整位置' : undefined">
          <template v-for="row in libraryRows" :key="row.key">
            <GroupHeading v-if="row.type === 'heading'" :fold-id="row.groupId" :name="groupNames.get(row.groupId)!" :collapsed="folded.has(row.groupId)" :count="row.count" @toggle="toggleHeading(row.groupId)" />
            <article v-else class="document-card" :class="[row.doc.kind, { 'reorder-lifted': reorderLibrary.dragging.value === row.doc.id, picked: picked.has(row.doc.id), grouped: !!members[row.doc.id] }]" :data-reorder-id="row.doc.id" tabindex="0" role="button" :aria-label="`打开 ${row.doc.name}`" :aria-selected="picked.size ? picked.has(row.doc.id) : undefined" @click="cardClick($event, row.doc)" @keydown.enter.self="openDocument(row.doc)" @keydown.space.self.prevent="openDocument(row.doc)" @keydown.f2.self.prevent="startRename(row.doc)" @keydown="reorderLibrary.keydown($event, row.doc.id)" @pointerdown="reorderLibrary.pointerdown($event, row.doc.id)">
              <div class="document-cover" :class="{ 'has-image': covers.has(sourceId(row.doc.id)) }"><img v-if="covers.has(sourceId(row.doc.id))" class="cover-image" :class="covers.get(sourceId(row.doc.id))!.kind" :src="covers.get(sourceId(row.doc.id))!.image" alt="" draggable="false" /><template v-else><div class="cover-lines"><i></i><i></i><i></i><i></i></div><div class="document-type-icon"><AppIcon :name="documentIcon(row.doc.kind)" :size="display === 'list' ? 23 : 30" /></div></template><button class="card-star" :class="{ 'is-starred': row.doc.starred, flash: starFlash.has(row.doc.id) }" @click.stop="toggleStar(row.doc, $event.currentTarget)" :data-tip="row.doc.starred ? '取消收藏' : '收藏文档'" :aria-label="row.doc.starred ? '取消收藏' : '收藏文档'"><AppIcon name="star" :size="17" /></button></div>
              <div class="document-card-body"><div class="document-card-title"><input v-if="renamingDoc === row.doc.id" v-model="renameText" class="card-rename" maxlength="120" aria-label="文件名" spellcheck="false" @vue:mounted="({ el }: any) => grabRename(el)" @click.stop @dblclick.stop @pointerdown.stop @keydown.stop @keydown.enter.prevent="commitRename" @keydown.esc.prevent="renamingDoc = ''" @blur="commitRename" /><h3 v-else :data-tip="row.doc.name">{{ stemOf(row.doc.name) }}</h3><span class="format-pill">{{ formatName(row.doc.kind, true) }}</span></div><p class="document-meta">{{ size(row.doc.size) }}<span>·</span>{{ row.doc.lastOpenedAt ? `阅读于 ${date(row.doc.lastOpenedAt)}` : `加入于 ${date(row.doc.addedAt)}` }}</p><div class="document-tags"><span v-for="tag in row.doc.tags.slice(0, 3)" :key="tag">{{ tag }}</span><span v-if="row.doc.tags.length > 3">+{{ row.doc.tags.length - 3 }}</span></div><div class="document-progress"><div><i :style="{ width: `${progressPercent(row.doc)}%` }"></i></div><span>{{ row.doc.progress ? `${progressPercent(row.doc)}%` : '未读' }}</span></div><div v-if="bookProgress(row.doc.id)" class="document-progress learning"><div><i :style="{ width: `${bookProgress(row.doc.id)!.passed / bookProgress(row.doc.id)!.total * 100}%` }"></i></div><span>学习 {{ bookProgress(row.doc.id)!.passed }}/{{ bookProgress(row.doc.id)!.total }}</span></div></div>
              <button class="card-remove icon-button" @click.stop="removeTarget = row.doc" data-tip="从文档库移除" aria-label="从文档库移除"><AppIcon name="trash" :size="15" /></button>
              <span v-if="picked.has(row.doc.id)" class="card-pick" aria-hidden="true"><AppIcon name="check" :size="13" /></span>
            </article>
          </template>
        </div>
        <section v-if="!loading && shelf.length" class="temp-shelf" :data-view="display" aria-label="临时" @pointerdown.stop>
          <GroupHeading system :fold-id="TEMPORARY" name="临时" :count="shelf.length" :collapsed="folded.has(TEMPORARY)" @toggle="toggleHeading(TEMPORARY)" />
          <TransitionGroup v-if="!folded.has(TEMPORARY)" tag="ul" name="temp" class="temp-list">
            <li v-for="doc in shelf" :key="doc.id" class="temp-row">
              <AppIcon :name="documentIcon(doc.kind, true)" :size="16" />
              <button type="button" class="temp-open" :data-tip="doc.name" :disabled="changingTemporary.has(doc.id)" @click="openDocument(doc)">{{ doc.name }}</button>
              <button type="button" class="temp-act add" aria-label="加入文档库" data-tip="加入文档库" :disabled="changingTemporary.has(doc.id)" @click="changeTemporary(doc.id, 'add')"><AppIcon name="plus" :size="15" /></button>
              <button type="button" class="temp-act del" aria-label="删除" data-tip="删除" :disabled="changingTemporary.has(doc.id)" @click="changeTemporary(doc.id, 'delete')"><AppIcon name="trash" :size="15" /></button>
            </li>
          </TransitionGroup>
        </section>
        </template>
        <Transition name="batch">
          <div v-if="picked.size" class="batch-bar" role="toolbar" aria-label="批量操作">
            <span class="batch-count">已选 <b>{{ picked.size }}</b> 份</span>
            <span class="batch-divider" aria-hidden="true"></span>
            <button @click="openPicked" data-tip="打开第一份，其余放入标签页"><AppIcon name="book" :size="15" />打开</button>
            <button @click="starPicked"><AppIcon name="star" :size="15" />{{ pickedDocs.some(doc => !doc.starred) ? '收藏' : '取消收藏' }}</button>
            <form v-if="batchTag !== null" class="batch-tag" @submit.prevent="tagPicked"><input v-model="batchTag" placeholder="标签名" maxlength="40" aria-label="批量添加的标签" @vue:mounted="({ el }: any) => el.focus()" @blur="blurBatchTag" /></form>
            <button v-else @click="batchTag = ''"><AppIcon name="tag" :size="15" />加标签</button>
            <button @click="groupPickedMenu"><AppIcon name="folder" :size="15" />分组</button>
            <button class="batch-danger" @click="removePicked" data-tip-key="Delete"><AppIcon name="trash" :size="15" />移除</button>
            <span class="batch-divider" aria-hidden="true"></span>
            <button class="icon-button" @click="pickAll" data-tip="全选" data-tip-key="Ctrl + A" aria-label="全选"><AppIcon name="check" :size="15" /></button>
            <button class="icon-button" @click="clearPicked" data-tip="取消选择" data-tip-key="Esc" aria-label="取消选择"><AppIcon name="close" :size="15" /></button>
          </div>
        </Transition>
        <div v-if="band.box.value" class="rubber-band-box" :style="{ left: `${band.box.value.left}px`, top: `${band.box.value.top}px`, width: `${band.box.value.width}px`, height: `${band.box.value.height}px` }" aria-hidden="true"></div>
      </div>

      </Transition>
      <Transition name="view">
      <div v-if="stageDoc" v-show="active" class="reading-workspace">
        <!-- 学习大纲放到屏幕左边时落在这里（AiPane 用 Teleport 送过来）。 -->
        <div id="learn-outline-slot" class="learn-outline-slot"></div>
        <section class="reading-main">
          <div v-if="opening && !multiPanel" class="reader-overlay"><GeoLoader /><p>正在打开 {{ stageDoc!.name }}…</p></div>
          <TransitionGroup tag="div" name="pane" class="reader-panes" :class="{ split: splitView, multi: multiPanel, dragging: draggingPanel }" @before-enter="panelResizeStart($event, true)" @before-leave="panelResizeStart($event, false)" @after-enter="panelResizeEnd($event)" @after-leave="panelResizeEnd($event)" @enter-cancelled="panelResizeEnd($event, true)" @leave-cancelled="panelResizeEnd($event, true)">
            <section v-for="entry in readerCache" :key="entry.id" class="reader-pane" :class="{ focused: splitView && stageDoc!.id === entry.id, entering: enteringPane === entry.id, lifted: draggingPanel === `doc:${entry.id}` }" :style="readerPaneStyle(panels, entry.id)" :data-pane-id="entry.id" :data-panel-key="`doc:${entry.id}`" :aria-label="splitView ? `并排阅读：${entry.doc.name}` : undefined" @pointerdown.capture="pointerFocusPane($event, entry.id)" @pointerdown="paneToolbarGrab($event, entry.id)" @focusin="focusPane(entry.id)">
              <KeepAlive>
                <GraphView v-if="paneVisible(entry.id) && entry.graph" :key="entry.id + ':' + !!documentById(entry.graph.source)" :ref="value => bindReader(entry.id, value)" v-bind="entry.graph" :missing="documentById(entry.graph.source)?.kind !== 'pdf'" :reader-pdf="readerPdf" @ready="readerReady(entry)" @jump="spot => jumpFromGraph(entry.graph!.source, spot, entry.id)" />
                <HtmlOriginal v-else-if="paneVisible(entry.id) && originalView(entry.id)" :key="entry.id + ':original'" :ref="value => bindReader(entry.id, value)" :data="entry.bindings().data" :document-id="sourceId(entry.id)" @read="changeHtmlView(entry.id, 'reader')" @ready="readerReady(entry)" @text="entry.bindings().onText" />
                <component v-else-if="paneVisible(entry.id) && htmlQuestion?.doc.id !== entry.id" :is="entry.doc.kind === 'pdf' ? PdfReader : MarkdownReader" :ref="value => bindReader(entry.id, value)" :key="entry.id" v-bind="entry.bindings()" @original="changeHtmlView(entry.id, 'original')" />
              </KeepAlive>
              <BookmarkRail v-if="paneVisible(entry.id) && !originalView(entry.id)" :marks="paneBookmarks(entry.id)" :editing="editingBookmark" :place="markId => bookmarkPlace(entry.id, markId)" @jump="markId => jumpBookmark(entry.id, markId)" @menu="(markId, event) => bookmarkMenu(entry.id, markId, event)" @batch="(ids, event) => bookmarkBatchMenu(entry.id, ids, event)" @remove-many="ids => deleteBookmarks(entry.id, ids)" @rename="(markId, name) => finishRename(entry.id, markId, name)" @remove="markId => deleteBookmark(entry.id, markId)" @move="(markId, to) => moveBookmark(entry.id, markId, to)" @cancel="editingBookmark = null" />
              <AutoReadMenu v-if="autoMenu && active?.id === entry.id" :options="autoOptions" :mode="autoMode" :presenting="presenting" :shortcut="tipKey('autoRead')" @change="autoRead.save" @close="autoRead.closeMenu" />
              <div v-if="tabDoc(entry.id) && !originalView(entry.id)" class="reading-pill" :class="{ awake: splitView }" :data-tip="splitView ? entry.doc.name : undefined" role="group" :aria-label="`阅读位置：${tabDoc(entry.id)!.kind === 'pdf' ? `第 ${tabDoc(entry.id)!.page || 1} / ${tabDoc(entry.id)!.pageCount || '—'} 页 · ` : ''}已读 ${progressPercent(tabDoc(entry.id)!)}%`">
                <button type="button" class="pill-control" :disabled="!!entry.graph || htmlQuestion?.doc.id === entry.id" aria-label="自动阅读"
                  :aria-pressed="autoRunning && active?.id === entry.id" :aria-expanded="autoMenu && active?.id === entry.id" aria-haspopup="dialog"
                  :data-tip="!autoOptions.used && !entry.graph ? '左键启停自动阅读，右键设置' : splitView ? '' : undefined" :data-tip-key="tipKey('autoRead')"
                  @mousedown.prevent @click.stop="focusPane(entry.id); autoRead.toggle()" @contextmenu.stop.prevent="readingSettings(entry.id)">
                  <svg class="pill-ring" viewBox="0 0 24 24" aria-hidden="true"><circle class="pill-ring-track" cx="12" cy="12" r="9" /><circle class="pill-ring-value" cx="12" cy="12" r="9" pathLength="100" :style="{ strokeDashoffset: 100 - progressPercent(tabDoc(entry.id)!) }" /></svg>
                  <span class="pill-text" aria-hidden="true"><span v-if="tabDoc(entry.id)!.kind === 'pdf'" class="pill-page"><b :key="tabDoc(entry.id)!.page || 1">{{ tabDoc(entry.id)!.page || 1 }}</b><i>/</i>{{ tabDoc(entry.id)!.pageCount || '—' }}</span><span v-else class="pill-page"><b :key="progressPercent(tabDoc(entry.id)!)">{{ progressPercent(tabDoc(entry.id)!) }}</b><i>%</i></span></span>
                </button>
                <button v-if="splitView" class="pill-close" :data-tip="`移出并排`" :aria-label="`把 ${entry.doc.name} 移出并排`" @click.stop="closePane(entry.id)"><AppIcon name="close" :size="11" /></button>
              </div>
            </section>
            <section v-for="id in (multiPanel ? paneIds.filter(id => !readerCache.some(entry => entry.id === id)) : [])" :key="`pending:${id}`" class="reader-pane pending" :style="{ order: panelOrder(`doc:${id}`) }"><div class="reader-overlay"><GeoLoader /><p>正在打开 {{ tabDoc(id)?.name }}…</p></div></section>
            <section v-for="panel in stageAi" :key="panel.key" class="ai-panel" :class="{ lifted: draggingPanel === panel.key, 'with-side': (panel.side || 0) > 0, 'side-animating': sideAnimating.has(panel.key) }" :style="{ order: panelOrder(panel.key), width: `${panel.width + (panel.side || 0)}px`, '--panel-width': `${panel.width + (panel.side || 0)}px` }" :data-panel-key="panel.key">
              <div class="panel-resizer" :data-edge="panelOrder(panel.key) === 0 && multiPanel ? 'right' : 'left'" role="separator" aria-orientation="vertical" aria-label="拖动调整阅读助手宽度" data-tip="拖动调整宽度，双击恢复" @pointerdown.stop="startWidthDrag($event, panel.key)" @pointermove="moveWidthDrag" @pointerup="endWidthDrag" @pointercancel="endWidthDrag" @dblclick="resetPanelWidth(panel)" />
              <WebAssistantPane v-if="!panel.doc && assistantMode !== 'builtin'" data-glass-interactive="panel"
                :mode="assistantMode" :custom-url="preferences.assistant.customUrl" :draggable="multiPanel" :phase="web.phase.value" :busy="web.busy.value" :host-label="web.hostLabel.value" :uncovered="web.uncovered.value"
                @select="chooseAssistant" @layout="web.layout" @retry="web.retry" @grab="startPanelDrag($event, panel.key)" @close="closeAiPanel(panel.key)" />
              <AiPane v-else-if="aiDocument(panel)" :following="!panel.doc" @select-assistant="chooseAssistant" :ref="value => bindAi(panel.key, value)" data-glass-interactive="panel" :document="aiDocument(panel)!" :context="aiContext(panel)" :conversation-id="panel.conversation" :draggable="multiPanel" :get-outline="outlineOf" :graph-open="graphDraft?.panel === panel.key && graphDraft.open" @graph="open => toggleGraph(panel, open)" :draft-open="!!draft && draft.documentId === aiDocument(panel)!.id" @draft="value => toggleDraft(aiDocument(panel)!.id, value)" :send-shortcut="preferences.shortcuts.aiSend ? shortcut('aiSend') : ''" :consume-capture="consumeSelection" @settings="openSettings('ai')" @manage="managerOpen = true" @close="closeAiPanel(panel.key)" @jump="value => jump(value, followedId(panel))" @clear-selection="clearPaneSelection(followedId(panel))" @conversation="id => setPanelConversation(panel.key, id)" @grab="startPanelDrag($event, panel.key)" :alternatives="aiAlternatives(panel)" :library="libraryIndex" @switch-document="id => switchAiDocument(panel, id)" @open-conversation="openConversationAt" @side="width => setPanelSide(panel.key, width)" @motion-start="paneResizeStart" @motion-end="paneResizeEnd" />
            </section>
            <GraphDraft v-if="graphDraft" ref="graphPane" :key="'graph:' + graphDraft.pane" :source="graphDraft.source" :page="tabDoc(graphDraft.pane)!.page" :open="graphDraft.open" :reader-pdf="readerPdf" :saving="graphSaving" :saved="!!graphDraft.saved && !!documentById(graphDraft.saved)" @save="saveGraph" @open="openDocumentById(graphDraft.saved!)" @close="graphDraft.open = false" @jump="spot => jumpFromGraph(graphDraft!.source, spot)" />
            <SummaryDraft v-if="draft && showDraft" :key="draft.conversationId" :document-id="draft.documentId" :conversation-id="draft.conversationId" :title="documentById(draft.documentId)?.name || ''" :saving="draftSaving" :saved="draftSaved" @close="draft = null" @save="saveDraft" @open="openSavedDraft" @copied="notify('已复制')" @revise="reviseDraft" @retry="retryDraftEdits" />
          </TransitionGroup>
          <div v-if="selection?.image && !captureQuick && (assistantMode === 'builtin' ? !aiOpen : offering !== toRaw(selection))" class="selection-context"><AppIcon name="crop" :size="16" /><span>{{ captureLabel(selection) }}</span><button @click="askSelection()"><AppIcon name="sparkle" :size="15" />问阅读助手</button><button class="icon-button" @click="clearSelection" data-tip="清除选区" aria-label="清除选区"><AppIcon name="close" :size="14" /></button></div>
        </section>
        <Transition name="pane" @before-enter="paneResizeStart($event, true)" @before-leave="paneResizeStart($event, false)" @after-enter="paneResizeEnd" @after-leave="paneResizeEnd" @enter-cancelled="paneResizeEnd($event, true)" @leave-cancelled="paneResizeEnd($event, true)">

        </Transition>
      </div>
      </Transition>
      <!-- 书页预览小窗（PdfReader 用 Teleport 送来）的落点。单独一层，不跟阅读区并列在 main 里：
           Teleport 的占位节点若紧跟在阅读区后面，一次关掉几份文档时 Vue 会拿它当插入位置，可它已随阅读器一起拆掉，阅读区从此再挂不上。 -->
      <div class="peek-layer" ref="peekHost"></div>
    </main>

    <ContextMenu v-if="contextMenu" :x="contextMenu.x" :y="contextMenu.y" :items="contextMenu.items" @close="contextMenu = undefined" />
    <div v-if="tabDrop" class="tab-drop-zone" :style="{ left: `${tabDrop.left}px`, top: `${tabDrop.top}px`, width: `${tabDrop.width}px`, height: `${tabDrop.height}px` }"><span>{{ tabDrop.side === 'left' ? '放在左侧' : '放在右侧' }}</span></div>
    <SplitPicker v-if="splitPicker && active" :anchor="splitPicker" :candidates="splitCandidates" :full="paneIds.length >= MAX_PANES" :limit="MAX_PANES" @pick="openBeside" @close="splitPicker = undefined" />
    <SelectionTranslation v-if="hoverTranslation" :key="hoverTranslation.item.id" :item="hoverTranslation.item" :x="hoverTranslation.x" :y="hoverTranslation.y" @close="closeHoverTranslation" />
    <ExplainCard v-for="card in explainCards" :key="card.id" :card="card" @close="closeCard(card)" />
    <Transition name="capture-focus"><CaptureQuickPrompt v-if="captureQuick && !settingsOpen" :frame="captureQuick.frame" :prompts="preferences.assistant.captureQuestions" :busy="captureQuickBusy" :status="captureQuickStatus" @ask="askCaptureQuick" @continue="continueCaptureQuick" @cancel="dismissCaptureQuick()" /></Transition>
    <div v-if="draggingFiles" class="file-drop-overlay" aria-live="polite"><div class="file-drop-target"><AppIcon name="plus" :size="32" /><strong>打开文档</strong></div></div>
    <UpdateCard v-if="!settingsOpen" />
    <TransitionGroup tag="div" name="notice" class="notice-stack" aria-live="polite">
      <div v-for="notice in notices" :key="notice.id" class="answer-notice" role="status" @pointerenter="holdNotice(notice.id, true)" @pointerleave="holdNotice(notice.id, false)">
        <span class="notice-mark" aria-hidden="true"><AppIcon name="check" :size="13" /></span>
        <button class="notice-body" @click="openNotice(notice)"><strong>{{ notice.title }}</strong><small>已回答完 · {{ stemOf(notice.documentTitle) }}</small></button>
        <button class="notice-close" aria-label="关闭提示" @click="dismissNotice(notice.id)"><AppIcon name="close" :size="12" /></button>
      </div>
    </TransitionGroup>
    <Transition name="hint"><button v-if="currentHint" :key="currentHint.id" ref="hintButton" type="button" class="gesture-hint" :style="hintPlace" aria-live="polite" @click="dismissHint"><svg v-if="currentHint.id === 'explain' || currentHint.id === 'visual-explain'" class="hint-mouse" viewBox="0 0 14 20" aria-hidden="true"><rect x="1" y="1" width="12" height="18" rx="6" /><line x1="7" y1="4.5" x2="7" y2="8.5" /></svg><kbd v-for="key in currentHint.keys" :key="key">{{ key }}</kbd><span>{{ currentHint.text }}</span></button></Transition>
    <Transition name="toast" mode="out-in">
      <ImportNotice v-if="visibleNotice" :key="visibleNotice.key" :batch="visibleNotice" @switch="switchBatch" @expire="importNotice = undefined" />
    </Transition>
    <Transition name="toast"><div v-if="toast" class="toast-message" role="status"><span>{{ toast }}</span><button v-if="toastAction" type="button" class="toast-action" @click="toastAction.run(); toast = ''; toastAction = undefined">{{ toastAction.label }}</button><button @click="toast = ''" data-tip="关闭提示" aria-label="关闭提示"><AppIcon name="close" :size="15" /></button></div></Transition>
    <Transition name="dialog">
      <div v-if="htmlQuestion" class="dialog-backdrop" @click.self="chooseHtml(preferences.html.mode)">
        <section v-trap="'.primary-button'" class="confirm-dialog html-choice" role="dialog" aria-modal="true" aria-labelledby="html-choice-title" tabindex="-1">
          <h2 id="html-choice-title">要直接打开原网页吗？</h2>
          <p>{{ htmlQuestion.doc.name }}</p>
          <p>阅读模式支持搜索、书签和批注。直接打开会保留原网页样式。两种模式均禁用脚本和联网，可随时切换。</p>
          <label><input type="checkbox" v-model="skipHtmlQuestion" /> 不再询问，记住本次选择</label>
          <div class="dialog-actions">
            <button :class="preferences.html.mode === 'original' ? 'primary-button' : 'quiet-button'" @click="chooseHtml('original', skipHtmlQuestion)">直接打开</button>
            <button :class="preferences.html.mode === 'reader' ? 'primary-button' : 'quiet-button'" @click="chooseHtml('reader', skipHtmlQuestion)">阅读模式</button>
          </div>
        </section>
      </div>
    </Transition>
    <Transition name="dialog">
      <div v-if="detailsDoc" class="dialog-backdrop" @click.self="detailsId = ''"><aside v-trap="'.add-tag input'" class="document-details as-dialog" role="dialog" aria-modal="true" aria-label="文档详情" tabindex="-1"><div class="details-heading"><h3>文档详情</h3><button class="icon-button" @click="detailsId = ''" data-tip="关闭" aria-label="关闭文档详情"><AppIcon name="close" :size="17" /></button></div><div class="detail-icon"><AppIcon :name="documentIcon(detailsDoc.kind)" :size="30" /></div><h4>{{ detailsDoc.name }}</h4><dl><dt>格式</dt><dd>{{ formatName(detailsDoc.kind) }}</dd><dt>文件大小</dt><dd>{{ size(detailsDoc.size) }}</dd><dt>加入时间</dt><dd>{{ date(detailsDoc.addedAt) }}</dd><dt>文件位置</dt><dd class="detail-path">{{ detailsDoc.path }}</dd></dl><p class="eyebrow">标签</p><div class="editable-tags"><span v-for="tag in detailsDoc.tags" :key="tag">{{ tag }}<button @click="removeTag(tag)" :data-tip="`移除标签 ${tag}`" :aria-label="`移除标签 ${tag}`"><AppIcon name="close" :size="12" /></button></span></div><form class="add-tag" @submit.prevent="addTag"><input v-model="tagInput" placeholder="添加标签" maxlength="40" /><button :disabled="!tagInput.trim()" data-tip="添加标签" aria-label="添加标签"><AppIcon name="plus" :size="16" /></button></form><button v-if="!detailsDoc.temporary" class="remove-document" @click="removeTarget = detailsDoc; detailsId = ''"><AppIcon name="trash" :size="16" />从文档库移除</button></aside></div>
    </Transition>
    <Transition name="dialog">
      <div v-if="removeBatch" class="dialog-backdrop" @click.self="removeBatch = null"><section v-trap="'.dialog-actions button'" class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="remove-batch-title" tabindex="-1"><div class="dialog-icon"><AppIcon name="trash" :size="24" /></div><h2 id="remove-batch-title">移除 {{ removeBatch.length }} 份文档？</h2><p>{{ removeBatch.slice(0, 3).map(doc => `「${doc.name}」`).join('') }}{{ removeBatch.length > 3 ? ` 等 ${removeBatch.length} 份` : '' }}的阅读记录与标签会被移除，原文件仍保留在电脑上。</p><div class="dialog-actions"><button @click="removeBatch = null">取消</button><button class="danger-button" @click="removeDocuments">移除 {{ removeBatch.length }} 份</button></div></section></div>
      <div v-else-if="removeTarget" class="dialog-backdrop" @click.self="removeTarget = null"><section v-trap="'.dialog-actions button'" class="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="remove-title" tabindex="-1"><div class="dialog-icon"><AppIcon name="trash" :size="24" /></div><h2 id="remove-title">从文档库移除？</h2><p>「{{ removeTarget.name }}」的阅读记录与标签会被移除，原文件仍保留在电脑上。</p><div class="dialog-actions"><button @click="removeTarget = null">取消</button><button class="danger-button" @click="removeDocument()">移除文档</button></div></section></div>
    </Transition>
    <Transition name="settings-pop">
      <SettingsDialog v-if="settingsOpen" :clear-web-login="clearWebLogin" :clearing-web="web.clearing.value" :initial-tab="settingsTab" @close="settingsOpen = false" @ai-saved="aiSettingsSaved" @tour="openTour" @manage="settingsOpen = false; managerOpen = true" />
    </Transition>
    <ConversationManager v-if="managerOpen" :documents="managerBooks" @close="managerOpen = false" @open-conversation="openConversationAt" @open-document="openDocumentById" @notify="notify" />
    <TourPlayer v-if="tourOpen" :start-full="tourFull" @close="tourOpen = false" />
  </div>
</template>

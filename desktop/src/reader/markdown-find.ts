import { ref } from 'vue'
import { markdownTextIndex, markdownSearchRanges, markdownSearchHighlighter } from './markdown-search.ts'

type FindReader = {
  readonly initialSearch: { query: string; current: number } | undefined
  readonly active: boolean
  readonly rendered: boolean
  readonly body: HTMLElement | undefined
  readonly scroll: HTMLElement | undefined
  stopGlide(): void
  leaveFor(top: number): boolean
  glideTo(goal: () => number, smooth: boolean): void
  topAt(y: number, margin: number): number
  progress(): void
}

export function createMarkdownFind(reader: FindReader) {
  const searchQuery = ref(reader.initialSearch?.query || '')
  const searchCurrent = ref(Math.max(0, reader.initialSearch?.current || 0))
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

  function revealSearchMatch() {
    const range = searchRanges[searchCurrent.value - 1]
    if (!reader.active || !range || !reader.scroll) return
    const rectangle = range.getClientRects()[0] || range.getBoundingClientRect()
    const viewport = reader.scroll.getBoundingClientRect()
    reader.stopGlide()
    // 第一个结果就在眼前时没留「跳转前」：这一轮的那一个留给之后真正远跳的那一下。
    if (!searchLeft) searchLeft = reader.leaveFor(rectangle.top)
    // 结果停在视口 38% 高处：一下跳到，再按排好的版对准。
    if (rectangle.top < viewport.top + 24 || rectangle.bottom > viewport.bottom - 24) reader.glideTo(() => reader.topAt((range.getClientRects()[0] || range.getBoundingClientRect()).top, viewport.height * .38), false)
    reader.progress()
  }
  function runSearch(preserveCurrent = false, reveal = true) {
    searchTimer = undefined
    if (!reader.active || !reader.body || !reader.rendered) { searchPending = true; searchBusy.value = false; return }
    searchPending = false
    searchIndex ||= markdownTextIndex(reader.body)
    const matches = markdownSearchRanges(searchIndex, searchQuery.value)
    searchRanges = matches.ranges
    searchTotal.value = searchRanges.length
    searchCurrent.value = searchRanges.length ? Math.max(1, Math.min(searchRanges.length, preserveCurrent ? searchCurrent.value : 1)) : 0
    searchStatus.value = matches.limited ? '仅显示前 5000 处匹配' : ''
    searchBusy.value = false
    searchHighlighter.apply(searchRanges, searchCurrent.value - 1)
    if (reveal) revealSearchMatch()
  }
  function scheduleSearch() {
    if (searchTimer) clearTimeout(searchTimer)
    searchTimer = undefined
    searchPending = true
    searchHighlighter.clear()
    if (!searchQuery.value.trim()) {
      searchRanges = []; searchTotal.value = 0; searchCurrent.value = 0; searchBusy.value = false; searchStatus.value = ''; searchPending = false
      return
    }
    searchBusy.value = reader.active
    if (reader.active) searchTimer = setTimeout(() => runSearch(), 130)
  }
  function moveSearch(direction: number) {
    if (!reader.active) return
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

  function beginRender() {
    searchIndex = undefined
    searchRanges = []
    searchHighlighter.clear()
  }
  function finishRender() {
    if (searchQuery.value.trim() && !searchTimer) runSearch(true, searchPending)
  }
  function referencesChanged() {
    searchIndex = undefined
    if (reader.rendered && searchQuery.value.trim()) runSearch(true, false)
  }
  function suspend() {
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = undefined; searchPending = true }
    searchBusy.value = false
    searchHighlighter.clear()
  }
  function resume() {
    if (searchPending) runSearch(true, false)
    else searchHighlighter.apply(searchRanges, searchCurrent.value - 1)
  }
  function dispose() {
    if (searchTimer) clearTimeout(searchTimer)
    searchIndex = undefined
    searchRanges = []
    searchHighlighter.dispose()
  }

  return {
    searchQuery, searchCurrent, searchTotal, searchBusy, searchStatus,
    scheduleSearch, moveSearch, clearSearch,
    beginRender, finishRender, referencesChanged, suspend, resume, dispose,
  }
}

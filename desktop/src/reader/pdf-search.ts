import { computed, ref, shallowRef, triggerRef, watch } from 'vue'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { SearchMatch } from './pdf-navigation'
import { normalizeSearchText, scanPdfMatches } from './search.mjs'

type SearchView = {
  number: number
  slot: HTMLElement
  ready: boolean
  disposed: boolean
  layer?: { textDivs: HTMLElement[] }
}

type SearchHost = {
  readonly initial: { query: string; current: number } | undefined
  readonly pdf: PDFDocumentProxy | null | undefined
  readonly viewer: {
    pdf: PDFDocumentProxy | null
    views: ReadonlyMap<number, SearchView>
    goToPage(page: number): Promise<SearchView | undefined>
  } | undefined
  readonly container: HTMLElement | undefined
  readonly loading: boolean
  readonly active: boolean
  readonly epoch: number
  readonly activation: number
  leaveFor(page: number): boolean
  scrollToMatch(page: number, marker: HTMLElement): void
}

export function usePdfSearch(host: SearchHost) {
  const searchQuery = ref(host.initial?.query || '')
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
  let waitingForLayer: SearchView | undefined
  // 这一轮搜索已经留过「跳转前」：在结果之间来回跳不再一个个留，清空搜索后重新算。
  let searchLeft = false
  let searchDesiredIndex = host.initial?.current ?? 0
  let restoringSearch = !!host.initial?.query

  function removeSearchHighlights() { host.container?.querySelectorAll('.pdf-search-highlights').forEach(node => node.remove()) }
  function highlightSearch(view: SearchView) {
    view.slot.querySelector('.pdf-search-highlights')?.remove()
    if (!host.active || !view.ready || view.disposed || !searchQuery.value || !view.layer?.textDivs) return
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
    if (waitingForLayer === view) {
      const marker = overlay.querySelector<HTMLElement>('.document-search-current')
      if (marker) {
        waitingForLayer = undefined
        host.scrollToMatch(view.number, marker)
      }
    }
  }
  function highlightRenderedSearch() { for (const view of host.viewer?.views?.values() || []) highlightSearch(view) }
  function stopSearch() { clearTimeout(searchTimer); searchTimer = undefined; searchController?.abort(); searchController = undefined; waitingForLayer = undefined; ++searchNavigation }
  function clearSearch() {
    stopSearch(); searchLeft = false; searchQuery.value = ''; searchMatches.value = []; searchCurrent.value = -1; searchBusy.value = false; searchStatus.value = ''; searchedPages = 0; searchComplete = false; searchDesiredIndex = 0
    removeSearchHighlights()
  }
  async function revealSearch(index: number) {
    if (!host.active || !searchMatches.value.length || !host.viewer?.pdf) return
    const normalized = (index + searchMatches.value.length) % searchMatches.value.length
    const match = searchMatches.value[normalized], navigation = ++searchNavigation
    waitingForLayer = undefined
    searchCurrent.value = normalized
    highlightRenderedSearch()
    const current = host.epoch, visible = host.activation
    // 第一个结果就在眼前时没留，这一轮的「跳转前」还留给后面的远跳。
    if (!searchLeft) searchLeft = host.leaveFor(match.page)
    const view = await host.viewer.goToPage(match.page)
    if (!view || !host.active || current !== host.epoch || visible !== host.activation || navigation !== searchNavigation || searchMatches.value[normalized] !== match) return
    // 扫描页可能先提交位图，识别层随后才到。
    waitingForLayer = view
    highlightSearch(view)
  }
  function nextSearch() { return revealSearch(searchCurrent.value + 1) }
  function previousSearch() { return revealSearch(searchCurrent.value - 1) }
  async function runSearch() {
    if (!host.active || !host.pdf || host.loading || !normalizeSearchText(searchQuery.value) || searchComplete) return
    searchController?.abort()
    const controller = searchController = new AbortController(), document = host.pdf, current = host.epoch
    let countFrame: number | undefined
    function refreshCount() {
      countFrame = undefined
      triggerRef(searchMatches)
    }
    searchBusy.value = true; searchStatus.value = '正在搜索文档…'
    try {
      const result = await scanPdfMatches(document, searchQuery.value, {
        signal: controller.signal, startPage: searchedPages + 1, limit: Math.max(0, 10000 - searchMatches.value.length),
        onPage(number: number, matches: Omit<SearchMatch, 'page'>[]) {
          if (controller.signal.aborted || !host.active || document !== host.pdf || current !== host.epoch) return
          searchedPages = number
          if (!matches.length) return
          const results = searchMatches.value
          for (const match of matches) results.push({ ...match, page: number })
          // Navigation and highlights use every match immediately. Only batch the toolbar count.
          if (results.length === matches.length) refreshCount()
          else countFrame ??= requestAnimationFrame(refreshCount)
          const view = host.viewer?.views?.get(number)
          if (view) highlightSearch(view)
          if (searchCurrent.value < 0 && searchMatches.value.length > searchDesiredIndex) {
            if (restoringSearch) { searchCurrent.value = searchDesiredIndex; highlightRenderedSearch() }
            else void revealSearch(searchDesiredIndex)
          }
        },
        releasePage(number: number, page: PDFPageProxy) { if (document === host.pdf && !host.viewer?.views?.has(number)) page.cleanup() },
      })
      if (controller.signal.aborted || !host.active || document !== host.pdf || current !== host.epoch) return
      searchComplete = true; searchBusy.value = false
      searchStatus.value = result.limited ? '仅显示前 10000 处匹配' : searchMatches.value.length ? '' : '没有找到匹配的文字'
      if (searchCurrent.value < 0 && searchMatches.value.length) {
        const index = Math.min(searchDesiredIndex, searchMatches.value.length - 1)
        if (restoringSearch) { searchCurrent.value = index; highlightRenderedSearch() }
        else void revealSearch(index)
      }
      restoringSearch = false
    } catch (reason: any) {
      if (controller.signal.aborted || current !== host.epoch || document !== host.pdf) return
      searchBusy.value = false; searchStatus.value = reason?.message || '无法搜索文档文字。'
    } finally {
      if (countFrame !== undefined) {
        cancelAnimationFrame(countFrame)
        if (searchController === controller) refreshCount()
      }
      if (searchController === controller) searchController = undefined
    }
  }
  function changeSearch() {
    stopSearch(); searchedPages = 0; searchComplete = false; searchMatches.value = []; searchCurrent.value = -1; searchDesiredIndex = 0; restoringSearch = false; searchStatus.value = ''; removeSearchHighlights()
    searchBusy.value = !!normalizeSearchText(searchQuery.value)
    if (host.active && searchBusy.value) searchTimer = setTimeout(() => { searchTimer = undefined; void runSearch() }, 160)
  }
  watch(searchQuery, changeSearch)

  function reset() {
    stopSearch(); searchedPages = 0; searchComplete = false; searchMatches.value = []; searchCurrent.value = -1; removeSearchHighlights()
    searchLeft = false
  }
  function suspend() { stopSearch(); removeSearchHighlights() }
  function resume() {
    highlightRenderedSearch()
    if (searchQuery.value && !searchComplete) void runSearch()
  }
  function pruneHighlights() {
    if (!searchMatches.value.length) return
    host.container?.querySelectorAll('.pdf-search-highlights').forEach(node => { if (!host.viewer!.views.has(Number((node.parentElement as HTMLElement)?.dataset.page))) node.remove() })
  }

  return {
    searchQuery, searchMatches, searchBusy, searchStatus, searchCount, nextSearch, previousSearch,
    clearSearch, runSearch, highlightSearch, pruneHighlights, reset, suspend, resume,
    snapshot: () => ({ query: searchQuery.value, current: Math.max(0, searchCurrent.value) }),
  }
}

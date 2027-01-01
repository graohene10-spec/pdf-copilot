import { ref } from 'vue'
import { assistantHostLabel } from './web-assistant.ts'
import type { Background, Box, Site, WebState } from '../sdk/web-assistant'

type Bridge = typeof import('../sdk/web-assistant')
type Page = WebState & { site: Site; url: string; background: Background; bounds?: Box; sleeping?: boolean }

// 正文到达即可显示，粘贴仍须等整页加载完毕。
export function hasWebContent(phase: WebState['phase']) {
  return phase === 'content' || phase === 'ready'
}

// Map 按最近选用顺序排列。只有正在显示的页有 bounds，恢复时总要重新定位。
export function createWebSession(api: Bridge, background: () => Background) {
  const phase = ref<WebState['phase']>('loading')
  // 当前这一站的新网页是否还没显示出来（看它真实的阶段：导航已开始、新文档还没到；站内跳转也算），顶栏的进度条用。
  // 网页一显示出来就不算了：整页全部加载完常常还要十几秒。
  const busy = ref(false)
  const loading = (state: WebState['phase']) => state === 'loading'
  const hostLabel = ref('')
  const uncovered = ref(false)
  const clearing = ref(false)
  const navigation = ref(0)
  let target: Site | null = null
  // 首次选站或清除登录后，哪怕建页失败又收起了栏，也不再接受启动预加载。
  let canPreload = true
  let preloaded: Site | null = null
  let url = ''
  let rect: Box | null = null
  const pages = new Map<Site, Page>()
  let warmed = false
  let unlisten: (() => void) | undefined
  let opening: Map<number, WebState> | undefined
  let replace: Page | undefined
  let failed = false
  let revision = 0
  let queue = Promise.resolve()

  function warm() {
    if (warmed || pages.size || opening || clearing.value) return
    warmed = true
    queue = queue.then(api.warm).catch(() => { warmed = false })
  }

  function receive(state: WebState) {
    const page = [...pages.values()].find(p => p.id === state.id)
    if (!page) {
      // 首次导航可能比 open 的返回值先到。
      opening?.set(state.id, state)
      return
    }
    if (page.site === target && hasWebContent(page.phase) && !hasWebContent(state.phase)) ++navigation.value
    page.phase = state.phase
    page.host = state.host
    if (page.site === target) busy.value = !failed && loading(state.phase)
    if (page.site === target || !page.sleeping) schedule()
  }

  // 原生 close 先撤销代次再关闭窗口。即使关闭报错，也不能再操作这个 id。
  function retire(current: Page) {
    if (current.site === preloaded) preloaded = null
    pages.delete(current.site)
    return api.destroy(current.id)
  }

  async function hide(page: Page, temporary = false) {
    await api.visible(page.id, false, page.background, temporary)
    page.bounds = undefined
    page.sleeping = !temporary && page.phase !== 'loading'
  }

  async function reconcile(turn: number) {
    if (turn !== revision || clearing.value) return
    for (const cached of pages.values()) {
      if (cached === replace || (cached.site === 'custom' && cached.url !== url) || (failed && cached.bounds)) {
        await retire(cached)
      } else if (cached.site !== target && !cached.sleeping && (cached.bounds || cached.phase !== 'loading')) {
        await hide(cached)
      }
      if (turn !== revision) return
    }
    replace = undefined
    if (!target || failed) {
      busy.value = false
      return
    }
    let page = pages.get(target)
    if (page) {
      pages.delete(target)
      pages.set(target, page)
    } else {
      if (pages.size === 3) await retire(pages.values().next().value!)
      if (turn !== revision) return
      unlisten ??= await api.listenState(receive)
      if (turn !== revision) return
      const site = target, entry = url, color = background()
      opening = new Map()
      warmed = false
      const id = await api.open(site, color)
      const initial = opening.get(id)
      page = { id, site, url: entry, background: color, phase: initial?.phase ?? 'loading', host: initial?.host ?? '' }
      pages.set(site, page)
      opening = undefined
      if (turn !== revision) return
    }
    busy.value = loading(page.phase)
    // 附件导航只保留显示状态，粘贴仍检查 page.phase。
    const keepReady = page.phase === 'loading' && page.bounds && phase.value === 'ready'
    if (!keepReady) {
      phase.value = page.phase
      hostLabel.value = assistantHostLabel(page.site, page.url, page.host)
    }
    if (!rect || !hasWebContent(phase.value)) {
      if (page.bounds) await hide(page, !rect && hasWebContent(phase.value))
      return
    }
    if (page.bounds === rect) return
    const bounds = rect
    await api.move(page.id, bounds)
    if (turn !== revision) return
    if (!page.bounds) {
      page.background = background()
      await api.visible(page.id, true, page.background)
      page.sleeping = false
    }
    page.bounds = bounds
  }

  function schedule() {
    const turn = ++revision
    const requested = target, entry = url
    queue = queue.then(() => reconcile(turn)).catch(() => {
      opening = undefined
      // 布局变化不能吞掉建页失败，也不能替用户自动重试。
      if (clearing.value || target !== requested || (target === 'custom' && url !== entry)) return
      failed = true
      phase.value = 'failed'
      busy.value = false
      if ([...pages.values()].some(p => p.bounds)) schedule()
    })
    return queue
  }

  function preload(site: Site, customUrl: string) {
    if (!canPreload) return
    canPreload = false
    preloaded = target = site
    url = customUrl
    busy.value = true
    return layout(null)
  }
  function select(site: Site | null, customUrl: string) {
    if (site) canPreload = false
    if (target !== site || (site === 'custom' && url !== customUrl)) {
      failed = false
      hostLabel.value = ''
      if (site) phase.value = 'loading'
      busy.value = !!site
    }
    target = site
    url = customUrl
    // 只在首次真正选用时重试。导航事件可能刚到，phase 还没同步。
    if (site && site === preloaded) {
      preloaded = null
      if (failed || pages.get(site)?.phase === 'failed') return retry()
    }
    return schedule()
  }
  function layout(box: Box | null) {
    rect = box
    uncovered.value = !!box
    return schedule()
  }
  function retry() {
    ++navigation.value
    failed = false
    replace = target ? pages.get(target) : undefined
    hostLabel.value = ''
    phase.value = 'loading'
    busy.value = !!target
    return schedule()
  }
  // 只等本次开栏、菜单退场和定位。导航、遮挡超时或原生拒绝时不重派。
  async function paste(site: Site, current: () => boolean) {
    const deadline = performance.now() + 1500
    while (current() && target === site && !clearing.value && !failed) {
      const turn = revision
      await queue
      if (!current() || performance.now() >= deadline || phase.value === 'failed') return
      const page = pages.get(site)
      if (turn === revision && page && rect && !rect.cutouts?.length && page.bounds === rect && page.phase === 'ready') {
        await api.paste(page.id).catch(() => { /* 登录窗或焦点变化，保留剪贴板 */ })
        return
      }
      await new Promise(requestAnimationFrame)
    }
  }
  async function clear() {
    canPreload = false
    preloaded = null
    clearing.value = true
    busy.value = false
    ++revision
    await queue
    pages.clear()
    hostLabel.value = ''
    replace = undefined
    warmed = failed = false
    try {
      await api.clear()
      target = null
    } catch (error) {
      failed = true
      phase.value = 'failed'
      throw error
    } finally {
      clearing.value = false
    }
  }
  async function dispose() {
    target = null
    await schedule()
    unlisten?.()
  }
  return { phase, busy, hostLabel, uncovered, clearing, navigation, warm, preload, select, layout, retry, paste, clear, dispose }
}

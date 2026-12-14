import { ref } from 'vue'
import { assistantHostLabel } from './web-assistant.ts'
import type { Box, Site, WebState } from '../sdk/web-assistant'

type Bridge = typeof import('../sdk/web-assistant')
type Page = WebState & { site: Site; url: string; bounds?: Box }

// 主窗口只持有一个原生页。bounds 只记录已经显示的矩形，恢复时总要重新定位。
export function createWebSession(api: Bridge) {
  const phase = ref<WebState['phase']>('loading')
  const hostLabel = ref('')
  const uncovered = ref(false)
  const clearing = ref(false)
  const navigation = ref(0)
  let target: Site | null = null
  let url = ''
  let rect: Box | null = null
  let page: Page | undefined
  let unlisten: (() => void) | undefined
  let opening: Map<number, WebState> | undefined
  let replace = false
  let failed = false
  let revision = 0
  let queue = Promise.resolve()

  function receive(state: WebState) {
    // 首次导航可能比 open 的返回值先到。
    if (opening) opening.set(state.id, state)
    else if (state.id === page?.id) {
      if (page.phase === 'ready' && state.phase !== 'ready') ++navigation.value
      page.phase = state.phase
      page.host = state.host
      schedule()
    }
  }

  // 原生 close 先撤销代次再关闭窗口。即使关闭报错，也不能再操作这个 id。
  function retire(current: Page) {
    page = undefined
    return api.destroy(current.id)
  }

  async function reconcile(turn: number) {
    if (turn !== revision || clearing.value) return
    if (failed) {
      if (page?.bounds) await retire(page)
      return
    }
    if (page && (replace || (target && page.site !== target) || (page.site === 'custom' && page.url !== url))) {
      await retire(page)
      if (turn !== revision) return
    }
    replace = false
    if (!page && target) {
      unlisten ??= await api.listenState(receive)
      if (turn !== revision) return
      const site = target, entry = url
      opening = new Map()
      const id = await api.open(site)
      const initial = opening.get(id)
      page = { id, site, url: entry, phase: initial?.phase ?? 'loading', host: initial?.host ?? '' }
      opening = undefined
      if (turn !== revision) return
    }
    if (!page) return
    phase.value = page.phase
    hostLabel.value = target ? assistantHostLabel(page.site, page.url, page.host) : ''
    if (!target || !rect || page.phase !== 'ready') {
      if (page.bounds) {
        await api.visible(page.id, false)
        page.bounds = undefined
      }
      return
    }
    if (page.bounds === rect) return
    const bounds = rect
    await api.move(page.id, bounds)
    if (turn !== revision) return
    if (!page.bounds) await api.visible(page.id, true)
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
      if (page?.bounds) schedule()
    })
    return queue
  }

  function select(site: Site | null, customUrl: string) {
    if (target !== site || (site === 'custom' && url !== customUrl)) {
      failed = false
      hostLabel.value = ''
      if (site) phase.value = 'loading'
    }
    target = site
    url = customUrl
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
    replace = true
    hostLabel.value = ''
    phase.value = 'loading'
    return schedule()
  }
  // 只等本次开栏、菜单退场和定位。导航、遮挡超时或原生拒绝时不重派。
  async function paste(site: Site, current: () => boolean) {
    const deadline = performance.now() + 1500
    while (current() && target === site && !clearing.value && !failed) {
      const turn = revision
      await queue
      if (!current() || performance.now() >= deadline || phase.value === 'failed') return
      if (turn === revision && page?.site === site && rect && page.bounds === rect && page.phase === 'ready') {
        await api.paste(page.id).catch(() => { /* 登录窗或焦点变化，保留剪贴板 */ })
        return
      }
      await new Promise(requestAnimationFrame)
    }
  }
  async function clear() {
    clearing.value = true
    ++revision
    await queue
    page = undefined
    hostLabel.value = ''
    replace = failed = false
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
  return { phase, hostLabel, uncovered, clearing, navigation, select, layout, retry, paste, clear, dispose }
}

import { computed, nextTick, onMounted, ref, watch, type Ref } from 'vue'
import { getProvider, getNativeModels, getNativeStatus } from './providers.mjs'
import { registerNativeModelInventory, inventoryOf, isNative, loadInventory } from './native-models.ts'
import { loadAiSettings, saveModelChoice, supportsFast } from './settings.mjs'
import { warmNative } from './native.mjs'

type ModelPickerInputs = {
  props: { side?: boolean }
  settings: Ref<{ provider: string; model: string; effort: string; fast?: boolean; tier?: string }>
  busy: Ref<boolean>
  composerField: Ref<HTMLElement | undefined>
  onChoice: () => void
}

export function useModelPicker({ props, settings, busy, composerField, onChoice }: ModelPickerInputs) {
  const pickerOpen = ref(false)
  // 模型与强度抽屉第一次拉开后保持挂载，收起时才有回弹动画。
  const drawerMounted = ref(false)
  const pickerHost = ref<HTMLElement>()
  const pickerLoading = ref(false)
  const pickerError = ref('')
  let pickerRequest: AbortController | undefined
  const pickerModels = computed<{ id: string; name: string; efforts?: string[]; defaultEffort?: string; tiers?: { id: string; name?: string; description?: string }[] }[]>(() => {
    const list: any[] = isNative(settings.value.provider) ? inventoryOf(settings.value.provider) : getProvider(settings.value.provider)?.models || []
    const current = settings.value.model || ''
    const extra = isNative(settings.value.provider) && !list.some(item => !item.id) ? [{ id: '', name: '模型默认' }] : []
    const custom = current && !list.some(item => item.id === current) ? [{ id: current, name: current }] : []
    return [...extra, ...custom, ...list]
  })
  const modelLabel = computed(() => pickerModels.value.find(item => item.id === (settings.value.model || ''))?.name || settings.value.model || '默认模型')
  // 回答下面的「重试」后面写上点下去会用的模型（和模型按钮上的名字一样）；用的是默认、说不出名字时只写「重试」。
  const retryLabel = computed(() => {
    const id = settings.value.model || '', name = pickerModels.value.find(item => item.id === id)?.name
    const shown = id ? name || id : name === '模型默认' ? '' : name
    return shown ? `重试（${shown}）` : '重试'
  })
  // 主对话和附属对话各拿一份设置：一边换了模型，另一边的模型按钮和「重试（模型名）」也跟着换（发请求时两边都读存着的那份）。
  function commitChoice(model: string, effort: string, fast?: boolean, tier?: string) {
    saveModelChoice(model, effort, fast, tier); settings.value = loadAiSettings()
    onChoice()
  }
  const fastChoice = computed(() => supportsFast(settings.value.provider) ? Boolean(settings.value.fast) : undefined)
  function chooseFast(value: boolean) { commitChoice(settings.value.model || '', settings.value.effort || '', value, value ? 'priority' : '') }
  // Codex 的速度档（标准 / 快速 / 超快，按当前模型有的来）：选了哪一档就记哪一档，发请求时再按模型核对。
  function chooseTier(id: string) { commitChoice(settings.value.model || '', settings.value.effort || '', id !== '', id) }
  const tierChoice = computed(() => {
    const tiers = pickerModels.value.find(item => item.id === (settings.value.model || ''))?.tiers || []
    const want = settings.value.tier || (settings.value.fast ? 'priority' : '')
    return tiers.some(item => item.id === want) ? want : ''
  })
  const speedyTier = computed(() => settings.value.provider === 'codex' && pickerModels.value.find(item => item.id === (settings.value.model || ''))?.tiers?.length ? tierChoice.value !== '' : Boolean(fastChoice.value))
  /** 模型按钮上画几道闪电：快速一道，超快两道，标准和省额度不画。 */
  const bolts = computed(() => !speedyTier.value ? 0 : tierChoice.value === 'flex' ? 0 : tierChoice.value === 'ultrafast' ? 2 : 1)
  // Codex：面板一出现就把小助手拉起来，第一次提问不用等冷启动。
  onMounted(() => { if (!props.side && settings.value.provider === 'codex') void warmNative() })
  function chooseModel(id: string) {
    const model = pickerModels.value.find(item => item.id === id)
    let effort = settings.value.effort || ''
    if (effort && model?.efforts && !model.efforts.includes(effort)) effort = model.defaultEffort || ''
    commitChoice(id, effort)
  }
  function chooseEffort(value: string) { commitChoice(settings.value.model || '', value) }
  function pickerOutside(event: PointerEvent) { if (event.target instanceof Node && !composerField.value?.contains(event.target)) pickerOpen.value = false }
  async function refreshPickerModels() {
    if (pickerLoading.value || !isNative(settings.value.provider)) return
    pickerError.value = ''
    if (!(globalThis as any).__TAURI_INTERNALS__) { pickerError.value = '完整模型列表需在 Windows 桌面版中读取。'; return }
    const request = new AbortController()
    pickerRequest = request; pickerLoading.value = true
    try {
      let list: any[]
      if (settings.value.provider === 'antigravity') {
        const info: any = await getNativeStatus(request.signal, 'antigravity')
        if (!info.installed || !info.loggedIn) throw new Error(info.installed ? 'Antigravity 尚未登录。' : '未找到 Antigravity CLI。')
        list = await loadInventory('antigravity', request.signal)
        if (request.signal.aborted || pickerRequest !== request) return
      } else {
        const info: any = await getNativeStatus(request.signal)
        if (!info.compatible || !info.loggedIn) throw new Error(info.diagnostic || (info.loggedIn === false ? 'Codex 尚未登录。请先在 Codex 中登录。' : '未找到可用 Codex。'))
        list = await getNativeModels(request.signal)
        if (request.signal.aborted || pickerRequest !== request) return
        registerNativeModelInventory(list)
      }
      if (!list.length) pickerError.value = '未读取到可用模型，可重新读取或打开 AI 设置。'
    } catch (cause: any) {
      if (!request.signal.aborted && pickerRequest === request) pickerError.value = cause?.message || String(cause)
    } finally { if (pickerRequest === request) { pickerRequest = undefined; pickerLoading.value = false } }
  }
  const pickerPanel = ref<{ hintWheel: () => void }>()
  const hintTimers = new Set<number>()
  watch(pickerOpen, open => {
    if (open) {
      drawerMounted.value = true
      // 抽屉拉开、模型排好之后再问要不要提醒滚轮（头一回打开时组件还在加载，多等一会儿）。
      const timer = window.setTimeout(() => { hintTimers.delete(timer); if (pickerOpen.value) pickerPanel.value?.hintWheel() }, 700)
      hintTimers.add(timer)
      window.addEventListener('keydown', strayEscape, true)
      document.addEventListener('pointerdown', pickerOutside, true)
      if (isNative(settings.value.provider) && !inventoryOf(settings.value.provider).length) void refreshPickerModels()
    } else {
      document.removeEventListener('pointerdown', pickerOutside, true)
      window.removeEventListener('keydown', strayEscape, true)
      pickerRequest?.abort(); pickerRequest = undefined; pickerLoading.value = false
    }
  })
  watch(busy, value => { if (value) pickerOpen.value = false })
  function drawerEscape(event: KeyboardEvent) { if (!pickerOpen.value || event.defaultPrevented) return; event.preventDefault(); event.stopPropagation(); closePicker() }
  // 抽屉里的按钮在读取模型时会暂时禁用，焦点随之落回页面：这时 Esc 仍然收起抽屉。
  function strayEscape(event: KeyboardEvent) { if (event.key === 'Escape' && (document.activeElement === document.body || !document.activeElement)) drawerEscape(event) }
  function closePicker() { pickerOpen.value = false; void nextTick(() => pickerHost.value?.querySelector<HTMLElement>('.model-picker')?.focus()) }
  function disposePicker() {
    pickerRequest?.abort()
    document.removeEventListener('pointerdown', pickerOutside, true)
    window.removeEventListener('keydown', strayEscape, true)
    for (const timer of hintTimers) clearTimeout(timer)
  }

  return {
    pickerOpen, drawerMounted, pickerHost, pickerPanel, pickerModels, pickerLoading, pickerError,
    modelLabel, retryLabel, fastChoice, tierChoice, bolts, chooseModel, chooseEffort, chooseFast, chooseTier,
    refreshPickerModels, drawerEscape, closePicker, disposePicker,
  }
}

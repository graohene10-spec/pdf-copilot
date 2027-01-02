<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount, nextTick, defineAsyncComponent } from 'vue'
import AppIcon from './AppIcon.vue'
import { ASSISTANT_MODES, ASSISTANT_NAMES } from '../ai/web-assistant'
import AssistantMark from './AssistantMark.vue'
import ManifoldDoodle from './ManifoldDoodle.vue'
import { SCENES } from '../sketch/manifolds'
import { CX_LOOPS } from '../background/loops'
import { isDesktop, renderGuard, type RenderFailure } from '../sdk'
import { ocrLanguages } from '../reader/ocr/engine'
import { browserPdf } from '../sdk/browserPdf'
import { createBrowserPdfSettings, EXTENSION_PAGES } from '../settings/browserPdf'
import { greetingFor } from '../ai/greeting'
import { importFontFiles, forgetFontFile, registerCustomFonts } from '../ui/custom-fonts'
import { vLiquidSelection } from '../ui/liquid-selection'
import { useSettings, PREDICT_LEVELS, defaultPreferences, normalizePreferences, preferenceErrors, importBackgroundImage, defaultCaptureQuestions, newCaptureQuestion, quickPromptLabelLength, limitQuickPromptLabel, QUICK_PROMPT_LABEL_LIMIT, QUICK_PROMPT_QUESTION_LIMIT, CAPTURE_QUESTION_MIN, CAPTURE_QUESTION_MAX, BACKDROPS, UI_STYLES, isGlassStyle, SKETCH_ANSWER_FONTS, AVATARS, GREETING_STYLES, GLASS_LEGIBILITY, GLASS_TINTS, MAX_GREETING_CHARS, MAX_CUSTOM_FONTS, fontChoices, MAX_AVATAR_CHARS, validAvatarImage, UI_FONTS, READING_FONTS, MAX_GALLERY, SHORTCUTS, DEFAULT_SHORTCUTS, shortcutLabel, shortcutFromEvent, shortcutFromWheelEvent, type AppPreferences, type BackdropPreset, type BackgroundImage, type ShortcutAction } from '../settings'

type Tab = 'appearance' | 'reading' | 'shortcuts' | 'ai' | 'memory' | 'updates'
const props = withDefaults(defineProps<{ initialTab?: Tab; clearWebLogin: () => Promise<void>; clearingWeb: boolean }>(), { initialTab: 'appearance' })
const emit = defineEmits<{ close: []; saved: [value: AppPreferences]; 'ai-saved': [value: any]; tour: []; manage: [] }>()
const MemorySettings = defineAsyncComponent(() => import('./MemorySettings.vue'))
import HelpTip from './HelpTip.vue'
const AiSettings = defineAsyncComponent(() => import('./AiSettings.vue'))
const UpdateSettings = defineAsyncComponent(() => import('./UpdateSettings.vue'))
const ConstructivistBackground = defineAsyncComponent(() => import('./ConstructivistBackground.vue'))
const shared = useSettings()
const draft = ref<AppPreferences>(normalizePreferences(shared.preferences.value))
let baseline = JSON.stringify(draft.value)
const tab = ref<Tab>(props.initialTab)
const aiVisited = ref(props.initialTab === 'ai')
const ready = ref(false)
const hasOcr = ref<boolean | undefined>(isDesktop ? undefined : false)
const saving = ref(false)
const importingImage = ref(false)
// 助手形象：内置几种，或用户自己的图片；GIF、APNG、WebP 动图原样保留。
const avatarInput = ref<HTMLInputElement>()
const previewSeed = ref(Math.random())
const greetingPreview = computed(() => draft.value ? greetingFor(new Date(), previewSeed.value, draft.value.assistant.greeting.style, draft.value.assistant.greeting.custom) : { text: '', lang: 'en' as const })
const avatarError = ref('')
async function chooseAvatar(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  input.value = ''; avatarError.value = ''
  if (!file) return
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) { avatarError.value = '请选择 PNG、JPEG、GIF 或 WebP 图片。'; return }
  const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file) })
  if (dataUrl.length > MAX_AVATAR_CHARS || !validAvatarImage(dataUrl)) { avatarError.value = '图片太大，请选择 2 MB 以内的图片。'; return }
  draft.value.assistant.avatar = { kind: 'custom', image: dataUrl }
}
const imageError = ref('')
const imageInput = ref<HTMLInputElement>()
let disposed = false
let closing = false
let imageRequest = 0
const status = ref('')
const bridge = createBrowserPdfSettings(browserPdf)
const pageStatus = computed(() => status.value || (tab.value === 'reading' && bridge.original === null ? '登记失败' : ''))
async function openExtension() {
  status.value = ''
  const error = await bridge.showFolder()
  if (error && tab.value === 'reading') status.value = error
}
const recording = ref<ShortcutAction | null>(null)
const captureError = ref('')
const composingLabel = ref<string | null>(null)
const aiSettings = ref<any>()
const dialog = ref<HTMLElement>()
const previousFocus = document.activeElement as HTMLElement | null
const checks = computed(() => preferenceErrors(draft.value))
const errors = computed(() => checks.value.filter(error => error !== '网址无效'))
const urlChecked = ref(false)
const badUrl = computed(() => urlChecked.value && checks.value.includes('网址无效'))
const urlField = ref<HTMLInputElement>()
const askingClear = ref(false)
const clearButton = ref<HTMLButtonElement>()
const cancelClear = ref<HTMLButtonElement>()
const clearResult = ref('')
function confirmClear(asking: boolean) {
  askingClear.value = asking
  if (asking) clearResult.value = ''
  void nextTick(() => (asking ? cancelClear : clearButton).value?.focus())
}
async function clearLogin() {
  try {
    await props.clearWebLogin()
    if (tab.value === 'ai') clearResult.value = '已清除'
  } catch {
    if (tab.value === 'ai') clearResult.value = '清除失败'
  }
  if (askingClear.value) confirmClear(false)
}
watch(tab, () => { askingClear.value = false; clearResult.value = '' })
const zoomMode = computed({ get: () => draft.value.pdf.initialZoom === 'fit-width' ? 'fit-width' : 'custom', set: value => { draft.value.pdf.initialZoom = value === 'fit-width' ? 'fit-width' : 100 } })
const tabs: { id: Tab; label: string; icon: string }[] = [
  { id: 'appearance', label: '外观', icon: 'sun' }, { id: 'reading', label: '阅读', icon: 'book' },
  { id: 'shortcuts', label: '快捷键', icon: 'settings' }, { id: 'ai', label: 'AI', icon: 'sparkle' }, { id: 'memory', label: '记忆', icon: 'memory' },
  { id: 'updates', label: '更新', icon: 'import' },
]
onMounted(async () => {
  if (isDesktop) void ocrLanguages().then(info => { hasOcr.value = info.languages.length > 0 })
  await nextTick(); dialog.value?.focus()
  try {
    await Promise.all([shared.load(), bridge.load()])
    if (disposed || closing) return
    draft.value = normalizePreferences(shared.preferences.value)
    captureKeys.value = draft.value.assistant.captureQuestions.map(() => ++captureKeySeed)
    baseline = JSON.stringify(draft.value)
    ready.value = true
  } catch (cause: any) { if (!disposed && !closing) status.value = cause.message || String(cause) }
})
// 拖动透明度/模糊滑杆时，设置窗与遮罩几乎完全淡出，直接看到界面实时变化；松手恢复。
const peeking = ref(false)
function peek(on: boolean) { peeking.value = on }
// 换底板时先把整个界面换成新场景给你看：设置窗让开，底部一条「采用 / 不采用」；不采用就退回原来的底板。
type Scene = { backdrop: BackdropPreset; background: BackgroundImage | null }
const scenePreview = ref<Scene | null>(null)
const sceneAccept = ref<HTMLButtonElement>()
function previewScene(apply: () => void) {
  const appearance = draft.value.appearance
  const before: Scene = { backdrop: appearance.backdrop, background: appearance.background }
  apply()
  if (appearance.backdrop === before.backdrop && appearance.background?.dataUrl === before.background?.dataUrl) return
  scenePreview.value = before
  void nextTick(() => sceneAccept.value?.focus())
}
function acceptScene() { scenePreview.value = null; void nextTick(() => dialog.value?.focus()) }
function rejectScene() {
  const scene = scenePreview.value
  if (!scene) return
  draft.value.appearance.backdrop = scene.backdrop
  draft.value.appearance.background = scene.background
  scenePreview.value = null
  void nextTick(() => dialog.value?.focus())
}
function sceneKeydown(event: KeyboardEvent) { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); rejectScene() } }
watch(() => draft.value.appearance, value => {
  if (ready.value && !disposed && !closing) shared.previewAppearance(value)
}, { deep: true, flush: 'sync' })
onBeforeUnmount(() => {
  disposed = true; imageRequest++
  shared.previewAppearance(null)
  if (previousFocus?.isConnected) previousFocus.focus()
})
// 改过东西还没保存时，点外面、按 Esc、点关闭或取消都先在底栏问一句「放弃改动？」，免得手一滑一屋子设置全没了。
const askDiscard = ref(false)
const keepEditing = ref<HTMLButtonElement>()
function dirty() { return ready.value && (bridge.dirty || JSON.stringify(draft.value) !== baseline || Boolean(aiVisited.value && aiSettings.value?.hasChanges?.())) }
function requestClose() {
  if (saving.value || closing) return
  if (!dirty()) { close(); return }
  askDiscard.value = true
  void nextTick(() => keepEditing.value?.focus())
}
function resumeEditing() { askDiscard.value = false; void nextTick(() => dialog.value?.focus()) }
function backdropClose() { requestClose() }
// 问着的时候又动了设置：当作接着改，收起这个问题。
watch([draft, () => bridge.enabled], () => { askDiscard.value = false }, { deep: true })
function close() {
  if (saving.value || closing) return
  closing = true; imageRequest++
  shared.previewAppearance(null)
  emit('close')
}
async function chooseBackground(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || saving.value || !ready.value || disposed || closing) return
  const request = ++imageRequest
  importingImage.value = true; imageError.value = ''; status.value = ''
  try {
    const background = await importBackgroundImage(file)
    if (disposed || closing || request !== imageRequest) return
    // A new picture joins the gallery and becomes the backdrop; earlier ones stay available.
    const gallery = draft.value.appearance.gallery
    const existing = gallery.find(item => item.dataUrl === background.dataUrl)
    if (!existing && gallery.length >= MAX_GALLERY) { imageError.value = `图库最多保存 ${MAX_GALLERY} 张图片，请先删除一张。`; return }
    if (!existing) gallery.push(background)
    previewScene(() => { draft.value.appearance.background = existing || background })
  } catch (cause: any) {
    if (!disposed && !closing && request === imageRequest) imageError.value = cause.message || String(cause)
  } finally {
    if (!disposed && !closing && request === imageRequest) importingImage.value = false
  }
}
function restoreBackground() {
  imageRequest++; importingImage.value = false; imageError.value = ''
  draft.value.appearance.background = null
}
function chooseGalleryImage(image: BackgroundImage) {
  if (saving.value) return
  imageRequest++; importingImage.value = false; imageError.value = ''
  previewScene(() => { draft.value.appearance.background = image })
}
function removeGalleryImage(image: BackgroundImage) {
  if (saving.value) return
  draft.value.appearance.gallery = draft.value.appearance.gallery.filter(item => item.dataUrl !== image.dataUrl)
  if (draft.value.appearance.background?.dataUrl === image.dataUrl) draft.value.appearance.background = null
}
const installed = ref<Record<string, boolean>>({})
const fontGroup = ref<HTMLElement>()
watch(fontGroup, (group, _, cleanup) => {
  if (!group || Object.keys(installed.value).length) return
  const canvas = document.createElement('canvas').getContext('2d')
  if (!canvas) return
  const sample = '阅读的乐趣 Reading 123'
  const choices = [...new Map([...UI_FONTS, ...READING_FONTS].map(item => [item.id, item])).values()]
  const widths = new Map<string, number>()
  const found: Record<string, boolean> = {}
  // 字体首次测宽较慢，留到空闲时分批测，共用两种后备字体的宽度。
  let fontIdle = 0
  const probe = (deadline: IdleDeadline) => {
    do {
      const { id, families } = choices.shift()!
      found[id] = !families.length || families.some(family => ['monospace', 'serif'].some(base => {
        if (!widths.has(base)) { canvas.font = `20px ${base}`; widths.set(base, canvas.measureText(sample).width) }
        canvas.font = `20px '${family}', ${base}`
        return Math.abs(canvas.measureText(sample).width - widths.get(base)!) > .5
      }))
    } while (choices.length && deadline.timeRemaining() > 2)
    if (choices.length) fontIdle = requestIdleCallback(probe)
    else installed.value = found
  }
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) { observer.disconnect(); fontIdle = requestIdleCallback(probe) }
  }, { root: content.value, rootMargin: '200px' })
  observer.observe(group)
  cleanup(() => { observer.disconnect(); cancelIdleCallback(fontIdle) })
})
const uiFontChoices = computed(() => fontChoices(UI_FONTS, draft.value.appearance.customFonts))
const readingFontChoices = computed(() => fontChoices(READING_FONTS, draft.value.appearance.customFonts))
const uiFontStack = computed(() => uiFontChoices.value.find(item => item.id === draft.value.appearance.uiFont)?.stack)
// 背景画面的列表：按种类分三栏；鼠标停在哪一项上，旁边浮出它的缩略图（活的）。
const SCENE_GROUPS = [{ label: '流形', kind: 'manifold' }, { label: '神经网络', kind: 'network' }, { label: '数学 · 物理 · 生物 · 计算机', kind: 'sketch' }].map(group => ({ ...group, items: SCENES.filter(item => item.kind === group.kind) }))
const scenePeek = ref<{ id: string; name: string; left: number; top: number }>()
function peekScene(item: { id: string; name: string }, event: Event) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect(), width = 280, height = 190
  const left = box.right + 12 + width > window.innerWidth ? box.left - width - 12 : box.right + 12
  scenePeek.value = { id: item.id, name: item.name, left: Math.max(8, left), top: Math.max(8, Math.min(window.innerHeight - height - 8, box.top + box.height / 2 - height / 2)) }
}
function setAllScenes(on: boolean) { draft.value.appearance.manifold.shapes = on ? SCENES.map(item => item.id) : [SCENES[0]!.id] }
// 轮换的流形与网络至少留一种。
function toggleManifold(id: string) {
  const shapes = draft.value.appearance.manifold.shapes
  if (shapes.includes(id)) { if (shapes.length > 1) draft.value.appearance.manifold.shapes = shapes.filter(item => item !== id) }
  else draft.value.appearance.manifold.shapes = SCENES.map(item => item.id).filter(item => item === id || shapes.includes(item))
}
// 构成主义的背景：同样的名单，同样至少留一个。
function setAllLoops(on: boolean) { draft.value.appearance.manifold.loops = on ? CX_LOOPS.map(item => item.id) : [CX_LOOPS[0].id] }
function toggleLoop(id: string) {
  const loops = draft.value.appearance.manifold.loops
  if (loops.includes(id)) { if (loops.length > 1) draft.value.appearance.manifold.loops = loops.filter(item => item !== id) }
  else draft.value.appearance.manifold.loops = CX_LOOPS.map(item => item.id as string).filter(item => item === id || loops.includes(item))
}
const sketchAnswerStack = computed(() => SKETCH_ANSWER_FONTS.find(item => item.id === draft.value.appearance.sketchAnswerFont)?.stack || readingFontStack.value)
const readingFontStack = computed(() => readingFontChoices.value.find(item => item.id === draft.value.appearance.readingFont)?.stack || uiFontStack.value)
// 导入字体文件：只存进本机文档库，不随应用分发；导入后立即可在两个字体选项里选到。
const fontInput = ref<HTMLInputElement>()
const fontStatus = ref('')
const importingFonts = ref(false)
async function chooseFonts(event: Event) {
  const input = event.target as HTMLInputElement, files = [...(input.files || [])]
  input.value = ''
  if (!files.length) return
  if (draft.value.appearance.customFonts.length + files.length > MAX_CUSTOM_FONTS) { fontStatus.value = `最多导入 ${MAX_CUSTOM_FONTS} 个字体文件。`; return }
  importingFonts.value = true; fontStatus.value = ''
  try {
    const fonts = await importFontFiles(files)
    draft.value.appearance.customFonts = [...draft.value.appearance.customFonts, ...fonts]
    await registerCustomFonts(draft.value.appearance.customFonts)
    const anthropic = fonts.find(font => /anthropic\s*serif/i.test(font.family))
    if (anthropic) draft.value.appearance.readingFont = 'anthropic'
    fontStatus.value = `已导入 ${fonts.map(font => font.family).filter((name, index, all) => all.indexOf(name) === index).join('、')}${anthropic ? '，阅读字体已改用 Anthropic Serif' : ''}。保存后生效。`
  } catch (error: any) { fontStatus.value = error?.message || String(error) }
  finally { importingFonts.value = false }
}
function removeFont(id: string) {
  const font = draft.value.appearance.customFonts.find(item => item.id === id)
  draft.value.appearance.customFonts = draft.value.appearance.customFonts.filter(item => item.id !== id)
  const families = new Set(draft.value.appearance.customFonts.map(item => item.family))
  if (font && !families.has(font.family)) {
    if (draft.value.appearance.uiFont === `custom:${font.family}`) draft.value.appearance.uiFont = 'system'
    if (draft.value.appearance.readingFont === `custom:${font.family}`) draft.value.appearance.readingFont = 'anthropic'
  }
  void forgetFontFile(id)
}
function chooseBackdrop(id: BackdropPreset) {
  if (saving.value) return
  previewScene(() => { restoreBackground(); draft.value.appearance.backdrop = id })
}
const content = ref<HTMLElement>()
// 换一页：内容轻轻浮上来，不是硬切。
function settleTab() { void nextTick(() => { const element = content.value; if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; element.scrollTop = 0; element.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.22,.9,.28,1)' }) }) }
function switchTab(value: Tab) { if (value !== tab.value) settleTab(); tab.value = value; if (value === 'ai') aiVisited.value = true; recording.value = null; captureError.value = ''; composingLabel.value = null; status.value = '' }
type PromptList = 'quickPrompts' | 'captureQuestions'
function editQuickPromptLabel(event: Event, index: number, list: PromptList = 'quickPrompts') {
  if (saving.value) return
  const input = event.target as HTMLInputElement
  const item = draft.value.assistant[list][index]
  if (!item) return
  // Keep the controlled value synchronized during IME composition. Deferring
  // the draft update would let any other reactive change overwrite candidates.
  if ((event as InputEvent).isComposing || composingLabel.value === `${list}:${index}`) {
    item.label = input.value
    return
  }
  const label = limitQuickPromptLabel(input.value)
  if (input.value !== label) input.value = label
  item.label = label
}
function finishQuickPromptLabel(event: CompositionEvent, index: number, list: PromptList = 'quickPrompts') {
  composingLabel.value = null
  editQuickPromptLabel(event, index, list)
}
// 框选提问：每一项一个稳定键，删除中间项时编辑框不会串位。
let captureKeySeed = 0
const captureKeys = ref<number[]>(draft.value.assistant.captureQuestions.map(() => ++captureKeySeed))
watch(() => draft.value.assistant.captureQuestions.length, length => {
  while (captureKeys.value.length < length) captureKeys.value.push(++captureKeySeed)
  if (captureKeys.value.length > length) captureKeys.value = captureKeys.value.slice(0, length)
})
function addCaptureQuestion() {
  if (saving.value || draft.value.assistant.captureQuestions.length >= CAPTURE_QUESTION_MAX) return
  captureKeys.value.push(++captureKeySeed)
  draft.value.assistant.captureQuestions.push(newCaptureQuestion())
  status.value = ''
  void nextTick(() => dialog.value?.querySelector<HTMLInputElement>(`#capture-question-label-${draft.value.assistant.captureQuestions.length - 1}`)?.select())
}
// A removed editor stays only for its exit animation; take it out of focus order and the accessibility tree.
function retireEditor(element: Element) { element.setAttribute('aria-hidden', 'true'); (element as HTMLElement).inert = true }
function removeCaptureQuestion(index: number) {
  if (saving.value || draft.value.assistant.captureQuestions.length <= CAPTURE_QUESTION_MIN) return
  captureKeys.value.splice(index, 1)
  draft.value.assistant.captureQuestions.splice(index, 1)
  composingLabel.value = null; status.value = ''
}
function restoreCaptureQuestions() {
  draft.value.assistant.captureQuestions = defaultCaptureQuestions()
  captureKeys.value = draft.value.assistant.captureQuestions.map(() => ++captureKeySeed)
  composingLabel.value = null; status.value = ''
}
function startRecording(action: ShortcutAction) { recording.value = action; captureError.value = '' }
function record(event: KeyboardEvent, action: ShortcutAction) {
  event.stopPropagation()
  if (event.key === 'Escape') { event.preventDefault(); if (!recording.value) requestClose(); recording.value = null; captureError.value = ''; return }
  if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) return
  if (event.isComposing || event.keyCode === 229 || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
  const binding = shortcutFromEvent(event)
  if (!binding) { captureError.value = '这个组合不能用。请用 F11，或 Ctrl、Alt、Meta 加其他键。'; return }
  event.preventDefault()
  draft.value.shortcuts[action] = binding
  recording.value = null; captureError.value = ''
}
function disable(action: ShortcutAction) { draft.value.shortcuts[action] = ''; recording.value = null; captureError.value = '' }
function recordWheel(event: WheelEvent, action: ShortcutAction) {
  if (recording.value !== action || !['zoomIn', 'zoomOut'].includes(action)) return
  event.preventDefault(); event.stopPropagation()
  const binding = shortcutFromWheelEvent(event)
  if (!binding) { captureError.value = '按住 Ctrl、Alt 或 Meta，再滚动鼠标滚轮。'; return }
  draft.value.shortcuts[action] = binding; recording.value = null; captureError.value = ''
}
function restoreShortcut(action: ShortcutAction) { draft.value.shortcuts[action] = DEFAULT_SHORTCUTS[action]; recording.value = null; captureError.value = '' }
function restoreAll() { draft.value.shortcuts = { ...DEFAULT_SHORTCUTS }; recording.value = null; captureError.value = '' }
function resetTab() {
  const defaults = defaultPreferences()
  if (tab.value === 'appearance') { restoreBackground(); draft.value.appearance = defaults.appearance }
  if (tab.value === 'reading') { draft.value.importMode = defaults.importMode; draft.value.html = defaults.html; draft.value.pdf = defaults.pdf; draft.value.markdown = defaults.markdown; bridge.enabled = false }
  if (tab.value === 'shortcuts') restoreAll()
  if (tab.value === 'updates') draft.value.updates = defaults.updates
  status.value = ''
}
async function save() {
  if (saving.value || importingImage.value || composingLabel.value !== null || !ready.value || disposed || closing) return
  urlChecked.value = true
  if (badUrl.value) {
    switchTab('ai')
    await nextTick()
    urlField.value?.focus()
    return
  }
  if (errors.value.length) { status.value = errors.value[0]; return }
  saving.value = true; status.value = ''
  try {
    let ai: any
    if (aiVisited.value && aiSettings.value?.hasChanges()) {
      ai = await aiSettings.value.save()
      if (!ai) { tab.value = 'ai'; return }
      emit('ai-saved', ai)
    }
    if ((tab.value !== 'ai' && !bridge.dirty) || JSON.stringify(draft.value) !== baseline) {
      const value = await shared.save(draft.value)
      baseline = JSON.stringify(value)
      emit('saved', value)
    }
    await bridge.save()
    shared.previewAppearance(null)
    closing = true; imageRequest++
    emit('close')
  } catch (cause: any) { status.value = cause.message || String(cause) }
  finally { saving.value = false }
}
function dialogKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Tab') {
    const controls = [...(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]') || [])].filter(element => element.offsetParent !== null)
    const first = controls[0], last = controls.at(-1)
    if (!first) return
    if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.value)) { event.preventDefault(); first.focus() }
    else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) { event.preventDefault(); last?.focus() }
  }
  // 正在问「放弃改动？」时，Esc 收起这个问题，回去接着改。
  if (event.key === 'Escape' && !recording.value && !event.isComposing && event.keyCode !== 229 && composingLabel.value === null) { event.preventDefault(); if (askDiscard.value) resumeEditing(); else requestClose() }
}
// 渲染与排障（只在桌面版）。
const render = ref<{ graphite: boolean; failures: RenderFailure[] } | null>(null)
void renderGuard.status().then(value => { render.value = value })
async function setGraphite(enabled: boolean) {
  if (!render.value) return
  try { await renderGuard.setGraphite(enabled); render.value = { ...render.value, graphite: enabled } } catch { /* 写不进去就保持原样 */ }
}
const FAILURE_KINDS: Record<string, string> = { 'render-exited': '页面进程退出', 'render-unresponsive': '页面无响应', 'gpu-exited': '显卡进程退出', 'browser-exited': '浏览器进程退出' }
function failureText(item: RenderFailure) {
  const time = new Date(item.at * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return `${time} ${FAILURE_KINDS[item.kind] || item.kind}${item.reason ? `（${item.reason}）` : ''}${item.graphite ? ' · Graphite 开' : ' · Graphite 关'}${item.reloaded ? ' · 已自动恢复' : ''}`
}
</script>

<template>
  <div class="settings-backdrop" :class="{ peeking, scene: scenePreview }" @click.self="!scenePreview && backdropClose()" @pointerup="peek(false)" @pointercancel="peek(false)">
    <Transition name="scene-bar"><div v-if="scenePreview" class="scene-bar" role="dialog" aria-label="预览新底板" @keydown="sceneKeydown"><span>新底板效果预览</span><button type="button" class="scene-reject" @click="rejectScene">不采用</button><button ref="sceneAccept" type="button" class="scene-accept" @click="acceptScene">采用</button></div></Transition>
    <section ref="dialog" class="settings-dialog" data-glass-interactive="panel" role="dialog" aria-modal="true" aria-labelledby="settings-title" tabindex="-1" @keydown="dialogKeydown">
      <header class="dialog-header"><h2 id="settings-title">设置</h2><button class="settings-close" :disabled="saving" @click="askDiscard ? close() : requestClose()" aria-label="关闭设置"><AppIcon name="close" :size="18" /></button></header>
      <div class="settings-body">
        <nav v-liquid-selection class="settings-tabs" aria-label="设置分类"><button v-for="item in tabs" :key="item.id" :class="{ selected: tab === item.id }" @click="switchTab(item.id)" :aria-current="tab === item.id ? 'page' : undefined"><AppIcon :name="item.icon" :size="17" />{{ item.label }}</button><button type="button" class="tour-entry" :disabled="saving" @click="emit('tour')"><AppIcon name="play" :size="16" />使用教程</button></nav>
        <div ref="content" class="settings-content">
          <p v-if="!ready" class="settings-help" role="status">{{ status || '正在读取设置…' }}</p>
          <template v-else-if="tab === 'appearance'">
            <h3>外观</h3>
            <div class="style-grid" role="radiogroup" aria-label="界面风格">
              <button v-for="(item, index) in UI_STYLES" :key="item.id" type="button" role="radio" class="style-card" :class="`style-${item.id}`" :style="{ '--i': index }" :aria-checked="draft.appearance.style === item.id" :aria-label="`${item.label}风格`" :disabled="saving" @click="draft.appearance.style = item.id">
                <span class="style-art" aria-hidden="true"><i class="art-side"></i><i class="art-page"></i><i class="art-pane"></i><span class="swatch-check"><AppIcon name="check" :size="12" /></span></span>
                <span class="style-name">{{ item.label }}</span><small>{{ item.hint }}</small>
              </button>
            </div>
            <div class="settings-group">
            <label class="setting-row"><span>主题</span><select v-model="draft.appearance.theme" :disabled="saving" aria-label="主题"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label>
            <label class="setting-row"><span>默认文档视图</span><select v-model="draft.appearance.libraryView" :disabled="saving" aria-label="默认文档视图"><option value="grid">卡片</option><option value="list">列表</option></select></label>
            <template v-if="isGlassStyle(draft.appearance.style)">
            <div class="setting-row transparency-row"><label for="glass-transparency">玻璃透明度</label><div class="transparency-control"><input id="glass-transparency" v-model.number="draft.appearance.glassTransparency" :style="{ '--value': draft.appearance.glassTransparency }" :disabled="saving" type="range" min="0" max="100" step="1" aria-label="玻璃透明度" @pointerdown="peek(true)" @keydown="peek(false)" :aria-valuetext="`${draft.appearance.glassTransparency}%`" /><output for="glass-transparency">{{ draft.appearance.glassTransparency }}%</output><span class="slider-endpoints" aria-hidden="true"><span>实色</span><span>清透</span></span></div></div>
            <div class="setting-row transparency-row"><label for="glass-blur">模糊程度</label><div class="transparency-control"><input id="glass-blur" v-model.number="draft.appearance.glassBlur" :style="{ '--value': draft.appearance.glassBlur }" :disabled="saving || draft.appearance.glassTransparency === 0" type="range" min="0" max="100" step="1" aria-label="模糊程度" @pointerdown="peek(true)" @keydown="peek(false)" :aria-valuetext="`${draft.appearance.glassBlur}%`" /><output for="glass-blur">{{ draft.appearance.glassBlur }}%</output><span class="slider-endpoints" aria-hidden="true"><span>清晰</span><span>朦胧</span></span></div></div>
            <div class="setting-row transparency-row"><label for="glass-highlight">边缘高光</label><div class="transparency-control"><input id="glass-highlight" v-model.number="draft.appearance.glassHighlight" :style="{ '--value': draft.appearance.glassHighlight }" :disabled="saving || draft.appearance.glassTransparency === 0" type="range" min="0" max="100" step="1" aria-label="边缘高光" @pointerdown="peek(true)" @keydown="peek(false)" :aria-valuetext="`${draft.appearance.glassHighlight}%`" /><output for="glass-highlight">{{ draft.appearance.glassHighlight }}%</output><span class="slider-endpoints" aria-hidden="true"><span>柔和</span><span>明亮</span></span></div></div>
            <label class="setting-check"><input v-model="draft.appearance.glassRefraction" type="checkbox" :disabled="saving || draft.appearance.glassTransparency === 0" aria-label="光线折射" /><span>光线折射</span></label>
            </template>
            <template v-else-if="draft.appearance.style === 'sketch'">
              <label class="setting-row"><span>回答字体</span><select v-model="draft.appearance.sketchAnswerFont" :disabled="saving" aria-label="回答字体"><option v-for="item in SKETCH_ANSWER_FONTS" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
              <p class="answer-font-preview" :style="{ fontFamily: sketchAnswerStack }">换别的形状也行，定律照样成立——只是没法算。Gauss 1835</p>
            </template>
            <!-- 背景动画：铅笔草稿、暖色极简是流形与神经网络；构成主义是几个循环动画。都听这两个开关，都能勾选在哪几个画面之间轮换。 -->
            <template v-if="draft.appearance.style === 'sketch' || draft.appearance.style === 'warm' || draft.appearance.style === 'constructivist'">
              <label class="setting-check"><input v-model="draft.appearance.manifold.show" type="checkbox" :disabled="saving" aria-label="背景动画" /><span>背景动画</span></label>
              <label class="setting-check"><input v-model="draft.appearance.manifold.reader" type="checkbox" :disabled="saving || !draft.appearance.manifold.show" aria-label="阅读时也显示背景动画" /><span>阅读时也显示</span></label>
              <template v-if="draft.appearance.style !== 'constructivist'">
              <div class="scene-list" :class="{ off: !draft.appearance.manifold.show }" role="group" aria-label="轮换的画面" @mouseleave="scenePeek = undefined">
                <div class="scene-list-head"><span>轮换的画面</span><small>{{ draft.appearance.manifold.shapes.length }} / {{ SCENES.length }}</small><button type="button" :disabled="saving || !draft.appearance.manifold.show" @click="setAllScenes(draft.appearance.manifold.shapes.length < SCENES.length)">{{ draft.appearance.manifold.shapes.length < SCENES.length ? '全选' : '只留一个' }}</button></div>
                <div v-for="group in SCENE_GROUPS" :key="group.kind" class="scene-group">
                  <span class="scene-group-label">{{ group.label }}</span>
                  <button v-for="item in group.items" :key="item.id" type="button" class="scene-item" :aria-pressed="draft.appearance.manifold.shapes.includes(item.id)" :disabled="saving || !draft.appearance.manifold.show" @click="toggleManifold(item.id)" @mouseenter="peekScene(item, $event)" @focus="peekScene(item, $event)" @blur="scenePeek = undefined"><i aria-hidden="true"></i>{{ item.name }}</button>
                </div>
              </div>
              <Teleport to="body"><Transition name="scene-peek"><figure v-if="scenePeek" :key="scenePeek.id" class="scene-peek" :style="{ left: `${scenePeek.left}px`, top: `${scenePeek.top}px` }"><ManifoldDoodle preview :shapes="[scenePeek.id]" /><figcaption>{{ scenePeek.name }}</figcaption></figure></Transition></Teleport>
              </template>
              <template v-else>
              <div class="scene-list loops" :class="{ off: !draft.appearance.manifold.show }" role="group" aria-label="轮换的画面" @mouseleave="scenePeek = undefined">
                <div class="scene-list-head"><span>轮换的画面</span><small>{{ draft.appearance.manifold.loops.length }} / {{ CX_LOOPS.length }}</small><button type="button" :disabled="saving || !draft.appearance.manifold.show" @click="setAllLoops(draft.appearance.manifold.loops.length < CX_LOOPS.length)">{{ draft.appearance.manifold.loops.length < CX_LOOPS.length ? '全选' : '只留一个' }}</button></div>
                <button v-for="item in CX_LOOPS" :key="item.id" type="button" class="scene-item" :aria-pressed="draft.appearance.manifold.loops.includes(item.id)" :disabled="saving || !draft.appearance.manifold.show" @click="toggleLoop(item.id)" @mouseenter="peekScene(item, $event)" @focus="peekScene(item, $event)" @blur="scenePeek = undefined"><i aria-hidden="true"></i>{{ item.name }}</button>
              </div>
              <Teleport to="body"><Transition name="scene-peek"><figure v-if="scenePeek" :key="scenePeek.id" class="scene-peek" :style="{ left: `${scenePeek.left}px`, top: `${scenePeek.top}px` }"><ConstructivistBackground preview :loops="[scenePeek.id]" /><figcaption>{{ scenePeek.name }}</figcaption></figure></Transition></Teleport>
              </template>
            </template>
            </div>
            <template v-if="isGlassStyle(draft.appearance.style)">
            <h3 class="section-heading">玻璃可读性</h3>
            <div class="settings-group glass-legibility">
              <label class="setting-row"><span>补偿方式</span><select v-model="draft.appearance.glassLegibility" :disabled="saving || draft.appearance.glassTransparency === 0" aria-label="可读性补偿方式"><option v-for="item in GLASS_LEGIBILITY" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
              <div v-if="draft.appearance.glassLegibility === 'thicken'" class="setting-row transparency-row"><label for="glass-compensation">补偿强度</label><div class="transparency-control"><input id="glass-compensation" v-model.number="draft.appearance.glassCompensation" :style="{ '--value': draft.appearance.glassCompensation }" :disabled="saving || draft.appearance.glassTransparency === 0" type="range" min="0" max="100" step="1" aria-label="可读性补偿强度" @pointerdown="peek(true)" @keydown="peek(false)" :aria-valuetext="`${draft.appearance.glassCompensation}%`" /><output for="glass-compensation">{{ draft.appearance.glassCompensation }}%</output><span class="slider-endpoints" aria-hidden="true"><span>通透</span><span>清楚</span></span></div></div>
              <label class="setting-row"><span>玻璃底色</span><select v-model="draft.appearance.glassTint" :disabled="saving || draft.appearance.glassTransparency === 0" aria-label="玻璃底色"><option v-for="item in GLASS_TINTS" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
            </div>
            <HelpTip>只对图片底板生效。「加厚玻璃」在文字看不清的地方加厚玻璃，强度越低越通透；「切换字色」保持透明，按背后深浅换字色；「取自底图颜色」让玻璃带上图片的色调。</HelpTip>
            <h3 class="section-heading">底板</h3>
            <div class="settings-group background-setting">
              <div class="backdrop-grid" role="radiogroup" aria-label="底板">
                <button v-for="(item, index) in BACKDROPS" :key="item.id" type="button" role="radio" class="backdrop-swatch" :style="{ '--swatch': `var(--bd-${item.id})`, '--swatch-brand': `var(--bd-${item.id}-brand)`, '--i': index }" :aria-checked="!draft.appearance.background && draft.appearance.backdrop === item.id" :aria-label="`${item.label}底板`" :disabled="saving" @click="chooseBackdrop(item.id)"><span class="swatch-art" :class="{ ripples: item.id === 'paper' }"><i class="swatch-bar"></i><i class="swatch-dot"></i><span class="swatch-check"><AppIcon name="check" :size="12" /></span></span><span class="swatch-label">{{ item.label }}</span></button>
              </div>
              <div class="gallery-heading"><span>我的图片</span><small>{{ draft.appearance.gallery.length }} / {{ MAX_GALLERY }}</small></div>
              <div class="backdrop-grid gallery-grid" role="radiogroup" aria-label="我的图片">
                <div v-for="(image, index) in draft.appearance.gallery" :key="image.dataUrl.slice(-48)" class="gallery-item" :style="{ '--i': index }">
                  <button type="button" role="radio" class="backdrop-swatch" :aria-checked="draft.appearance.background?.dataUrl === image.dataUrl" :aria-label="`使用图片 ${image.name}`" :data-tip="image.name" :disabled="saving" @click="chooseGalleryImage(image)"><span class="swatch-art"><img :src="image.dataUrl" alt="" /><span class="swatch-check"><AppIcon name="check" :size="12" /></span></span><span class="swatch-label">{{ image.name }}</span></button>
                  <button type="button" class="gallery-remove" :aria-label="`从图库删除 ${image.name}`" data-tip="从图库删除" :disabled="saving" @click="removeGalleryImage(image)"><AppIcon name="close" :size="11" /></button>
                </div>
                <button v-if="draft.appearance.gallery.length < MAX_GALLERY" type="button" class="backdrop-swatch custom-swatch" :style="{ '--i': draft.appearance.gallery.length }" aria-label="添加图片到图库" :disabled="saving || importingImage" @click="imageInput?.click()"><span class="swatch-art"><AppIcon name="plus" :size="20" /></span><span class="swatch-label">{{ importingImage ? '处理中…' : '添加图片' }}</span></button>
              </div>
              <div v-if="draft.appearance.background" class="background-heading"><img class="background-current" :src="draft.appearance.background.dataUrl" alt="底板图片预览" /><span class="background-name" :data-tip="draft.appearance.background.name">{{ draft.appearance.background.name }}</span><button type="button" :disabled="saving || importingImage" @click="imageInput?.click()">替换图片</button><button type="button" :disabled="saving || importingImage" @click="previewScene(restoreBackground)" aria-label="恢复默认底板">改用预设</button></div>
              <div v-else class="background-heading"><span class="background-name"></span><button type="button" :disabled="saving || importingImage" @click="imageInput?.click()">{{ importingImage ? '正在处理…' : '选择图片' }}</button></div>
              <input ref="imageInput" class="background-file" type="file" accept="image/png,image/jpeg,image/webp" tabindex="-1" aria-label="底板图片文件" @change="chooseBackground" />
              <p v-if="imageError" class="settings-error" role="status">{{ imageError }}</p>
              <HelpTip>图片底板沿用当前预设的主色。切换预设不会删除图库里的图片。图片只保存在本机。</HelpTip>
            </div>
            </template>
            <h3 class="section-heading">字体</h3>
            <div ref="fontGroup" class="settings-group">
              <label class="setting-row"><span>界面字体</span><select v-model="draft.appearance.uiFont" :disabled="saving" aria-label="界面字体"><option v-for="item in uiFontChoices" :key="item.id" :value="item.id">{{ item.label }}{{ installed[item.id] === false ? '（未安装）' : '' }}</option></select></label>
              <label class="setting-row"><span>阅读字体</span><select v-model="draft.appearance.readingFont" :disabled="saving" aria-label="阅读字体"><option v-for="item in readingFontChoices" :key="item.id" :value="item.id">{{ item.label }}{{ installed[item.id] === false ? '（未安装）' : '' }}</option></select></label>
              <div class="font-preview"><p :style="{ fontFamily: uiFontStack }">界面：文档库 · 阅读助手 · 设置</p><p :style="{ fontFamily: readingFontStack }">正文：学而不思则罔，思而不学则殆。Reading 1234</p></div>
            </div>
            <div class="settings-group font-files">
              <div class="setting-row"><span>导入字体文件</span><button type="button" class="font-import" :disabled="saving || importingFonts" @click="fontInput?.click()">{{ importingFonts ? '正在导入…' : '选择字体文件…' }}</button></div>
              <div v-for="font in draft.appearance.customFonts" :key="font.id" class="setting-row font-file"><span :style="{ fontFamily: `'${font.family}'` }">{{ font.family }}<small>{{ font.file }} · {{ font.weight }}{{ font.style === 'italic' ? ' 斜体' : '' }}</small></span><button type="button" class="font-remove" :aria-label="`移除字体 ${font.file}`" :disabled="saving" @click="removeFont(font.id)"><AppIcon name="close" :size="13" /></button></div>
            </div>
            <input ref="fontInput" class="background-file" type="file" multiple accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2" tabindex="-1" aria-label="字体文件" @change="chooseFonts" />
            <p v-if="fontStatus" class="settings-help" role="status">{{ fontStatus }}</p>
            <HelpTip>阅读字体用于 Markdown 正文和阅读助手的回答，PDF 保持原排版。导入的字体只保存在本机。<template v-if="isGlassStyle(draft.appearance.style)">透明度只影响侧栏、工具栏和面板，正文保持实色；系统开了「减少透明度」时一律用实色。</template><template v-else-if="draft.appearance.style === 'sketch'">回答字体只用于阅读助手的回答。</template><template v-else>玻璃和底板设置只在液态玻璃风格下出现。</template></HelpTip>
          </template>
          <template v-else-if="tab === 'reading'">
            <div class="settings-group">
              <label class="setting-row"><span>导入方式</span><select v-model="draft.importMode" :disabled="saving" aria-label="导入方式"><option value="library">加入文档库</option><option value="temporary">临时打开</option></select></label>
            </div>
            <h3 class="section-heading">PDF</h3>
            <div class="settings-group">
            <label class="setting-row"><span>初始缩放</span><select v-model="zoomMode" aria-label="PDF 初始缩放模式"><option value="fit-width">适应宽度</option><option value="custom">自定义</option></select></label>
            <label v-if="zoomMode === 'custom'" class="setting-row"><span>缩放比例</span><span class="number-control"><input v-model.number="draft.pdf.initialZoom" type="number" min="25" max="400" step="5" aria-label="PDF 初始缩放比例" /><span>%</span></span></label>
            <label class="setting-row"><span>缩放步长</span><span class="number-control"><input v-model.number="draft.pdf.zoomStep" type="number" min="5" max="50" step="1" aria-label="PDF 缩放步长" /><span>%</span></span></label>
            <label class="setting-check"><input v-model="draft.pdf.fitOnPanelOverflow" type="checkbox" aria-label="侧栏打开后页面超宽时适应宽度" /><span>侧栏打开后，仅在页面超宽时适应宽度</span></label>
            <label class="setting-check"><input v-model="draft.pdf.openAssistantOnCapture" type="checkbox" aria-label="PDF 框选后自动打开阅读助手" /><span>PDF 框选后自动打开阅读助手</span></label>
            <label class="setting-check"><input v-model="draft.pdf.ocr" type="checkbox" :disabled="saving || !hasOcr" aria-label="扫描版文字识别" /><span>扫描版文字识别<small v-if="hasOcr === false">　系统未安装识别语言</small></span></label>
            <label class="setting-row">
              <span>书内链接默认识别方式</span>
              <select v-model="draft.pdf.referenceMode" :disabled="saving" aria-label="书内链接默认识别方式">
                <option value="rules">现有规则</option>
                <option value="mathlink">规则 + 模型 v4.8</option>
              </select>
            </label>
            <div class="setting-row bridge-row">
              <label for="pdf-bridge">浏览器 PDF 跳转</label>
              <span class="row-controls">
                <button type="button" class="row-button" :disabled="saving || bridge.opening" :aria-busy="bridge.opening" @click="openExtension">安装扩展</button>
                <input id="pdf-bridge" v-model="bridge.enabled" type="checkbox" :disabled="saving || bridge.original === null" @change="status = ''" />
              </span>
            </div>
            <ol v-if="bridge.guide" class="bridge-steps" aria-label="安装步骤">
              <li>
                <span>复制扩展页地址</span>
                <button v-for="(address, name) in EXTENSION_PAGES" :key="name" type="button" class="row-button" @click="bridge.copyPage(address)">{{ name }}</button>
                <code v-if="bridge.copyStatus" role="status">{{ bridge.copyStatus }}</code>
              </li>
              <li><span>粘贴到地址栏，开启开发者模式</span></li>
              <li><span>加载已解压的扩展，选择已打开的文件夹</span></li>
              <li><span>打开上方开关</span></li>
            </ol>
            </div>
            <HelpTip>开启 AI 页的「框选快捷提问」时，先显示选区旁的提问气泡。</HelpTip>
            <h3 class="section-heading">HTML</h3>
            <div class="settings-group">
              <label class="setting-row"><span>默认打开方式</span><select v-model="draft.html.mode" aria-label="HTML 默认打开方式"><option value="reader">阅读模式</option><option value="original">直接打开原网页</option></select></label>
              <label class="setting-row"><span>打开 HTML 时询问</span><input type="checkbox" v-model="draft.html.ask" /></label>
            </div>
            <HelpTip>原网页保留本地样式和图片，禁用脚本和联网。切回阅读模式可使用书签、手写和搜索。</HelpTip>
            <h3 class="section-heading">Markdown 和 HTML 阅读模式</h3>
            <div class="settings-group">
            <label class="setting-row"><span>默认字号</span><span class="number-control"><input v-model.number="draft.markdown.fontSize" type="number" min="13" max="28" step="1" aria-label="Markdown 默认字号" /><span>px</span></span></label>
            <label class="setting-row"><span>内容宽度</span><span class="number-control"><input v-model.number="draft.markdown.contentWidth" type="number" min="600" max="1400" step="20" aria-label="Markdown 内容宽度" /><span>px</span></span></label>
            </div>
          </template>
          <MemorySettings v-else-if="tab === 'memory'" @manage="emit('manage')" />
          <template v-else-if="tab === 'shortcuts'">
            <div class="shortcuts-heading"><h3>快捷键</h3><button class="text-action" @click="restoreAll">恢复全部默认</button></div>
            <HelpTip>缩放也可以按住 Ctrl 滚动滚轮来录入。</HelpTip>
            <div class="settings-group">
            <div v-for="item in SHORTCUTS" :key="item.action" class="shortcut-row"><label :for="`shortcut-${item.action}`">{{ item.label }}</label><input :id="`shortcut-${item.action}`" :value="recording === item.action ? '按下快捷键…' : shortcutLabel(draft.shortcuts[item.action])" :class="{ recording: recording === item.action }" readonly :aria-label="`${item.label}快捷键`" data-shortcut-capture @focus="startRecording(item.action)" @click="startRecording(item.action)" @keydown="record($event, item.action)" @wheel="recordWheel($event, item.action)" @blur="recording === item.action && (recording = null)" /><button @click="disable(item.action)" :aria-label="`禁用${item.label}快捷键`" :disabled="!draft.shortcuts[item.action]">禁用</button><button @click="restoreShortcut(item.action)" :aria-label="`恢复${item.label}默认快捷键`">默认</button></div>
            </div>
            <p v-if="captureError" class="settings-error" role="status">{{ captureError }}</p>
          </template>
          <UpdateSettings v-if="ready && tab === 'updates'" v-model:auto-check="draft.updates.autoCheck" v-model:prerelease="draft.updates.prerelease" :disabled="saving" />
          <!-- 排障：Graphite 是 WebView2 的启动参数，勾选即写入（不等「保存」），重启才生效；下面是页面进程最近出过的错。 -->
          <section v-if="ready && tab === 'updates' && render" class="quick-prompts-section render-section" aria-label="渲染与排障">
            <div class="quick-prompts-heading"><h3>渲染与排障</h3></div>
            <div class="settings-group"><label class="setting-check"><input :checked="render.graphite" type="checkbox" :disabled="saving" aria-label="Graphite 渲染" @change="setGraphite(($event.target as HTMLInputElement).checked)" /><span>Graphite 渲染（立即保存，重启后生效）</span></label></div>
            <p class="settings-help" role="status">{{ render.failures.length ? `页面进程最近出错 ${render.failures.length} 次，最近一次：${failureText(render.failures[0]!)}。` : '页面进程最近没有出过错。' }}</p>
          </section>
          <div v-if="ready && tab === 'ai'" class="settings-group web-settings">
            <label class="setting-row">
              <span>默认阅读助手</span>
              <select v-model="draft.assistant.defaultAssistant" aria-label="默认阅读助手" :disabled="saving" @change="urlChecked = false">
                <option v-for="mode in ASSISTANT_MODES" :key="mode" :value="mode">{{ ASSISTANT_NAMES[mode] }}</option>
              </select>
            </label>
            <label class="setting-row url-row">
              <span>自定义网址</span>
              <span class="url-field">
                <input ref="urlField" v-model="draft.assistant.customUrl" type="url" spellcheck="false" placeholder="https://" aria-label="自定义网址"
                  :disabled="saving" :aria-invalid="badUrl" :aria-describedby="badUrl ? 'url-error' : undefined"
                  @input="urlChecked = false" @blur="urlChecked = true" />
                <small v-if="badUrl" id="url-error">网址无效</small>
              </span>
            </label>
            <div class="setting-row clear-row">
              <button v-if="!askingClear" ref="clearButton" type="button" class="danger-text" :disabled="clearingWeb" @click="confirmClear(true)">清除网页登录</button>
              <span v-else class="confirm-pair" @keydown.esc.stop.prevent="confirmClear(false)">
                <button type="button" class="danger-button" :disabled="clearingWeb" @click="clearLogin">确认清除</button>
                <button ref="cancelClear" type="button" class="text-action" :disabled="clearingWeb" @click="confirmClear(false)">取消</button>
              </span>
              <span class="row-status" :class="{ failed: clearResult === '清除失败' }" role="status">{{ clearResult }}</span>
            </div>
          </div>
          <AiSettings v-if="ready && aiVisited" v-show="tab === 'ai'" ref="aiSettings" embedded />
          <section v-if="ready && tab === 'ai'" class="quick-prompts-section avatar-section" aria-label="助手形象">
            <div class="quick-prompts-heading"><h3>助手形象</h3></div>
            <HelpTip>显示在阅读助手的空白页。自定义图片支持 GIF、APNG、WebP 动图。</HelpTip>
            <div class="avatar-grid" role="radiogroup" aria-label="助手形象">
              <button v-for="item in AVATARS.filter(item => item.id !== 'custom')" :key="item.id" type="button" role="radio" class="avatar-option" :aria-checked="draft.assistant.avatar.kind === item.id" :disabled="saving" @click="draft.assistant.avatar = { kind: item.id, image: draft.assistant.avatar.image }"><AssistantMark :kind="item.id" :size="44" /><span>{{ item.label }}</span></button>
              <button v-if="draft.assistant.avatar.image" type="button" role="radio" class="avatar-option" :aria-checked="draft.assistant.avatar.kind === 'custom'" :disabled="saving" @click="draft.assistant.avatar = { kind: 'custom', image: draft.assistant.avatar.image }"><AssistantMark kind="custom" :image="draft.assistant.avatar.image" :size="44" /><span>我的图片</span></button>
              <button type="button" class="avatar-option" :disabled="saving" aria-label="上传助手形象图片" @click="avatarInput?.click()"><span class="avatar-add"><AppIcon name="plus" :size="18" /></span><span>{{ draft.assistant.avatar.image ? '更换图片' : '上传图片' }}</span></button>
            </div>
            <input ref="avatarInput" class="background-file" type="file" accept="image/png,image/jpeg,image/gif,image/webp" tabindex="-1" aria-label="助手形象图片文件" @change="chooseAvatar" />
            <p v-if="avatarError" class="settings-error" role="status">{{ avatarError }}</p>
          </section>
          <section v-if="ready && tab === 'ai'" class="quick-prompts-section greeting-section" aria-label="空白页问候">
            <div class="quick-prompts-heading"><h3>空白页问候</h3></div>
            <div class="settings-group">
              <label class="setting-row"><span>问候样式</span><select v-model="draft.assistant.greeting.style" :disabled="saving" aria-label="问候样式"><option v-for="item in GREETING_STYLES" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
              <label v-if="draft.assistant.greeting.style === 'custom'" class="greeting-custom"><span>自定义问候，每行一句</span><textarea v-model="draft.assistant.greeting.custom" :disabled="saving" :maxlength="MAX_GREETING_CHARS" rows="4" aria-label="自定义问候，每行一句" placeholder="Fancy a cup of tea?&#10;月色真美&#10;Good morning" /></label>
              <div class="greeting-preview" aria-label="问候预览"><strong :lang="greetingPreview.lang === 'zh' ? 'zh-CN' : 'en'">{{ greetingPreview.text }}</strong><button type="button" class="text-action" :disabled="saving" @click="previewSeed = Math.random()">换一句</button></div>
            </div>
          </section>
          <section v-if="ready && tab === 'ai'" class="quick-prompts-section explain-section" aria-label="快速解释设置">
            <div class="quick-prompts-heading"><h3>快速解释</h3></div>
            <div class="settings-group"><label class="setting-check"><input v-model="draft.assistant.explainVisual" type="checkbox" :disabled="saving" aria-label="默认用可视化讲解" /><span>默认用可视化讲解（中键解释直接出图）</span></label></div>
          </section>
          <section v-if="ready && tab === 'ai'" class="quick-prompts-section" aria-label="对话压缩设置">
            <div class="quick-prompts-heading"><h3>对话压缩</h3></div>
            <div class="settings-group"><label class="setting-row"><span>自动压缩大小</span><span class="number-control"><input v-model.number="draft.assistant.compactK" type="number" min="8" max="400" step="1" :disabled="saving" aria-label="自动压缩大小" aria-describedby="compact-help" /><span>千 tokens</span></span></label></div>
            <HelpTip id="compact-help">对话超过这个长度时，较早的部分自动压缩成摘要。每次提问带的历史也不超过它。</HelpTip>
          </section>
          <section v-if="ready && tab === 'ai'" class="quick-prompts-section prediction-section" aria-label="猜你想问设置">
            <div class="quick-prompts-heading"><h3>猜你想问</h3></div>
            <div class="settings-group"><label class="setting-check"><input v-model="draft.assistant.predictQuestions" type="checkbox" :disabled="saving" aria-label="启用猜你想问" aria-describedby="predict-help" /><span>启用猜你想问</span></label><label class="setting-row"><span>问题水平</span><select v-model="draft.assistant.predictLevel" :disabled="saving || !draft.assistant.predictQuestions" aria-label="猜你想问的问题水平"><option v-for="item in PREDICT_LEVELS" :key="item.id" :value="item.id">{{ item.label }} · {{ item.note }}</option></select></label></div>
            <HelpTip id="predict-help">输入框为空时，按当前页、选区和最近的对话推荐下一个问题，按 Tab 采用。每次推荐都会消耗额度。</HelpTip>
          </section>
          <section v-if="ready && tab === 'ai'" class="quick-prompts-section capture-questions-section" aria-label="框选快捷提问设置">
            <div class="quick-prompts-heading"><h3>框选快捷提问</h3><button type="button" class="text-action" :disabled="saving" @click="restoreCaptureQuestions" aria-label="恢复框选提问默认">恢复默认</button></div>
            <div class="settings-group"><label class="setting-check"><input v-model="draft.pdf.quickAskOnCapture" type="checkbox" :disabled="saving" aria-label="PDF 框选后显示快捷提问" aria-describedby="capture-quick-ask-help" /><span>PDF 框选后聚焦选区并弹出快捷提问</span></label></div>
            <HelpTip id="capture-quick-ask-help">按气泡旁的数字键直接发送。「提问概括」显示在气泡上，「提问内容」是实际发给 AI 的话。</HelpTip>
            <TransitionGroup name="editor-list" tag="div" class="capture-question-list" @before-leave="retireEditor">
              <section v-for="(item, index) in draft.assistant.captureQuestions" :key="captureKeys[index]" class="quick-prompt-editor capture-question-editor settings-group" :aria-labelledby="`capture-question-heading-${index}`">
                <div class="quick-prompt-heading"><h4 :id="`capture-question-heading-${index}`"><kbd class="capture-key">{{ index + 1 }}</kbd>提问 {{ index + 1 }}</h4><button type="button" :disabled="saving || draft.assistant.captureQuestions.length <= CAPTURE_QUESTION_MIN" @click="removeCaptureQuestion(index)" :aria-label="`删除框选提问 ${index + 1}`">删除</button></div>
                <label :for="`capture-question-label-${index}`">提问概括 <span class="quick-prompt-counter" :id="`capture-question-count-${index}`">{{ quickPromptLabelLength(item.label) }} / {{ QUICK_PROMPT_LABEL_LIMIT }}</span></label>
                <input :id="`capture-question-label-${index}`" :value="item.label" :disabled="saving" type="text" placeholder="如：为什么？" :aria-label="`框选提问 ${index + 1} 提问概括`" :aria-describedby="`capture-question-count-${index}`" @input="editQuickPromptLabel($event, index, 'captureQuestions')" @compositionstart="composingLabel = `captureQuestions:${index}`" @compositionend="finishQuickPromptLabel($event, index, 'captureQuestions')" />
                <label :for="`capture-question-text-${index}`">提问内容</label>
                <textarea :id="`capture-question-text-${index}`" v-model="item.question" :disabled="saving" :maxlength="QUICK_PROMPT_QUESTION_LIMIT" rows="3" :aria-label="`框选提问 ${index + 1} 提问内容`" />
              </section>
            </TransitionGroup>
            <button type="button" class="add-capture-question" :disabled="saving || draft.assistant.captureQuestions.length >= CAPTURE_QUESTION_MAX" @click="addCaptureQuestion"><AppIcon name="plus" :size="15" />添加提问<span>{{ draft.assistant.captureQuestions.length }} / {{ CAPTURE_QUESTION_MAX }}</span></button>
          </section>
          <p v-if="ready && errors.length" class="settings-error" role="status">{{ errors[0] }}</p>
          <p v-if="ready && pageStatus" class="settings-error" role="status">{{ pageStatus }}</p>
        </div>
      </div>
      <footer v-if="askDiscard" class="settings-footer" role="alertdialog" aria-labelledby="discard-question"><span id="discard-question" class="discard-question">放弃改动？</span><span class="footer-space"></span><button @click="close">放弃</button><button ref="keepEditing" class="settings-save" @click="resumeEditing">继续编辑</button></footer>
      <footer v-else class="settings-footer"><button v-if="tab !== 'ai'" class="text-action" @click="resetTab" :disabled="saving || importingImage || !ready">恢复默认</button><span class="footer-space"></span><button @click="requestClose" :disabled="saving">取消</button><button class="settings-save" @click="save" :disabled="saving || importingImage || composingLabel !== null || !ready || !!errors.length">{{ saving ? '保存中…' : '保存' }}</button></footer>
    </section>
  </div>
</template>

<style scoped>
/* 设置为一张悬浮的厚玻璃；内容按 iOS 的内嵌圆角分组排列，表单保持稳定对比度。 */
.settings-backdrop{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgb(16 20 26 / .2);z-index:80;padding:25px;transition:background var(--dur-2) var(--ease-out)}
.settings-backdrop.peeking,.settings-backdrop.scene{background:transparent;-webkit-backdrop-filter:none;backdrop-filter:none}
/* 按下滑杆的那一刻就撤掉模糊，不等过渡。 */
.settings-backdrop.peeking{transition:background var(--dur-1) var(--ease-out)}
.settings-backdrop.scene .settings-dialog{opacity:0;transform:scale(.97);pointer-events:none;transition:opacity var(--dur-2) var(--ease-out),transform var(--dur-2) var(--ease-out)}
.scene-bar{position:absolute;left:50%;bottom:32px;z-index:3;display:flex;align-items:center;gap:8px;padding:7px 7px 7px 18px;border:1px solid var(--line-soft);border-radius:999px;background:color-mix(in srgb,var(--surface) 95%,transparent);box-shadow:0 18px 50px -16px rgb(0 0 0 / .45),0 2px 6px rgb(0 0 0 / .1);color:var(--surface-ink);font-size:13px;font-weight:600;transform:translateX(-50%)}
.scene-bar span{margin-right:8px}
.scene-bar button{height:34px;padding:0 18px;border-radius:999px;font-size:13px;font-weight:600;box-shadow:none}
.scene-reject{border:1px solid var(--line-soft);background:transparent;color:var(--surface-ink)}
.scene-reject:hover:not(:disabled){background:color-mix(in srgb,var(--surface-ink) 7%,transparent);color:var(--surface-ink)}
.scene-accept{border:0;background:var(--surface-ink);color:var(--surface)}
.scene-accept:hover:not(:disabled){background:color-mix(in srgb,var(--surface-ink) 86%,var(--surface));color:var(--surface)}
.scene-bar-enter-active{transition:opacity var(--dur-2) var(--ease-out),translate var(--dur-bounce) var(--spring-snappy)}
.scene-bar-leave-active{transition:opacity var(--dur-1) var(--ease-out),translate var(--dur-1) var(--ease-out)}
.scene-bar-enter-from,.scene-bar-leave-to{opacity:0;translate:0 14px}
.settings-backdrop.peeking .settings-dialog{opacity:.14;transition:opacity var(--dur-2) var(--ease-out)}
.settings-backdrop.peeking .transparency-row{position:relative;z-index:2}
.settings-dialog{position:relative;width:780px;max-width:100%;height:648px;max-height:90vh;background-color:var(--popup-glass);background-image:var(--popup-sheen);--lens-blur:var(--popup-blur);--lens-saturate:var(--glass-sat);-webkit-backdrop-filter:var(--refraction, blur(var(--popup-blur)) saturate(var(--glass-sat)));backdrop-filter:var(--refraction, blur(var(--popup-blur)) saturate(var(--glass-sat)));border:1px solid var(--glass-outline);border-radius:var(--r-2xl);box-shadow:0 30px 90px -20px color-mix(in srgb,var(--canvas-deep) 30%,rgb(0 0 0 / .35)),var(--shadow-3),var(--glass-edge);display:flex;flex-direction:column;color:var(--ink);overflow:hidden;transform-origin:50% 60%}
:root[data-glass='solid'] .settings-dialog,:root[data-contrast='high'] .settings-dialog{background-color:var(--surface);background-image:none;-webkit-backdrop-filter:none;backdrop-filter:none}
@media(prefers-reduced-transparency:reduce),(prefers-contrast:more),(forced-colors:active){.settings-dialog{background-color:var(--surface);background-image:none;-webkit-backdrop-filter:none;backdrop-filter:none}}
button{color:var(--control-ink)}
.dialog-header{display:flex;align-items:center;justify-content:space-between;padding:16px 16px 6px 26px}
.dialog-header h2{font-family:var(--font-display);font-size:20px;font-weight:700;letter-spacing:-.2px;margin:0}
.settings-close{width:34px;height:34px;padding:0;border:1px solid var(--glass-outline);background-color:var(--glass-2);background-image:var(--glass-sheen);color:var(--control-ink);border-radius:50%;box-shadow:var(--glass-control-shadow)}
.settings-close:hover:not(:disabled){background-color:var(--control-hover);color:var(--control-ink)}
.settings-body{display:flex;flex:1;min-height:0}
/* 分类：一列胶囊，选中的一滴玻璃上下滑动。 */
.settings-tabs{flex:0 0 156px;padding:10px 0 10px 14px;display:flex;flex-direction:column;gap:3px}
.settings-tabs .tour-entry{margin-top:auto;color:var(--muted)}
.settings-tabs button{height:40px;font-size:13px;justify-content:flex-start;gap:10px;background:none;border:0;box-shadow:none;padding:9px 14px;color:var(--control-ink);border-radius:var(--r-control);transition:background-color var(--dur-1) var(--ease-soft)}
.settings-tabs button:hover:not(:disabled){background-color:var(--control-hover);color:var(--control-ink)}
/* 选中的分类页仅调整灰度底色，保持统一文字颜色。 */
.settings-tabs button.selected{background-color:var(--control-selected);background-image:var(--glass-sheen);color:var(--control-ink);font-weight:600;box-shadow:var(--glass-control-shadow)}
.settings-tabs button.selected:hover:not(:disabled){background-color:var(--control-selected-hover);color:var(--control-ink)}
.settings-tabs.has-indicator button.selected,.settings-tabs.has-indicator button.selected:hover:not(:disabled){background:transparent;box-shadow:none}
.settings-content{flex:1;min-width:0;overflow:auto;padding:14px 26px 26px 22px;-webkit-mask-image:linear-gradient(180deg,transparent 0,#000 14px,#000 calc(100% - 14px),transparent 100%);mask-image:linear-gradient(180deg,transparent 0,#000 14px,#000 calc(100% - 14px),transparent 100%)}
.settings-content h3{font-size:12px;font-weight:600;letter-spacing:.3px;color:var(--muted);margin:6px 0 8px 14px}
/* 内嵌分组：一块圆角的浅填充，行间以细线分隔。 */
.settings-group{position:relative;border-radius:var(--r-lg);background-color:color-mix(in srgb,var(--glass-2) 60%,var(--fill-4));background-image:var(--glass-sheen);box-shadow:var(--glass-control-edge);padding:2px 16px;margin-bottom:8px}
.setting-row{display:flex;align-items:center;justify-content:space-between;gap:15px;min-height:50px;padding:8px 0;font-size:13px;color:var(--secondary);border-bottom:1px solid var(--separator)}
.settings-group>:last-child{border-bottom:0}
.url-field{display:flex;flex-direction:column;align-items:flex-end;gap:4px;width:270px;max-width:65%}
.url-field input{width:100%;height:34px;font-size:12.5px;padding:6px 13px}
.url-field input[aria-invalid=true]{border-color:color-mix(in srgb,var(--danger) 60%,transparent);box-shadow:0 0 0 3px color-mix(in srgb,var(--danger) 18%,transparent)}
.url-field small{font-size:11.5px;color:var(--danger)}
.danger-text,.confirm-pair{animation:zg-fade-in var(--dur-1) var(--ease-out) both}
.danger-text{height:34px;margin-left:-12px;padding:0 12px;border:0;border-radius:var(--r-control);background:none;box-shadow:none;color:var(--danger);font-size:13px;font-weight:500}
.danger-text:hover:not(:disabled){background:color-mix(in srgb,var(--danger) 10%,transparent)}
.danger-text:active{background:color-mix(in srgb,var(--danger) 16%,transparent)}
.confirm-pair{display:flex;gap:8px}
.confirm-pair .danger-button{height:30px;padding:0 12px;font-size:12px;font-weight:600}
.confirm-pair .text-action{color:var(--secondary)}
.row-status{font-size:11.5px;color:var(--success)}
.row-status.failed{color:var(--danger)}
:root[data-cx=constructivist] :is(.danger-text,.confirm-pair button){border-radius:0}
.setting-row select{width:170px;height:34px;font-size:12.5px;padding:6px 32px 6px 13px;color:var(--control-ink)}
.number-control{display:flex;align-items:center;gap:9px;justify-content:flex-end;width:170px;color:var(--muted);font-size:11.5px}
.number-control input{width:107px;height:34px;font-size:12.5px;padding:6px 13px;color:var(--control-ink);text-align:right;font-variant-numeric:tabular-nums}
.number-control>span{width:19px}
/* 开关行：文字在左，开关在右。 */
.setting-check{display:flex;flex-direction:row-reverse;align-items:center;justify-content:space-between;gap:14px;min-height:50px;padding:8px 0;font-size:13px;color:var(--secondary);line-height:1.6;border-bottom:1px solid var(--separator);cursor:pointer}
.setting-check input{margin:0}
.settings-content .section-heading{margin-top:26px}
.shortcuts-heading{display:flex;align-items:center;justify-content:space-between;gap:15px}
.shortcuts-heading h3{margin-bottom:0}
.text-action{height:30px;padding:5px 12px;border:0;background:none;box-shadow:none;color:var(--accent);font-size:12px;font-weight:600}
.text-action:hover:not(:disabled){background-color:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--accent)}
.settings-help{font-size:11.5px;color:var(--muted);line-height:1.75;margin:8px 14px 18px}
.shortcut-row{display:flex;align-items:center;gap:6px;min-height:48px;padding:7px 0;border-bottom:1px solid var(--separator)}
.shortcut-row>label{flex:1;min-width:95px;font-size:12.5px;color:var(--secondary)}
.shortcut-row input{width:150px;height:32px;font-size:11.5px;padding:5px 12px;text-align:center;cursor:pointer;color:var(--control-ink);background-color:var(--fill-3);font-variant-numeric:tabular-nums}
.shortcut-row input.recording{border-color:color-mix(in srgb,var(--accent) 55%,transparent);background-color:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--control-ink);box-shadow:0 0 0 4px var(--accent-ring)}
.shortcut-row button{height:30px;border:0;background:none;box-shadow:none;color:var(--accent);font-size:11.5px;font-weight:600;padding:5px 10px}
.shortcut-row button:hover:not(:disabled){background-color:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--accent)}
.transparency-row{align-items:center;padding:12px 0}
.transparency-control{display:grid;grid-template-columns:minmax(120px,1fr) 46px;align-items:center;gap:2px 10px;width:270px;max-width:65%}
/* 滑杆：细槽 + 玻璃旋钮，已走过的部分以主色填充。 */
.transparency-control input{--fill:calc(var(--value, 70) * 1%);width:100%;min-width:0;height:28px;margin:0;padding:0;cursor:pointer;-webkit-appearance:none;appearance:none;background:transparent;border:0;border-radius:0;box-shadow:none}
.transparency-control input:hover:not(:disabled):not(:focus),.transparency-control input:focus{background:transparent;border:0;box-shadow:none}
.transparency-control input::-webkit-slider-runnable-track{height:6px;border-radius:999px;background:linear-gradient(90deg,var(--accent) var(--fill),var(--fill-1) var(--fill))}
.transparency-control input::-webkit-slider-thumb{-webkit-appearance:none;width:26px;height:26px;margin-top:-10px;border-radius:50%;background:linear-gradient(180deg,#fff,#f2f4f3);box-shadow:0 0 0 .5px rgb(0 0 0 / .06),0 3px 8px rgb(0 0 0 / .18),inset 0 1px 0 #fff;transition:scale var(--dur-bounce) var(--spring-bouncy)}
.transparency-control input:active::-webkit-slider-thumb{scale:1.18}
.transparency-control input:focus-visible{outline:none}
.transparency-control input:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 3px var(--accent-ring),0 3px 8px rgb(0 0 0 / .18)}
.transparency-control output{font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums;text-align:right;color:var(--control-ink)}
.slider-endpoints{display:flex;justify-content:space-between;grid-column:1;font-size:10.5px;color:var(--muted)}
.background-setting{padding:14px 16px;font-size:13px;color:var(--secondary)}
/* 底板色板：一排圆角缩略图，选中的一张带主色描边与对勾。 */
.backdrop-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px 14px}
.backdrop-swatch{display:flex;flex-direction:column;align-items:stretch;gap:7px;height:auto;padding:0;border:0;background:none;box-shadow:none;border-radius:var(--r-md);font-size:12px;font-weight:550;color:var(--secondary);animation:zg-settle-in var(--dur-smooth) var(--spring-smooth) both;animation-delay:calc(var(--i, 0) * 35ms)}
.backdrop-swatch:hover:not(:disabled){background:none;border:0}
.swatch-art{position:relative;display:grid;place-items:center;height:64px;border-radius:var(--r-md);background:var(--swatch, var(--fill-3));border:1px solid var(--glass-outline);box-shadow:var(--shadow-1),inset 0 1px 0 rgb(255 255 255 / .5);overflow:hidden;color:var(--muted);transition:transform var(--dur-press) var(--spring-press),box-shadow var(--dur-2) var(--ease-out)}
.swatch-art.ripples::after{content:'';position:absolute;inset:0;background:url('../assets/white-ripples.svg') center/cover;opacity:.8}
:root[data-theme='dark'] .swatch-art.ripples::after{opacity:.1}
.swatch-art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.backdrop-swatch:hover:not(:disabled) .swatch-art{transform:translateY(-2px);box-shadow:var(--shadow-2),inset 0 1px 0 rgb(255 255 255 / .5)}
.backdrop-swatch:active:not(:disabled) .swatch-art{transform:scale(.96)}
/* 色板内一条玻璃小条与一颗主色圆点，示意这套底板上的界面。 */
.swatch-bar{position:absolute;left:9px;right:30px;top:9px;height:9px;border-radius:999px;background:rgb(255 255 255 / .62);box-shadow:inset 0 0 0 .5px rgb(0 0 0 / .06);z-index:1}
.swatch-dot{position:absolute;left:9px;bottom:9px;width:16px;height:16px;border-radius:6px;background:var(--swatch-brand);box-shadow:0 3px 6px -2px rgb(0 0 0 / .25),inset 0 1px 0 rgb(255 255 255 / .4);z-index:1}
.swatch-check{position:absolute;right:7px;bottom:7px;display:grid;place-items:center;width:20px;height:20px;border-radius:50%;background:var(--accent);color:var(--accent-on);box-shadow:0 2px 6px rgb(0 0 0 / .2);opacity:0;scale:.4;transition:opacity var(--dur-2) var(--ease-out),scale var(--dur-bounce) var(--spring-bouncy);z-index:2}
.backdrop-swatch[aria-checked='true'] .swatch-art{box-shadow:0 0 0 2px var(--surface),0 0 0 4px var(--accent),var(--shadow-1)}
.backdrop-swatch[aria-checked='true'] .swatch-check{opacity:1;scale:1}
.backdrop-swatch[aria-checked='true'] .swatch-label{color:var(--control-ink);font-weight:650}
.backdrop-swatch:focus-visible{outline:none}
.backdrop-swatch:focus-visible .swatch-art{outline:2px solid var(--accent);outline-offset:3px}
.custom-swatch .swatch-art{background:var(--fill-3);border-style:dashed}
.custom-swatch[aria-checked='true'] .swatch-art{border-style:solid}
.style-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin:0 0 14px}
.style-card{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;height:auto;padding:0;border:0;background:transparent;box-shadow:none;color:var(--control-ink);text-align:left;cursor:pointer;animation:zg-settle-in var(--dur-smooth) var(--spring-smooth) both;animation-delay:calc(var(--i, 0) * 35ms)}
.style-card:disabled{cursor:default;opacity:.6}
.style-card:hover:not(:disabled){background:transparent;border-color:transparent}
.style-art{position:relative;display:block;width:100%;aspect-ratio:16/9;margin-bottom:6px;overflow:hidden;border-radius:var(--r-md);border:1px solid var(--line);transition:transform var(--dur-spring) var(--spring-snappy),box-shadow var(--dur-2) var(--ease-out)}
.style-art i{position:absolute;display:block}
.style-art .art-side{left:7%;top:12%;bottom:12%;width:22%}
.style-art .art-page{left:35%;top:16%;bottom:0;width:30%}
.style-art .art-pane{right:7%;top:12%;bottom:12%;width:24%}
.style-glass .style-art{background:var(--bd-mist)}
.style-glass .style-art i{border-radius:7px;background:rgb(255 255 255 / .55);box-shadow:inset 0 1px 0 rgb(255 255 255 / .9),0 0 0 .5px rgb(30 40 60 / .14),0 4px 10px -4px rgb(30 40 60 / .3)}
.style-glass .style-art .art-page{background:#fff;border-radius:2px}
.style-crystal .style-art{background:radial-gradient(ellipse 70% 80% at 0% 0%,rgb(96 150 255 / .8),transparent 70%),radial-gradient(ellipse 70% 80% at 100% 100%,rgb(168 120 255 / .66),transparent 72%),radial-gradient(ellipse 50% 60% at 90% 0%,rgb(255 150 120 / .66),transparent 70%),linear-gradient(135deg,#e6edfb,#f3e9f1)}
.style-crystal .style-art i{border-radius:9px;background:rgb(255 255 255 / .3);box-shadow:inset 1px 1px 0 rgb(255 255 255 / .95),inset -1px -1px 0 rgb(255 255 255 / .6),0 5px 12px -5px rgb(30 44 110 / .45)}
.style-crystal .style-art .art-page{background:#fff;border-radius:2px}
.style-warm .style-art{background:#f5f0e8}
.style-warm .style-art i{background:#fffdf9;border:1px solid rgb(31 30 29 / .15);border-radius:6px}
.style-warm .style-art .art-page{border-radius:2px}
.style-warm .style-art .art-pane::after{content:'';position:absolute;left:18%;right:18%;top:22%;height:2px;border-radius:2px;background:#d97757}
.style-sketch .style-art{background-color:#efe9db;background-image:linear-gradient(rgb(120 140 170 / .16) 1px,transparent 1px),linear-gradient(90deg,rgb(120 140 170 / .16) 1px,transparent 1px);background-size:8px 8px}
.style-sketch .style-art i{background:#fbf8f0;border:1.2px solid #2e2d2a;border-radius:4px 6px 3px 7px;box-shadow:2px 3px 0 rgb(46 45 42 / .14)}
.style-sketch .style-art .art-side{transform:rotate(-2deg)}
.style-sketch .style-art .art-page{transform:rotate(1.4deg);border-width:0;box-shadow:2px 3px 6px -2px rgb(60 50 30 / .4)}
.style-sketch .style-art .art-pane{transform:rotate(-1deg);background:#fff2a8}
/* 构成主义：新闻纸、墨黑侧栏条、朱红圆、一道墨黑斜杠（照现场版原型的缩略图）。 */
.style-constructivist .style-art{background:#efebe3}
.style-constructivist .style-art i{background:#f8f6f1;border:1px solid #161412;border-radius:0}
.style-constructivist .style-art .art-side{background:#efebe3;box-shadow:inset 0 9px 0 -4px #c3301b}
.style-constructivist .style-art .art-pane::after{content:'';position:absolute;left:18%;right:18%;top:20%;height:9px;background:#161412}
.style-constructivist .style-art::after{content:'';position:absolute;right:30%;bottom:14%;width:16px;height:16px;border-radius:50%;background:#c3301b}
.style-constructivist .style-art::before{content:'';position:absolute;left:-10%;right:-10%;top:62%;height:3px;background:#161412;rotate:-18deg;z-index:1}
/* 深色主题下，预览也画成各风格的深色样子。 */
:root[data-theme='dark'] .style-glass .style-art i{background:rgb(255 255 255 / .12);box-shadow:inset 0 1px 0 rgb(255 255 255 / .22),0 0 0 .5px rgb(255 255 255 / .1),0 4px 10px -4px rgb(0 0 0 / .5)}
:root[data-theme='dark'] .style-glass .style-art .art-page,:root[data-theme='dark'] .style-crystal .style-art .art-page{background:#1d1d1e}
:root[data-theme='dark'] .style-crystal .style-art{background:radial-gradient(ellipse 70% 80% at 0% 0%,rgb(70 110 220 / .55),transparent 70%),radial-gradient(ellipse 70% 80% at 100% 100%,rgb(130 90 220 / .5),transparent 72%),radial-gradient(ellipse 50% 60% at 90% 0%,rgb(220 120 100 / .4),transparent 70%),linear-gradient(135deg,#161b2b,#221a2a)}
:root[data-theme='dark'] .style-crystal .style-art i{background:rgb(255 255 255 / .1);box-shadow:inset 1px 1px 0 rgb(255 255 255 / .35),inset -1px -1px 0 rgb(255 255 255 / .15),0 5px 12px -5px rgb(0 0 0 / .6)}
:root[data-theme='dark'] .style-warm .style-art{background:#262624}
:root[data-theme='dark'] .style-warm .style-art i{background:#30302e;border-color:rgb(222 220 209 / .15)}
:root[data-theme='dark'] .style-sketch .style-art{background-color:#22211e;background-image:linear-gradient(rgb(220 214 196 / .07) 1px,transparent 1px),linear-gradient(90deg,rgb(220 214 196 / .07) 1px,transparent 1px)}
:root[data-theme='dark'] .style-sketch .style-art i{background:#2e2c28;border-color:#ece6d6;box-shadow:2px 3px 0 rgb(0 0 0 / .35)}
:root[data-theme='dark'] .style-sketch .style-art .art-page{box-shadow:2px 3px 6px -2px rgb(0 0 0 / .6)}
:root[data-theme='dark'] .style-sketch .style-art .art-pane{background:#5e5427}
:root[data-theme='dark'] .style-constructivist .style-art{background:#171614}
:root[data-theme='dark'] .style-constructivist .style-art i{background:#201e1b;border-color:#eee9df}
:root[data-theme='dark'] .style-constructivist .style-art .art-side{background:#171614}
:root[data-theme='dark'] .style-constructivist .style-art .art-pane::after,:root[data-theme='dark'] .style-constructivist .style-art::before{background:#eee9df}
:root[data-theme='dark'] .style-constructivist .style-art::after{background:#e8553d}
.style-sketch .style-art .art-side::before{content:'';position:absolute;top:-4px;left:28%;width:44%;height:7px;background:rgb(226 206 140 / .85);transform:rotate(-4deg)}
.style-name{font-size:13px;font-weight:600;white-space:nowrap}
.style-card small{font-size:11.5px;color:var(--surface-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.style-card:hover:not(:disabled) .style-art{transform:translateY(-2px);box-shadow:var(--shadow-2)}
.style-card:active:not(:disabled) .style-art{transform:scale(.97)}
.style-card .swatch-check{position:absolute;right:6px;bottom:6px}
.style-card[aria-checked='true'] .style-art{box-shadow:0 0 0 2px var(--surface),0 0 0 4px var(--accent),var(--shadow-1)}
.style-card[aria-checked='true'] .swatch-check{opacity:1;scale:1}
.style-card:focus-visible{outline:none}
.style-card:focus-visible .style-art{outline:2px solid var(--accent);outline-offset:3px}
.scene-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 14px;margin:6px 0 8px;padding:10px 12px 12px;border:1px solid var(--line);border-radius:var(--r-md,12px);transition:opacity var(--dur-2) var(--ease-out)}
.scene-list.off{opacity:.5}
/* 构成主义的名单只有几个画面，不分栏目：两个一行 */
.scene-list.loops{grid-template-columns:repeat(2,minmax(0,1fr))}
.scene-list-head{grid-column:1/-1;display:flex;align-items:baseline;gap:8px;margin-bottom:4px;font-size:13px;color:var(--surface-ink)}
.scene-list-head small{font-size:11.5px;color:var(--surface-muted);font-variant-numeric:tabular-nums}
.scene-list-head button{margin-left:auto;height:24px;padding:0 9px;border:1px solid var(--line);border-radius:var(--r-full);background:transparent;box-shadow:none;font-size:11.5px;color:var(--surface-muted)}
.scene-group{display:flex;flex-direction:column;gap:1px;min-width:0}
.scene-group-label{margin:2px 0 3px;padding-bottom:3px;border-bottom:1px solid var(--line);font-size:11.5px;color:var(--surface-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.scene-item{display:flex;align-items:center;justify-content:flex-start!important;gap:8px;min-width:0;height:28px;padding:0 6px;border:0;border-radius:7px;background:transparent;box-shadow:none;font-size:13px;color:var(--surface-muted);text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.scene-item:hover:not(:disabled),.scene-item:focus-visible{background:color-mix(in srgb,var(--surface-ink) 7%,transparent);color:var(--surface-ink)}
.scene-item i{flex:none;position:relative;width:14px;height:14px;border:1.2px solid var(--surface-muted);border-radius:4px}
.scene-item[aria-pressed='true']{color:var(--surface-ink)}
.scene-item[aria-pressed='true'] i{border-color:var(--surface-ink);background:var(--surface-ink)}
.scene-item[aria-pressed='true'] i::after{content:'';position:absolute;left:3.6px;top:.8px;width:3.6px;height:7.4px;border:solid var(--surface);border-width:0 1.6px 1.6px 0;rotate:42deg}
.answer-font-preview{margin:2px 0 4px;padding:10px 12px;border-radius:var(--r-sm);background:var(--fill-4);font-size:17px;line-height:1.6;color:var(--surface-ink)}
:root[data-theme='dark'] .swatch-bar{background:rgb(255 255 255 / .14)}
.background-heading{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:14px}
.background-current{width:44px;height:30px;border-radius:7px;object-fit:cover;border:1px solid var(--glass-outline)}
.gallery-heading{display:flex;align-items:baseline;justify-content:space-between;margin:18px 2px 10px;font-size:12px;font-weight:600;color:var(--secondary)}
.gallery-heading small{font-weight:500;color:var(--muted);font-variant-numeric:tabular-nums}
.gallery-item{position:relative;animation:zg-settle-in var(--dur-smooth) var(--spring-smooth) both;animation-delay:calc(var(--i, 0) * 35ms)}
.gallery-item>.backdrop-swatch{width:100%;animation:none}
.gallery-item .swatch-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gallery-remove{position:absolute;top:-6px;right:-6px;z-index:3;display:grid;place-items:center;width:22px;height:22px;padding:0;border:1px solid var(--line);border-radius:50%;background:var(--surface);box-shadow:var(--shadow-1);color:var(--surface-ink);opacity:0;scale:.7;transition:opacity var(--dur-2) var(--ease-out),scale var(--dur-bounce) var(--spring-bouncy)}
.gallery-item:hover .gallery-remove,.gallery-remove:focus-visible{opacity:1;scale:1}
.gallery-remove:hover:not(:disabled){background:var(--danger);border-color:transparent;color:#fff}
.font-preview{padding:12px 0 14px;border-top:1px solid var(--separator)}
.font-preview p{margin:0;font-size:14px;line-height:1.8;color:var(--control-ink)}
.font-preview p+p{font-size:15px}
.background-heading>span{flex:1}
.background-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--secondary);font-size:12px}
.bridge-row label{cursor:pointer}
.bridge-row:has(+ .bridge-steps){border-bottom-color:transparent}
/* 安装步骤：紧跟在那一行下面的四步，编号排成一列，用一道竖线串起来。 */
.bridge-steps{list-style:none;counter-reset:step;display:grid;gap:0;margin:-4px 0 0;padding:0 0 12px}
.bridge-steps li{counter-increment:step;position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;min-height:30px;padding-left:30px;font-size:12.5px;line-height:1.5;color:var(--secondary)}
.bridge-steps li::before{content:counter(step);position:absolute;left:0;top:5px;display:grid;place-items:center;width:20px;height:20px;border-radius:50%;box-sizing:border-box;border:1px solid var(--line-strong);background:var(--surface);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--control-ink)}
.bridge-steps li:not(:last-child)::after{content:'';position:absolute;left:9.5px;top:25px;bottom:-5px;width:1px;background:var(--line-strong);opacity:.6}
.bridge-steps .row-button{height:24px;padding:0 9px;font-size:11.5px}
.bridge-steps code{font-family:var(--font-mono,ui-monospace,Consolas,monospace);font-size:11.5px;color:var(--muted)}
.row-controls{display:flex;align-items:center;gap:12px}
.row-button{height:30px;padding:0 12px}
.background-heading button{min-height:34px;padding:6px 15px}
.background-heading button,.row-button{font-size:12px;font-weight:600;background-color:var(--glass-2);background-image:var(--glass-sheen);border:1px solid var(--glass-outline);border-radius:var(--r-control);box-shadow:var(--glass-control-shadow);color:var(--control-ink)}
.background-heading button:hover:not(:disabled),.row-button:hover:not(:disabled){background-color:var(--control-hover);color:var(--control-ink)}
.background-file{display:none}
.background-setting .settings-help{margin:12px 0 0}
.quick-prompts-section{margin-top:24px;padding-top:20px;border-top:1px solid var(--separator)}
.font-files{margin-top:10px}
.font-file span{display:flex;flex-direction:column;gap:1px;min-width:0;font-size:14px}
.font-file small{font-family:var(--font-ui);font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.font-import{height:32px;padding:0 14px;font-size:12.5px;font-weight:600}
.font-remove{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;background:none;box-shadow:none;color:var(--muted)}
.font-remove:hover:not(:disabled){background:color-mix(in srgb,var(--danger) 12%,transparent);color:var(--danger)}
.greeting-custom{display:flex;flex-direction:column;gap:6px;padding:10px 0;border-bottom:1px solid var(--separator);font-size:12.5px;color:var(--secondary)}
.greeting-custom textarea{box-sizing:border-box;width:100%;min-height:84px;resize:vertical;padding:8px 12px;border-radius:var(--r-md);font:inherit;font-family:'Anthropic Serif','Source Han Serif SC','Noto Serif CJK SC','Songti SC','SimSun',serif;font-size:13px;line-height:1.7}
.greeting-preview{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px;padding:14px 0 12px}
.greeting-preview strong{font-family:'Anthropic Serif','Source Han Serif SC','Noto Serif CJK SC','Songti SC','SimSun',serif;font-size:20px;font-weight:400;letter-spacing:-.01em;color:var(--control-ink)}
.greeting-preview strong:lang(zh-CN){font-size:17px;letter-spacing:.05em}
.greeting-preview small{font-size:11.5px;color:var(--muted)}
.greeting-preview .text-action{margin-left:auto}
.avatar-grid{display:flex;flex-wrap:wrap;gap:10px;margin-top:10px}
.avatar-option{display:flex;flex-direction:column;align-items:center;gap:6px;width:76px;height:auto;padding:8px 4px;border:1px solid transparent;border-radius:var(--r-md);background:none;box-shadow:none;font-size:11.5px;color:var(--secondary)}
.avatar-option:hover:not(:disabled){background:var(--fill-4)}
.avatar-option[aria-checked='true']{border-color:color-mix(in srgb,var(--accent) 55%,transparent);background:color-mix(in srgb,var(--accent) 8%,transparent);color:var(--ink)}
.avatar-add{display:grid;place-items:center;width:44px;height:44px;border:1.5px dashed var(--line-strong);border-radius:var(--r-lg);color:var(--muted)}
.quick-prompts-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:4px}
.quick-prompts-heading h3{margin:0 0 0 14px}
.quick-prompt-editor{padding:14px 16px 16px;margin:0 0 12px;min-width:0}
.quick-prompt-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}
.quick-prompt-heading h4{font-size:13px;font-weight:650;margin:0;color:var(--control-ink)}
.quick-prompt-heading button{height:30px;padding:4px 13px;font-size:11.5px;font-weight:600;border:1px solid var(--glass-outline);border-radius:var(--r-control);background-color:var(--glass-2);color:var(--control-ink);box-shadow:var(--glass-control-shadow)}
.quick-prompt-heading button:hover:not(:disabled){background-color:var(--control-hover)}
.quick-prompt-editor>label{display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--secondary);font-size:11.5px;margin-bottom:6px}
.quick-prompt-counter{color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.quick-prompt-editor>input,.quick-prompt-editor>textarea{box-sizing:border-box;display:block;width:100%;min-width:0;font:inherit;font-size:12.5px;line-height:1.7;padding:7px 13px;color:var(--control-ink);text-shadow:none}
.quick-prompt-editor>input{height:36px;margin-bottom:12px}
.quick-prompt-editor>textarea{resize:vertical;min-height:84px;max-height:240px;border-radius:var(--r-md);padding:9px 13px}
.capture-questions-section .settings-group:first-of-type{margin-top:4px}
.capture-question-list{position:relative}
.capture-question-editor .quick-prompt-heading h4{display:flex;align-items:center;gap:8px}
.capture-key{display:inline-grid;place-items:center;min-width:22px;height:22px;padding:0 6px;border-radius:7px;font:600 11.5px var(--font-mono);color:var(--control-ink);background:var(--fill-3);box-shadow:inset 0 -1px 0 var(--separator),0 0 0 .5px var(--separator)}
.add-capture-question{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:42px;font-size:12.5px;font-weight:600;border:1px dashed color-mix(in srgb,var(--control-ink) 22%,transparent);background:var(--fill-4);box-shadow:none;border-radius:var(--r-lg);color:var(--control-ink)}
.add-capture-question:hover:not(:disabled){background:var(--fill-3);border-color:color-mix(in srgb,var(--accent) 45%,transparent)}
.add-capture-question>span{color:var(--muted);font-weight:500;font-variant-numeric:tabular-nums}
.editor-list-enter-active{transition:opacity var(--dur-3) var(--ease-out),transform var(--dur-bounce) var(--spring-bouncy)}
.editor-list-leave-active{transition:opacity var(--dur-2) var(--ease-out),transform var(--dur-2) var(--ease-out);position:absolute;left:0;right:0}
.editor-list-enter-from{opacity:0;transform:translateY(-8px) scale(.97)}
.editor-list-leave-to{opacity:0;transform:scale(.96)}
.editor-list-move{transition:transform var(--dur-smooth) var(--spring-smooth)}
.settings-error{font-size:11.5px;line-height:1.8;color:var(--danger);margin:14px 14px 0;white-space:pre-line}
.settings-footer{padding:12px 16px 16px 22px;display:flex;align-items:center;gap:10px;border-top:1px solid var(--separator)}
.footer-space{flex:1}
.discard-question{font-size:13px;font-weight:600;color:var(--ink)}
.settings-footer button{min-width:86px;height:40px;font-size:13px;font-weight:600;padding:8px 20px;border-color:var(--glass-outline);border-radius:var(--r-control);background-color:var(--glass-2);background-image:var(--glass-sheen);color:var(--control-ink);box-shadow:var(--glass-control-shadow)}
.settings-footer button:hover:not(:disabled){background-color:var(--control-hover);border-color:var(--glass-outline);color:var(--control-ink)}
.settings-footer .text-action{min-width:0;height:34px;padding:5px 12px;font-size:12px;background:none;border:0;box-shadow:none;color:var(--accent)}
.settings-footer .text-action:hover:not(:disabled){background-color:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--accent)}
/* 保存：着色玻璃主操作。 */
.settings-footer .settings-save{background-color:var(--accent-glass);background-image:var(--glass-tint-sheen);border-color:transparent;color:var(--accent-on);font-weight:650;box-shadow:0 8px 20px -10px color-mix(in srgb,var(--accent) 80%,transparent),inset 0 1px 0 rgb(255 255 255 / .25)}
.settings-footer .settings-save:hover:not(:disabled){background-color:var(--accent-glass-hover);border-color:transparent;color:var(--accent-on)}
@media(max-width:670px){.settings-backdrop{padding:12px}.settings-tabs{flex-basis:112px;padding:10px 0 10px 8px}.settings-tabs button{padding:9px 10px;gap:6px}.settings-content{padding:12px 14px 22px}.shortcut-row{flex-wrap:wrap}.shortcut-row>label{flex-basis:100%;margin-bottom:3px}.shortcut-row input{flex:1;max-width:200px}.setting-row select,.number-control{width:130px}.settings-dialog{max-height:94vh}.transparency-control{grid-template-columns:minmax(80px,1fr) 36px;width:175px}.transparency-row{gap:9px}.background-heading>span{flex-basis:100%}.backdrop-grid{grid-template-columns:repeat(3,1fr)}}
@media(prefers-reduced-transparency:reduce),(prefers-contrast:more){.settings-content{-webkit-mask-image:none;mask-image:none}}
/* 悬停的缩略图：浮在设置窗口之上，不接收鼠标。 */
.scene-peek{position:fixed;z-index:9999;width:280px;height:190px;margin:0;border:1px solid var(--line);border-radius:12px;overflow:hidden;box-shadow:0 14px 36px -12px rgb(0 0 0 / .35);pointer-events:none}
.scene-peek figcaption{position:absolute;left:10px;bottom:7px;font-size:11.5px;color:var(--surface-muted)}
.scene-peek-enter-active{transition:opacity var(--dur-2) var(--ease-out),scale var(--dur-2) var(--ease-out)}
.scene-peek-enter-from{opacity:0;scale:.96}
:root[data-theme='dark'] .scene-accept{background:color-mix(in srgb,var(--surface-ink) 18%,var(--surface));color:var(--surface-ink)}
</style>

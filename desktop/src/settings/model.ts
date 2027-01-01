import { MANIFOLD_IDS, LEGACY_SCENE_IDS } from '../sketch/manifolds.ts'
import type { ImportMode } from '../sdk/types'
import { customAssistantUrl, isAssistantMode, type Mode } from '../ai/web-assistant.ts'
import { CX_LOOP_IDS, normalizeLoops } from '../background/loops.ts'
import { normalizeBackground, backgroundErrors, type BackgroundImage } from './background.ts'
import { defaultQuickPrompts, normalizeQuickPrompts, quickPromptErrors, defaultCaptureQuestions, normalizeCaptureQuestions, captureQuestionErrors, type QuickPrompt, type QuickPrompts } from './quick-prompts.ts'

/** 猜你想问的问题水平：说的是问题本身有多难、往外拓展多远，不是用哪个模型来猜。 */
type PredictLevel = 'basic' | 'standard' | 'deep' | 'expert'
export const PREDICT_LEVELS: { id: PredictLevel; label: string; note: string }[] = [
  { id: 'basic', label: '基础', note: '确认有没有读懂' },
  { id: 'standard', label: '标准', note: '弄清这一步为什么成立' },
  { id: 'deep', label: '深入', note: '追问条件、反例和前后联系' },
  { id: 'expert', label: '拓展', note: '推广、质疑假设、联系别的领域' },
]
export type ShortcutAction = 'import' | 'search' | 'find' | 'fullscreen' | 'settings' | 'sidebar' | 'chrome' | 'ai' | 'outline' | 'capture' | 'fitWidth' | 'zoomOut' | 'zoomIn' | 'previousPage' | 'nextPage' | 'autoRead' | 'aiSend' | 'aiStop' | 'nextTab' | 'previousTab' | 'closeTab' | 'split' | 'inkPen' | 'inkHighlighter' | 'inkUnderline' | 'bookmark' | 'bookmarkPrev' | 'bookmarkNext' | 'jumpBack' | 'translate'
/** The assistant's mark on its empty screen: a built-in glyph or the user's own image (GIF/APNG/WebP animate). */
type AssistantAvatar = { kind: AvatarKind; image: string | null }
type AvatarKind = 'crab' | 'claude' | 'chatgpt' | 'deepseek' | 'custom'
export const AVATARS: { id: AvatarKind; label: string }[] = [{ id: 'crab', label: '小螃蟹' }, { id: 'claude', label: 'Claude' }, { id: 'chatgpt', label: 'ChatGPT' }, { id: 'deepseek', label: 'DeepSeek' }, { id: 'custom', label: '自定义' }]
export const MAX_AVATAR_CHARS = 3_000_000
/** The empty-screen greeting: English salutations, classical Chinese lines, both, or the user's own lines (one per line). */
export type GreetingStyle = 'mixed' | 'english' | 'poetry' | 'custom'
type AssistantGreeting = { style: GreetingStyle; custom: string }
export const GREETING_STYLES: { id: GreetingStyle; label: string }[] = [{ id: 'mixed', label: '英文问候与古诗' }, { id: 'english', label: '英文问候' }, { id: 'poetry', label: '中文古诗' }, { id: 'custom', label: '自定义' }]
export const MAX_GREETING_CHARS = 4000
const AVATAR_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/
export function validAvatarImage(value: unknown): value is string { return typeof value === 'string' && value.length <= MAX_AVATAR_CHARS && AVATAR_IMAGE.test(value) }
/** A font file the user imported. The bytes live in the local library (key `font.v1.<id>`), never in the app bundle. */
export type CustomFont = { id: string; family: string; file: string; weight: string; style: 'normal' | 'italic' }
export const MAX_CUSTOM_FONTS = 16
/** The font choices for the interface or reading text, including the user's imported families. */
export function fontChoices(base: FontChoice[], customFonts: CustomFont[], fallback = SYSTEM_SANS): FontChoice[] {
  const families = [...new Set(customFonts.map(font => font.family))]
  return [...base, ...families.map(family => ({ id: `custom:${family}`, label: `${family}（已导入）`, families: [], stack: `'${family.replace(/'/g, '')}', ${fallback}` }))]
}
function validCustomFont(value: any): value is CustomFont {
  return !!value && typeof value.id === 'string' && /^[\w-]{1,64}$/.test(value.id) && typeof value.family === 'string' && value.family.trim().length > 0 && value.family.length <= 80 && !/['"\\;{}]/.test(value.family)
    && typeof value.file === 'string' && value.file.length <= 200 && typeof value.weight === 'string' && /^\d{3}( \d{3})?$/.test(value.weight) && (value.style === 'normal' || value.style === 'italic')
}
type UpdatePreferences = { autoCheck: boolean; prerelease: boolean }
type ThemePreference = 'system' | 'light' | 'dark'
/**
 * 自定义底图上的玻璃怎样保证文字可读：
 * thicken — 字色跟随主题，底图太亮/太暗时把那块玻璃加厚（加厚的就是玻璃的白色或深色底色，所以会“泛白 / 发灰”）；
 * ink — 玻璃保持设定的透明度，字色按身后的明暗在深浅之间切换（同屏可能深浅字色并存）；
 * off — 不做任何补偿，完全按透明度显示。
 */
export type GlassLegibility = 'thicken' | 'ink' | 'off'
export const GLASS_LEGIBILITY: { id: GlassLegibility; label: string }[] = [{ id: 'thicken', label: '加厚玻璃（统一字色）' }, { id: 'ink', label: '切换字色（玻璃通透）' }, { id: 'off', label: '关闭' }]
/** 玻璃的底色：跟随主题的白 / 深灰，或取自身后底图的颜色（只保留色相，亮度仍按主题）。 */
export type GlassTint = 'theme' | 'photo'
export const GLASS_TINTS: { id: GlassTint; label: string }[] = [{ id: 'theme', label: '跟随主题' }, { id: 'photo', label: '取自底图颜色' }]
export type BackdropPreset = 'mist' | 'dawn' | 'mint' | 'lavender' | 'graphite' | 'paper'
/* 字体：只列常见的中文字体。选中却未安装时，按顺序退回系统字体。 */
const SYSTEM_SANS = "'Segoe UI Variable Text', 'Segoe UI', -apple-system, 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', system-ui, sans-serif"
type FontChoice = { id: string; label: string; families: string[]; stack: string }
const font = (id: string, label: string, families: string[], fallback = SYSTEM_SANS): FontChoice => ({ id, label, families, stack: [...families.map(name => `'${name}'`), fallback].join(', ') })
/** 西文常用字体：系统大多自带；中文落到 fallback（黑体或宋体）。 */
const CJK_SERIF = "'Source Han Serif SC', 'Noto Serif CJK SC', 'Songti SC', SimSun, serif"
const SERIF_LATIN = new Set(['Times New Roman', 'Georgia', 'Garamond', 'Palatino Linotype', 'Cambria', 'Book Antiqua', 'Baskerville'])
function latin(sans: string, names: string[]): FontChoice[] {
  return names.map(name => font(`latin-${name.toLowerCase().replace(/\s+/g, '-')}`, name, [name], SERIF_LATIN.has(name) ? CJK_SERIF : sans))
}
export const UI_FONTS: FontChoice[] = [
  { id: 'system', label: '系统默认', families: [], stack: SYSTEM_SANS },
  font('harmony', 'HarmonyOS Sans', ['HarmonyOS Sans SC', 'HarmonyOS Sans']),
  font('misans', 'MiSans', ['MiSans', 'MiSans VF']),
  font('source-han-sans', '思源黑体', ['Source Han Sans SC', 'Noto Sans CJK SC', 'Noto Sans SC', '思源黑体']),
  font('yahei', '微软雅黑', ['Microsoft YaHei UI', 'Microsoft YaHei']),
  font('pingfang', '苹方', ['PingFang SC']),
  ...latin(SYSTEM_SANS, ['Arial', 'Segoe UI', 'Helvetica', 'Verdana', 'Tahoma', 'Calibri', 'Times New Roman', 'Georgia']),
]
const SERIF = "'Times New Roman', serif"
export const READING_FONTS: FontChoice[] = [
  // 西文用随应用内置的 Anthropic Serif，中文仍走系统黑体，读起来与 Claude 一致。
  { id: 'anthropic', label: 'Anthropic Serif（西文衬线，中文黑体）', families: [], stack: `'Anthropic Serif', 'Tiempos Text', 'Source Serif 4 Variable', Georgia, ${SYSTEM_SANS}` },
  { id: 'ui', label: '跟随界面字体', families: [], stack: '' },
  font('source-han-serif', '思源宋体', ['Source Han Serif SC', 'Noto Serif CJK SC', 'Noto Serif SC', '思源宋体'], SERIF),
  font('wenkai', '霞鹜文楷', ['LXGW WenKai', 'LXGW WenKai Screen', '霞鹜文楷'], SYSTEM_SANS),
  font('songti', '宋体', ['Songti SC', 'SimSun', 'STSong', 'NSimSun'], SERIF),
  font('kaiti', '楷体', ['KaiTi', 'STKaiti', 'Kaiti SC'], SERIF),
  font('fangsong', '仿宋', ['FangSong', 'STFangsong'], SERIF),
  font('harmony', 'HarmonyOS Sans', ['HarmonyOS Sans SC', 'HarmonyOS Sans']),
  font('source-han-sans', '思源黑体', ['Source Han Sans SC', 'Noto Sans CJK SC', 'Noto Sans SC', '思源黑体']),
  ...latin(SYSTEM_SANS, ['Times New Roman', 'Georgia', 'Garamond', 'Palatino Linotype', 'Cambria', 'Book Antiqua', 'Arial', 'Calibri', 'Verdana', 'Segoe UI']),
]
/** 界面风格：与液态玻璃并列的整套外观。新液态玻璃是液态玻璃的另一套材质；暖色极简、铅笔草稿、构成主义不使用玻璃材质，玻璃相关设置只在两种液态玻璃下生效。
 *  构成主义叠在暖色极简上：根上写 data-style='warm' 加 data-cx='constructivist'（App.vue applyTheme）。 */
type UiStyle = 'glass' | 'crystal' | 'warm' | 'sketch' | 'constructivist'
export const UI_STYLES: { id: UiStyle; label: string; hint: string }[] = [
  { id: 'glass', label: '液态玻璃', hint: '通透的玻璃材质' },
  { id: 'crystal', label: '新液态玻璃', hint: '更清透，镜面更亮' },
  { id: 'warm', label: '暖色极简', hint: '象牙白、细线与衬线' },
  { id: 'sketch', label: '铅笔草稿', hint: '手写字与纸叠纸' },
  { id: 'constructivist', label: '构成主义', hint: '网格、色块与粗黑体' },
]
/** 两种液态玻璃共用玻璃材质、底板与全部玻璃设置，只是材质配方不同；其余几种风格都按实色处理。 */
export function isGlassStyle(style: UiStyle) { return style === 'glass' || style === 'crystal' }
/* 铅笔草稿里 AI 回答的字体（随应用内置，SIL OFL）；界面文字固定用龙藏体手写。 */
const HAND_LATIN = "'Patrick Hand', 'Caveat'"
export const SKETCH_ANSWER_FONTS: FontChoice[] = [
  { id: 'mashanzheng', label: '马善政楷书（推荐）', families: [], stack: `${HAND_LATIN}, 'Ma Shan Zheng', KaiTi, STKaiti, ${SYSTEM_SANS}` },
  { id: 'xiaowei', label: '站酷小薇体（最工整）', families: [], stack: `${HAND_LATIN}, 'ZCOOL XiaoWei', ${SERIF}` },
  { id: 'kuaile', label: '站酷快乐体（圆润）', families: [], stack: `${HAND_LATIN}, 'ZCOOL KuaiLe', ${SYSTEM_SANS}` },
  { id: 'longcang', label: '龙藏体（最草）', families: [], stack: `'Caveat', 'Long Cang', ${SYSTEM_SANS}` },
  { id: 'kaiti', label: '系统楷体', families: [], stack: `${HAND_LATIN}, KaiTi, STKaiti, 'Kaiti SC', ${SERIF}` },
  // 不想要手写体的：常规的黑体和宋体。
  { id: 'yahei', label: '微软雅黑（常规黑体）', families: [], stack: `'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', ${SYSTEM_SANS}` },
  { id: 'song', label: '宋体（常规衬线）', families: [], stack: `Georgia, 'Source Han Serif SC', 'Noto Serif CJK SC', SimSun, STSong, ${SERIF}` },
  { id: 'reading', label: '跟随阅读字体', families: [], stack: '' },
  ...['Times New Roman', 'Georgia', 'Arial', 'Calibri', 'Segoe UI'].map(name => ({ id: `latin-${name.toLowerCase().replace(/\s+/g, '-')}`, label: name, families: [], stack: /Times|Georgia/.test(name) ? `'${name}', 'Source Han Serif SC', 'Noto Serif CJK SC', SimSun, STSong, ${SERIF}` : `'${name}', 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', ${SYSTEM_SANS}` })),
]
/** 铅笔草稿的格子纸背景上慢慢自旋的流形：是否显示、阅读时是否也显示、在哪几种之间轮换。 */
/** known：存这份设置时已经有的画面。之后新加的画面默认勾上，读者自己取消过的不会再被勾回来。 */
/** loops、loopsKnown：构成主义的背景在哪几个循环动画之间轮换（名单见 background/loops.ts），用法和 shapes、known 一样。 */
type ManifoldPreferences = { show: boolean; reader: boolean; shapes: string[]; known: string[]; loops: string[]; loopsKnown: string[] }
function defaultManifold(): ManifoldPreferences { return { show: true, reader: false, shapes: [...MANIFOLD_IDS], known: [...MANIFOLD_IDS], loops: [...CX_LOOP_IDS], loopsKnown: [...CX_LOOP_IDS] } }
/** 0.10.54 加的画面：更早的设置里没有 known，就当它认识除此以外的全部。 */
const SCENES_SINCE_KNOWN = ['rsi']
export const BACKDROPS: { id: BackdropPreset; label: string }[] = [
  { id: 'mist', label: '晨雾' }, { id: 'dawn', label: '暮光' }, { id: 'mint', label: '薄荷' },
  { id: 'lavender', label: '薰衣草' }, { id: 'graphite', label: '石墨' }, { id: 'paper', label: '素白' },
]
export interface AppPreferences {
  version: 4
  importMode: ImportMode
  html: { mode: 'reader' | 'original'; ask: boolean }
  appearance: { theme: ThemePreference; style: UiStyle; sketchAnswerFont: string; manifold: ManifoldPreferences; libraryView: 'grid' | 'list'; glassTransparency: number; glassBlur: number; glassHighlight: number; glassRefraction: boolean; glassLegibility: GlassLegibility; glassCompensation: number; glassTint: GlassTint; backdrop: BackdropPreset; background: BackgroundImage | null; gallery: BackgroundImage[]; uiFont: string; readingFont: string; customFonts: CustomFont[] }
  pdf: { initialZoom: 'fit-width' | number; zoomStep: number; fitOnPanelOverflow: boolean; openAssistantOnCapture: boolean; quickAskOnCapture: boolean; ocr: boolean; referenceMode: 'rules' | 'mathlink'; pageLayout: 'single' | 'spread'; coverAlone: boolean }
  markdown: { fontSize: number; contentWidth: number }
  assistant: { defaultAssistant: Mode; customUrl: string; quickPrompts: QuickPrompts; captureQuestions: QuickPrompt[]; avatar: AssistantAvatar; greeting: AssistantGreeting; predictQuestions: boolean; predictLevel: PredictLevel; explainVisual: boolean; /** 对话到多少千 token 自动压缩。 */ compactK: number; /** 读者已在「使用 Antigravity」的确认里选了继续使用：不再问。 */ antigravityAccepted: boolean }
  updates: UpdatePreferences
  shortcuts: Record<ShortcutAction, string>
}
export type AppearancePreferences = AppPreferences['appearance']

export const SETTINGS_KEY = 'app.preferences.v1'
export const SHORTCUTS: { action: ShortcutAction; label: string }[] = [
  { action: 'import', label: '导入文档' }, { action: 'search', label: '搜索文档' },
  { action: 'find', label: '文档内搜索' }, { action: 'fullscreen', label: '进入 / 退出全屏' },
  { action: 'settings', label: '打开设置' }, { action: 'sidebar', label: '显示 / 隐藏侧栏' }, { action: 'chrome', label: '收起 / 展开顶栏与侧栏' },
  { action: 'ai', label: '显示 / 隐藏 AI 助手' }, { action: 'outline', label: '显示 / 隐藏目录' },
  { action: 'capture', label: '框选 PDF 区域' },
  { action: 'fitWidth', label: '适应宽度' }, { action: 'zoomOut', label: '缩小' },
  { action: 'zoomIn', label: '放大' }, { action: 'previousPage', label: '上一页' },
  { action: 'nextPage', label: '下一页' }, { action: 'autoRead', label: '自动翻页 / 滑动' }, { action: 'aiSend', label: '发送 AI 问题' },
  { action: 'aiStop', label: '停止 AI 回答' },
  { action: 'nextTab', label: '下一个文件标签' }, { action: 'previousTab', label: '上一个文件标签' }, { action: 'closeTab', label: '关闭当前文件标签' },
  { action: 'split', label: '并排阅读' },
  { action: 'inkPen', label: '标记：钢笔' }, { action: 'inkHighlighter', label: '标记：荧光笔' }, { action: 'inkUnderline', label: '标记：下划线' },
  { action: 'bookmark', label: '在当前位置加书签' }, { action: 'bookmarkPrev', label: '跳到上一个书签' }, { action: 'bookmarkNext', label: '跳到下一个书签' },
  { action: 'jumpBack', label: '回到跳转前的位置' },
  { action: 'translate', label: '机翻选中的文字 / 打开翻译栏' },
]
export const DEFAULT_SHORTCUTS: Readonly<Record<ShortcutAction, string>> = Object.freeze({
  import: 'Ctrl+KeyO', search: 'Ctrl+KeyK', settings: 'Ctrl+Comma', sidebar: 'Ctrl+KeyB', chrome: 'Ctrl+Shift+KeyH',
  find: 'Ctrl+KeyF', fullscreen: 'F11',
  ai: 'Ctrl+Shift+Digit7', outline: 'Ctrl+Shift+KeyO', capture: 'Alt+Shift+KeyS', fitWidth: 'Ctrl+Digit0',
  zoomOut: 'Ctrl+WheelDown', zoomIn: 'Ctrl+WheelUp', previousPage: 'Alt+ArrowUp', nextPage: 'Alt+ArrowDown', autoRead: 'Alt+KeyS',
  aiSend: '', aiStop: 'Ctrl+Shift+Enter',
  nextTab: 'Ctrl+Tab', previousTab: 'Ctrl+Shift+Tab', closeTab: 'Ctrl+KeyW', split: 'Ctrl+Backslash',
  inkPen: 'Alt+Digit1', inkHighlighter: 'Alt+Digit2', inkUnderline: 'Alt+Digit3',
  bookmark: 'Alt+KeyB', bookmarkPrev: 'Ctrl+ArrowUp', bookmarkNext: 'Ctrl+ArrowDown', jumpBack: 'Alt+ArrowLeft',
  translate: 'Ctrl+KeyT',
})
const LEGACY_GLASS: Record<string, number> = { clear: 85, balanced: 70, rich: 30, solid: 0 }
export const MAX_GALLERY = 6
export function defaultPreferences(): AppPreferences {
  return { version: 4, importMode: 'library', html: { mode: 'reader', ask: true }, appearance: { theme: 'system', style: 'sketch', sketchAnswerFont: 'mashanzheng', manifold: defaultManifold(), libraryView: 'grid', glassTransparency: 70, glassBlur: 50, glassHighlight: 50, glassRefraction: true, glassLegibility: 'thicken', glassCompensation: 50, glassTint: 'theme', backdrop: 'mist', background: null, gallery: [], uiFont: 'system', readingFont: 'anthropic', customFonts: [] },
    pdf: { initialZoom: 'fit-width', zoomStep: 15, fitOnPanelOverflow: true, openAssistantOnCapture: true, quickAskOnCapture: true, ocr: true, referenceMode: 'rules', pageLayout: 'single', coverAlone: false },
    markdown: { fontSize: 17, contentWidth: 840 }, assistant: { defaultAssistant: 'builtin', customUrl: '', quickPrompts: defaultQuickPrompts(), captureQuestions: defaultCaptureQuestions(), avatar: { kind: 'crab', image: null }, greeting: { style: 'mixed', custom: '' }, predictQuestions: true, predictLevel: 'deep', explainVisual: false, compactK: 200, antigravityAccepted: false }, updates: { autoCheck: true, prerelease: false }, shortcuts: { ...DEFAULT_SHORTCUTS } }
}
const modifierOrder = ['Ctrl', 'Alt', 'Shift', 'Meta']
const aliases: Record<string, string> = { control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', option: 'Alt', shift: 'Shift', meta: 'Meta', cmd: 'Meta', command: 'Meta' }
const labels: Record<string, string> = { Comma: ',', Period: '.', Minus: '−', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Slash: '/', Backslash: '\\', Backquote: '`', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Space: 'Space', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'Page Up', PageDown: 'Page Down', WheelUp: '滚轮向上', WheelDown: '滚轮向下' }
const reserved = new Set([
  'Ctrl+KeyN', 'Ctrl+KeyL', 'Ctrl+KeyR', 'Ctrl+KeyP', 'Ctrl+KeyS', 'Ctrl+KeyH', 'Ctrl+KeyD', 'Ctrl+KeyJ',
  'Ctrl+Shift+KeyT', 'Ctrl+Shift+KeyN', 'Ctrl+Shift+KeyW', 'Ctrl+Shift+KeyI', 'Ctrl+Shift+KeyJ', 'Ctrl+Shift+KeyB', 'Ctrl+Shift+Delete',
  'Ctrl+PageUp', 'Ctrl+PageDown', 'Ctrl+F4', 'Alt+F4', 'Alt+ArrowRight', 'Alt+Home',
  'Meta+KeyL', 'Meta+KeyD',
])
function keyCode(value: string): string | null {
  if (/^[a-z]$/i.test(value)) return `Key${value.toUpperCase()}`
  if (/^[0-9]$/.test(value)) return `Digit${value}`
  if (/^Key[A-Z]$|^Digit[0-9]$|^F(?:[1-9]|1[0-2])$/.test(value)) return value
  if (Object.hasOwn(labels, value)) return value
  const alias = Object.entries(labels).find(([, label]) => label === value)?.[0]
  return alias || null
}
export function normalizeShortcut(value: unknown): string | null {
  if (value === '') return ''
  if (value === 'F11') return 'F11'
  if (typeof value !== 'string' || value.length > 80) return null
  const parts = value.split('+').map(part => part.trim())
  if (parts.length < 2 || parts.some(part => !part)) return null
  const code = keyCode(parts.pop()!)
  if (!code) return null
  const modifiers = parts.map(part => aliases[part.toLowerCase()])
  if (modifiers.some(part => !part) || new Set(modifiers).size !== modifiers.length) return null
  if (!modifiers.some(part => ['Ctrl', 'Alt', 'Meta'].includes(part))) return null
  const binding = [...modifierOrder.filter(part => modifiers.includes(part)), code].join('+')
  return reserved.has(binding) ? null : binding
}
export function shortcutLabel(value: string): string {
  if (!value) return '已禁用'
  return value.split('+').map(part => part.startsWith('Key') ? part.slice(3) : part.startsWith('Digit') ? part.slice(5) : labels[part] || part).join(' + ')
}
export function shortcutConflicts(bindings: Record<ShortcutAction, string>): { binding: string; actions: ShortcutAction[] }[] {
  const seen = new Map<string, ShortcutAction[]>()
  for (const { action } of SHORTCUTS) {
    const binding = normalizeShortcut(bindings[action])
    if (binding) seen.set(binding, [...(seen.get(binding) || []), action])
  }
  return [...seen.entries()].filter(([, actions]) => actions.length > 1).map(([binding, actions]) => ({ binding, actions }))
}
function range(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : fallback
}
function record(value: unknown): Record<string, any> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {} }
export function normalizePreferences(value: unknown, legacyTheme?: string | null): AppPreferences {
  const defaults = defaultPreferences(), input = record(value)
  if (input.importMode === 'temporary') defaults.importMode = 'temporary'
  if (input.html?.mode === 'original') defaults.html.mode = 'original'
  if (input.html?.ask === false) defaults.html.ask = false
  const appearance = record(input.appearance), pdf = record(input.pdf), markdown = record(input.markdown), shortcuts = record(input.shortcuts)
  const assistant = record(input.assistant)
  defaults.assistant.customUrl = customAssistantUrl(assistant.customUrl) ?? ''
  if (isAssistantMode(assistant.defaultAssistant) && (assistant.defaultAssistant !== 'custom' || defaults.assistant.customUrl)) {
    defaults.assistant.defaultAssistant = assistant.defaultAssistant
  }
  defaults.assistant.quickPrompts = normalizeQuickPrompts(assistant.quickPrompts)
  defaults.assistant.captureQuestions = normalizeCaptureQuestions(assistant.captureQuestions)
  const avatar = record(assistant.avatar)
  const image = validAvatarImage(avatar.image) ? avatar.image : null
  const kind = AVATARS.some(item => item.id === avatar.kind) ? avatar.kind as AvatarKind : 'crab'
  defaults.assistant.avatar = { kind: kind === 'custom' && !image ? 'crab' : kind, image }
  const greeting = record(assistant.greeting)
  const custom = typeof greeting.custom === 'string' ? greeting.custom.slice(0, MAX_GREETING_CHARS) : ''
  const style = GREETING_STYLES.some(item => item.id === greeting.style) ? greeting.style as GreetingStyle : 'mixed'
  defaults.assistant.greeting = { style: style === 'custom' && !custom.trim() ? 'mixed' : style, custom }
  defaults.assistant.predictQuestions = assistant.predictQuestions !== false
  defaults.assistant.compactK = Math.round(range(assistant.compactK, 8, 400, defaults.assistant.compactK))
  // 自动压缩刚加上时默认 40k，第二天改成了 200k：版本 4 之前还存着 40 的，就是当初的默认值，跟着换成 200k（只换这一次）。
  if (!(Number(input.version) >= 4) && defaults.assistant.compactK === 40) defaults.assistant.compactK = 200
  // 快速解释默认就用可视化讲解（图解）。
  defaults.assistant.explainVisual = assistant.explainVisual === true
  defaults.assistant.predictLevel = PREDICT_LEVELS.some(item => item.id === assistant.predictLevel) ? assistant.predictLevel as PredictLevel : 'deep'
  defaults.assistant.antigravityAccepted = assistant.antigravityAccepted === true
  const updates = record(input.updates)
  defaults.updates.autoCheck = typeof updates.autoCheck === 'boolean' ? updates.autoCheck : true
  defaults.updates.prerelease = updates.prerelease === true
  const theme = appearance.theme || legacyTheme
  defaults.appearance.theme = ['system', 'light', 'dark'].includes(theme) ? theme : defaults.appearance.theme
  // 新装（还没存过外观）用铅笔草稿；存过外观但没有风格这一项的老设置仍是液态玻璃，不替老用户换样子。
  defaults.appearance.style = UI_STYLES.some(item => item.id === appearance.style) ? appearance.style : Object.keys(appearance).length ? 'glass' : 'sketch'
  const manifold = record(appearance.manifold)
  const shapes = Array.isArray(manifold.shapes) ? [...new Set(manifold.shapes.filter((id: unknown) => typeof id === 'string' && (MANIFOLD_IDS as string[]).includes(id)))] as string[] : MANIFOLD_IDS
  const everyOld = shapes.length === LEGACY_SCENE_IDS.length && LEGACY_SCENE_IDS.every(id => shapes.includes(id))
  const known = Array.isArray(manifold.known) ? manifold.known.filter((id: unknown) => typeof id === 'string') as string[] : MANIFOLD_IDS.filter(id => !SCENES_SINCE_KNOWN.includes(id))
  const chosen = shapes.length && !everyOld ? [...new Set([...shapes, ...MANIFOLD_IDS.filter(id => !known.includes(id))])] : [...MANIFOLD_IDS]
  defaults.appearance.manifold = { show: manifold.show !== false, reader: manifold.reader === true, shapes: chosen, known: [...MANIFOLD_IDS], loops: normalizeLoops(manifold.loops, manifold.loopsKnown), loopsKnown: [...CX_LOOP_IDS] }
  defaults.appearance.sketchAnswerFont = SKETCH_ANSWER_FONTS.some(item => item.id === appearance.sketchAnswerFont) ? appearance.sketchAnswerFont : 'mashanzheng'
  defaults.appearance.libraryView = ['grid', 'list'].includes(appearance.libraryView) ? appearance.libraryView : defaults.appearance.libraryView
  const legacyGlass = typeof appearance.glass === 'string' && Object.hasOwn(LEGACY_GLASS, appearance.glass) ? LEGACY_GLASS[appearance.glass] : defaults.appearance.glassTransparency
  defaults.appearance.glassTransparency = range(appearance.glassTransparency, 0, 100, legacyGlass)
  defaults.appearance.glassBlur = range(appearance.glassBlur, 0, 100, 50)
  defaults.appearance.glassHighlight = range(appearance.glassHighlight, 0, 100, 50)
  defaults.appearance.glassRefraction = appearance.glassRefraction !== false
  defaults.appearance.glassLegibility = GLASS_LEGIBILITY.some(item => item.id === appearance.glassLegibility) ? appearance.glassLegibility : 'thicken'
  defaults.appearance.glassCompensation = range(appearance.glassCompensation, 0, 100, 50)
  defaults.appearance.glassTint = GLASS_TINTS.some(item => item.id === appearance.glassTint) ? appearance.glassTint : 'theme'
  defaults.appearance.backdrop = BACKDROPS.some(item => item.id === appearance.backdrop) ? appearance.backdrop : defaults.appearance.backdrop
  defaults.appearance.background = normalizeBackground(appearance.background)
  // Uploaded images stay in a small gallery; the selected one is always part of it.
  const gallery: BackgroundImage[] = []
  for (const item of [...(Array.isArray(appearance.gallery) ? appearance.gallery : []), defaults.appearance.background]) {
    const image = normalizeBackground(item)
    if (image && !gallery.some(entry => entry.dataUrl === image.dataUrl) && gallery.length < MAX_GALLERY) gallery.push(image)
  }
  defaults.appearance.gallery = gallery
  defaults.appearance.customFonts = (Array.isArray(appearance.customFonts) ? appearance.customFonts : []).filter(validCustomFont).slice(0, MAX_CUSTOM_FONTS).map((font: CustomFont) => ({ id: font.id, family: font.family.trim(), file: font.file, weight: font.weight, style: font.style }))
  defaults.appearance.uiFont = fontChoices(UI_FONTS, defaults.appearance.customFonts).some(item => item.id === appearance.uiFont) ? appearance.uiFont : 'system'
  defaults.appearance.readingFont = fontChoices(READING_FONTS, defaults.appearance.customFonts).some(item => item.id === appearance.readingFont) ? appearance.readingFont : 'anthropic'
  defaults.pdf.initialZoom = pdf.initialZoom === 'fit-width' || pdf.initialZoom === undefined ? 'fit-width' : range(pdf.initialZoom, 25, 400, 100)
  defaults.pdf.zoomStep = range(pdf.zoomStep, 5, 50, defaults.pdf.zoomStep)
  defaults.pdf.fitOnPanelOverflow = typeof pdf.fitOnPanelOverflow === 'boolean' ? pdf.fitOnPanelOverflow : defaults.pdf.fitOnPanelOverflow
  defaults.pdf.openAssistantOnCapture = typeof pdf.openAssistantOnCapture === 'boolean' ? pdf.openAssistantOnCapture : true
  defaults.pdf.ocr = pdf.ocr !== false
  defaults.pdf.referenceMode = pdf.referenceMode === 'mathlink' ? 'mathlink' : 'rules'
  // 页面视图：单页连续滚动，或像打开的书一样左右两页；双页时可让封面单独占一页。
  defaults.pdf.pageLayout = pdf.pageLayout === 'spread' ? 'spread' : 'single'
  defaults.pdf.coverAlone = pdf.coverAlone === true
  // 版本 3 起框选后默认弹出快捷提问；旧版本里的「关闭」是当时的默认值，升级时改为开启。
  const legacyQuickAsk = input.version === undefined || input.version === 1 || input.version === 2
  defaults.pdf.quickAskOnCapture = typeof pdf.quickAskOnCapture === 'boolean' && !legacyQuickAsk ? pdf.quickAskOnCapture : true
  defaults.markdown.fontSize = range(markdown.fontSize, 13, 28, defaults.markdown.fontSize)
  defaults.markdown.contentWidth = range(markdown.contentWidth, 600, 1400, defaults.markdown.contentWidth)
  for (const { action } of SHORTCUTS) defaults.shortcuts[action] = normalizeShortcut(shortcuts[action]) ?? defaults.shortcuts[action]
  // Upgrade the old default pair; individually customized keys remain intact.
  if ((input.version === undefined || input.version === 1) && shortcuts.zoomIn === 'Ctrl+Equal' && shortcuts.zoomOut === 'Ctrl+Minus') {
    defaults.shortcuts.zoomIn = DEFAULT_SHORTCUTS.zoomIn
    defaults.shortcuts.zoomOut = DEFAULT_SHORTCUTS.zoomOut
  }
  // 回车直接发送、Ctrl + Enter 换行成了默认：旧默认的 Ctrl + Enter 发送随之取消。
  if (defaults.shortcuts.aiSend === 'Ctrl+Enter') defaults.shortcuts.aiSend = ''
  for (const { action } of SHORTCUTS) if (!['zoomIn', 'zoomOut'].includes(action) && /Wheel(?:Up|Down)$/.test(defaults.shortcuts[action])) defaults.shortcuts[action] = DEFAULT_SHORTCUTS[action]
  // 旧设置里 Alt+S 可能已被读者分配，新增动作不能冲掉整组自定义键位。
  if (shortcuts.autoRead === undefined && SHORTCUTS.some(({ action }) => action !== 'autoRead' && defaults.shortcuts[action] === defaults.shortcuts.autoRead)) defaults.shortcuts.autoRead = ''
  if (shortcutConflicts(defaults.shortcuts).length) defaults.shortcuts = { ...DEFAULT_SHORTCUTS }
  return defaults
}
export function preferenceErrors(value: AppPreferences): string[] {
  const errors: string[] = []
  if (!['system', 'light', 'dark'].includes(value.appearance.theme)) errors.push('请选择有效主题。')
  if (!['grid', 'list'].includes(value.appearance.libraryView)) errors.push('请选择有效文档视图。')
  if (!UI_STYLES.some(item => item.id === value.appearance.style)) errors.push('请选择有效界面风格。')
  if (!SKETCH_ANSWER_FONTS.some(item => item.id === value.appearance.sketchAnswerFont)) errors.push('请选择有效的回答字体。')
  const manifold = value.appearance.manifold
  if (!manifold || typeof manifold.show !== 'boolean' || typeof manifold.reader !== 'boolean' || !Array.isArray(manifold.shapes) || !manifold.shapes.length || manifold.shapes.some(id => !(MANIFOLD_IDS as string[]).includes(id))) errors.push('请至少选择一种流形。')
  else if (!Array.isArray(manifold.loops) || !manifold.loops.length || manifold.loops.some(id => !(CX_LOOP_IDS as string[]).includes(id))) errors.push('请至少选择一个背景画面。')
  if (!BACKDROPS.some(item => item.id === value.appearance.backdrop)) errors.push('请选择有效底板。')
  if (!Array.isArray(value.appearance.gallery) || value.appearance.gallery.length > MAX_GALLERY) errors.push(`图库最多保存 ${MAX_GALLERY} 张图片。`)
  else for (const image of value.appearance.gallery) errors.push(...backgroundErrors(image))
  const customFonts = Array.isArray(value.appearance.customFonts) ? value.appearance.customFonts : []
  if (customFonts.length > MAX_CUSTOM_FONTS || !customFonts.every(validCustomFont)) errors.push(`导入的字体无效，最多 ${MAX_CUSTOM_FONTS} 个字体文件。`)
  if (!fontChoices(UI_FONTS, customFonts).some(item => item.id === value.appearance.uiFont)) errors.push('请选择有效界面字体。')
  if (!fontChoices(READING_FONTS, customFonts).some(item => item.id === value.appearance.readingFont)) errors.push('请选择有效阅读字体。')
  const check = (name: string, number: number, min: number, max: number) => { if (!Number.isFinite(number) || !Number.isInteger(number) || number < min || number > max) errors.push(`${name}须为 ${min}–${max} 的整数。`) }
  check('玻璃透明度', value.appearance.glassTransparency, 0, 100)
  check('模糊程度', value.appearance.glassBlur, 0, 100)
  check('边缘高光', value.appearance.glassHighlight, 0, 100)
  check('可读性补偿强度', value.appearance.glassCompensation, 0, 100)
  if (typeof value.appearance.glassRefraction !== 'boolean') errors.push('光线折射选项无效。')
  if (!GLASS_LEGIBILITY.some(item => item.id === value.appearance.glassLegibility)) errors.push('请选择有效的可读性补偿方式。')
  if (!GLASS_TINTS.some(item => item.id === value.appearance.glassTint)) errors.push('请选择有效的玻璃底色。')
  errors.push(...backgroundErrors(value.appearance.background))
  const customUrl = customAssistantUrl(value.assistant?.customUrl)
  if (customUrl === null || (value.assistant?.defaultAssistant === 'custom' && !customUrl)) errors.push('网址无效')
  errors.push(...quickPromptErrors(value.assistant?.quickPrompts))
  errors.push(...captureQuestionErrors(value.assistant?.captureQuestions))
  const avatar = value.assistant?.avatar
  if (!avatar || !AVATARS.some(item => item.id === avatar.kind)) errors.push('请选择有效的助手形象。')
  else if (avatar.image !== null && !validAvatarImage(avatar.image)) errors.push('助手形象图片无效，请选择 2 MB 以内的 PNG、JPEG、GIF 或 WebP。')
  else if (avatar.kind === 'custom' && !avatar.image) errors.push('请先选择自定义助手形象的图片。')
  const greeting = value.assistant?.greeting
  if (!greeting || !GREETING_STYLES.some(item => item.id === greeting.style) || typeof greeting.custom !== 'string') errors.push('请选择有效的问候样式。')
  else if (greeting.custom.length > MAX_GREETING_CHARS) errors.push(`自定义问候最多 ${MAX_GREETING_CHARS} 个字符。`)
  else if (greeting.style === 'custom' && !greeting.custom.trim()) errors.push('请至少写一句自定义问候，每行一句。')
  if (typeof value.assistant?.predictQuestions !== 'boolean') errors.push('猜你想问选项无效。')
  check('自动压缩大小', value.assistant?.compactK, 8, 400)
  if (!PREDICT_LEVELS.some(item => item.id === value.assistant?.predictLevel)) errors.push('猜你想问的问题水平无效。')
  if (typeof value.assistant?.explainVisual !== 'boolean') errors.push('快速解释选项无效。')
  if (typeof value.assistant?.antigravityAccepted !== 'boolean') errors.push('Antigravity 确认选项无效。')
  if (value.pdf.initialZoom !== 'fit-width') check('PDF 初始缩放', value.pdf.initialZoom, 25, 400)
  check('缩放步长', value.pdf.zoomStep, 5, 50)
  check('Markdown 字号', value.markdown.fontSize, 13, 28)
  check('Markdown 内容宽度', value.markdown.contentWidth, 600, 1400)
  if (!['rules', 'mathlink'].includes(value.pdf.referenceMode)) errors.push('书内链接默认识别方式无效。')
  if (typeof value.pdf.fitOnPanelOverflow !== 'boolean') errors.push('适应宽度选项无效。')
  if (typeof value.pdf.openAssistantOnCapture !== 'boolean') errors.push('框选后打开阅读助手的选项无效。')
  if (typeof value.pdf.quickAskOnCapture !== 'boolean') errors.push('框选快捷提问选项无效。')
  if (!['single', 'spread'].includes(value.pdf.pageLayout) || typeof value.pdf.coverAlone !== 'boolean') errors.push('页面视图选项无效。')
  for (const { action, label } of SHORTCUTS) {
    if (normalizeShortcut(value.shortcuts[action]) === null) errors.push(`${label}：这个组合不能用，请改用 F11，或 Ctrl、Alt、Meta 加其他键。`)
    if (!['zoomIn', 'zoomOut'].includes(action) && /Wheel(?:Up|Down)$/.test(value.shortcuts[action])) errors.push(`${label}：滚轮组合只用于放大和缩小。`)
  }
  for (const conflict of shortcutConflicts(value.shortcuts)) errors.push(`${shortcutLabel(conflict.binding)} 已同时用于 ${conflict.actions.map(action => SHORTCUTS.find(item => item.action === action)?.label).join('、')}。`)
  return errors
}

type KeyEvent = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'> & Partial<Pick<KeyboardEvent, 'isComposing' | 'keyCode' | 'target' | 'defaultPrevented' | 'getModifierState'>>
export function shortcutFromEvent(event: KeyEvent): string | null {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph')) return null
  const code = keyCode(event.code || event.key)
  if (!code) return null
  const modifiers = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta'].filter(Boolean)
  return normalizeShortcut([...modifiers, code].join('+'))
}
function elementTarget(event: KeyEvent): Element | null {
  if (typeof Element === 'undefined') return null
  if (event.target instanceof Element) return event.target
  return event.target instanceof Node ? event.target.parentElement : null
}
export function matchShortcut(event: KeyEvent, preferences: AppPreferences, options: { scope?: 'global' | 'ai' } = {}): ShortcutAction | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return null
  const element = elementTarget(event)
  if (element?.closest('[data-shortcut-capture],[role="dialog"],[role="alertdialog"]')) return null
  const binding = shortcutFromEvent(event)
  if (!binding) return null
  const action = SHORTCUTS.find(item => preferences.shortcuts[item.action] === binding)?.action
  if (!action) return null
  const ai = action === 'aiSend' || action === 'aiStop'
  if (options.scope === 'ai') return ai ? action : null
  if (ai) return null
  const editable = element?.closest('input,textarea,select,[contenteditable="true"],[contenteditable=""],[role="textbox"]')
  if (editable && !['import', 'search', 'find', 'fullscreen', 'settings', 'nextTab', 'previousTab', 'closeTab'].includes(action)) return null
  return action
}

type WheelInput = Pick<WheelEvent, 'deltaY' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'> & Partial<Pick<WheelEvent, 'target' | 'defaultPrevented'>>
export function shortcutFromWheelEvent(event: WheelInput): string | null {
  if (!Number.isFinite(event.deltaY) || event.deltaY === 0) return null
  const modifiers = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta'].filter(Boolean)
  return normalizeShortcut([...modifiers, event.deltaY < 0 ? 'WheelUp' : 'WheelDown'].join('+'))
}
export function matchWheelShortcut(event: WheelInput, preferences: AppPreferences): 'zoomIn' | 'zoomOut' | null {
  if (event.defaultPrevented) return null
  const element = typeof Element !== 'undefined' && event.target instanceof Element ? event.target : null
  if (element?.closest('input,textarea,select,[contenteditable],[role="dialog"],[role="alertdialog"],[data-shortcut-capture]')) return null
  const binding = shortcutFromWheelEvent(event)
  if (!binding) return null
  return (['zoomIn', 'zoomOut'] as const).find(action => preferences.shortcuts[action] === binding) || null
}

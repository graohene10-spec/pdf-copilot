// Esc 的两条共同规矩。App、各阅读器、助手栏、翻译栏、卡片都照这个办。

// ---- 按住 Esc 只算一下 ------------------------------------------------------------------------------------
// 自动重复的那几下（event.repeat）什么都不做：不收栏、不停回答、不退放映 / 全屏、不关卡片。
// 由 installEscapeRepeatGuard 在 window 的捕获阶段最先拦下（main.ts 在挂载应用之前装上，排在所有组件的监听前面）。
export function isRepeatedEscape(event: Pick<KeyboardEvent, 'key' | 'repeat'>) { return event.key === 'Escape' && event.repeat }

type KeyTarget = { addEventListener(type: 'keydown', listener: (event: KeyboardEvent) => void, capture: boolean): void; removeEventListener(type: 'keydown', listener: (event: KeyboardEvent) => void, capture: boolean): void }
export function installEscapeRepeatGuard(target: KeyTarget) {
  const guard = (event: KeyboardEvent) => { if (isRepeatedEscape(event)) { event.preventDefault(); event.stopImmediatePropagation() } }
  target.addEventListener('keydown', guard, true)
  return () => target.removeEventListener('keydown', guard, true)
}

// ---- Esc 算在谁头上 -----------------------------------------------------------------------------------
// 这一下 Esc 算最近一次点 / 聚焦的那个元素的，直到读者又点了、聚焦了别处：
// - 聚焦了哪里（focusin，键盘 Tab、程序聚焦都算）就是哪里；
// - 点了不能聚焦、也不抢焦点的东西（比如快速解释卡片），焦点留在原处，也算点的那个；
// - 焦点掉到了 body（点了空白处、聚焦的东西被拿走了）时，仍算最近一次点 / 聚焦的那个。
// 助手栏、翻译栏这种「正在生成」的，只有 Esc 算在它头上时才去停它；别处的 Esc 不碰它，回答接着写。
// blank：哪些算「没有焦点」（body、html、不是元素的）。contains(a, b)：a 是不是 b 的祖先。由调用的人给，这里只是纯逻辑，便于单测。
// 点在一个不能聚焦的东西上（比如书页里的小卡片），焦点会落到包着它的可聚焦的那一层（阅读区的滚动层）上：
// 这时算点到的那个更具体的东西，不算外面那一层。
// gone：记下的那个东西已经不在页面上了（点了卡片的关闭、点预览跳走以后卡片没了，菜单项点完就收了）。
// 不在了的东西不占着 Esc：这时照焦点所在的元素算。
export function createEscapeOwner<T>(blank: (node: T | null | undefined) => boolean, contains: (outer: T, inner: T) => boolean = () => false, gone: (node: T) => boolean = () => false) {
  let last: T | null = null
  const inside = (outer: T) => last !== null && last !== outer && contains(outer, last)
  return {
    /** pointerdown 时记下点到的；focusin 时（focused = true）记下聚焦的，但焦点只是落到刚点的那个东西外面一层时不改。
     *  点在空白处（blank）也算「点了别处」，之前记的就作废。 */
    touch(node: T | null | undefined, focused = false) { if (blank(node)) { last = null; return } if (!(focused && inside(node as T))) last = node as T },
    /** 按 Esc 时：最近一次点 / 聚焦的那个；一次都没点过、没聚焦过，或者那个东西已经不在了，算焦点所在的元素（在 body 上时 null）。 */
    owner(focused: T | null | undefined): T | null { if (last !== null && gone(last)) last = null; return last ?? (blank(focused) ? null : focused as T) },
  }
}

// ---- 记到哪一层；没钉住的小卡片 -------------------------------------------------------------------------
// 记「最近一次点 / 聚焦的是谁」时记到这几块的根：助手栏 / 附属对话 / 翻译栏（.ai-pane，附属对话是里面那一层），
// 小卡片（快速解释、划词翻译 .selection-translation，书内链接的预览 .page-peek）。里面的按钮、编辑框被收掉以后仍算这一块。
export const ESCAPE_ROOTS = '.ai-pane, .selection-translation, .page-peek'
type Closest<T> = { closest(selector: string): T | null }
export function escapeRoot<T extends Closest<T>>(node: T): T { return node.closest(ESCAPE_ROOTS) ?? node }
// 没钉住的小卡片只有这一下 Esc 归它（焦点在卡片里，或最近一次点 / 聚焦的是它）才关；焦点在书页、助手、栏里时不碰它们，
// 光是鼠标悬停也不算。返回 Esc 归的那张没钉住的卡片，不归卡片、或卡片钉住了时返回 null。
export function looseCard<T extends Closest<T>>(owner: T | null | undefined): T | null { return owner?.closest('.selection-translation:not(.pinned), .page-peek:not(.pinned)') ?? null }

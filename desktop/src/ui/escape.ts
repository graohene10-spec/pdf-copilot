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
// 焦点在哪个元素上，这一下 Esc 就算它的。焦点掉到了 body（点了不能聚焦的地方，或者聚焦的东西被拿走了）时，
// 算最近一次点 / 聚焦的那个元素，直到读者又点了、聚焦了别处。
// 助手栏、翻译栏这种「正在生成」的，只有 Esc 算在它头上时才去停它；别处的 Esc 不碰它，回答接着写。
// blank：哪些算「没有焦点」（body、html、不是元素的）。由调用的人给，这里只是纯逻辑，便于单测。
export function createEscapeOwner<T>(blank: (node: T | null | undefined) => boolean) {
  let last: T | null = null
  return {
    /** pointerdown、focusin 时记下来；点在空白处（blank）也算「点了别处」，之前记的就作废。 */
    touch(node: T | null | undefined) { last = blank(node) ? null : node as T },
    /** 按 Esc 时：焦点所在的元素；焦点在 body 时，最近一次点 / 聚焦的那个；都没有时 null。 */
    owner(focused: T | null | undefined): T | null { return blank(focused) ? last : focused as T },
  }
}

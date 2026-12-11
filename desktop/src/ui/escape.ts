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

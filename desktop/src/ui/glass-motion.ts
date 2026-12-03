// 实时模糊的玻璃身后有东西在动（滚动 PDF、对话流式输出、弹窗弹出）时，折射透镜每帧都要整块重算，
// 是这时最贵的一步。动起来时先撤掉透镜（模糊不变），停下片刻再装回去。
const HOLD = 320
let timer: ReturnType<typeof setTimeout> | undefined
let setMoving: ((moving: boolean) => void) | undefined

function needed() {
  const data = document.documentElement.dataset
  return data.style === 'glass' && data.refraction === 'on' && data.glass !== 'solid'
}

/** Marks the glass as moving for a short while; repeated calls keep it moving. */
export function nudgeGlassMotion(hold = HOLD) {
  if (!timer && !needed()) return
  if (!timer) setMoving?.(true)
  clearTimeout(timer)
  timer = setTimeout(() => { timer = undefined; setMoving?.(false) }, hold)
}

export function installGlassMotion(change: (moving: boolean) => void): () => void {
  setMoving = change
  // 面板内部滚动不会改变玻璃身后的画面。
  const onScroll = (event: Event) => { if (event.target instanceof Element && event.target.closest('[data-glass-still]')) return; nudgeGlassMotion() }
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  return () => { document.removeEventListener('scroll', onScroll, { capture: true }); clearTimeout(timer); timer = undefined; setMoving = undefined }
}

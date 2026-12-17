// 每个阅读区只允许一个跳转。
const glides = new WeakMap()

export function stopGlide(view) {
  const run = glides.get(view)
  if (!run) return
  run.moving = false
  glides.delete(view)
  delete view.dataset.gliding
}

/** 每帧按当前排版重算终点，走完再对准几帧。非平滑跳转先直接到位。 */
export function glideTo(view, goal, smooth = true) {
  stopGlide(view)
  // PDF 放映时，跳转期间暂停整页吸附。
  view.dataset.gliding = ''
  const target = () => Math.max(0, Math.min(view.scrollHeight - view.clientHeight, goal()))
  const duration = smooth ? Math.min(1500, Math.sqrt(Math.abs(target() - view.scrollTop)) * 1000 / 60) : 0
  let begin, done = duration ? 0 : 1, still = 0, fixes = 0
  if (!duration) view.scrollTop = target()
  const run = { moving: true }
  glides.set(view, run)
  const step = now => {
    if (!run.moving) return
    const rest = target() - view.scrollTop
    begin ??= now
    if (done < 1) {
      const t = Math.min(1, (now - begin) / duration), eased = t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2
      view.scrollTop += rest * (eased - done) / (1 - done)
      done = eased
    } else if (Math.abs(rest) > 1) {
      if (++fixes > 6) return stopGlide(view)
      still = 0
      view.scrollTop += rest
    } else if (++still === 2) return stopGlide(view)
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
  return run
}

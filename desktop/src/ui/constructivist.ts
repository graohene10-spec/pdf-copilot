// 构成主义的三处交互动画（照现场版原型 cx.js，改成由组件挂上、摘掉）：
//   M5 当前文件标签的斜切块在标签之间滑动、伸缩（FileTabs）；
//   M4 目录当前项的斜切块滑到新位置——只在读者点目录时滑，翻页、滚动带出来的变化直接就位（PdfReader、MarkdownReader）；
//   M8 收藏成功时，星星周围迸出几块小方块和短杠（App 的卡片）。
// 都只在构成主义下挂，「减少动态效果」时直接就位、不迸发。样式在 constructivist.css（motion 层）。
import { computed, ref } from 'vue'
import { effectiveAppearance } from '../settings'

export const isConstructivist = computed(() => effectiveAppearance.value.style === 'constructivist')

const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
export const reducedMotion = ref(Boolean(reducedQuery?.matches))
reducedQuery?.addEventListener('change', event => { reducedMotion.value = event.matches })

export type Detach = () => void

/** M5：三段拼成的标签块（左边线、只横向伸缩的中段、斜切的右端），只用 transform 移动。 */
export function attachTabSlider(strip: HTMLElement): Detach {
  const slider = document.createElement('span')
  slider.className = 'cx-tabslider'; slider.setAttribute('aria-hidden', 'true')
  slider.innerHTML = '<i class="l"></i><i class="m"></i><i class="r"></i>'
  strip.prepend(slider)
  let key = '', frame = 0
  const place = (animate = true) => {
    frame = 0
    if (!slider.isConnected) strip.prepend(slider)
    const tab = strip.querySelector<HTMLElement>(':scope > .file-tab.selected')
    if (!tab) { slider.classList.remove('visible'); strip.classList.remove('cx-sliding'); key = ''; return }
    const left = tab.offsetLeft, top = tab.offsetTop, width = tab.offsetWidth, height = tab.offsetHeight
    const next = `${left},${top},${width},${height}`
    if (next === key) return
    const first = !slider.classList.contains('visible')
    slider.classList.toggle('instant', first || !animate || reducedMotion.value)
    slider.style.setProperty('--h', `${height}px`)
    const [l, m, r] = slider.children as unknown as HTMLElement[]
    l.style.transform = `translate(${left}px, ${top}px)`
    m.style.transform = `translate(${left + 1}px, ${top}px) scaleX(${Math.max(0, width - 14) / 100})`
    r.style.transform = `translate(${left + width - 14}px, ${top}px)`
    if (first || !animate) void slider.offsetWidth
    slider.classList.remove('instant')
    slider.classList.add('visible'); strip.classList.add('cx-sliding')
    key = next
  }
  const schedule = (animate = true) => { if (!frame) frame = requestAnimationFrame(() => place(animate)) }
  const mutations = new MutationObserver(() => schedule())
  mutations.observe(strip, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  const resize = new ResizeObserver(() => schedule(false))
  resize.observe(strip)
  place(false)
  return () => { mutations.disconnect(); resize.disconnect(); cancelAnimationFrame(frame); slider.remove(); strip.classList.remove('cx-sliding') }
}

/** M4：目录当前项的斜切块。点目录里的另一项时，下一次当前项的变化滑过去；其余（翻页、滚动、拖动、键盘翻页）带出来的变化直接就位。
 *  「点了」从点下去算起，到下一次当前项变化、或读者在目录外面滚动 / 按下 / 按键为止。 */
export function attachOutlineSlider(aside: HTMLElement): Detach {
  const slider = document.createElement('span')
  slider.className = 'cx-outslider'; slider.setAttribute('aria-hidden', 'true')
  aside.prepend(slider); aside.classList.add('cx-has-slider')
  // 滑块要跟着目录一起滚：目录本身要是定位元素。照现场版原型：第一次有当前项、目录按样式是 static 时补一个 relative，
  // 之后一直留着，摘掉时才去掉。（所以目录先在宽栏里打开、栏再变窄时，目录不会像别的风格那样浮起来，而是继续占位——
  // 和现场版一样；要不要改成浮起来留给主人定。）
  let positioned = false
  let key = '', frame = 0, chosen = false
  const choose = (event: Event) => { const button = (event.target as Element | null)?.closest?.('button'); if (button && aside.contains(button) && !button.classList.contains('current')) chosen = true }
  const keyChoose = (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') choose(event) }
  const elsewhere = (event: Event) => { if (!(event.target instanceof Node && aside.contains(event.target))) chosen = false }
  aside.addEventListener('click', choose, true); aside.addEventListener('keydown', keyChoose, true)
  for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, elsewhere, { capture: true, passive: true })
  const place = () => {
    frame = 0
    if (!slider.isConnected) aside.prepend(slider)
    const current = aside.querySelector<HTMLElement>(':scope > button.current')
    if (!current) { slider.classList.remove('visible'); key = ''; return }
    if (!positioned && !aside.style.position && getComputedStyle(aside).position === 'static') { aside.style.position = 'relative'; positioned = true }
    const left = current.offsetLeft, top = current.offsetTop, width = current.offsetWidth, height = current.offsetHeight
    const next = `${left},${top},${width},${height}`
    if (next === key) return
    const first = !slider.classList.contains('visible')
    const animate = !first && chosen && !reducedMotion.value
    chosen = false
    slider.classList.toggle('instant', !animate)
    slider.style.width = `${width}px`; slider.style.height = `${height}px`
    slider.style.transform = `translate(${left}px, ${top}px)`
    if (!animate) void slider.offsetWidth
    slider.classList.remove('instant'); slider.classList.add('visible')
    key = next
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(place) }
  const mutations = new MutationObserver(schedule)
  mutations.observe(aside, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  // 栏宽变了（拖宽、折行）：直接就位
  const resize = new ResizeObserver(() => { key = ''; chosen = false; schedule() })
  resize.observe(aside)
  place()
  return () => {
    mutations.disconnect(); resize.disconnect(); cancelAnimationFrame(frame)
    aside.removeEventListener('click', choose, true); aside.removeEventListener('keydown', keyChoose, true)
    for (const type of ['wheel', 'pointerdown', 'keydown']) window.removeEventListener(type, elsewhere, { capture: true })
    slider.remove(); aside.classList.remove('cx-has-slider'); if (positioned) aside.style.removeProperty('position')
  }
}

/** M8：收藏写入成功后，在星星周围迸出四块方块、四道短杠（挂在 body 上，480ms 后移除）。 */
const PARTS: [number, 'sq' | 'bar'][] = [[0, 'sq'], [45, 'bar'], [90, 'sq'], [135, 'bar'], [180, 'sq'], [225, 'bar'], [270, 'sq'], [315, 'bar']]
export function starBurst(button: Element | null | undefined) {
  if (!button || !isConstructivist.value || reducedMotion.value || !button.isConnected) return
  const box = button.getBoundingClientRect()
  const host = document.createElement('div')
  host.className = 'cx-burst'; host.setAttribute('aria-hidden', 'true')
  host.style.left = `${box.left + box.width / 2}px`; host.style.top = `${box.top + box.height / 2}px`
  for (const [angle, kind] of PARTS) {
    const part = document.createElement('i'); part.className = kind
    const rad = angle * Math.PI / 180, reach = kind === 'sq' ? 24 : 20
    part.style.setProperty('--dx', `${Math.cos(rad) * reach}px`); part.style.setProperty('--dy', `${Math.sin(rad) * reach}px`)
    part.style.setProperty('--r', `${angle}deg`)
    host.append(part)
  }
  document.body.append(host)
  setTimeout(() => host.remove(), 480)
}

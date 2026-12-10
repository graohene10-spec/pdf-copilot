// 斜轴透镜（Diagonal Lens）· 构成主义主题背景动画。规格：bg-design-diagonal/spec.md；样式：loop.css。
//
//   import { mount } from './loop.js'
//   const loop = mount(host, { variant: 'solid' })   // host：position:absolute; inset:0 的容器
//   loop.pause(); loop.resume(); loop.destroy()
//
// variant：'solid'（默认，实心红楔）| 'light'（备选：朱红描边 + 朱红细排线，几何与运动不变）。
// 动画全在 CSS（loop.css）：4 个移动层各一个 transform 动画，跑在合成器上；JS 只在挂载和窗口尺寸变化时算一次锚定（spec §6）。
// 正式版：loop.css 由 index.ts 导入，原型里自己补 <link> 的那段拿掉了。
// 颜色来自 --canvas / --ink / --accent，暗色下大面积红读 --cx-field（缺省 #a82a17）。减少动态时停在 t = 0（frame-01），也由 CSS 处理。

const W0 = 1600, H0 = 1000, CX = 1090
const RING = [746, 156, 1434, 844] // 圆环（r = 340，描边 2.5）外接框再留 2.75 u
let uid = 0

/** spec §6：等比铺满（slice），垂直居中，水平靠右；窗口很窄时让透镜圆心回到窗口中线。 */
export function anchor(W, H) {
  const k = Math.max(W / W0, H / H0)
  const ty = (H - H0 * k) / 2
  const tx = Math.min(0, Math.max(W - W0 * k, W / 2 - CX * k))
  return { k, tx, ty }
}

const markup = (id, variant) => {
  const wedge = variant === 'light'
    ? `<defs><pattern id="${id}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><path d="M0 0V6"/></pattern></defs>` +
      `<path class="dl-hatched" fill="url(#${id}-hatch)" d="M802 716 512 1096 356 888Z"/>`
    : `<path class="dl-solid" d="M802 716 512 1096 356 888Z"/>`
  return `<svg class="dl-under" viewBox="0 0 ${W0} ${H0}" preserveAspectRatio="none" aria-hidden="true" focusable="false">` +
      `<path class="dl-plane" d="M1090 1000 1600 617.5V1000Z"/>` +
      `<path class="dl-rail" d="M-144 1188 1856-312M-30 1340 1970-160M84 1492 2084-8"/>` +
      `<path class="dl-rail" d="M210 1660 2210 160M217.2 1669.6 2217.2 169.6M224.4 1679.2 2224.4 179.2"/>` +
      `<circle class="dl-disc" cx="1090" cy="500" r="340"/>` +
      `<circle class="dl-orbit" cx="1090" cy="500" r="400"/>` +
      `<path class="dl-bits" d="M1480 128h28v28h-28zM1518 166h11v11h-11z"/>` +
    `</svg>` +
    `<div class="dl-stage"><div class="dl-lens">` +
      `<div class="dl-m dl-bands"><i style="left:0"></i><i style="left:300px"></i><i style="left:600px"></i><i style="left:900px"></i></div>` +
      `<div class="dl-m dl-ball"><svg viewBox="662.8 558.4 28 28"><circle cx="676.8" cy="572.4" r="14"/></svg></div>` +
      `<div class="dl-m dl-bar"><svg viewBox="667.6 856.8 256.8 202.4"><path d="M907.6 856.8 924.4 879.2 684.4 1059.2 667.6 1036.8Z"/></svg></div>` +
      `<div class="dl-m dl-wedge"><svg viewBox="348 708 462 396">${wedge}</svg></div>` +
    `</div></div>` +
    // 圆环不放进 scale(k) 的舞台：那样它是一个按小数像素位置摆放、再被重采样的静态层，边发虚。
    // 这里用一个只包住圆环的 SVG，盒子对齐整像素、按屏幕像素直接光栅（layout() 里算位置与 viewBox），合成层也就只有圆环那么大。
    `<svg class="dl-over" preserveAspectRatio="none"><circle class="dl-ring" cx="1090" cy="500" r="340"/></svg>`
}

export function mount(host, { variant = 'solid' } = {}) {
  if (variant !== 'solid' && variant !== 'light') throw new Error(`unknown variant ${variant}`)
  const doc = host.ownerDocument, win = doc.defaultView
  const id = `dl${++uid}`
  const root = doc.createElement('div')
  root.className = 'dl-root'
  root.dataset.variant = variant
  root.setAttribute('aria-hidden', 'true')
  root.innerHTML = markup(id, variant)
  const under = root.querySelector('.dl-under'), over = root.querySelector('.dl-over'), stage = root.querySelector('.dl-stage')

  let last = ''
  const layout = (W, H) => {
    if (!W || !H) return
    const { k, tx, ty } = anchor(W, H)
    const d = win.devicePixelRatio || 1
    const key = `${W}x${H}@${d}`
    if (key === last) return
    last = key
    under.setAttribute('viewBox', `${-tx / k} ${-ty / k} ${W / k} ${H / k}`)
    // 圆环盒：设计坐标 (746, 156)–(1434, 844) 外扩到既是整 CSS 像素、又是整设备像素的位置（1.5× 下是 2 px 的倍数；
    // 小数 CSS 像素的盒子在 1.5× 下实测会被重采样、边发虚）。viewBox 按同一个比例 k 反算，画出的位置与全窗 SVG 完全一样。
    let step = 1
    while (step < 16 && Math.abs(step * d - Math.round(step * d)) > 1e-6) step++
    const snap = (v, f) => f(v / step) * step
    const x0 = snap(tx + RING[0] * k, Math.floor), y0 = snap(ty + RING[1] * k, Math.floor), x1 = snap(tx + RING[2] * k, Math.ceil), y1 = snap(ty + RING[3] * k, Math.ceil)
    over.setAttribute('viewBox', `${(x0 - tx) / k} ${(y0 - ty) / k} ${(x1 - x0) / k} ${(y1 - y0) / k}`)
    Object.assign(over.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` })
    stage.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`
    root.style.setProperty('--dl-k', String(k))
  }
  // 尺寸取布局尺寸（ResizeObserver，不受祖先 transform 影响）；它在 observe 后、首帧绘制前就会回调一次。
  let W = 0, H = 0
  const resizer = new ResizeObserver(entries => {
    const e = entries[entries.length - 1], box = e.contentBoxSize?.[0]
    W = box ? box.inlineSize : e.contentRect.width; H = box ? box.blockSize : e.contentRect.height
    layout(W, H)
  })
  // 设备像素比变了（窗口拖到另一块屏）也重排一次圆环盒。
  let dprQuery = null
  const watchDpr = () => { dprQuery?.removeEventListener('change', onDpr); dprQuery = win.matchMedia(`(resolution: ${win.devicePixelRatio || 1}dppx)`); dprQuery.addEventListener('change', onDpr) }
  const onDpr = () => { watchDpr(); layout(W, H) }
  host.appendChild(root)
  resizer.observe(root)
  watchDpr()

  return {
    element: root,
    pause() { root.classList.add('dl-paused') },
    resume() { root.classList.remove('dl-paused') },
    destroy() { resizer.disconnect(); dprQuery?.removeEventListener('change', onDpr); root.remove() },
  }
}

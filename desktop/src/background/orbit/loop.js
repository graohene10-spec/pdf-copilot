// 构成主义背景「两心相转」。规格：bg-design-orbit/spec.md；样式：loop.css（宿主页面要加载它）。
//
//   import { mount } from './loop.js'
//   const loop = mount(host, { variant: 'A' })   // 'A' 实色（默认）| 'B' 淡
//   loop.pause(); loop.resume(); loop.destroy()
//
// 画面 = 一张静止 SVG（S2–S9）+ 三个小运动层（黑杆、红楔、红球），各自一条 CSS 动画、只转 transform: rotate。
// 没有 JS 动画循环：JS 只在挂载、窗口尺寸或缩放比变化时排一次版（算缩放 s、静止层的 viewBox、三个小盒子的位置）。
//
// 排版要点（都只是让像素对齐，不改几何）：
//   · 缩放、对齐照 §5：s = min(max(W/1600, H/1000), H/800)，画板右边贴窗口右边，画板 y = 500 对窗口垂直中线。
//     静止层的 viewBox 与分镜 gen.mjs 的公式相同，所以同尺寸下静止层与分镜逐像素相同。
//   · 大圆心 C 落到整 CSS 像素上（整体平移不到 0.5 px；2560×1300、1440×900、1600×1000 下本来就是整数，不移）。
//     这样黑杆的盒子能以 C 为正中心、宽高都是整设备像素：它的纹理关于 C 严格中心对称，
//     转 180° 后与原来逐像素相同——黑杆 30 s 只转半圈，循环接缝靠的就是这一点（§7）。
//   · 三个小盒子都放在整 CSS 像素上（Chromium 给带旋转的合成层丢掉小数位置，不对齐会让转轴偏开最多半像素）。
//   · 每个小盒子四周留 2 px 透明边，旋转时边缘的抗锯齿落在纹理里面。

const C = [1060, 500] // 主圆心
const Q = [845.51, 679.98] // 第二圆心（大圆上、斜轴上），与分镜同取两位小数
const PAD = 2 // CSS px：运动层四周的透明边
const WEDGE = 'M1015.51 679.98 815.51 617.98 815.51 741.98Z'

/** 静止层 S2–S9（S1 纸是根元素的底色）。几何与分镜 frame-01.svg 逐字相同，颜色由 loop.css 的类给。 */
const staticSvg = id => `<svg class="orb-static" aria-hidden="true" focusable="false">` +
  `<defs><pattern id="${id}h" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><path class="ks" d="M0 0V7" stroke-opacity=".2" stroke-width="1"/></pattern></defs>` +
  `<path class="k s-plane" d="M1600 46.89V1000H464.12Z" fill-opacity=".04"/>` +
  `<path class="s-hatch" d="M1600 610V1000H1135.22Z" fill="url(#${id}h)"/>` +
  `<path class="ks s-rays" d="M464.12 1000 1600 46.89M504.12 1000 1600 80.45M544.12 1000 1600 114.01" fill="none" stroke-opacity=".34" stroke-width="1"/>` +
  `<circle class="p s-disc" cx="1060" cy="500" r="280" fill-opacity=".72"/>` +
  `<circle class="ks s-ring" cx="1060" cy="500" r="280" fill="none" stroke-opacity=".62" stroke-width="1.6"/>` +
  `<circle class="ks s-orbit" cx="1060" cy="500" r="350" fill="none" stroke-opacity=".4" stroke-width="1" stroke-dasharray="2 9"/>` +
  `<circle class="ks s-pivot-ring" cx="845.51" cy="679.98" r="110" fill="none" stroke-opacity=".62" stroke-width="1.2"/>` +
  `<path class="k s-bits" d="M1478 150h28v28h-28zM1514 186h11v11h-11zM586 842h15v15h-15z"/>` +
  `</svg>`

/** 运动层 M1–M3（0° 时的本地几何，画板坐标）。ext：盒子要包住的范围；reach：离转轴最远的点（算一圈扫过的范围）。 */
function movingParts(id, soft) {
  return [
    {
      name: 'beam', pivot: C, symmetric: true, ext: [660, 491, 1460, 509], reach: Math.hypot(400, 9),
      svg: `<rect class="k" x="660" y="493" width="800" height="14"${soft ? ' fill-opacity=".16"' : ''}/><circle class="k" cx="1060" cy="500" r="9"/><circle class="p" cx="1060" cy="500" r="3"/>`,
    },
    soft ? {
      // B：红斜纹 + 朱红描边 1.5（尖角的斜接伸出约 2.5），轴钉朱红实填
      name: 'wedge', pivot: Q, ext: [812.5, 615, 1018.5, 745], reach: 173,
      svg: `<defs><pattern id="${id}r" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><path class="rs" d="M0 0V6" stroke-opacity=".62" stroke-width="1.1"/></pattern></defs>` +
        `<path class="rs" d="${WEDGE}" fill="url(#${id}r)" stroke-width="1.5"/><circle class="r" cx="845.51" cy="679.98" r="5"/>`,
    } : {
      name: 'wedge', pivot: Q, ext: [815.51, 617.98, 1015.51, 741.98], reach: 170,
      svg: `<path class="f" d="${WEDGE}"/><circle class="p" cx="845.51" cy="679.98" r="5"/>`,
    },
    {
      name: 'ball', pivot: C, ext: [1400, 490, 1420, 510], reach: 360,
      svg: `<circle class="r" cx="1410" cy="500" r="10"/>`,
    },
  ]
}

let seq = 0

export function mount(host, { variant = 'A' } = {}) {
  const soft = String(variant).toUpperCase() === 'B'
  const id = `orb${++seq}-`
  const doc = host.ownerDocument, win = doc.defaultView
  const parts = movingParts(id, soft)
  const root = doc.createElement('div')
  root.className = 'orb-root'
  root.dataset.variant = soft ? 'B' : 'A'
  root.setAttribute('aria-hidden', 'true')
  root.innerHTML = staticSvg(id) + `<div class="orb-motion">` +
    parts.map(p => `<div class="orb-part orb-${p.name}"><svg aria-hidden="true" focusable="false" preserveAspectRatio="none">${p.svg}</svg></div>`).join('') + `</div>`
  const still = root.querySelector('.orb-static'), motion = root.querySelector('.orb-motion')
  const boxes = [...motion.children]
  host.appendChild(root)

  // 正式版：宽高取布局尺寸（ResizeObserver 给的），祖先正在缩放（设置里的缩略图淡入）时也不会量错；位置仍取屏幕上的。
  let size = null
  function layout() {
    const r = root.getBoundingClientRect(), W = size ? size[0] : r.width, H = size ? size[1] : r.height
    if (!W || !H) return
    const dpr = win.devicePixelRatio || 1
    const s = Math.min(Math.max(W / 1600, H / 1000), H / 800)
    // 画板 → 页面坐标（CSS px）；C 挪到整像素上（平移 dx、dy，绝对值 ≤ 0.5）
    const px0 = r.left + W - 1600 * s, py0 = r.top + H / 2 - 500 * s
    const cx = px0 + C[0] * s, cy = py0 + C[1] * s
    const dx = Math.round(cx) - cx, dy = Math.round(cy) - cy
    const X = x => px0 + dx + x * s, Y = y => py0 + dy + y * s // 页面坐标
    const ux = x => (x - px0 - dx) / s, uy = y => (y - py0 - dy) / s // 反过来：页面 → 画板
    still.setAttribute('viewBox', `${ux(r.left)} ${uy(r.top)} ${W / s} ${H / s}`)

    // 一圈扫过的范围（整像素），三个盒子相对它摆
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of parts) {
      x0 = Math.min(x0, X(p.pivot[0] - p.reach)); x1 = Math.max(x1, X(p.pivot[0] + p.reach))
      y0 = Math.min(y0, Y(p.pivot[1] - p.reach)); y1 = Math.max(y1, Y(p.pivot[1] + p.reach))
    }
    const mx = Math.floor(x0 - PAD), my = Math.floor(y0 - PAD)
    Object.assign(motion.style, { left: `${mx - r.left}px`, top: `${my - r.top}px`, width: `${Math.ceil(x1 + PAD) - mx}px`, height: `${Math.ceil(y1 + PAD) - my}px` })

    for (const [i, p] of parts.entries()) {
      let L, T, R, B
      if (p.symmetric) {
        // 以 C（已是整像素）为正中心；半宽、半高取整，并让全宽、全高是整设备像素
        const half = e => { let h = Math.ceil(e * s + PAD); for (let k = 0; k < 64 && Math.abs(2 * h * dpr - Math.round(2 * h * dpr)) > 1e-6; k++) h++; return h }
        const hx = half(Math.max(p.pivot[0] - p.ext[0], p.ext[2] - p.pivot[0])), hy = half(Math.max(p.pivot[1] - p.ext[1], p.ext[3] - p.pivot[1]))
        const ox = Math.round(X(p.pivot[0])), oy = Math.round(Y(p.pivot[1])) // 本来就是整数，round 只去浮点误差
        L = ox - hx; R = ox + hx; T = oy - hy; B = oy + hy
      } else {
        L = Math.floor(X(p.ext[0]) - PAD); R = Math.ceil(X(p.ext[2]) + PAD)
        T = Math.floor(Y(p.ext[1]) - PAD); B = Math.ceil(Y(p.ext[3]) + PAD)
      }
      const el = boxes[i]
      Object.assign(el.style, {
        left: `${L - mx}px`, top: `${T - my}px`, width: `${R - L}px`, height: `${B - T}px`,
        transformOrigin: `${X(p.pivot[0]) - L}px ${Y(p.pivot[1]) - T}px`,
      })
      el.firstChild.setAttribute('viewBox', `${ux(L)} ${uy(T)} ${(R - L) / s} ${(B - T) / s}`)
    }
  }

  layout()
  const resizer = new win.ResizeObserver(entries => { const e = entries[entries.length - 1].contentRect; size = [e.width, e.height]; layout() })
  resizer.observe(root)
  // 缩放比变了（拖到另一块屏、系统缩放）也重排：黑杆盒子的整设备像素宽度跟着 dpr 走
  let dprQuery = null
  const onDpr = () => { watchDpr(); layout() }
  const watchDpr = () => { dprQuery?.removeEventListener('change', onDpr); dprQuery = win.matchMedia(`(resolution: ${win.devicePixelRatio}dppx)`); dprQuery.addEventListener('change', onDpr) }
  watchDpr()

  // 两个暂停来源互不覆盖：外面的 pause()（整页被盖住）与窗口不可见（§8）
  let held = false
  const sync = () => root.classList.toggle('orb-paused', held || doc.hidden)
  doc.addEventListener('visibilitychange', sync)
  sync()

  return {
    element: root,
    pause() { held = true; sync() },
    resume() { held = false; sync() },
    destroy() {
      resizer.disconnect()
      dprQuery?.removeEventListener('change', onDpr)
      doc.removeEventListener('visibilitychange', sync)
      root.remove()
    },
  }
}

export const PERIOD = 45 // s
export const STILL_T = 5.625 // s：减弱动效时的静止帧

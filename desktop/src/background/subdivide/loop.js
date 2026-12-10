// 「分割」—— 开智「构成主义」主题的背景循环动画。ES 模块。
//   import { mount } from './loop.js'   （样式在 loop.css，须一并加载）
//   const loop = mount(host, { variant: 'solid' | 'light' })  → { pause(), resume(), destroy() }
// host：绝对定位、inset:0 的元素（排在界面后面）。颜色取 --canvas（纸）/ --ink（墨）/ --accent（朱红）。
//
// 正式版：几何 G 在这个文件里；时间线在 timeline.js，loop.css 由 scripts/constructivist/subdivide-css.mjs 从这两样生成。
//
// 图层（自下而上）：
//   纸色      .sd-root 的背景（纯色，不占瓦片）；
//   底图窗口  与屏幕对齐、横向只到图形外框的静态 SVG：场地底色、场地边线、红细线、圆环、三个小方块 —— 红细线与圆环在「窗口 H」里挖掉；
//   plane-c   旋转的纯色 div，动 opacity（合成器上画成纯色四边形，不占瓦片）；
//   plane-b   与屏幕对齐的小窗口（整设备像素），里面是同一张 SVG 映射下的斜纹矩形，动整层 opacity；
//   窗口 H    与屏幕对齐的小窗口，只含红细线和圆环：红细线必须压在斜纹上、圆环必须压在红细线上（S0 处三者相交），
//             这几处只在 plane-b 范围里，所以只把这一小块提到平面之上；其余部分留在底图里。
//             场地边线、圆环、平面、杠都是同一种墨色的半透明，叠放次序互换结果不变（源覆盖对同色可交换），故不必提层。
//   bar3、bar2、bar1、square  旋转的纯色 div，动 transform（translate + scale，同一函数列表）。
// 动的只有 6 个元素的 transform / opacity（CSS @keyframes，合成器上跑）；JS 只在挂载和尺寸变化时算一次布局。

export const PERIOD = 72 // s（时间线在 timeline.js；第一版是 28）
/**
 * 设计空间（.sd-stage 里面）1 个单位 = UNIT 个 CSS px，舞台再整体缩放 s / UNIT。
 * 动的元素是 HTML div，Chromium 画 div 背景时会在元素自己的坐标里把边对齐到整像素（按 CSS px × 设备缩放）；
 * 设计坐标都是整数，乘 4 之后在设备缩放 1 / 1.25 / 1.5 / 1.75 / 2 / 2.25 … 下都还是整数，就不会被挪动（实测 1.25、1.5 下不乘时杠边差半个像素）。
 */
export const UNIT = 4

export const G = {
  field: { w: 900, h: 556, cx: 1040, cy: 500, tilt: -14 },
  bar1: { x: 544, y: -70, w: 26, h: 696 },
  bar2: { x: 557, y: 336, w: 399, h: 16 },
  bar3: { x: 684, y: 344, w: 8, h: 256 },
  planeB: { x: 570, y: 0, w: 330, h: 336 },
  planeC: { x: 692, y: 352, w: 208, h: 204 },
  sq: 90,
  S0: { x: 796, y: 168 },
  S1: { x: 796, y: 409 },
  S2: { x: 627, y: 409 },
  bits: [ { x: -62, y: 0, s: 28 }, { x: -26, y: 36, s: 11 }, { x: 914, y: 574, s: 15 } ],
}

// ---- 派生几何（与 gen.mjs 同一算法、同样取两位小数）----
const r2 = n => Math.round(n * 100) / 100
const RAD = G.field.tilt * Math.PI / 180
/** 场地局部坐标 → 画布（1600×1000 设计空间）坐标。 */
export const toStage = (u, v) => {
  const du = u - G.field.w / 2, dv = v - G.field.h / 2
  return [G.field.cx + du * Math.cos(RAD) - dv * Math.sin(RAD), G.field.cy + du * Math.sin(RAD) + dv * Math.cos(RAD)]
}
const S0s = toStage(G.S0.x, G.S0.y), S2s = toStage(G.S2.x, G.S2.y)
/** 圆环：圆心 = S2，半径 = |S0 − S2|。 */
export const RING = { cx: r2(S2s[0]), cy: r2(S2s[1]), r: r2(Math.hypot(G.S2.x - G.S0.x, G.S2.y - G.S0.y)) }
/** 红细线：过 S2、S0，从 y=1060 到 y=−60。 */
export const TRACK = (() => {
  const len = Math.hypot(S0s[0] - S2s[0], S0s[1] - S2s[1]), ux = (S0s[0] - S2s[0]) / len, uy = (S0s[1] - S2s[1]) / len
  return [S2s[0] + ux * (1060 - S2s[1]) / uy, 1060, S2s[0] + ux * (-60 - S2s[1]) / uy, -60].map(r2)
})()
const FIELD_TF = `translate(${G.field.cx} ${G.field.cy}) rotate(${G.field.tilt}) translate(${-G.field.w / 2} ${-G.field.h / 2})`

const box = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))]
const grow = (b, m) => [b[0] - m, b[1] - m, b[2] + m, b[3] + m]
const rectCorners = ({ x, y, w, h }) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(p => toStage(...p))
/** plane-b 窗口（画布单位）：斜纹矩形四角的外框，留 3 个单位给抗锯齿。 */
export const PLANE_B_BOX = grow(box(rectCorners(G.planeB)), 3)
/** 底图窗口（画布单位）：场地、圆环、小方块与红细线的横向外框（纵向铺满）——外面只剩纸色，不必占瓦片。 */
export const BASE_BOX = (() => {
  const pts = [...rectCorners({ x: 0, y: 0, w: G.field.w, h: G.field.h }), ...G.bits.flatMap(b => rectCorners({ x: b.x, y: b.y, w: b.s, h: b.s })),
    [RING.cx - RING.r, RING.cy], [RING.cx + RING.r, RING.cy], [TRACK[0], TRACK[1]], [TRACK[2], TRACK[3]]]
  const b = grow(box(pts), 4)
  return [b[0], -100, b[2], 1100]
})()
/** 窗口 H（画布单位）：红细线落在 plane-b（四周放宽 6）里的那一段的外框，再放宽 6。 */
export const TOP_BOX = (() => {
  const e = 6, b = G.planeB, d = [G.S0.x - G.S2.x, G.S0.y - G.S2.y] // 局部坐标里的直线 S2 + t·d
  let t0 = -Infinity, t1 = Infinity
  for (const [k, lo, hi] of [[0, b.x - e, b.x + b.w + e], [1, b.y - e, b.y + b.h + e]]) {
    const p = [G.S2.x, G.S2.y][k], a = (lo - p) / d[k], c = (hi - p) / d[k]
    t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c))
  }
  const at = t => toStage(G.S2.x + d[0] * t, G.S2.y + d[1] * t)
  return grow(box([at(t0), at(t1)]), e)
})()

// ---- 标记 ----
const SVG_ATTR = 'viewBox="0 0 1600 1000" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false"'
const trackAndRing = `<path class="sd-track" d="M${TRACK[0]} ${TRACK[1]}L${TRACK[2]} ${TRACK[3]}"/><circle class="sd-ring" cx="${RING.cx}" cy="${RING.cy}" r="${RING.r}"/>`
const rect = (x, y, w, h, cls) => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}"/>`
// 每个动的元素各自一套「设计空间 → 倾斜场地」容器：几个合成层共用同一个（非合成的）旋转容器时，
// Chromium 会把它们画得发虚（边缘多出约 1 px 的过渡，已实测）；各用各的就与 SVG 光栅逐像素一致。
const field = inner => `<div class="sd-stage"><div class="sd-field">${inner}</div></div>`
const markup = id => `
<div class="sd-win sd-base-win"><svg class="sd-base sd-win-svg" ${SVG_ATTR}>
<clipPath id="sd-out-${id}" clipPathUnits="userSpaceOnUse"><path class="sd-hole" clip-rule="evenodd" d="M-100 -100H1700V1100H-100Z"/></clipPath>
<g transform="${FIELD_TF}">${rect(0, 0, G.field.w, G.field.h, 'sd-field-plane')}${rect(0, 0, G.field.w, G.field.h, 'sd-field-line')}</g>
<g clip-path="url(#sd-out-${id})">${trackAndRing}</g>
<g transform="${FIELD_TF}">${G.bits.map(b => rect(b.x, b.y, b.s, b.s, 'sd-bit')).join('')}</g>
</svg></div>
${field('<div class="sd-plane-c sd-anim"></div>')}
<div class="sd-win sd-plane-b sd-anim"><svg class="sd-win-svg" ${SVG_ATTR}>
<defs><pattern id="sd-hatch-${id}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path class="sd-hatch" d="M0 0V7"/></pattern></defs>
<g transform="${FIELD_TF}"><rect x="${G.planeB.x}" y="${G.planeB.y}" width="${G.planeB.w}" height="${G.planeB.h}" fill="url(#sd-hatch-${id})"/></g>
</svg></div>
<div class="sd-win sd-top"><svg class="sd-win-svg" ${SVG_ATTR}>${trackAndRing}</svg></div>
<div class="sd-bars">${['bar3', 'bar2', 'bar1'].map(b => field(`<div class="sd-bar sd-${b} sd-anim"></div>`)).join('')}</div>
${field('<div class="sd-square sd-anim"></div>')}`

const SNAP = 4 // 窗口边对齐到 4 CSS px：设备缩放 1 / 1.25 / 1.5 / 1.75 / 2 下都是整设备像素
let uid = 0

/**
 * 挂到 host 里（host 自己绝对定位、inset:0）。variant：'solid'（实色杠，默认）| 'light'（杠为 16% 墨）。
 * 返回 { pause(), resume(), destroy() }。减少动态效果（prefers-reduced-motion）由 loop.css 处理：显示建成帧。
 */
export function mount(host, { variant = 'solid' } = {}) {
  const id = `${++uid}-${Math.random().toString(36).slice(2, 7)}` // 同一页里多份（模块 + 注入脚本）也不撞 id
  const root = host.ownerDocument.createElement('div')
  root.className = 'sd-root'
  root.dataset.variant = variant === 'light' ? 'light' : 'solid'
  root.setAttribute('aria-hidden', 'true')
  root.innerHTML = markup(id)
  host.appendChild(root)
  const hole = root.querySelector('.sd-hole')
  const wins = [[root.querySelector('.sd-base-win'), BASE_BOX], [root.querySelector('.sd-plane-b'), PLANE_B_BOX], [root.querySelector('.sd-top'), TOP_BOX]]
  let last = ''

  // 铺满：s = max(W/1600, H/1000)，右对齐、垂直居中（= SVG 的 xMaxYMid slice）。
  // 正式版：宽高取布局尺寸（ResizeObserver 给的），祖先正在缩放（设置里的缩略图淡入）时也不会量错。
  let size = null
  function layout() {
    const { width: W, height: H } = size ? { width: size[0], height: size[1] } : root.getBoundingClientRect()
    if (!W || !H) return
    const key = `${W}x${H}`
    if (key === last) return
    last = key
    const s = Math.max(W / 1600, H / 1000), ox = W - 1600 * s, oy = (H - 1000 * s) / 2
    root.style.setProperty('--sd-stage', `translate(${ox}px, ${oy}px) scale(${s / UNIT})`)
    const px = (x, y) => [ox + x * s, oy + y * s]
    let holeD = 'M-100 -100H1700V1100H-100Z'
    for (const [win, b] of wins) {
      const [x0, y0] = px(b[0], b[1]), [x1, y1] = px(b[2], b[3])
      const L = Math.max(0, Math.floor(x0 / SNAP) * SNAP), T = Math.max(0, Math.floor(y0 / SNAP) * SNAP)
      const R = Math.min(W, Math.ceil(x1 / SNAP) * SNAP), B = Math.min(H, Math.ceil(y1 / SNAP) * SNAP)
      Object.assign(win.style, { left: `${L}px`, top: `${T}px`, width: `${Math.max(0, R - L)}px`, height: `${Math.max(0, B - T)}px` })
      Object.assign(win.firstElementChild.style, { left: `${-L}px`, top: `${-T}px`, width: `${W}px`, height: `${H}px` })
      // 底图里挖掉窗口 H 的那一块（同一组整像素边，红细线与圆环在两层里恰好互补）
      if (win.classList.contains('sd-top')) {
        const u = (x, y) => `${(x - ox) / s} ${(y - oy) / s}`
        holeD += `M${u(L, T)}L${u(R, T)}L${u(R, B)}L${u(L, B)}Z`
      }
    }
    hole.setAttribute('d', holeD)
  }
  const ro = new ResizeObserver(entries => { const e = entries[entries.length - 1].contentRect; size = [e.width, e.height]; layout() })
  ro.observe(root)
  layout()

  return {
    pause() { root.classList.add('sd-paused') },
    resume() { root.classList.remove('sd-paused') },
    destroy() { ro.disconnect(); root.remove() },
  }
}

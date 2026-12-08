// 织机 — a counterbalance floor loom, side elevation.
// Two heddle shafts hang from a rocking pulley: one rises as the other sinks, opening the
// shed. The warp layers pivot at the fell. The overslung beater swings back while the shed
// is open (the red shuttle on its race passes across, into the page) and beats as the
// shed crosses. The woven cloth runs from the fell into the product frame's left edge.
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const rad = (d) => (d * Math.PI) / 180
const deg = (r) => (r * 180) / Math.PI
const frames = (n, at) => Array.from({ length: n + 1 }, (_, i) => ({ offset: f(i / n), transform: at(i / n) }))
const svg = ([x, y, w, h], body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const ink = 'var(--ink)'
const paper = 'var(--canvas)'
const red = 'var(--accent)'
const pale = (d, extra = '') => `<path d="${d}" fill="${paper}"/><path d="${d}" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6"${extra}/>`

const PICK = 3 // seconds per pick: one beat, one shed change
const Y0 = 690 // warp plane
const FELL = [960, Y0]
const S = 40 // heddle travel each way
const XK = 640 // back shaft (centre); its cord hangs from the pulley's left
const XF = 688 // front shaft; cord from the pulley's right
const PUL = [664, 330] // counterbalance pulley; cord groove radius 24
const RG = 24
// Shed: front shaft up at t = 0 (open), level at the beat (t = PICK/2), down at t = PICK.
// Heddle offsets over one shed cycle (2 picks), u in [0, 1).
const dF = (u) => -S * Math.cos(rad(360 * u))
const dK = (u) => -dF(u)

// Beater: overslung from PIV straight above the fell, race top LB below it. It hangs plumb at
// the beat (reed at the fell, race lowest, shuttle well under the cloth) and swings back 180 px
// to x 780 while the shed is open, where the race meets the lower warp layer.
const PIV = [FELL[0], 148]
const LB = 593
const SWING = deg(Math.asin(180 / LB)) // 17.67°, + swings the race back toward the heddles
const beat = (u) => (SWING * (1 + Math.cos(rad(360 * u)))) / 2 // over one pick: back at 0, beat at ½

const warp = (id, x, d) => {
  const box = [x - 14, Y0 - 60, FELL[0] - x + 22, 120]
  return {
    id,
    box,
    svg: svg(box, `<rect x="${x - 10}" y="${Y0 - 2.5}" width="${FELL[0] - x + 12}" height="5" fill="${ink}"/>`),
    origin: FELL,
    period: 2 * PICK,
    easing: 'linear',
    keyframes: frames(96, (u) => `rotate(${f(-deg(Math.atan(d(u) / (FELL[0] - (id === 'warpK' ? XK : XF)))))}deg)`),
  }
}

const heddle = (id, x, d) => {
  const box = [x - 28, PUL[1] - 4, 56, Y0 + 116 - (PUL[1] - 4)]
  return {
    id,
    box,
    svg: svg(
      box,
      `<rect x="${x - 2}" y="${PUL[1]}" width="4" height="${Y0 - 110 - PUL[1]}" fill="${ink}"/>
<rect x="${x - 22}" y="${Y0 - 110}" width="44" height="220" data-role="accent2" fill="${ink}"/>
<rect x="${x - 12}" y="${Y0 - 84}" width="4" height="168" fill="${paper}"/>
<rect x="${x + 8}" y="${Y0 - 84}" width="4" height="168" fill="${paper}"/>`,
    ),
    origin: [x, Y0],
    period: 2 * PICK,
    easing: 'linear',
    keyframes: frames(96, (u) => `translate(0px, ${f(d(u))}px)`),
  }
}

const arcR = LB + 40
const arcAt = (a) => `${f(PIV[0] + arcR * Math.sin(rad(a)))} ${f(PIV[1] + arcR * Math.cos(rad(a)))}`
const arc = `M${arcAt(-SWING - 6)}A${arcR} ${arcR} 0 0 0 ${arcAt(6)}`
// The warp leaves the warp beam (r 70 at 300,820) along the tangent that meets the back
// roller's top (485, Y0).
const warpIn = (() => {
  const [cx, cy, r, px, py] = [300, 820, 70, 485, Y0]
  const d = Math.hypot(px - cx, py - cy)
  const a = Math.atan2(py - cy, px - cx) - Math.acos(r / d)
  return `${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`
})()
const pulBox = [PUL[0] - 74, PUL[1] - 74, 148, 148]
const beatBox = [PIV[0] - 30, PIV[1] - 24, 120, LB + 54]

export default {
  id: 'loom',
  title: '织机',
  static: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="var(--canvas)"/>
<circle cx="${PUL[0]}" cy="${PUL[1]}" r="200" fill="${ink}" fill-opacity=".06"/>
<path d="${arc}" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${warpIn}L485 ${Y0}H${XK}" fill="none" stroke="${ink}" stroke-width="5"/>
${pale('M458 930V104H1062V930H1026V140H494V930Z')}
${pale('M494 860H1026V886H494Z')}
<path d="M${PUL[0]} 140V${PUL[1]}" stroke="${ink}" stroke-width="6"/>
<circle cx="485" cy="${Y0 + 16}" r="16" fill="${ink}"/>
${pale('M230 930 262 852H338L370 930Z')}
<circle cx="300" cy="820" r="70" fill="${paper}"/>
<circle cx="300" cy="820" r="64" fill="none" stroke="${ink}" stroke-width="12"/>
<circle cx="300" cy="820" r="18" fill="${ink}"/>
<rect x="1028" y="${Y0 - 4}" width="34" height="30" fill="${ink}"/>
<rect x="${FELL[0]}" y="${Y0 - 6}" width="${1074 - FELL[0]}" height="12" fill="${ink}"/>
${pale('M1060 930V856H1500V930Z')}
<path d="M0 936H1600V1000H0Z" fill="${ink}" fill-opacity=".07"/>
<rect x="0" y="930" width="1600" height="6" fill="${ink}"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
</svg>`,
  parts: [
    warp('warpK', XK, dK),
    warp('warpF', XF, dF),
    heddle('heddleK', XK, dK),
    heddle('heddleF', XF, dF),
    {
      id: 'pulley',
      box: pulBox,
      svg: svg(
        pulBox,
        `<circle cx="${PUL[0]}" cy="${PUL[1]}" r="70" fill="${paper}"/>
<circle cx="${PUL[0]}" cy="${PUL[1]}" r="63" fill="none" stroke="${ink}" stroke-width="14"/>
<circle cx="${PUL[0]}" cy="${PUL[1]}" r="${RG}" fill="none" stroke="${ink}" stroke-width="4"/>
<path d="M${PUL[0] - 7} ${PUL[1] - 58}H${PUL[0] + 7}L${PUL[0] + 4} ${PUL[1] + 58}H${PUL[0] - 4}Z" fill="${ink}"/>
<circle cx="${PUL[0]}" cy="${PUL[1] - 46}" r="9" fill="${ink}"/>
<circle cx="${PUL[0]}" cy="${PUL[1]}" r="12" fill="${ink}"/>`,
      ),
      origin: PUL,
      period: 2 * PICK,
      easing: 'linear',
      // the pulley turns as the cords pay out: front shaft down = clockwise
      keyframes: frames(96, (u) => `rotate(${f(deg(dF(u) / RG))}deg)`),
    },
    {
      id: 'beater',
      box: beatBox,
      svg: svg(
        beatBox,
        `<path d="M${PIV[0] - 10} ${PIV[1]}H${PIV[0] + 10}L${PIV[0] + 17} ${PIV[1] + LB - 90}H${PIV[0] - 17}Z" fill="${ink}"/>
<rect x="${PIV[0] - 26}" y="${PIV[1] + LB - 114}" width="52" height="24" fill="${ink}"/>
${pale(`M${PIV[0] - 8} ${PIV[1] + LB - 87}H${PIV[0] + 8}V${PIV[1] + LB}H${PIV[0] - 8}Z`)}
<rect x="${PIV[0] - 26}" y="${PIV[1] + LB}" width="80" height="24" fill="${ink}"/>
<rect x="${PIV[0] + 10}" y="${PIV[1] + LB - 24}" width="44" height="24" fill="${red}"/>
<circle cx="${PIV[0]}" cy="${PIV[1]}" r="22" fill="${ink}"/>
<circle cx="${PIV[0]}" cy="${PIV[1]}" r="6" fill="${paper}"/>`,
      ),
      origin: PIV,
      period: PICK,
      easing: 'linear',
      keyframes: frames(72, (u) => `rotate(${f(beat(u))}deg)`),
    },
  ],
}

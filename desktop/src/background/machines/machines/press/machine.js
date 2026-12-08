// 轮转印刷机 — a rotary printing press, flat elevation.
// A paper web runs off the reel, through the nip between the plate cylinder (red plate on its rim, inked from above by
// the ink roller) and the impression cylinder, and down under the delivery roller, which lays it along the product
// frame's top edge. Every roll turns at the web's speed: surface speed = web speed for all five, so their periods
// follow their radii (reel 200 → 24 s, cylinders 100 → 12 s, ink and delivery rollers 50 → 6 s).
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const ink = 'var(--ink)', paper = 'var(--canvas)', red = 'var(--accent)'
const svg = ([x, y, w, h], body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const TAU = 2 * Math.PI
const box = (c, r) => [f(c[0] - r), f(c[1] - r), f(2 * r), f(2 * r)]
const pt = (c, r, a) => `${f(c[0] + r * Math.cos(a))} ${f(c[1] + r * Math.sin(a))}`
const turn = (deg) => [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: `rotate(${deg}deg)` }]

// ── layout (web centre line at y = 391 through the nip) ───────────────────────────
const V = (TAU * 100) / 12 // web speed, design px/s: the cylinders (r 100) turn once in 12 s
const WEB = 391
const RC = 100 // cylinders
const PLATE = [720, WEB - 3 - RC] // above the web
const IMPR = [720, WEB + 3 + RC] // below the web
const RR = 200 // reel (web centre line on its top): one full turn in 24 s at speed V (a whole turn, so the wrap is exact)
const REEL = [300, WEB + RR]
const RI = 50 // ink roller, on top of the plate cylinder
const INKR = [PLATE[0], PLATE[1] - RC - RI]
const RD = 47 // delivery roller; the web (6 thick) passes under it, centre line at RD + 3 = 50
const DELIV = [1146, 594 - 6 - RD] // web lies on the frame's border, which starts at y = 594

// periods from radius: angle per period must be a symmetry of the drawing (reel: 3 spokes)
const per = (r, sym, P) => { const deg = (V * P / r) * 180 / Math.PI; if (Math.abs(deg * sym / 360 - Math.round(deg * sym / 360)) > 1e-6) throw new Error(`press: r ${r} does not close in ${P}s`); return deg }
const degReel = per(RR, 1, 24), degCyl = per(RC, 1, 12), degInk = per(RI, 1, 6), degDel = per(RD + 3, 1, 6)

// web: off the reel's top, through the nip, a straight run to the delivery roller, round its lower left, along the frame
const exitX = PLATE[0] + 60
const d = [DELIV[0] - exitX, DELIV[1] - WEB], dl = Math.hypot(...d), rho = RD + 3
const alpha = Math.asin(rho / dl)
let T = null
for (const s of [1, -1]) {
  const th = Math.atan2(d[1], d[0]) + s * alpha, u = [Math.cos(th), Math.sin(th)]
  if (u[1] * d[0] - u[0] * d[1] > 0) { const L = Math.sqrt(dl * dl - rho * rho); T = [exitX + u[0] * L, WEB + u[1] * L] } // centre on the web's left
}
const web = `M${REEL[0]} ${WEB}H${exitX}L${f(T[0])} ${f(T[1])}A${rho} ${rho} 0 0 0 ${DELIV[0]} ${DELIV[1] + rho}H1483`

// ── parts ───────────────────────────────────────────────────────────────────────
const reelBox = box(REEL, RR + 2)
const spokes3 = Array.from({ length: 3 }, (_, i) => `<rect x="${REEL[0] - 7}" y="${REEL[1] - 62}" width="14" height="62" fill="${ink}" transform="rotate(${i * 120} ${REEL[0]} ${REEL[1]})"/>`).join('')
const rings = [172, 146, 120, 94].map((r) => `<circle cx="${REEL[0]}" cy="${REEL[1]}" r="${r}" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width="2"/>`).join('')
const reel = `<circle cx="${REEL[0]}" cy="${REEL[1]}" r="${RR - 3}" fill="${paper}"/>` +
  `<circle cx="${REEL[0]}" cy="${REEL[1]}" r="${RR - 3}" fill="${ink}" fill-opacity=".1" stroke="${ink}" stroke-width="6"/>${rings}` +
  `<circle cx="${REEL[0]}" cy="${REEL[1]}" r="68" fill="${paper}" stroke="${ink}" stroke-width="6"/>${spokes3}` +
  `<circle cx="${REEL[0]}" cy="${REEL[1]}" r="20" fill="${ink}"/><circle cx="${REEL[0]}" cy="${REEL[1]}" r="7" fill="${paper}"/>`

const plateBox = box(PLATE, RC + 2)
// the red plate: a 110° band on the rim
const a0 = -Math.PI / 2 - 0.96, a1 = -Math.PI / 2 + 0.96
const plate = `<circle cx="${PLATE[0]}" cy="${PLATE[1]}" r="${RC}" data-role="accent2" fill="${ink}"/>` +
  `<path d="M${pt(PLATE, RC, a0)}A${RC} ${RC} 0 0 1 ${pt(PLATE, RC, a1)}L${pt(PLATE, RC - 22, a1)}A${RC - 22} ${RC - 22} 0 0 0 ${pt(PLATE, RC - 22, a0)}Z" fill="${red}"/>` +
  `<circle cx="${PLATE[0]}" cy="${PLATE[1]}" r="${RC - 40}" fill="${paper}"/>` +
  `<path d="M${PLATE[0]} ${PLATE[1]}V${PLATE[1] + RC - 40}" stroke="${ink}" stroke-width="12"/>` +
  `<circle cx="${PLATE[0]}" cy="${PLATE[1]}" r="18" fill="${ink}"/><circle cx="${PLATE[0]}" cy="${PLATE[1]}" r="6" fill="${paper}"/>`

const imprBox = box(IMPR, RC + 2)
const spokes4 = Array.from({ length: 4 }, (_, i) => `<rect x="${IMPR[0] - 6}" y="${IMPR[1] - RC + 10}" width="12" height="${RC - 10}" fill="${ink}" transform="rotate(${45 + i * 90} ${IMPR[0]} ${IMPR[1]})"/>`).join('')
const impr = `<circle cx="${IMPR[0]}" cy="${IMPR[1]}" r="${RC - 3}" fill="${paper}"/>` +
  `<circle cx="${IMPR[0]}" cy="${IMPR[1]}" r="${RC - 3}" fill="${ink}" fill-opacity=".1" stroke="${ink}" stroke-width="6"/>${spokes4}` +
  `<circle cx="${IMPR[0]}" cy="${IMPR[1]}" r="24" fill="${ink}"/><circle cx="${IMPR[0]}" cy="${IMPR[1]}" r="8" fill="${paper}"/>`

const roller = (c, r) => `<circle cx="${c[0]}" cy="${c[1]}" r="${r}" fill="${ink}"/><circle cx="${c[0]}" cy="${c[1]}" r="${r - 14}" fill="${paper}"/>` +
  `<path d="M${c[0]} ${c[1]}V${c[1] + r - 14}" stroke="${ink}" stroke-width="10"/><circle cx="${c[0]}" cy="${c[1]}" r="9" fill="${ink}"/>`
const inkBox = box(INKR, RI + 2)
const delBox = box(DELIV, RD + 2)

export default {
  id: 'press',
  title: '轮转印刷机',
  static: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="var(--canvas)"/>
<path d="M560 40H880V930H560Z" fill="${ink}" fill-opacity=".1"/>
<path d="M560 930V40H880V930" fill="none" stroke="${ink}" stroke-width="6" stroke-linejoin="miter"/>
<path d="M560 40 880 930" stroke="${ink}" stroke-opacity=".45" stroke-width="2"/>
<circle cx="${PLATE[0]}" cy="${WEB}" r="300" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${REEL[0] - 20} ${REEL[1]}L${REEL[0] - 120} 930H${REEL[0] + 120}L${REEL[0] + 20} ${REEL[1]}Z" fill="${ink}" fill-opacity=".14"/>
<path d="M${INKR[0] - 80} ${INKR[1] - 70}H${INKR[0] + 30}L${INKR[0] - 10} ${INKR[1] - 30}H${INKR[0] - 80}Z" fill="${ink}"/>
<path d="${web}" fill="none" stroke="${ink}" stroke-width="6" stroke-linejoin="round"/>
<path d="M880 300H${DELIV[0]}V${DELIV[1]}" fill="none" stroke="${ink}" stroke-width="10"/>
<rect x="${DELIV[0] - 20}" y="276" width="40" height="48" fill="${ink}"/>
<rect x="1056" y="856" width="452" height="26" fill="${ink}"/>
<path d="M1100 882h40v48h-40zM1424 882h40v48h-40z" fill="${ink}"/>
<path d="M0 936H1600V1000H0Z" fill="${ink}" fill-opacity=".07"/>
<rect x="0" y="930" width="1600" height="6" fill="${ink}"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
</svg>`,
  parts: [
    { id: 'reel', box: reelBox, svg: svg(reelBox, reel), origin: REEL, period: 24, easing: 'linear', keyframes: turn(f(degReel)) },
    { id: 'impression', box: imprBox, svg: svg(imprBox, impr), origin: IMPR, period: 12, easing: 'linear', keyframes: turn(f(degCyl)) },
    { id: 'plate', box: plateBox, svg: svg(plateBox, plate), origin: PLATE, period: 12, easing: 'linear', keyframes: turn(f(-degCyl)) },
    { id: 'ink', box: inkBox, svg: svg(inkBox, roller(INKR, RI)), origin: INKR, period: 6, easing: 'linear', keyframes: turn(f(degInk)) },
    { id: 'delivery', box: delBox, svg: svg(delBox, roller(DELIV, RD)), origin: DELIV, period: 6, easing: 'linear', keyframes: turn(f(-degDel)) },
  ],
}

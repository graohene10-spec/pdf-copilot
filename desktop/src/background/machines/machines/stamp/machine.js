// 冲压机 — a C-frame crank press, side elevation.
// Motor → belt → flywheel and crank → connecting rod → ram → the red die strikes the
// product frame's top edge at bottom dead centre, then lifts. Nothing ever stops.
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

// Slider-crank. The crank turns clockwise; angle 0 is bottom dead centre.
const P = 4 // seconds per stroke
const C = [1280, 236] // crankshaft
const R = 56 // crank radius, stroke 112
const L = 236 // rod, crank pin to wrist pin
const pin0 = [C[0], C[1] + R]
const wrist0 = C[1] + R + L // 528; die face = wrist + 66 = 594 = top of the frame's border
const crank = (u) => {
  const a = rad(360 * u)
  const px = C[0] - R * Math.sin(a)
  const py = C[1] + R * Math.cos(a)
  const wy = py + Math.sqrt(L * L - (R * Math.sin(a)) ** 2)
  return { px, py, wy, tilt: deg(Math.atan2(px - C[0], wy - py)) }
}

// Belt from the motor pulley to a pulley behind the flywheel, on the crankshaft.
// Surface speeds match: the motor turns RB / RM = 2 times per stroke.
const M = [292, 806] // motor shaft
const RM = 46
const RB = 92
const belt = [1, -1].map((s) => {
  const dx = C[0] - M[0], dy = C[1] - M[1], d = Math.hypot(dx, dy)
  const n = Math.atan2(dy, dx) + s * (Math.PI / 2 + Math.asin((RB - RM) / d))
  return `M${f(M[0] + RM * Math.cos(n))} ${f(M[1] + RM * Math.sin(n))}L${f(C[0] + RB * Math.cos(n))} ${f(C[1] + RB * Math.sin(n))}`
}).join('')

const ring = (cx, cy, r, n, w, len, inner) =>
  Array.from({ length: n }, (_, i) => `<rect x="${cx - w / 2}" y="${cy - r}" width="${w}" height="${len}" fill="${ink}" transform="rotate(${(360 / n) * i + inner} ${cx} ${cy})"/>`).join('')

const cframe = 'M684 930 748 176H1390V324H968L912 380V800L968 856H1528V930Z' // crown ends hidden behind the flywheel
const motorBox = [M[0] - 50, M[1] - 50, 100, 100]
const flyBox = [C[0] - 154, C[1] - 154, 308, 308]
const ramBox = [1158, wrist0 - 108, 244, 178] // ram body reaches up into the guides; its top hides behind the flywheel
const rodBox = [1248, 258, 64, 302]

export default {
  id: 'stamp',
  title: '冲压机',
  static: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="var(--canvas)"/>
<circle cx="${M[0]}" cy="${M[1]}" r="230" fill="${ink}" fill-opacity=".06"/>
<circle cx="${C[0]}" cy="${C[1]}" r="206" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="${belt}" fill="none" stroke="${ink}" stroke-width="6"/>
<path d="M${M[0] - 70} 930 ${M[0] - 44} 862H${M[0] + 44}L${M[0] + 70} 930Z" fill="${ink}"/>
<circle cx="${M[0]}" cy="${M[1]}" r="74" data-role="accent2" fill="${ink}"/>
<path d="${cframe}" fill="${paper}"/>
<path d="${cframe}" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6" stroke-linejoin="miter"/>
<path d="M1176 321h32v123h-32zM1352 321h32v123h-32z" fill="${ink}"/>
<rect x="1056" y="856" width="452" height="26" fill="${ink}"/>
<path d="M0 936H1600V1000H0Z" fill="${ink}" fill-opacity=".07"/>
<rect x="0" y="930" width="1600" height="6" fill="${ink}"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
</svg>`,
  parts: [
    {
      id: 'motor',
      box: motorBox,
      svg: svg(
        motorBox,
        `<circle cx="${M[0]}" cy="${M[1]}" r="${RM}" fill="${paper}"/>
<circle cx="${M[0]}" cy="${M[1]}" r="${RM - 5}" fill="none" stroke="${ink}" stroke-width="10"/>
${ring(M[0], M[1], RM - 6, 3, 10, RM - 14, 0)}
<circle cx="${M[0]}" cy="${M[1]}" r="12" fill="${ink}"/>`,
      ),
      origin: M,
      period: P,
      easing: 'linear',
      keyframes: [
        { offset: 0, transform: 'rotate(0deg)' },
        { offset: 1, transform: `rotate(${360 * (RB / RM)}deg)` },
      ],
    },
    {
      id: 'ram',
      box: ramBox,
      svg: svg(
        ramBox,
        `<rect x="1212" y="${wrist0 - 104}" width="136" height="144" fill="${ink}"/>
<rect x="1164" y="${wrist0 + 36}" width="232" height="30" fill="${red}"/>`,
      ),
      origin: [C[0], wrist0],
      period: P,
      easing: 'linear',
      keyframes: frames(72, (u) => `translate(0px, ${f(crank(u).wy - wrist0)}px)`),
    },
    {
      id: 'flywheel',
      box: flyBox,
      svg: svg(
        flyBox,
        `<circle cx="${C[0]}" cy="${C[1]}" r="150" fill="${paper}"/>
<circle cx="${C[0]}" cy="${C[1]}" r="139" fill="none" stroke="${ink}" stroke-width="22"/>
${ring(C[0], C[1], 130, 6, 14, 100, 30)}
<path d="M${C[0] - 30} ${C[1]}L${C[0] - 18} ${pin0[1]}H${C[0] + 18}L${C[0] + 30} ${C[1]}Z" fill="${ink}"/>
<circle cx="${C[0]}" cy="${C[1]}" r="34" fill="${ink}"/>
<circle cx="${C[0]}" cy="${C[1]}" r="9" fill="${paper}"/>`,
      ),
      origin: C,
      period: P,
      easing: 'linear',
      keyframes: [
        { offset: 0, transform: 'rotate(0deg)' },
        { offset: 1, transform: 'rotate(360deg)' },
      ],
    },
    {
      id: 'rod',
      box: rodBox,
      svg: svg(
        rodBox,
        `<rect x="${C[0] - 16}" y="${pin0[1]}" width="32" height="${L}" fill="${ink}"/>
<circle cx="${C[0]}" cy="${pin0[1]}" r="30" fill="${ink}"/>
<circle cx="${C[0]}" cy="${wrist0}" r="24" fill="${ink}"/>
<circle cx="${C[0]}" cy="${pin0[1]}" r="10" fill="${paper}"/>
<circle cx="${C[0]}" cy="${wrist0}" r="8" fill="${paper}"/>`,
      ),
      origin: pin0,
      period: P,
      easing: 'linear',
      keyframes: frames(72, (u) => {
        const k = crank(u)
        return `translate(${f(k.px - pin0[0])}px, ${f(k.py - pin0[1])}px) rotate(${f(k.tilt)}deg)`
      }),
    },
  ],
}

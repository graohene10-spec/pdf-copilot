// 齿轮组 — a gear train with a Scotch yoke, flat elevation.
// The big wheel (48 teeth) drives the middle wheel (24) which drives the pinion (16): 1 : 2 : 3, each meshing pair
// counter-rotating. The pinion carries a crank pin running in the vertical slot of a yoke, so the yoke slides exactly
// sinusoidally (x = e·sin θ, no connecting rod) and its red pad taps the product frame's left edge once per pinion turn.
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const ink = 'var(--ink)', paper = 'var(--canvas)', red = 'var(--accent)'
const svg = ([x, y, w, h], body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const sample = (n, at) => Array.from({ length: n + 1 }, (_, i) => ({ offset: f(i / n), transform: at(i / n) }))
const TAU = 2 * Math.PI

// ── gear geometry (module m, straight-flank teeth) ───────────────────────────────
const m = 9
const pitchR = (z) => (m * z) / 2
/** Outline of a gear with z teeth about c; a tooth is centred on angle `rot` (radians, y down = clockwise). */
function gear([cx, cy], z, rot) {
  const rp = pitchR(z), ra = rp + m, rf = rp - 1.25 * m, p = TAU / z
  const hr = 0.3 * p, ht = 0.15 * p // half-angles of a tooth at the root and at the tip
  const pt = (r, a) => `${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`
  let d = `M${pt(rf, rot - p + hr)}`
  for (let i = 0; i < z; i++) {
    const a = rot + i * p
    d += `A${rf} ${rf} 0 0 1 ${pt(rf, a - hr)}L${pt(ra, a - ht)}A${ra} ${ra} 0 0 1 ${pt(ra, a + ht)}L${pt(rf, a + hr)}`
  }
  return d + 'Z'
}
const circle = ([cx, cy], r) => `M${f(cx - r)} ${f(cy)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
/** Tooth phase so that gear b meshes with gear a (a's phase already fixed): a's tooth meets b's gap on the line of centres. */
function meshPhase(ca, za, rota, cb, zb) {
  const psi = Math.atan2(cb[1] - ca[1], cb[0] - ca[0]), pitch = Math.PI * m
  const s = ((((psi - rota) * pitchR(za)) % pitch) + pitch) % pitch // arc from a's nearest tooth centre to the contact point
  return psi + Math.PI - (pitch / 2 - s) / pitchR(zb)
}

// ── layout ──────────────────────────────────────────────────────────────────────
const Z = [48, 24, 16]
const C3 = [826, 725] // pinion, level with the middle of the frame
const C2 = [C3[0] + 180 * Math.cos(Math.PI * 215 / 180), C3[1] + 180 * Math.sin(Math.PI * 215 / 180)]
const C1 = [C2[0] + 324 * Math.cos(Math.PI * 203 / 180), C2[1] + 324 * Math.sin(Math.PI * 203 / 180)]
const rot1 = Math.atan2(C2[1] - C1[1], C2[0] - C1[0])
const rot2 = meshPhase(C1, Z[0], rot1, C2, Z[1])
const rot3 = meshPhase(C2, Z[1], rot2, C3, Z[2])
const E = 46 // crank pin radius on the pinion: the yoke's stroke is 2E
const PAD_X = 1074 - E // pad face when the pin is straight up (mid-stroke); full stroke reaches the frame's border at 1074

// Speeds: the big wheel turns once in 24 s, the middle wheel once in 12 s (backwards), the pinion once in 8 s.
const P1 = 24, P2 = 12, P3 = 8

const box = (c, r) => [f(c[0] - r), f(c[1] - r), f(2 * r), f(2 * r)]
const g1Box = box(C1, pitchR(Z[0]) + m + 2)
const g2Box = box(C2, pitchR(Z[1]) + m + 2)
const g3Box = box(C3, pitchR(Z[2]) + m + 2)
const yokeBox = [C3[0] - 26, C3[1] - 76, PAD_X + 14 - (C3[0] - 26), 152]

// big wheel: pale web with six lightening holes, ink rim of teeth, ink hub
const holes1 = Array.from({ length: 6 }, (_, i) => circle([C1[0] + 128 * Math.cos(i * TAU / 6 + rot1), C1[1] + 128 * Math.sin(i * TAU / 6 + rot1)], 38)).join('')
const g1 = `<path d="${gear(C1, Z[0], rot1)}${circle(C1, pitchR(Z[0]) - 26)}" fill="${ink}" fill-rule="evenodd"/>` +
  `<path d="${circle(C1, pitchR(Z[0]) - 26)}${holes1}" fill="${paper}" fill-rule="evenodd"/>` +
  `<path d="${circle(C1, pitchR(Z[0]) - 26)}${holes1}" fill="${ink}" fill-opacity=".1" fill-rule="evenodd"/>` +
  `<circle cx="${f(C1[0])}" cy="${f(C1[1])}" r="56" fill="${ink}"/><circle cx="${f(C1[0])}" cy="${f(C1[1])}" r="14" fill="${paper}"/>`
// middle wheel: solid ink, four lightening holes
const holes2 = Array.from({ length: 4 }, (_, i) => circle([C2[0] + 60 * Math.cos(i * TAU / 4 + rot2), C2[1] + 60 * Math.sin(i * TAU / 4 + rot2)], 24)).join('')
const g2 = `<path d="${gear(C2, Z[1], rot2)}${holes2}" fill="${ink}" fill-rule="evenodd"/>` +
  `<circle cx="${f(C2[0])}" cy="${f(C2[1])}" r="12" fill="${paper}"/>`
// pinion: pale disc in an ink toothed rim, the crank pin straight up
const pin = [C3[0], C3[1] - E]
const g3 = `<path d="${gear(C3, Z[2], rot3)}${circle(C3, pitchR(Z[2]) - 22)}" fill="${ink}" fill-rule="evenodd"/>` +
  `<circle cx="${C3[0]}" cy="${C3[1]}" r="${pitchR(Z[2]) - 22}" fill="${paper}"/><circle cx="${C3[0]}" cy="${C3[1]}" r="${pitchR(Z[2]) - 22}" fill="${ink}" fill-opacity=".1"/>` +
  `<path d="M${C3[0] - 12} ${C3[1]}L${C3[0] - 9} ${pin[1]}H${C3[0] + 9}L${C3[0] + 12} ${C3[1]}Z" fill="${ink}"/>` +
  `<circle cx="${C3[0]}" cy="${C3[1]}" r="20" fill="${ink}"/><circle cx="${C3[0]}" cy="${C3[1]}" r="7" fill="${paper}"/>` +
  `<circle cx="${pin[0]}" cy="${pin[1]}" r="13" fill="${ink}"/><circle cx="${pin[0]}" cy="${pin[1]}" r="5" fill="${paper}"/>`
// yoke: an open slotted frame round the pin's path, a push bar through the guide, the red pad at the end
const SL = 15 // half width of the slot (pin radius 13 + clearance)
const yoke = `<path d="M${C3[0] - SL - 9} ${C3[1] - E - 30}H${C3[0] + SL + 9}V${C3[1] + E + 30}H${C3[0] - SL - 9}Z` +
  `M${C3[0] - SL} ${C3[1] - E - 21}V${C3[1] + E + 21}H${C3[0] + SL}V${C3[1] - E - 21}Z" fill="${ink}" fill-rule="evenodd"/>` +
  `<rect x="${C3[0] + SL + 9}" y="${C3[1] - 9}" width="${f(PAD_X - 18 - (C3[0] + SL + 9))}" height="18" fill="${ink}"/>` +
  `<rect x="${PAD_X - 18}" y="${C3[1] - 52}" width="18" height="104" fill="${red}"/>`

export default {
  id: 'gears',
  title: '齿轮组',
  static: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="var(--canvas)"/>
<path d="M90 236 640 120 1010 560 1010 930H250Z" fill="${ink}" fill-opacity=".06"/>
<path d="M${f(C1[0])} ${f(C1[1])}L${f(C2[0])} ${f(C2[1])}L${C3[0]} ${C3[1]}H1074" fill="none" stroke="${ink}" stroke-opacity=".45" stroke-width="2" stroke-dasharray="3 12"/>
<circle cx="${f(C1[0])}" cy="${f(C1[1])}" r="${pitchR(Z[0]) + 64}" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${f(C1[0] - 30)} ${f(C1[1] + pitchR(Z[0]) - 20)}L${f(C1[0] - 62)} 930H${f(C1[0] + 62)}L${f(C1[0] + 30)} ${f(C1[1] + pitchR(Z[0]) - 20)}Z" fill="${ink}" fill-opacity=".14"/>
<path d="M${f(C2[0] - 22)} ${f(C2[1] + pitchR(Z[1]) - 20)}L${f(C2[0] - 44)} 930H${f(C2[0] + 44)}L${f(C2[0] + 22)} ${f(C2[1] + pitchR(Z[1]) - 20)}Z" fill="${ink}" fill-opacity=".14"/>
<path d="M${f(C3[0] - 18)} ${f(C3[1] + pitchR(Z[2]) - 14)}L${f(C3[0] - 36)} 930H${f(C3[0] + 36)}L${f(C3[0] + 18)} ${f(C3[1] + pitchR(Z[2]) - 14)}Z" fill="${ink}" fill-opacity=".14"/>
<path d="M922 754 904 930h68L950 754Z" fill="${ink}" fill-opacity=".14"/>
<path d="M912 698h46v16h-46zM912 736h46v18h-46z" fill="${ink}"/>
<rect x="1056" y="856" width="452" height="26" data-role="accent2" fill="${ink}"/>
<path d="M1100 882h40v48h-40zM1424 882h40v48h-40z" fill="${ink}"/>
<path d="M0 936H1600V1000H0Z" fill="${ink}" fill-opacity=".07"/>
<rect x="0" y="930" width="1600" height="6" fill="${ink}"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
</svg>`,
  parts: [
    {
      id: 'wheel', box: g1Box, svg: svg(g1Box, g1), origin: C1.map(f), period: P1, easing: 'linear',
      keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }],
    },
    {
      id: 'middle', box: g2Box, svg: svg(g2Box, g2), origin: C2.map(f), period: P2, easing: 'linear',
      keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(-360deg)' }],
    },
    {
      id: 'pinion', box: g3Box, svg: svg(g3Box, g3), origin: C3, period: P3, easing: 'linear',
      keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }],
    },
    {
      // the pin starts straight up and turns clockwise: x = E·sin(2πu)
      id: 'yoke', box: yokeBox, svg: svg(yokeBox, yoke), origin: C3, period: P3, easing: 'linear',
      keyframes: sample(72, (u) => `translateX(${f(E * Math.sin(TAU * u))}px)`),
    },
  ],
}

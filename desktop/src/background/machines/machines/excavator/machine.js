// 斗轮挖掘机 — a bucket-wheel excavator, flat elevation.
// The wheel (8 red buckets) turns against the face of the bench in which the product frame lies,
// cutting upward; a pinion on the boom head drives its ring gear (30 : 10 teeth, so 12 s : 4 s).
// The spoil rides the boom conveyor down to the head drum and drops into the chute of the machinery
// house. One lump per bucket: 8 buckets per 12 s = one lump per 36 px at 24 px/s. The head drum's
// rim moves with the belt (r = v·8 s / 2π). The lumps appear from under the wheel and vanish into the
// ink of the chute, so the strip loops with translate only.
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const deg = (r) => (r * 180) / Math.PI
const rad = (d) => (d * Math.PI) / 180
const ink = 'var(--ink)', paper = 'var(--canvas)', red = 'var(--accent)'
const svg = ([x, y, w, h], body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const pt = (p) => `${f(p[0])} ${f(p[1])}`
const polar = (c, r, a) => [c[0] + r * Math.cos(rad(a)), c[1] + r * Math.sin(rad(a))] // a in degrees, y down
const poly = (pts) => `M${pts.map(pt).join('L')}Z`

// ── geometry ─────────────────────────────────────────────────────────────────
const GROUND = 930
const W = [1000, 404] // bucket-wheel hub
const RW = 150 // wheel rim (the wheel is an opaque disc out to here)
const RB = 178 // bucket tips: lowest point 582, clear of the frame's border (594)
const RF = 188 // the cut face, 10 px beyond the bucket tips
const R0 = [450, 716] // boom root pin, inside the machinery house
const BL = Math.hypot(W[0] - R0[0], W[1] - R0[1])
const u = [(W[0] - R0[0]) / BL, (W[1] - R0[1]) / BL] // along the boom, root → wheel
const nU = [u[1], -u[0]] // across the boom, pointing up
const B = (a, o) => [R0[0] + u[0] * a + nU[0] * o, R0[1] + u[1] * a + nU[1] * o] // boom coords → design
const ANG = deg(Math.atan2(u[1], u[0]))
const local = (body) => `<g transform="translate(${R0[0]} ${R0[1]}) rotate(${f(ANG)})">${body}</g>` // x = a, y = −o

const P_WHEEL = 12, BUCKETS = 8
const SPACING = 36, REPEAT = 2 * SPACING, P_BELT = 3 // two lump shapes alternate, so the pattern repeats every 72 px
const V = REPEAT / P_BELT // 24 px/s
if (Math.abs(V / SPACING - BUCKETS / P_WHEEL) > 1e-9) throw new Error('excavator: lumps ≠ buckets')
const P_DRUM = 8, RD = (V * P_DRUM) / (2 * Math.PI) // head drum: rim speed = belt speed
const OB = 34, BT = 8 // belt centre line above the boom axis, belt thickness
const A_CHUTE = 116 // the chute (solid ink) covers the belt for a ≤ this
const A_DRUM = 120
const DRUM = B(A_DRUM, OB - BT / 2 - RD)
const PIN_Z = 10, RING_Z = 30, PIN_R = 25, RING_R = 75 // module 5
const PINION = [W[0] - u[0] * (PIN_R + RING_R), W[1] - u[1] * (PIN_R + RING_R)]
const ALPHA = deg(Math.atan2(PINION[1] - W[1], PINION[0] - W[0])) // line of centres, seen from the hub

// ── static drawing ───────────────────────────────────────────────────────────
// The bench: its face is the wheel's cut (radius RF about the hub), then a slope down past the frame.
const A_TOP = deg(Math.asin((236 - W[1]) / RF)), TOP = polar(W, RF, A_TOP) // where the face meets the bench top (y 236)
const A_BOT = 60, FOOT = polar(W, RF, A_BOT)
const SLOPE = [[1040, 600], [1010, GROUND]]
const xl = (y) => {
  if (y <= FOOT[1]) return W[0] + Math.sqrt(RF * RF - (y - W[1]) ** 2)
  if (y <= SLOPE[0][1]) return FOOT[0] + ((SLOPE[0][0] - FOOT[0]) * (y - FOOT[1])) / (SLOPE[0][1] - FOOT[1])
  return SLOPE[0][0] + ((SLOPE[1][0] - SLOPE[0][0]) * (y - SLOPE[0][1])) / (SLOPE[1][1] - SLOPE[0][1])
}
const bench = `M${pt(TOP)}H1600V${GROUND}H${SLOPE[1][0]}L${pt(SLOPE[0])}L${pt(FOOT)}A${RF} ${RF} 0 0 0 ${pt(TOP)}ZM1080 600V850H1480V600Z`
const strata = (() => {
  let d = ''
  for (let y = 266; y < GROUND; y += 30) {
    const x0 = xl(y) + 8
    if (y > 588 && y < 862) d += `M${f(x0)} ${y}H1068M1492 ${y}H1600`
    else d += `M${f(x0)} ${y}H1600`
  }
  return d
})()
const seam = (() => { // a darker stratum the wheel is working
  const y0 = 440, y1 = 470, pts = []
  for (let y = y0; y <= y1; y += 5) pts.push([xl(y), y])
  return `M1600 ${y0}L${pts.map(pt).join('L')}L1600 ${y1}Z`
})()
const NEXT = RF + 34, A_NEXT = deg(Math.asin((252 - W[1]) / NEXT)) // the next slice, starting just under the bench top
const nextCut = `M${pt(polar(W, NEXT, A_NEXT))}A${NEXT} ${NEXT} 0 0 1 ${pt(polar(W, NEXT, 50))}`

// boom truss (boom coords): chords at o = ±22, Warren web, narrowing into the wheel's hub
const truss = (() => {
  const a1 = BL, top = 22, bot = -22
  let web = ''
  const step = 44
  for (let a = 20, i = 0; a < a1 - 60; a += step, i++) web += `M${a} ${i % 2 ? -top : -bot}L${a + step} ${i % 2 ? -bot : -top}`
  return `<path d="M-30 ${-top - 4}H${a1}V${-top + 4}H-30ZM-30 ${-bot - 4}H${a1}V${-bot + 4}H-30Z" fill="${ink}"/>
<path d="${web}" fill="none" stroke="${ink}" stroke-width="5"/>`
})()
const belt = (() => {
  let idlers = ''
  for (let a = A_DRUM + 30; a < BL - 120; a += 40) idlers += `M${a} ${-(OB - BT / 2)}V${-26}`
  return `<rect x="${A_DRUM}" y="${-(OB + BT / 2)}" width="${f(BL - A_DRUM)}" height="${BT}" fill="${ink}"/>
<path d="${idlers}" fill="none" stroke="${ink}" stroke-width="2"/>
<path d="M${A_DRUM} ${f(-(OB - BT - 2 * RD) + 2)}H${f(BL - 140)}" fill="none" stroke="${ink}" stroke-opacity=".45" stroke-width="2"/>`
})()

const APEX = [404, 186]
const CW_END = [120, 588] // counterweight boom end
const MAST_FEET = [[316, 640], [476, 612]]
const stays = [B(380, 26), B(560, 26)]
const chute = poly([B(-10, 0), B(A_CHUTE, 0), B(A_CHUTE, 70), B(-10, 70)])

const staticSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="${paper}"/>
<rect x="0" y="${GROUND}" width="1600" height="${1000 - GROUND}" fill="${ink}" fill-opacity=".07"/>
<circle cx="${W[0]}" cy="${W[1]}" r="205" fill="${ink}" fill-opacity=".06"/>
<path d="${bench}" fill="${ink}" fill-opacity=".1" fill-rule="evenodd"/>
<path d="${seam}" fill="${ink}" fill-opacity=".12"/>
<path d="${strata}" fill="none" stroke="${ink}" stroke-opacity=".22" stroke-width="1.5"/>
<path d="${nextCut}" fill="none" stroke="${ink}" stroke-opacity=".45" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${pt(TOP)}H1600" fill="none" stroke="${ink}" stroke-width="4"/>
<path d="M${pt(FOOT)}A${RF} ${RF} 0 0 0 ${pt(TOP)}" fill="none" stroke="${ink}" stroke-width="4"/>
<path d="M${W[0]} ${W[1]}V${GROUND}" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${pt(APEX)}L${pt(CW_END)}M${pt(APEX)}L${pt(stays[0])}M${pt(APEX)}L${pt(stays[1])}" fill="none" stroke="${ink}" stroke-width="4"/>
<path d="M${pt(MAST_FEET[0])}L${APEX[0] - 6} ${APEX[1] + 14}M${pt(MAST_FEET[1])}L${APEX[0] + 6} ${APEX[1] + 14}M332 500H446M352 360H428" fill="none" stroke="${ink}" stroke-width="12"/>
<path d="M332 500L428 360M446 500L352 360" fill="none" stroke="${ink}" stroke-opacity=".45" stroke-width="2"/>
<path d="M${APEX[0] - 20} ${APEX[1] - 4}h40l-8 26h-24z" fill="${ink}"/><circle cx="${APEX[0]}" cy="${APEX[1] + 6}" r="7" fill="${paper}"/>
<path d="M300 652L${CW_END[0] + 10} ${CW_END[1] - 12}L${CW_END[0] + 16} ${CW_END[1] + 12}L300 676Z" fill="${ink}"/>
<path d="M${CW_END[0] - 50} ${CW_END[1]}h110v104h-110z" data-role="accent2" fill="${ink}"/>
<path d="M${CW_END[0] - 50} ${CW_END[1] + 34}h110M${CW_END[0] - 50} ${CW_END[1] + 68}h110" fill="none" stroke="${paper}" stroke-width="3"/>
${local(truss + belt)}
<path d="M230 836V650L262 624H440L${pt(B(A_CHUTE, 0))}L600 690V836Z" fill="${ink}"/>
<path d="${chute}" fill="${ink}"/>
<rect x="262" y="676" width="44" height="30" fill="${paper}"/>
<path d="M290 836H570L596 872H264Z" fill="${ink}"/>
<rect x="196" y="872" width="468" height="58" rx="29" fill="${ink}"/>
${[0, 1, 2, 3, 4, 5, 6].map((i) => `<circle cx="${244 + i * 62}" cy="901" r="13" fill="${paper}"/>`).join('')}
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
<rect x="0" y="${GROUND}" width="1600" height="6" fill="${ink}"/>
</svg>`

// ── moving parts ─────────────────────────────────────────────────────────────
// Lumps of spoil on the belt (boom coords), centred at a = 108 + 36k at t = 0.
const lumpA = (a) => `M${a - 12} ${-(OB + BT / 2)}l3 -11l9 -5l10 2l4 9l-1 5z`
const lumpB = (a) => `M${a - 8} ${-(OB + BT / 2)}l2 -8l8 -2l6 5l0 5z`
let lumps = ''
for (let k = 0, a = 108; a <= 612; k++, a += SPACING) lumps += k % 2 ? lumpB(a) : lumpA(a)
// The strip is laid out unrotated (boom coords, offset to R0) in a thin box; every keyframe carries the
// boom's constant rotate() about R0 and slides the strip along it.
const lumpBox = [R0[0] + 90, R0[1] - (OB + BT / 2 + 22), 630 - 90, 24]

// Head drum, 4 spokes.
const disc = (c, r, spokes, rim) => {
  let s = `<circle cx="${f(c[0])}" cy="${f(c[1])}" r="${f(r)}" fill="${paper}"/><circle cx="${f(c[0])}" cy="${f(c[1])}" r="${f(r - rim / 2)}" fill="none" stroke="${ink}" stroke-width="${rim}"/>`
  for (let i = 0; i < spokes; i++) s += `<rect x="${f(c[0] - 4)}" y="${f(c[1] - r + rim)}" width="8" height="${f(r - rim)}" fill="${ink}" transform="rotate(${(360 / spokes) * i} ${f(c[0])} ${f(c[1])})"/>`
  return s + `<circle cx="${f(c[0])}" cy="${f(c[1])}" r="${f(Math.max(6, r * 0.3))}" fill="${ink}"/>`
}
const drumBox = [Math.floor(DRUM[0] - RD - 1), Math.floor(DRUM[1] - RD - 1), Math.ceil(2 * RD + 2), Math.ceil(2 * RD + 2)]

// Gear teeth: trapezoids around centre c, tooth k centred at a0 + k·360/z.
const teeth = (c, z, root, tip, a0) => {
  const p = 360 / z
  let d = ''
  for (let k = 0; k < z; k++) {
    const a = a0 + k * p
    d += poly([polar(c, root - 1, a - p * 0.32), polar(c, tip, a - p * 0.18), polar(c, tip, a + p * 0.18), polar(c, root - 1, a + p * 0.32)])
  }
  return d
}

// The wheel: buckets travel with decreasing angle (anticlockwise on screen), lip leading.
const bucket = (a) => poly([polar(W, RW - 8, a + 12), polar(W, RB - 6, a + 10), polar(W, RB, a - 5), polar(W, RW + 4, a - 13)])
const lip = (a) => `M${pt(polar(W, RB, a - 5))}L${pt(polar(W, RW + 4, a - 13))}`
const BA = Array.from({ length: BUCKETS }, (_, k) => 22.5 + k * (360 / BUCKETS))
const wheelBody = `
<circle cx="${W[0]}" cy="${W[1]}" r="${RW}" fill="${paper}"/>
${BA.map((a) => `<path d="${bucket(a)}" fill="${red}"/>`).join('')}
<path d="${BA.map(lip).join('')}" fill="none" stroke="${ink}" stroke-width="7"/>
<circle cx="${W[0]}" cy="${W[1]}" r="${RW - 7}" fill="none" stroke="${ink}" stroke-width="14"/>
${BA.map((a) => `<path d="M${pt(polar(W, 70, a - 22.5))}L${pt(polar(W, RW - 10, a - 22.5))}" stroke="${ink}" stroke-width="10"/>`).join('')}
<circle cx="${W[0]}" cy="${W[1]}" r="${RING_R - 6}" fill="${ink}"/>
<path d="${teeth(W, RING_Z, RING_R - 6, RING_R + 5, ALPHA + 180 / RING_Z)}" fill="${ink}"/>
<circle cx="${W[0]}" cy="${W[1]}" r="50" fill="${paper}"/>
<circle cx="${W[0]}" cy="${W[1]}" r="24" fill="${ink}"/><circle cx="${W[0]}" cy="${W[1]}" r="8" fill="${paper}"/>`
const wheelBox = [W[0] - RB - 4, W[1] - RB - 4, 2 * (RB + 4), 2 * (RB + 4)]

const pinionBody = `<circle cx="${f(PINION[0])}" cy="${f(PINION[1])}" r="${PIN_R - 5}" fill="${ink}"/>
<path d="${teeth(PINION, PIN_Z, PIN_R - 5, PIN_R + 5, ALPHA + 180)}" fill="${ink}"/>
<circle cx="${f(PINION[0])}" cy="${f(PINION[1])}" r="7" fill="${paper}"/>`
const pinionBox = [Math.floor(PINION[0] - PIN_R - 7), Math.floor(PINION[1] - PIN_R - 7), 2 * PIN_R + 15, 2 * PIN_R + 15]

const turn = (deg) => [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: `rotate(${deg}deg)` }]

export default {
  id: 'excavator',
  title: '斗轮挖掘机',
  static: staticSvg,
  parts: [
    {
      id: 'spoil', box: lumpBox, svg: svg(lumpBox, `<g transform="translate(${R0[0]} ${R0[1]})"><path d="${lumps}" fill="${ink}"/></g>`),
      origin: R0, period: P_BELT, easing: 'linear',
      keyframes: [{ offset: 0, transform: `rotate(${f(ANG)}deg) translate(0px, 0px)` }, { offset: 1, transform: `rotate(${f(ANG)}deg) translate(${-REPEAT}px, 0px)` }],
    },
    {
      id: 'head-drum', box: drumBox, svg: svg(drumBox, disc(DRUM, RD, 4, 7)),
      origin: [f(DRUM[0]), f(DRUM[1])], period: P_DRUM, easing: 'linear', keyframes: turn(-360),
    },
    {
      id: 'wheel', box: wheelBox, svg: svg(wheelBox, wheelBody),
      origin: W, period: P_WHEEL, easing: 'linear', keyframes: turn(-360),
    },
    {
      id: 'pinion', box: pinionBox, svg: svg(pinionBox, pinionBody),
      origin: [f(PINION[0]), f(PINION[1])], period: (P_WHEEL * PIN_Z) / RING_Z, easing: 'linear', keyframes: turn(360),
    },
  ],
}

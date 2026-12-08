// 抽油机 — a beam pumpjack (nodding donkey), flat elevation.
// Motor → belt → gearbox sheave → [reducer] → cranks with counterweights → pitman → walking beam,
// which nods about the saddle bearing → the red horsehead → bridle → carrier bar → polished rod →
// plunger, which strokes in the cut-away pump barrel standing on the product frame. The frame lies
// below the ground like the reservoir the well draws from.
// Kinematics are solved exactly (four-bar linkage), and the carrier rises and falls by the wire
// wrapped on the horsehead arc: Δy = R_h·Δβ. Sheave surface speeds match (radius 2:1, period 3 s : 6 s).
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const deg = (r) => (r * 180) / Math.PI
const rad = (d) => (d * Math.PI) / 180
const ink = 'var(--ink)', paper = 'var(--canvas)', red = 'var(--accent)'
const svg = ([x, y, w, h], body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const sample = (n, at) => Array.from({ length: n + 1 }, (_, i) => ({ offset: f(i / n), transform: at(i / n) }))
const box = (pts, pad) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); const x = Math.floor(Math.min(...xs) - pad), y = Math.floor(Math.min(...ys) - pad); return [x, y, Math.ceil(Math.max(...xs) + pad) - x, Math.ceil(Math.max(...ys) + pad) - y] }

// ── geometry ─────────────────────────────────────────────────────────────────
const SURFACE = 594 // ground level = top of the product frame's border
const P = 12 // s per stroke (crank turn)
const WIRE = 1140 // the bridle and polished rod hang on this vertical, over the frame's left part
const RH = 270 // horsehead face radius about the pivot
const AR = 250 // rear arm: pivot → equalizer bearing
const R = 42 // crank radius (pin circle)
const HEAD = [-22, 14] // horsehead extent, degrees about the beam axis (up, down)
const DROP = 250 // crank shaft below the pivot
const LP = Math.hypot(R, DROP) // pitman: the beam is level when the crank pin is level with the shaft
// Rocker amplitude: the linkage only depends on R, AR, DROP, so solve it once about a pivot at the origin.
function rocker(th) {
  const c = [-AR + R * Math.cos(th), DROP + R * Math.sin(th)]
  let b = 0
  for (let i = 0; i < 30; i++) {
    const e = [-AR * Math.cos(b), -AR * Math.sin(b)], dx = e[0] - c[0], dy = e[1] - c[1]
    b -= (dx * dx + dy * dy - LP * LP) / (2 * (dx * AR * Math.sin(b) - dy * AR * Math.cos(b)))
  }
  return b
}
const BMAX = Math.max(...Array.from({ length: 720 }, (_, i) => Math.abs(rocker((2 * Math.PI * i) / 720))))
const STROKE0 = 2 * RH * BMAX
// Vertical budget, from the frame's top edge up: barrel (stroke + plunger + cap) → carrier travel → head's lower tip.
const PIV_Y = Math.floor(SURFACE - 78 - 2 * STROKE0 - RH * Math.sin(rad(HEAD[1]) + BMAX))
const PIV = [WIRE + 8 - RH, PIV_Y] // saddle bearing (walking beam pivot); the wire hangs 8 px inside the face
const G = [PIV[0] - AR, PIV[1] + DROP] // crank shaft, under the equalizer
const CW = 104 // crank counterweight outer radius
const SHEAVE_G = [G[0] - 146, G[1] + 22], RG = 42 // gearbox input sheave
const MOTOR = [G[0] - 330, SURFACE - 64], RM = 21 // motor sheave

// Four-bar: crank G–C (R), pitman C–E (LP), rocker P–E (AR). β > 0 tips the head down.
const pin = (th) => [G[0] + R * Math.cos(th), G[1] + R * Math.sin(th)]
const eq = (b) => [PIV[0] - AR * Math.cos(b), PIV[1] - AR * Math.sin(b)]
function beta(th) {
  const c = pin(th)
  // |eq(b) − c| = LP, solved by Newton from the level pose
  let b = 0
  for (let i = 0; i < 30; i++) {
    const e = eq(b), dx = e[0] - c[0], dy = e[1] - c[1], g = dx * dx + dy * dy - LP * LP
    const de = [AR * Math.sin(b), -AR * Math.cos(b)]
    b -= g / (2 * (dx * de[0] + dy * de[1]))
  }
  return b
}
const TH0 = 0 // crank pin level with the shaft at t = 0: beam level
const state = (s) => {
  const th = TH0 + 2 * Math.PI * s, b = beta(th), c = pin(th), e = eq(b)
  return { th, b, c, e, rod: deg(Math.atan2(e[0] - c[0], c[1] - e[1])) }
}
const s0 = state(0)
const BSOLVED = Math.max(...Array.from({ length: 720 }, (_, i) => Math.abs(state(i / 720).b)))
if (BSOLVED > BMAX) throw new Error(`pumpjack: beam swings ${deg(BSOLVED)}° > budget ${deg(BMAX)}°`)
const STROKE = 2 * RH * BMAX // carrier travel budget (wire wrap: Δy = R_h·Δβ)

// Rod string (reference: beam level). Carrier bar clears the head's lower tip; plunger inside the barrel.
const LOWTIP = PIV[1] + RH * Math.sin(rad(HEAD[1]) + BMAX)
const CARRIER0 = LOWTIP + 12 + STROKE / 2 // carrier bar top at mid stroke
const CAP = CARRIER0 + STROKE / 2 + 12 + 8 // barrel cap: just below the carrier's lowest
const BARREL = { x: WIRE - 26, w: 52, top: f(CAP), bot: SURFACE } // cut-away pump barrel on the frame
const PLUNGER0 = CAP + 14 + 4 + STROKE / 2 // plunger top at mid stroke
if (PLUNGER0 + STROKE / 2 + 20 > SURFACE - 2) throw new Error('pumpjack: barrel too short')
const carrier = (s) => CARRIER0 + RH * state(s).b

// ── static drawing ───────────────────────────────────────────────────────────
function hatch(x0, y0, x1, y1, step, holes) {
  // 45° hatch lines clipped to the rectangle, skipping the given holes (rectangles)
  let d = ''
  for (let k = x0 - (y1 - y0); k < x1; k += step) {
    // line x = k + (y − y0), y from y0 to y1
    let ya = Math.max(y0, y0 + (x0 - k)), yb = Math.min(y1, y0 + (x1 - k))
    if (yb <= ya) continue
    let segs = [[ya, yb]]
    for (const [hx0, hy0, hx1, hy1] of holes) {
      const next = []
      for (const [a, b] of segs) {
        // part of the line inside the hole: y with hx0 < k + y − y0 < hx1 and hy0 < y < hy1
        const ia = Math.max(a, hy0, hx0 - k + y0), ib = Math.min(b, hy1, hx1 - k + y0)
        if (ib <= ia) { next.push([a, b]); continue }
        if (ia > a) next.push([a, ia]); if (ib < b) next.push([ib, b])
      }
      segs = next
    }
    for (const [a, b] of segs) if (b - a > 2) d += `M${f(k + a - y0)} ${f(a)}L${f(k + b - y0)} ${f(b)}`
  }
  return d
}
const FRAME_OUT = [1074, 594, 1486, 856]
const headPath = (() => { // horsehead: an annular sector on the beam's nose, face radius RH
  const a0 = rad(HEAD[0]), a1 = rad(HEAD[1]), ri = RH - 66
  const p = (r, a) => `${f(PIV[0] + r * Math.cos(a))} ${f(PIV[1] + r * Math.sin(a))}`
  return `M${p(ri, a0)}L${p(RH, a0)}A${RH} ${RH} 0 0 1 ${p(RH, a1)}L${p(ri, a1)}A${ri} ${ri} 0 0 0 ${p(ri, a0)}Z`
})()
const arcDash = (() => { const a = rad(-12) - BMAX, b = rad(12) + BMAX; return `M${f(PIV[0] + (RH + 26) * Math.cos(a))} ${f(PIV[1] + (RH + 26) * Math.sin(a))}A${RH + 26} ${RH + 26} 0 0 1 ${f(PIV[0] + (RH + 26) * Math.cos(b))} ${f(PIV[1] + (RH + 26) * Math.sin(b))}` })()
// belt: outer tangents of the two sheaves
const belt = [1, -1].map((sg) => {
  const dx = SHEAVE_G[0] - MOTOR[0], dy = SHEAVE_G[1] - MOTOR[1], d = Math.hypot(dx, dy)
  const n = Math.atan2(dy, dx) + sg * (Math.PI / 2 + Math.asin((RG - RM) / d))
  return `M${f(MOTOR[0] + RM * Math.cos(n))} ${f(MOTOR[1] + RM * Math.sin(n))}L${f(SHEAVE_G[0] + RG * Math.cos(n))} ${f(SHEAVE_G[1] + RG * Math.sin(n))}`
}).join('')

const staticSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="${paper}"/>
<path d="M0 ${SURFACE}H1600V1000H0ZM1080 600V850H1480V600Z" fill="${ink}" fill-opacity=".07" fill-rule="evenodd"/>
<path d="${hatch(0, SURFACE + 6, 1600, 1000, 22, [[FRAME_OUT[0] - 6, FRAME_OUT[1], FRAME_OUT[2] + 6, FRAME_OUT[3] + 6]])}" fill="none" stroke="${ink}" stroke-opacity=".2" stroke-width="1.5"/>
<circle cx="${G[0]}" cy="${G[1]}" r="190" fill="${ink}" fill-opacity=".06"/>
<circle cx="${G[0]}" cy="${G[1]}" r="${CW + 18}" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="${arcDash}" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${PIV[0]} ${PIV[1]}L${f(PIV[0] + (RH + 60) * Math.cos(-BMAX))} ${f(PIV[1] + (RH + 60) * Math.sin(-BMAX))}M${PIV[0]} ${PIV[1]}L${f(PIV[0] + (RH + 60) * Math.cos(BMAX))} ${f(PIV[1] + (RH + 60) * Math.sin(BMAX))}M${PIV[0]} ${PIV[1]}L${f(PIV[0] - AR - 70)} ${PIV[1]}" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width="1.5"/>
<path d="M${PIV[0] - 96} ${SURFACE - 16}L${PIV[0] - 8} ${PIV[1] + 16}M${PIV[0] + 96} ${SURFACE - 16}L${PIV[0] + 8} ${PIV[1] + 16}M${f(PIV[0] - 96 + 88 * 0.3)} ${f(SURFACE - 16 - (SURFACE - 32 - PIV[1]) * 0.3)}H${f(PIV[0] + 96 - 88 * 0.3)}M${f(PIV[0] - 96 + 88 * 0.65)} ${f(SURFACE - 16 - (SURFACE - 32 - PIV[1]) * 0.65)}H${f(PIV[0] + 96 - 88 * 0.65)}" fill="none" stroke="${ink}" stroke-width="12"/>
<path d="M${PIV[0] - 24} ${PIV[1] + 2}h48l-10 26h-28z" fill="${ink}"/>
<path d="${belt}" fill="none" stroke="${ink}" stroke-width="6"/>
<path d="M${MOTOR[0] - 54} ${SURFACE - 16}V${MOTOR[1] - 34}h84v${SURFACE - 16 - (MOTOR[1] - 34)}z" data-role="accent2" fill="${ink}"/>
<path d="M${G[0] - 76} ${SURFACE - 16}L${G[0] - 44} ${G[1] + 48}H${G[0] + 44}L${G[0] + 76} ${SURFACE - 16}Z" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6" stroke-linejoin="miter"/>
<path d="M${G[0] - 182} ${G[1] + 60}V${G[1] - 16}L${G[0] - 136} ${G[1] - 50}H${G[0] + 54}V${G[1] + 60}Z" fill="${paper}"/>
<path d="M${G[0] - 182} ${G[1] + 60}V${G[1] - 16}L${G[0] - 136} ${G[1] - 50}H${G[0] + 54}V${G[1] + 60}Z" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6" stroke-linejoin="miter"/>
<path d="M${MOTOR[0] - 90} ${SURFACE - 16}H${PIV[0] + 140}V${SURFACE}H${MOTOR[0] - 90}Z" fill="${ink}"/>
<path d="M${WIRE} ${BARREL.top - 20}V${BARREL.top}" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width="2"/>
<rect x="${BARREL.x}" y="${BARREL.top}" width="${BARREL.w}" height="${BARREL.bot - BARREL.top}" fill="${ink}" fill-opacity=".13"/>
<path d="M${BARREL.x} ${BARREL.top}V${BARREL.bot}M${BARREL.x + BARREL.w} ${BARREL.top}V${BARREL.bot}" fill="none" stroke="${ink}" stroke-width="6"/>
<path d="M${BARREL.x - 12} ${BARREL.top}h${BARREL.w / 2 - 4 + 12}v14h-${BARREL.w / 2 - 4 + 12}zM${WIRE + 4} ${BARREL.top}h${BARREL.w / 2 - 4 + 12}v14h-${BARREL.w / 2 - 4 + 12}z" fill="${ink}"/>
<path d="M${BARREL.x + BARREL.w} ${BARREL.bot - 70}h60v14h-60z" fill="${ink}"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
<rect x="0" y="${SURFACE}" width="1074" height="6" fill="${ink}"/>
<rect x="1486" y="${SURFACE}" width="114" height="6" fill="${ink}"/>
</svg>`

// ── moving parts ─────────────────────────────────────────────────────────────
const sheave = ([cx, cy], r, spokes) => {
  const rim = Math.max(8, Math.round(r * 0.22))
  let s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${paper}"/><circle cx="${cx}" cy="${cy}" r="${f(r - rim / 2)}" fill="none" stroke="${ink}" stroke-width="${rim}"/>`
  for (let i = 0; i < spokes; i++) s += `<rect x="${cx - 4}" y="${cy - r + rim}" width="8" height="${r - rim}" fill="${ink}" transform="rotate(${(360 / spokes) * i} ${cx} ${cy})"/>`
  return s + `<circle cx="${cx}" cy="${cy}" r="${f(Math.max(6, r * 0.3))}" fill="${ink}"/>`
}
const discBox = ([cx, cy], r) => [cx - r, cy - r, 2 * r, 2 * r]

// crank (reference: pin at the top). Arm runs through the shaft to the counterweight below.
// Crank arm drawn with the pin straight up; the counterweight rides the same arm beyond the pin, so it
// falls while the head lifts the rod (that is what it is for).
const sector = (r0, r1, half) => {
  const p = (r, a) => `${f(G[0] + r * Math.sin(rad(a)))} ${f(G[1] - r * Math.cos(rad(a)))}`
  return `M${p(r0, -half)}L${p(r1, -half)}A${r1} ${r1} 0 0 1 ${p(r1, half)}L${p(r0, half)}A${r0} ${r0} 0 0 0 ${p(r0, -half)}Z`
}
const crankBody = `
<path d="M${G[0] - 15} ${G[1] + 24}h30v${-(24 + CW - 8)}h-30z" fill="${ink}"/>
<path d="${sector(R + 18, CW, 40)}" fill="${ink}"/>
<circle cx="${G[0]}" cy="${G[1]}" r="22" fill="${ink}"/><circle cx="${G[0]}" cy="${G[1]}" r="7" fill="${paper}"/>
<circle cx="${G[0]}" cy="${G[1] - R}" r="15" fill="${paper}"/><circle cx="${G[0]}" cy="${G[1] - R}" r="9" fill="${ink}"/>`
const crankBox = discBox(G, CW + 2)
const crankSvg = `<g transform="rotate(${f(deg(TH0) + 90)} ${G[0]} ${G[1]})">${crankBody}</g>`

// pitman (reference pose at t = 0): from the crank pin up to the equalizer
const c0 = s0.c, e0 = s0.e
// pitman, drawn in its t = 0 pose (crank pin c0 → equalizer bearing e0), 18 px wide, eyes at both ends
const pn = (() => { const dx = e0[0] - c0[0], dy = e0[1] - c0[1], l = Math.hypot(dx, dy); return [(-dy / l) * 9, (dx / l) * 9] })()
const pitmanBody = `<path d="M${f(c0[0] + pn[0])} ${f(c0[1] + pn[1])}L${f(e0[0] + pn[0])} ${f(e0[1] + pn[1])}L${f(e0[0] - pn[0])} ${f(e0[1] - pn[1])}L${f(c0[0] - pn[0])} ${f(c0[1] - pn[1])}Z" fill="${ink}"/>
<circle cx="${f(e0[0])}" cy="${f(e0[1])}" r="14" fill="${ink}"/><circle cx="${f(e0[0])}" cy="${f(e0[1])}" r="6" fill="${paper}"/>
<circle cx="${f(c0[0])}" cy="${f(c0[1])}" r="10" fill="${paper}"/><circle cx="${f(c0[0])}" cy="${f(c0[1])}" r="5" fill="${ink}"/>`
const pitmanBox = box([[c0[0], c0[1]], [e0[0], e0[1]]], 26)

// walking beam with equalizer and the red horsehead (reference: level)
const beamBody = `
<path d="M${PIV[0] - AR - 36} ${PIV[1] - 14}H${PIV[0] + RH - 40}V${PIV[1] + 14}H${PIV[0] - AR - 36}Z" fill="${ink}"/>
<path d="M${PIV[0] - AR - 34} ${PIV[1] - 22}h68v44h-68z" fill="${ink}"/>
<path d="${headPath}" fill="${red}"/>
<circle cx="${PIV[0]}" cy="${PIV[1]}" r="16" fill="${ink}"/><circle cx="${PIV[0]}" cy="${PIV[1]}" r="6" fill="${paper}"/>`
const beamBox = [PIV[0] - AR - 40, Math.floor(PIV[1] - RH * Math.sin(rad(30)) - 4), AR + 40 + RH + 4, Math.ceil(RH * Math.sin(rad(30)) + RH * Math.sin(rad(16)) + 8)]

// rod string (reference: mid stroke). Bridle top sits at the pivot height, inside the head.
const BRIDLE_TOP = PIV[1] - 0
const rodBody = `
<rect x="${WIRE - 2.5}" y="${BRIDLE_TOP}" width="5" height="${f(CARRIER0 - BRIDLE_TOP)}" fill="${ink}"/>
<path d="M${WIRE - 30} ${f(CARRIER0)}h60v12h-60z" fill="${ink}"/>
<rect x="${WIRE - 4}" y="${f(CARRIER0 + 12)}" width="8" height="${f(PLUNGER0 - CARRIER0 - 12)}" fill="${ink}"/>
<rect x="${WIRE - 18}" y="${f(PLUNGER0)}" width="36" height="20" fill="${ink}"/>`
const rodBox = [WIRE - 32, BRIDLE_TOP - 2, 64, Math.ceil(PLUNGER0 + 22 - BRIDLE_TOP)]

export default {
  id: 'pumpjack',
  title: '抽油机',
  static: staticSvg,
  parts: [
    {
      id: 'motor', box: discBox(MOTOR, RM), svg: svg(discBox(MOTOR, RM), sheave(MOTOR, RM, 3)),
      origin: MOTOR, period: P / 4, easing: 'linear',
      keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }],
    },
    {
      id: 'sheave', box: discBox(SHEAVE_G, RG), svg: svg(discBox(SHEAVE_G, RG), sheave(SHEAVE_G, RG, 5)),
      origin: SHEAVE_G, period: P / 2, easing: 'linear',
      keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }],
    },
    {
      id: 'crank', box: crankBox, svg: svg(crankBox, crankSvg),
      origin: G, period: P, easing: 'linear',
      keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }],
    },
    {
      id: 'rod', box: rodBox, svg: svg(rodBox, rodBody),
      origin: [WIRE, f(CARRIER0)], period: P, easing: 'linear',
      keyframes: sample(120, (s) => `translate(0px, ${f(carrier(s) - CARRIER0)}px)`),
    },
    {
      id: 'beam', box: beamBox, svg: svg(beamBox, beamBody),
      origin: PIV, period: P, easing: 'linear',
      keyframes: sample(120, (s) => `rotate(${f(deg(state(s).b))}deg)`),
    },
    {
      id: 'pitman', box: pitmanBox, svg: svg(pitmanBox, pitmanBody),
      origin: [f(c0[0]), f(c0[1])], period: P, easing: 'linear',
      keyframes: sample(120, (s) => { const k = state(s); return `translate(${f(k.c[0] - c0[0])}px, ${f(k.c[1] - c0[1])}px) rotate(${f(k.rod - s0.rod)}deg)` }),
    },
  ],
}

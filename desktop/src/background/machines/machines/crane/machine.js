// 吊车 — a lattice tower crane (flat elevation).
// The trolley shuttles along the jib; the hook carries the red lintel from the trestle on the left
// to the top edge of the product frame, sets it there, lifts it, and carries it back. Nothing stops:
// the trolley is a sinusoid, the hook rides a smooth arch over the same path both ways, and the load
// only rests at the reversal instants. The hoist drum turns with the rope paid out (2 falls), the
// trolley drum with the trolley's travel. The cable is two overlapping segments (one hangs from the
// trolley, one rises from the hook block), so it stays vertical and taut with translate only.
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const deg = (r) => (r * 180) / Math.PI
const ink = 'var(--ink)', paper = 'var(--canvas)', red = 'var(--accent)'
const svg = ([x, y, w, h], body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const sample = (n, at) => Array.from({ length: n + 1 }, (_, i) => ({ offset: f(i / n), transform: at(i / n) }))

// ── kinematics ────────────────────────────────────────────────────────────────
const P = 12 // s, one round trip
const XA = 760, XB = 1280 // trolley over the trestle / over the frame's centre
const YA = 700, YB = 594 // underside of the lintel: on the trestle / on the frame's top edge
const LIFT = 120 // how far the arch rises above the straight line between the two rests
// Hook path, with u = cos(2πt/P): x = mid − amp·u, underside y = a polynomial in u. A polynomial in
// cos is a smooth periodic function of t, so the hook moves out and back along one arch with zero
// velocity only at the two rests. The u⁴ term lifts the lintel early, so its corner clears the frame
// (bottom 22 px above the border when its end passes over it).
const at = (s) => {
  const u = Math.cos(2 * Math.PI * s)
  return { x: (XA + XB) / 2 - ((XB - XA) / 2) * u, y: (YA + YB) / 2 + ((YA - YB) / 2) * u - LIFT * (1 - u ** 4) }
}

const TROLLEY_Y = 196 // underside of the trolley: the cable hangs from here
const HANG = 26 + 48 + 26 // lintel + sling + hook block: hook block top = underside − HANG
const span = (s) => at(s).y - HANG - TROLLEY_Y // free cable length
// free cable 212…404: each segment ≤ the shortest span, together ≥ the longest
const L1 = 206, L2 = 206 // cable segment hanging from the trolley / rising from the hook block
const DRUM_H = [286, 856], RH = 46 // hoist drum, in the winch house at the mast foot
const DRUM_T = [384, 878], RT = 28 // trolley drum

// ── static drawing ───────────────────────────────────────────────────────────
const GROUND = 930
const MAST = [438, 502] // outer faces of the two mast chords
const JIB = { top: 128, bot: 176, x0: 438, x1: 1540 }
const CJ = { x0: 170 } // counter-jib runs from the mast to here
const APEX = [470, 30]

function truss(x0, x1, yTop, yBot, step) {
  let d = ''
  for (let x = x0, k = 0; x < x1 - 1; x += step, k++) {
    const xe = Math.min(x + step, x1)
    d += k % 2 ? `M${f(x)} ${yTop}L${f(xe)} ${yBot}` : `M${f(x)} ${yBot}L${f(xe)} ${yTop}`
  }
  return d
}
function mastLattice() {
  let d = ''
  const xl = MAST[0] + 12, xr = MAST[1] - 12
  for (let y = GROUND - 22, k = 0; y > JIB.bot + 1; y -= 64, k++) {
    const ye = Math.max(y - 64, JIB.bot)
    d += k % 2 ? `M${xl} ${f(y)}L${xr} ${f(ye)}` : `M${xr} ${f(y)}L${xl} ${f(ye)}`
    d += `M${xl} ${f(ye)}H${xr}`
  }
  return d
}
// rope leaving a drum (centre c, radius r) tangentially towards point p, on the side given by sgn
function tangent(c, r, p, sgn) {
  const dx = p[0] - c[0], dy = p[1] - c[1], d = Math.hypot(dx, dy)
  const a = Math.atan2(dy, dx) + sgn * Math.acos(r / d)
  return [f(c[0] + r * Math.cos(a)), f(c[1] + r * Math.sin(a))]
}
const SHEAVE = [MAST[0] - 6, JIB.bot + 14] // rope sheave at the jib root
const ropeH = tangent(DRUM_H, RH, SHEAVE, -1), ropeT = tangent(DRUM_T, RT, [SHEAVE[0], SHEAVE[1] + 10], -1)
const pathDash = (() => { // the hook's path, as a fine dashed construction line
  let d = ''
  for (let i = 0; i <= 60; i++) { const p = at(i / 120); d += `${i ? 'L' : 'M'}${f(p.x)} ${f(p.y - HANG)}` }
  return d
})()

const staticSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="${paper}"/>
<path d="M${APEX[0]} ${APEX[1]}L1160 ${JIB.top}H${APEX[0]}Z" fill="${ink}" fill-opacity=".07"/>
<path d="M${APEX[0]} ${APEX[1]}L200 140H${APEX[0]}Z" fill="${ink}" fill-opacity=".13"/>
<path d="M0 ${GROUND + 6}H1600V1000H0Z" fill="${ink}" fill-opacity=".07"/>
<rect x="1056" y="856" width="448" height="74" fill="${ink}" fill-opacity=".13"/>
<path d="M${MAST[0] - 30} ${GROUND}V${GROUND - 380}A380 380 0 0 0 ${MAST[0] - 410} ${GROUND}Z" fill="${ink}" fill-opacity=".06"/>
<path d="M${MAST[0] - 30} ${GROUND - 440}A440 440 0 0 0 ${MAST[0] - 470} ${GROUND}" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="${pathDash}" fill="none" stroke="${ink}" stroke-opacity=".45" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${XB} 420V560" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width="2"/>
<path d="${mastLattice()}" fill="none" stroke="${ink}" stroke-width="4"/>
<rect x="${MAST[0]}" y="${JIB.bot}" width="12" height="${GROUND - JIB.bot}" fill="${ink}"/>
<rect x="${MAST[1] - 12}" y="${JIB.bot}" width="12" height="${GROUND - JIB.bot}" fill="${ink}"/>
<path d="M${MAST[0] - 40} ${GROUND}l20 -24H${MAST[1] + 20}l20 24Z" fill="${ink}"/>
<path d="${truss(JIB.x0, JIB.x1, JIB.top + 8, JIB.bot - 8, 48)}" fill="none" stroke="${ink}" stroke-width="4"/>
<rect x="${JIB.x0}" y="${JIB.top}" width="${JIB.x1 - JIB.x0}" height="9" fill="${ink}"/>
<rect x="${JIB.x0}" y="${JIB.bot - 11}" width="${JIB.x1 - JIB.x0}" height="11" fill="${ink}"/>
<rect x="${JIB.x1 - 8}" y="${JIB.top}" width="8" height="${JIB.bot - JIB.top}" fill="${ink}"/>
<path d="${truss(CJ.x0, JIB.x0, 148, JIB.bot - 8, 44)}" fill="none" stroke="${ink}" stroke-width="4"/>
<rect x="${CJ.x0}" y="140" width="${JIB.x0 - CJ.x0}" height="8" fill="${ink}"/>
<rect x="${CJ.x0}" y="${JIB.bot - 11}" width="${JIB.x0 - CJ.x0}" height="11" fill="${ink}"/>
<path d="M172 ${JIB.bot}h80v40h-80zM172 ${JIB.bot + 46}h80v40h-80zM172 ${JIB.bot + 92}h80v40h-80z" data-role="accent2" fill="${ink}"/>
<path d="M${APEX[0]} ${APEX[1]}L1160 ${JIB.top}M${APEX[0]} ${APEX[1]}L200 140" fill="none" stroke="${ink}" stroke-width="5"/>
<path d="M${MAST[0] + 4} ${JIB.top}L${APEX[0] - 4} ${APEX[1] + 6}L${APEX[0] + 4} ${APEX[1] + 6}L${MAST[1] - 4} ${JIB.top}" fill="none" stroke="${ink}" stroke-width="8" stroke-linejoin="miter"/>
<path d="M${MAST[1]} ${JIB.bot}h62v52h-62z" fill="${ink}"/>
<rect x="${MAST[1] + 30}" y="${JIB.bot + 14}" width="20" height="20" fill="${paper}"/>
<path d="M640 ${YA + 8}L590 ${GROUND}M640 ${YA + 8}L690 ${GROUND}M880 ${YA + 8}L830 ${GROUND}M880 ${YA + 8}L930 ${GROUND}M602 870H678M842 870H918" fill="none" stroke="${ink}" stroke-width="9"/>
<path d="M640 ${YA + 30}H880M640 ${YA + 30}L880 870M880 ${YA + 30}L640 870" fill="none" stroke="${ink}" stroke-opacity=".45" stroke-width="2"/>
<path d="M604 ${YA}h72v14h-72zM844 ${YA}h72v14h-72z" fill="${ink}"/>
<path d="M${ropeH[0]} ${ropeH[1]}L${SHEAVE[0]} ${SHEAVE[1]}M${ropeT[0]} ${ropeT[1]}L${SHEAVE[0]} ${SHEAVE[1] + 10}M${MAST[1]} ${JIB.bot + 10}H${JIB.x1 - 12}" fill="none" stroke="${ink}" stroke-width="2.5"/>
<circle cx="${SHEAVE[0]}" cy="${SHEAVE[1] + 5}" r="9" fill="${ink}"/>
<path d="M${DRUM_H[0] - 34} ${GROUND}L${DRUM_H[0]} ${DRUM_H[1]}L${DRUM_H[0] + 34} ${GROUND}M${DRUM_T[0] - 22} ${GROUND}L${DRUM_T[0]} ${DRUM_T[1]}L${DRUM_T[0] + 22} ${GROUND}" fill="none" stroke="${ink}" stroke-width="10"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
<rect x="0" y="${GROUND}" width="1600" height="6" fill="${ink}"/>
</svg>`

// ── moving parts (reference pose: t = 0, load on the trestle) ─────────────────
const p0 = at(0)
const hookTop0 = p0.y - HANG
const hookBox = [XA - 210, f(hookTop0 - L2), 420, f(p0.y - (hookTop0 - L2))]
const hookSvg = `
<rect x="${XA - 2}" y="${f(hookTop0 - L2)}" width="4" height="${L2}" fill="${ink}"/>
<path d="M${XA - 16} ${f(hookTop0)}h32v26h-32z" fill="${ink}"/>
<path d="M${XA} ${f(hookTop0 + 26)}L${XA - 130} ${f(p0.y - 26)}M${XA} ${f(hookTop0 + 26)}L${XA + 130} ${f(p0.y - 26)}" fill="none" stroke="${ink}" stroke-width="4"/>
<rect x="${XA - 206}" y="${f(p0.y - 26)}" width="412" height="26" fill="${red}"/>`
const trolleyBox = [XA - 32, JIB.bot - 6, 64, TROLLEY_Y + L1 - (JIB.bot - 6)]
const trolleySvg = `
<rect x="${XA - 2}" y="${TROLLEY_Y}" width="4" height="${L1}" fill="${ink}"/>
<circle cx="${XA - 16}" cy="${JIB.bot}" r="6" fill="${ink}"/><circle cx="${XA + 16}" cy="${JIB.bot}" r="6" fill="${ink}"/>
<path d="M${XA - 28} ${JIB.bot + 4}h56v${TROLLEY_Y - JIB.bot - 4}h-56z" fill="${ink}"/>`
const drum = ([cx, cy], r, spokes) => {
  const rim = Math.max(8, Math.round(r * 0.22))
  let s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${paper}"/><circle cx="${cx}" cy="${cy}" r="${f(r - rim / 2)}" fill="none" stroke="${ink}" stroke-width="${rim}"/>`
  for (let i = 0; i < spokes; i++) s += `<rect x="${cx - 4}" y="${cy - r + rim}" width="8" height="${r - rim}" fill="${ink}" transform="rotate(${(360 / spokes) * i} ${cx} ${cy})"/>`
  return s + `<circle cx="${cx}" cy="${cy}" r="${f(r * 0.32)}" fill="${ink}"/>`
}
const drumBox = ([cx, cy], r) => [cx - r, cy - r, 2 * r, 2 * r]

export default {
  id: 'crane',
  title: '吊车',
  static: staticSvg,
  parts: [
    {
      id: 'hoist-drum', box: drumBox(DRUM_H, RH), svg: svg(drumBox(DRUM_H, RH), drum(DRUM_H, RH, 3)),
      origin: DRUM_H, period: P, easing: 'linear',
      // 2 falls: the drum winds twice the change in free cable length; paying out turns it clockwise
      keyframes: sample(48, (s) => `rotate(${f(deg((2 * (span(s) - span(0))) / RH))}deg)`),
    },
    {
      id: 'trolley-drum', box: drumBox(DRUM_T, RT), svg: svg(drumBox(DRUM_T, RT), drum(DRUM_T, RT, 3)),
      origin: DRUM_T, period: P, easing: 'linear',
      keyframes: sample(48, (s) => `rotate(${f(deg((at(s).x - XA) / RT))}deg)`),
    },
    {
      id: 'hook', box: hookBox, svg: svg(hookBox, hookSvg),
      origin: [XA, f(hookTop0)], period: P, easing: 'linear',
      keyframes: sample(48, (s) => { const p = at(s); return `translate(${f(p.x - XA)}px, ${f(p.y - p0.y)}px)` }),
    },
    {
      id: 'trolley', box: trolleyBox, svg: svg(trolleyBox, trolleySvg),
      origin: [XA, TROLLEY_Y], period: P, easing: 'linear',
      keyframes: sample(48, (s) => `translate(${f(at(s).x - XA)}px, 0px)`),
    },
  ],
}

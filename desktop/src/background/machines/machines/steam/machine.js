// 蒸汽机 — a horizontal mill engine, flat elevation, cylinder shown in section.
// Steam drives the red piston; the piston rod and crosshead slide in their guides; the connecting rod turns the crank on
// the flywheel. The flywheel's rim is also the belt pulley: a belt runs from it to the head pulley of a conveyor under the
// product frame. Belt speed = rim speed = conveyor speed: flywheel r 180 → once in 8 s; pulleys r 30 → 6 times in 8 s.
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const ink = 'var(--ink)', paper = 'var(--canvas)', red = 'var(--accent)'
const svg = ([x, y, w, h], body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const sample = (n, at) => Array.from({ length: n + 1 }, (_, i) => ({ offset: f(i / n), transform: at(i / n) }))
const TAU = 2 * Math.PI
const deg = (r) => (r * 180) / Math.PI
const box = (c, r) => [f(c[0] - r), f(c[1] - r), f(2 * r), f(2 * r)]

// ── kinematics: in-line slider-crank, crank turning clockwise, angle 0 = crank pointing right (outer dead centre) ──
const P = 8 // s per revolution of the flywheel = one double stroke
const CF = [740, 560] // flywheel / crankshaft
const RF = 180 // flywheel rim = belt pitch radius
const R = 70 // crank
const L = 330 // connecting rod
const PISTON = 232 // crosshead pin → piston centre
const X0 = CF[0] + R - L // crosshead pin at outer dead centre (the drawn pose)
const crank = (u) => {
  const a = TAU * u, px = CF[0] + R * Math.cos(a), py = CF[1] + R * Math.sin(a)
  const xc = px - Math.sqrt(L * L - (py - CF[1]) ** 2)
  return { px, py, xc, tilt: deg(Math.atan2(py - CF[1], px - xc)) }
}

// ── conveyor under the frame, driven by an open belt from the flywheel rim ──
const RP = 30 // pulley belt pitch radius
const HEAD = [922, 857 + RP], TAIL = [1522, 857 + RP]
// external tangents of two circles (open belt): both lines, as path data
function openBelt(c1, r1, c2, r2) {
  const dx = c2[0] - c1[0], dy = c2[1] - c1[1], d = Math.hypot(dx, dy), base = Math.atan2(dy, dx), g = Math.acos((r1 - r2) / d)
  return [1, -1].map((s) => {
    const n = base + s * g
    return `M${f(c1[0] + r1 * Math.cos(n))} ${f(c1[1] + r1 * Math.sin(n))}L${f(c2[0] + r2 * Math.cos(n))} ${f(c2[1] + r2 * Math.sin(n))}`
  }).join('')
}

// ── parts ─────────────────────────────────────────────────────────────────────
const flyBox = box(CF, RF + 8)
const spokes = Array.from({ length: 6 }, (_, i) => `<rect x="${CF[0] - 8}" y="${CF[1] - RF + 20}" width="16" height="${RF - 20}" fill="${ink}" transform="rotate(${30 + i * 60} ${CF[0]} ${CF[1]})"/>`).join('')
const pin0 = [CF[0] + R, CF[1]]
const fly = `<circle cx="${CF[0]}" cy="${CF[1]}" r="${RF - 13}" fill="none" stroke="${ink}" stroke-width="26"/>${spokes}` +
  `<circle cx="${CF[0]}" cy="${CF[1]}" r="44" fill="${ink}"/>` +
  `<path d="M${CF[0]} ${CF[1] - 30}L${pin0[0]} ${pin0[1] - 22}V${pin0[1] + 22}L${CF[0]} ${CF[1] + 30}Z" fill="${ink}"/>` +
  `<circle cx="${CF[0]}" cy="${CF[1]}" r="12" fill="${paper}"/>` +
  `<circle cx="${pin0[0]}" cy="${pin0[1]}" r="24" fill="${ink}"/><circle cx="${pin0[0]}" cy="${pin0[1]}" r="9" fill="${paper}"/>`

// piston (red, inside the cylinder section) + piston rod + crosshead block, drawn at outer dead centre
const xp = X0 - PISTON
const slideBox = [xp - 20, CF[1] - 56, X0 + 40 - (xp - 20), 112]
const slide = `<rect x="${xp - 16}" y="${CF[1] - 52}" width="32" height="104" fill="${red}"/>` +
  `<rect x="${xp + 16}" y="${CF[1] - 8}" width="${X0 - 30 - (xp + 16)}" height="16" fill="${ink}"/>` +
  `<rect x="${X0 - 36}" y="${CF[1] - 26}" width="72" height="52" fill="${ink}"/>` +
  `<circle cx="${X0}" cy="${CF[1]}" r="9" fill="${paper}"/>`

const rodBox = [X0 - 26, CF[1] - 26, L + 52, 52]
const rod = `<path d="M${X0} ${CF[1] - 11}L${pin0[0]} ${CF[1] - 15}V${CF[1] + 15}L${X0} ${CF[1] + 11}Z" fill="${ink}"/>` +
  `<circle cx="${X0}" cy="${CF[1]}" r="22" fill="${ink}"/><circle cx="${pin0[0]}" cy="${pin0[1]}" r="26" fill="${ink}"/>` +
  `<circle cx="${X0}" cy="${CF[1]}" r="8" fill="${paper}"/><circle cx="${pin0[0]}" cy="${pin0[1]}" r="9" fill="${paper}"/>`

const pulley = (c) => `<circle cx="${c[0]}" cy="${c[1]}" r="${RP - 4}" fill="${paper}" stroke="${ink}" stroke-width="6"/>` +
  `<path d="M${c[0] - RP + 8} ${c[1]}H${c[0] + RP - 8}M${c[0]} ${c[1] - RP + 8}V${c[1] + RP - 8}" stroke="${ink}" stroke-width="6"/>` +
  `<circle cx="${c[0]}" cy="${c[1]}" r="8" fill="${ink}"/>`
const headBox = box(HEAD, RP + 2), tailBox = box(TAIL, RP + 2)

// static pieces
const CYL = [CF[1] - 66, CF[1] + 66] // cylinder bore top/bottom
const cylX = [xp - R * 2 - 40, xp + 50] // covers: the piston travels xp − 2R … xp
const G0 = xp + 56, G1 = X0 + 60 // guides: from the cylinder's front cover (outer edge xp + 56) to past the crosshead's travel
const guides = `<rect x="${G0}" y="${CF[1] - 40}" width="${G1 - G0}" height="12" fill="${ink}"/><rect x="${G0}" y="${CF[1] + 28}" width="${G1 - G0}" height="12" fill="${ink}"/>`
const cylinder = `<rect x="${cylX[0]}" y="${CYL[0]}" width="${cylX[1] - cylX[0]}" height="${CYL[1] - CYL[0]}" fill="${ink}" fill-opacity=".12"/>` +
  `<path d="M${cylX[1]} ${CF[1] - 10}V${CYL[0]}H${cylX[0]}V${CYL[1]}H${cylX[1]}V${CF[1] + 10}" fill="none" stroke="${ink}" stroke-width="12" stroke-linejoin="miter"/>` +
  `<rect x="${cylX[0] + 40}" y="${CYL[0] - 56}" width="${cylX[1] - cylX[0] - 80}" height="56" data-role="accent2" fill="${ink}"/>` +
  `<rect x="${(cylX[0] + cylX[1]) / 2 - 14}" y="0" width="28" height="${CYL[0] - 56}" fill="${ink}"/>`

export default {
  id: 'steam',
  title: '蒸汽机',
  static: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="var(--canvas)"/>
<circle cx="${CF[0]}" cy="${CF[1]}" r="${RF + 70}" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M${cylX[0] - 30} ${CYL[1] + 10}H${X0 + 90}L${X0 + 130} 930H${cylX[0] - 60}Z" fill="${ink}" fill-opacity=".14"/>
<path d="M${CF[0] - 26} ${CF[1]}L${CF[0] - 110} 930H${CF[0] + 110}L${CF[0] + 26} ${CF[1]}Z" fill="${ink}" fill-opacity=".14"/>
<path d="M${HEAD[0]} ${HEAD[1]}V930M${TAIL[0]} ${TAIL[1]}V930" stroke="${ink}" stroke-width="10"/>
<path d="M${HEAD[0]} ${HEAD[1] - RP}H${TAIL[0]}A${RP} ${RP} 0 0 1 ${TAIL[0]} ${TAIL[1] + RP}H${HEAD[0]}A${RP} ${RP} 0 0 1 ${HEAD[0]} ${HEAD[1] - RP}Z" fill="${ink}" fill-opacity=".14" stroke="${ink}" stroke-width="8"/>
<path d="${openBelt(CF, RF, HEAD, RP)}" fill="none" stroke="${ink}" stroke-width="6"/>
${cylinder}
${guides}
<path d="M0 936H1600V1000H0Z" fill="${ink}" fill-opacity=".07"/>
<rect x="0" y="930" width="1600" height="6" fill="${ink}"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
</svg>`,
  parts: [
    { id: 'flywheel', box: flyBox, svg: svg(flyBox, fly), origin: CF, period: P, easing: 'linear', keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }] },
    { id: 'piston', box: slideBox, svg: svg(slideBox, slide), origin: [X0, CF[1]], period: P, easing: 'linear', keyframes: sample(72, (u) => `translateX(${f(crank(u).xc - X0)}px)`) },
    {
      id: 'rod', box: rodBox, svg: svg(rodBox, rod), origin: [X0, CF[1]], period: P, easing: 'linear',
      keyframes: sample(72, (u) => { const k = crank(u); return `translateX(${f(k.xc - X0)}px) rotate(${f(k.tilt)}deg)` }),
    },
    { id: 'head', box: headBox, svg: svg(headBox, pulley(HEAD)), origin: HEAD, period: 4, easing: 'linear', keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: `rotate(${f(360 * (RF / RP) / 2)}deg)` }] },
    { id: 'tail', box: tailBox, svg: svg(tailBox, pulley(TAIL)), origin: TAIL, period: 4, easing: 'linear', keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: `rotate(${f(360 * (RF / RP) / 2)}deg)` }] },
  ],
}

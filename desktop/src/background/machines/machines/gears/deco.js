// 齿轮组 · decoration layer (DECO-CONTRACT.md).
// Design space 1600×1000; product frame x1080 y600 w400 h250, its ink border just outside.

const f = (n) => +n.toFixed(2)
const ink = 'var(--ink)', red = 'var(--accent)'
const W = 1600, H = 1000
const rad = (d) => (d * Math.PI) / 180
// No decoration inside the frame's border plus a paper margin, so the border stays legible in every palette.
const HOLE = [1064, 584, 1496, 866]

// ── geometry: convex polygons, clipped to the level and cut around the frame ───────────────────────
function clip(poly, a, b, c) { // keep a·x + b·y ≤ c (Sutherland–Hodgman)
  const out = []
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c
    if (dp <= 0) out.push(p)
    if ((dp <= 0) !== (dq <= 0)) { const t = dp / (dp - dq); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]) }
  }
  return out
}
const box = (P, x0, y0, x1, y1) => clip(clip(clip(clip(P, -1, 0, -x0), 1, 0, x1), 0, -1, -y0), 0, 1, y1)
function region(poly, hole = HOLE) {
  const P = box(poly, 0, 0, W, H), B = 1e5
  if (!hole) return [P].filter((p) => p.length > 2)
  const [x0, y0, x1, y1] = hole
  return [box(P, -B, -B, x0, B), box(P, x1, -B, B, B), box(P, x0, -B, x1, y0), box(P, x0, y1, x1, B)].filter((p) => p.length > 2)
}
const toD = (polys) => polys.map((p) => 'M' + p.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z').join('')
const disc = (cx, cy, r, n = 720) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)])
const quad = (cx, cy, w, h, deg) => { const c = Math.cos(rad(deg)), s = Math.sin(rad(deg)); return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]) }
const pt = (cx, cy, r, deg) => [f(cx + r * Math.cos(rad(deg))), f(cy + r * Math.sin(rad(deg)))]
const arc = (cx, cy, r, a0, a1) => { const p = pt(cx, cy, r, a0), q = pt(cx, cy, r, a1); return `M${p[0]} ${p[1]}A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${q[0]} ${q[1]}` }
/** a dimension line p→q with oblique ticks and extension lines of length ext on the side given by n (unit normal) */
function dimension(p, q, n, ext, gap) {
  const d = [q[0] - p[0], q[1] - p[1]], l = Math.hypot(...d), u = [d[0] / l, d[1] / l]
  const tick = (c) => `M${f(c[0] - 9 * (u[0] + n[0]))} ${f(c[1] - 9 * (u[1] + n[1]))}L${f(c[0] + 9 * (u[0] + n[0]))} ${f(c[1] + 9 * (u[1] + n[1]))}`
  const extl = (c) => `M${f(c[0] - n[0] * gap)} ${f(c[1] - n[1] * gap)}L${f(c[0] + n[0] * (ext - gap))} ${f(c[1] + n[1] * (ext - gap))}`
  return `M${f(p[0] - 14 * u[0])} ${f(p[1] - 14 * u[1])}L${f(q[0] + 14 * u[0])} ${f(q[1] + 14 * u[1])}` + tick(p) + tick(q) + extl(p) + extl(q)
}

// ── composition ──────────────────────────────────────────────────────────────
/** a straight band of width w from p in direction deg, length L, as a polygon */
function strip(p, deg, L, w) {
  const u = [Math.cos(rad(deg)), Math.sin(rad(deg))], n = [-u[1] * w / 2, u[0] * w / 2]
  return [[p[0] + n[0], p[1] + n[1]], [p[0] + n[0] + u[0] * L, p[1] + n[1] + u[1] * L], [p[0] - n[0] + u[0] * L, p[1] - n[1] + u[1] * L], [p[0] - n[0], p[1] - n[1]]]
}
const along = (p, deg, s) => [f(p[0] + s * Math.cos(rad(deg))), f(p[1] + s * Math.sin(rad(deg)))]
/** the part of segment p→q inside the level (Liang–Barsky), as a path */
function seg(p, q) {
  let t0 = 0, t1 = 1
  const dx = q[0] - p[0], dy = q[1] - p[1]
  for (const [a, b] of [[-dx, p[0]], [dx, W - p[0]], [-dy, p[1]], [dy, H - p[1]]]) {
    if (a === 0) { if (b < 0) return ''; continue }
    const t = b / a
    if (a < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t)
  }
  return t0 < t1 ? `M${f(p[0] + t0 * dx)} ${f(p[1] + t0 * dy)}L${f(p[0] + t1 * dx)} ${f(p[1] + t1 * dy)}` : ''
}
function ruler(x0, x1, y) {
  let d = `M${x0} ${y}H${x1}`
  for (let x = x0, k = 0; x <= x1 + 0.1; x += 20, k++) d += `M${x} ${y}v${k % 5 ? -7 : -18}`
  return d
}

const C1 = [380.309, 495.159] // the big wheel (machine.js)
const BAND = { from: [1132, 522], deg: -30, w: 58 } // the vermilion band: springs from the frame's corner into the sky
const RAIL = along(BAND.from, BAND.deg - 90, 62) // a fine line alongside it, starting further back
// a fan from the big wheel's hub: rays past its dotted orbit, closed by a compass arc
const FAN = [-58, -46, -34, -22, -10], RF = [312, 560]
const rays = FAN.map((a) => seg(pt(...C1, RF[0], a), pt(...C1, RF[1], a))).join('') + arc(...C1, RF[1], -61, -7)

const back = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<path data-role="deco2" d="${toD(region(disc(1600, 420, 140)))}" fill="${ink}"/>
<path data-role="deco" d="${toD(region(strip(BAND.from, BAND.deg, 900, BAND.w)))}" fill="${ink}"/>
<path data-role="detail" d="${seg(along(RAIL, BAND.deg, -150), along(RAIL, BAND.deg, 900))}" fill="none" stroke="${ink}" stroke-width="2"/>
<path data-role="detail" d="${rays}" fill="none" stroke="${ink}" stroke-width="1.5"/>
<path data-role="detail" d="${ruler(100, 1000, 972)}" fill="none" stroke="${ink}" stroke-width="2"/>
<path data-role="detail" d="${toD([quad(...along(RAIL, BAND.deg, 70), 34, 34, BAND.deg), quad(...along(RAIL, BAND.deg, 128), 14, 14, BAND.deg)])}" fill="${ink}"/>
</svg>`

export default { back }

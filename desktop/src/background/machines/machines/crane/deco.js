// 吊车 · decoration layer (DECO-CONTRACT.md).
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
/** a straight band of width w along p → direction deg, length L, as a polygon */
function strip(p, deg, L, w) {
  const u = [Math.cos(rad(deg)), Math.sin(rad(deg))], n = [-u[1] * w / 2, u[0] * w / 2]
  return [[p[0] + n[0], p[1] + n[1]], [p[0] + n[0] + u[0] * L, p[1] + n[1] + u[1] * L], [p[0] - n[0] + u[0] * L, p[1] - n[1] + u[1] * L], [p[0] - n[0], p[1] - n[1]]]
}
const along = (p, deg, s) => [f(p[0] + s * Math.cos(rad(deg))), f(p[1] + s * Math.sin(rad(deg)))]

const SUN = [1470, 560], RS = 300 // the cobalt disc behind the frame: the frame is pinned on it like a photograph
const BAND = { from: [-40, 700], deg: -28, L: 730, w: 64 } // the cobalt band rising behind the mast; it stops short of the trolley's run
const END = along(BAND.from, BAND.deg, BAND.L)
const PR = [END[0] + 34, END[1] - 46] // the rose square floats square to the page, the band's end tucked under its corner

const back = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<path data-role="deco" d="${toD(region(strip(BAND.from, BAND.deg, BAND.L, BAND.w)))}" fill="${ink}"/>
<path data-role="deco" d="${toD(region(disc(...SUN, RS)))}" fill="${ink}"/>
<path data-role="detail" d="${arc(...SUN, RS + 42, -178, -68)}" fill="none" stroke="${ink}" stroke-width="2"/>
<path data-role="detail" d="${dimension([1544, 600], [1544, 850], [-1, 0], 62, 6)}" fill="none" stroke="${ink}" stroke-width="2"/>
<path data-role="deco2" d="${toD([quad(...PR, 92, 92, 0)])}" fill="${ink}"/>
<path data-role="detail" d="${toD([quad(...along(END, BAND.deg + 90, 70), 26, 26, BAND.deg)])}" fill="${ink}"/>
<circle data-role="accent" cx="${along(END, BAND.deg + 90, 70)[0] - 46}" cy="${along(END, BAND.deg + 90, 70)[1] + 34}" r="10" fill="${red}"/>
</svg>`

export default { back }

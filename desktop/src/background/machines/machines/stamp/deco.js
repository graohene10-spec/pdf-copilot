// 冲压机 · decoration (DECO-CONTRACT.md).
// A fan of rays from the motor shaft into the open field over the belt; a lilac disc standing in the fan, with a
// compass arc and a centre dot; a red band descending at 25° under the disc, across the belt's rising runs, into the
// C-frame; in the throat, beside the frame: three arcs about the die's strike point (impact) and two ink blocks on a
// thin shelf. Static: no moving parts.
const f = (n) => Math.round(n * 10) / 10
const rad = (d) => (d * Math.PI) / 180
const W = 1600, H = 1000
const KEEP = [1074, 594, 1486, 856] // the product frame with its border: nothing of the decoration enters it
const ink = 'var(--ink)', red = 'var(--accent)'

// ---- geometry: shapes are cut to the level and around the frame here, since the engine draws no clip paths ----
const cut = (pts, [x0, y0, x1, y1]) => {
  const sides = [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]]
  let out = pts
  for (const [i, v, s] of sides) {
    const src = out, inside = (p) => s * (p[i] - v) >= 0
    const at = (a, b) => { const t = (v - a[i]) / (b[i] - a[i]); return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] }
    out = []
    for (let k = 0; k < src.length; k++) {
      const a = src[(k + src.length - 1) % src.length], b = src[k]
      if (inside(b)) { if (!inside(a)) out.push(at(a, b)); out.push(b) } else if (inside(a)) out.push(at(a, b))
    }
    if (!out.length) break
  }
  return out
}
const REGIONS = [[0, 0, W, KEEP[1]], [0, KEEP[3], W, H], [0, KEEP[1], KEEP[0], KEEP[3]], [KEEP[2], KEEP[1], W, KEEP[3]]]
const ring = (pts) => 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z'
/** a filled polygon, cut to the level less the frame (one piece when it does not reach the frame: no seams) */
const area = (pts) => cut(pts, KEEP).length < 3 ? ring(cut(pts, [0, 0, W, H])) : REGIONS.map((r) => cut(pts, r)).filter((p) => p.length > 2).map(ring).join('')
const circle = (cx, cy, r, n = 360) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)])
const arcPts = (cx, cy, r, a0, a1, step = 1) => { const n = Math.ceil(Math.abs(a1 - a0) / step); return Array.from({ length: n + 1 }, (_, i) => { const a = rad(a0 + ((a1 - a0) * i) / n); return [cx + r * Math.cos(a), cy + r * Math.sin(a)] }) }
const okPt = ([x, y]) => x >= 0 && x <= W && y >= 0 && y <= H && !(x > KEEP[0] - 3 && x < KEEP[2] + 3 && y > KEEP[1] - 3 && y < KEEP[3] + 3) // lines keep 3 px off: their stroke
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const edge = (a, b) => { let lo = 0, hi = 1; const inA = okPt(a); for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (okPt(lerp(a, b, m)) === inA) lo = m; else hi = m } return lerp(a, b, (lo + hi) / 2) }
/** an open polyline, cut to the level less the frame */
const line = (pts) => {
  const runs = []
  let cur = null
  pts.forEach((p, i) => {
    if (okPt(p)) { if (!cur) cur = i && !okPt(pts[i - 1]) ? [edge(pts[i - 1], p)] : []; cur.push(p) }
    else if (cur) { cur.push(edge(pts[i - 1], p)); runs.push(cur); cur = null }
  })
  if (cur) runs.push(cur)
  return runs.filter((r) => r.length > 1).map((r) => 'M' + r.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')).join('')
}
/** a band of width w along the line from a to b (both ends run past the level; the cut trims them) */
const band = (a, b, w) => {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (-(b[1] - a[1]) / d) * (w / 2), ny = ((b[0] - a[0]) / d) * (w / 2)
  return [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]]
}
const rot = (pts, [cx, cy], deg) => { const c = Math.cos(rad(deg)), s = Math.sin(rad(deg)); return pts.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]) }
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]

// ---- composition ----
const MOTOR = [292, 806]
// a fan of rays from the motor shaft into the open field above the belt
const rays = Array.from({ length: 10 }, (_, i) => { const a = rad(-98 - i * 7.5), r0 = 252; return line([[MOTOR[0] + r0 * Math.cos(a), MOTOR[1] + r0 * Math.sin(a)], [MOTOR[0] + 1400 * Math.cos(a), MOTOR[1] + 1400 * Math.sin(a)]]) }).join('')
// a lilac disc standing in the fan (the rays pass behind it), clear of the motor's pale disc and the title area
const DISC = [250, 395], RD = 130
const arc = line(arcPts(...DISC, RD + 34, 160, 330))
// a band descending at 25° from the left edge, under the disc, across the belt's rising runs, into the C-frame
const BAND = band([-200, 357], [780, 814], 64)
// impact: three arcs about the point where the die meets the frame, seen in the throat beside the frame
// (the C-frame hides the rest of them; the cut keeps them off the frame)
const HIT = [1280, 597]
const ripples = [232, 262, 292].map((r, i) => line(arcPts(...HIT, r, 160 + i * 2, 200 - i * 2))).join('') // under the belt's lower run
// two ink blocks on a thin shelf, higher in the throat

export default {
  back: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<path data-role="deco" d="${area(cut(BAND, [0, 0, W, H]))}" fill="${ink}"/>
<path data-role="detail" d="${rays}" fill="none" stroke="${ink}" stroke-width="1.5"/>
<circle data-role="deco2" cx="${DISC[0]}" cy="${DISC[1]}" r="${RD}" fill="${ink}"/>
<path data-role="detail" d="${arc}" fill="none" stroke="${ink}" stroke-width="2"/>
<circle data-role="detail" cx="${DISC[0]}" cy="${DISC[1]}" r="8" fill="${ink}"/>
<path data-role="detail" d="${ripples}" fill="none" stroke="${ink}" stroke-width="2"/>
<path data-role="detail" d="M936 388h34v34h-34zM980 364h14v14h-14z" fill="${ink}"/>
<path data-role="detail" d="M928 436h96v8h-96z" fill="${ink}"/>
</svg>`,
  parts: [],
}

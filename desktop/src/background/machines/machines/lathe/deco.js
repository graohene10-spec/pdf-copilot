// 车床 · decoration (DECO-CONTRACT.md).
// The bar's section: an orange disc hanging on the middle hanger's axis, between the line shaft and the bar, with a
// dotted orbit, centre lines (the vertical one runs on down to the bar) and a satellite going round once in 24 s; a pale
// band rising at 20° from behind the headstock through the section; the bar's length dimensioned above it; over the
// frame's top-left corner a mint block and a short orange bar (the stock again) on a shelf.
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
const AX = 725 // spindle axis
// the bar's section: an orange disc hanging on the middle hanger's axis, between the line shaft and the bar
const SEC = [836, 335], RS = 168, RO = 198 // RO: the dotted orbit, clear of the hanger's bearing (y 124)
// a pale band rising at 20° from behind the headstock, through the section, to the top-right
const BAND = band([-100, 676], [1700, 21], 96)
// centre lines (dash-dot), as on a drawing: the vertical one runs on down to the bar
const cl = `M${SEC[0]} 128V${AX - 36}M${SEC[0] - RS - 40} ${SEC[1]}H${SEC[0] + RS + 40}`
// the bar's length, dimensioned above it
const DY = 650, X0 = 560, X1 = 1038
const dim = `M${X0} 684V${DY - 14}M${X1} 684V${DY - 14}M${X0} ${DY}H${X1}M${X0 - 9} ${DY + 9}l18 -18M${X1 - 9} ${DY + 9}l18 -18`
// Proun cluster over the frame's top-left corner: a mint block on a shelf, and a short orange bar (the stock again)
const sq = box(1150, 456, 56, 56)
const bar = box(1118, 520, 220, 9)
const stock = box(1214, 488, 110, 24)

export default {
  back: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<path data-role="field" d="${area(BAND)}" fill="${ink}" fill-opacity=".07"/>
<path data-role="detail" d="${cl}" fill="none" stroke="${ink}" stroke-width="1.5" stroke-dasharray="26 7 4 7"/>
<circle data-role="deco" cx="${SEC[0]}" cy="${SEC[1]}" r="${RS}" fill="${ink}"/>
<circle data-role="detail" cx="${SEC[0]}" cy="${SEC[1]}" r="${RO}" fill="none" stroke="${ink}" stroke-width="2" stroke-dasharray="2 10" stroke-linecap="round"/>
<circle data-role="detail" cx="${SEC[0]}" cy="${SEC[1]}" r="9" fill="${ink}"/>
<path data-role="detail" d="${dim}" fill="none" stroke="${ink}" stroke-width="2"/>
<path data-role="deco2" d="${ring(sq)}" fill="${ink}"/>
<path data-role="detail" d="${ring(bar)}" fill="${ink}"/>
<path data-role="deco" d="${ring(stock)}" fill="${ink}"/>
</svg>`,
  parts: [
    {
      // a satellite on the dotted orbit, once round in 24 s, the way the section turns (clockwise, like the chuck seen from the tailstock)
      id: 'satellite',
      layer: 'back',
      box: [SEC[0] - 12, SEC[1] - RO - 12, 24, 24],
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle data-role="detail" cx="12" cy="12" r="8" fill="${ink}"/></svg>`,
      origin: SEC,
      period: 24,
      easing: 'linear',
      keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }],
    },
  ],
}

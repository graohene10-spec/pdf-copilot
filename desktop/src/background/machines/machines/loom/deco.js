// 织机 · decoration (DECO-CONTRACT.md).
// A jade disc cropped by the left edge, tucked behind the loom's left post, with a dotted compass arc and a centre dot;
// a pale plane over the top-right corner; thin rays from the beater's pivot that fall onto the frame's top edge; a bar
// parallel to the outermost ray, aimed at the frame's top-right corner, carrying a small apricot block (it overlaps
// the plane's edge); a dimension line with a ruler scale on the frame's right. Static: no moving parts.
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
const DISC = [160, 575], RD = 310 // jade disc, cropped by the left edge, tucked behind the loom's left post
const BAND = band([-200, 640], [1800, -88], 84) // 20°, rising to the right, behind the disc and the loom's head
const discD = area(circle(...DISC, RD))
const orbit = line(arcPts(...DISC, RD + 44, -112, -22))
const PIV = [960, 148] // the beater's pivot: rays from it fall onto the frame's top edge
// (they start where they come out from behind the loom's right post)
const rays = [1112, 1208, 1304, 1400].map((x) => { const t = (1062 - PIV[0]) / (x - PIV[0]); return line([[1062, PIV[1] + t * (586 - PIV[1])], [x, 586]]) }).join('')
// Proun cluster in the open field above the frame
// a bar parallel to the outermost ray, aimed at the frame's top-right corner; a small apricot block rides its upper end
const U = (() => { const dx = 1400 - PIV[0], dy = 586 - PIV[1], d = Math.hypot(dx, dy); return [dx / d, dy / d] })()
const A = (Math.atan2(U[1], U[0]) * 180) / Math.PI
const along = (s, n = 0) => [1483 + s * U[0] + n * U[1], 597 + s * U[1] - n * U[0]] // s along the bar's line, n to its upper right
const barC = along(-240), bar = rot(box(barC[0] - 95, barC[1] - 5, 190, 10), barC, A)
const sqC = along(-302, 30), sq = rot(box(sqC[0] - 25, sqC[1] - 25, 50, 50), sqC, A)
const dotC = along(-190, 34)
// a pale plane over the top-right corner, its edge parallel to the bar: the square overlaps it
const PLANE = (() => { const n = 45, p = along(0, n), s0 = -p[1] / U[1], s1 = (W - p[0]) / U[0]; return [[p[0] + s0 * U[0], 0], [W, 0], [W, p[1] + s1 * U[1]]] })()
// dimension line with a ruler scale: the frame's height, to its right
const DX = 1540
const scale = Array.from({ length: 11 }, (_, i) => `M${DX} ${600 + i * 25}h${i % 5 ? 9 : 16}`).join('')
const dim = `M1494 600H${DX + 22}M1494 850H${DX + 22}M${DX} 600V850M${DX - 9} 609l18 -18M${DX - 9} 859l18 -18`

export default {
  back: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<path data-role="field" d="${area(PLANE)}" fill="${ink}" fill-opacity=".07"/>
<path data-role="detail" d="${rays}" fill="none" stroke="${ink}" stroke-width="1.5"/>
<path data-role="deco" d="${discD}" fill="${ink}"/>
<path data-role="detail" d="${orbit}" fill="none" stroke="${ink}" stroke-width="2" stroke-dasharray="2 10" stroke-linecap="round"/>
<circle data-role="detail" cx="${DISC[0]}" cy="${DISC[1]}" r="9" fill="${ink}"/>
<path data-role="deco2" d="${ring(sq)}" fill="${ink}"/>
<path data-role="detail" d="${ring(bar)}" fill="${ink}"/>
<path data-role="detail" d="${ring(rot(box(dotC[0] - 9, dotC[1] - 9, 18, 18), dotC, A))}" fill="${ink}"/>
<path data-role="detail" d="${dim}${scale}" fill="none" stroke="${ink}" stroke-width="2"/>
</svg>`,
  parts: [],
}

// 斗轮挖掘机 · decoration (DECO-CONTRACT.md): a crimson band from the left edge behind the mast and its stays, out of the
// top edge well above the wheel (crimson is kept away from the red buckets); a Proun cluster in the void under the boom (steel
// disc, a crimson square across its rim at the band's angle, a fine bar); a dimension line under the boom; a crimson square and
// an ink dot off the band's end. Static: no moving parts.
const f = (n) => +n.toFixed(2)
const ink = 'var(--ink)'
const P = (p) => `${f(p[0])} ${f(p[1])}`
const svgOf = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">${body}</svg>`
const strip = (a, b, w) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), nx = (-dy / L) * w / 2, ny = (dx / L) * w / 2; return `M${P([a[0] + nx, a[1] + ny])}L${P([b[0] + nx, b[1] + ny])}L${P([b[0] - nx, b[1] - ny])}L${P([a[0] - nx, a[1] - ny])}Z` }
const at = (p, deg, s) => [p[0] + s * Math.cos((deg * Math.PI) / 180), p[1] + s * Math.sin((deg * Math.PI) / 180)]
const sq = (c, s, deg) => `<rect x="${f(c[0] - s / 2)}" y="${f(c[1] - s / 2)}" width="${s}" height="${s}" transform="rotate(${deg} ${f(c[0])} ${f(c[1])})"`

// the band: from the left edge, behind the mast and its stays, out of the top edge well above the wheel
// (its top edge stays below y 260 left of x 640: the app's toolbar)
const A = [-20, 556], ANG = -22, BW = 44
const band = strip(A, at(A, ANG, 1600), BW)
// a Proun cluster floating in the void under the boom, left of the bench and the frame: a disc, a square across its rim
// (at the band's angle) and a fine bar under it; clear of the boom (above), the tracks (left) and the wheel's buckets
const DISC = [790, 760], RD = 78
// boom geometry (machine.js): root R0, wheel hub W; a dimension line under the boom, parallel to it
const R0 = [450, 716], W = [1000, 404]
const BL = Math.hypot(W[0] - R0[0], W[1] - R0[1]), u = [(W[0] - R0[0]) / BL, (W[1] - R0[1]) / BL], n = [u[1], -u[0]]
const B = (a, o) => [R0[0] + u[0] * a + n[0] * o, R0[1] + u[1] * a + n[1] * o]
const o = -96, a0 = 200, a1 = BL - 200
const dim = `M${P(B(a0, o))}L${P(B(a1, o))}M${P(B(a0, -40))}L${P(B(a0, o - 14))}M${P(B(a1, -40))}L${P(B(a1, o - 14))}`

export default {
  back: svgOf(`
<path d="${band}" data-role="deco" fill="${ink}"/>
<circle cx="${DISC[0]}" cy="${DISC[1]}" r="${RD}" data-role="deco2" fill="${ink}"/>
${sq([868, 700], 56, ANG)} data-role="deco" fill="${ink}"/>
<path d="${strip(at([800, 866], ANG, -90), at([800, 866], ANG, 110), 6)}" data-role="detail" fill="${ink}"/>
<path d="${dim}" data-role="detail" fill="none" stroke="${ink}" stroke-opacity=".55" stroke-width="2"/>
${sq([1420, 112], 30, ANG)} data-role="deco" fill="${ink}"/>
${sq([1470, 146], 12, ANG)} data-role="detail" fill="${ink}"/>
`),
}

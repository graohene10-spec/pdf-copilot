// 轮转印刷机 · decoration (DECO-CONTRACT.md): a slate disc behind the delivery arm (the arm, its block and the rod hang in
// front of it), thin rays from it down to the frame's top edge, a slate band from the left edge behind the reel and the tower
// that runs in under the frame's table, three Proun squares off the disc's rim (sand, slate, ink), and a dimension line with a
// fine ruler beside the frame. Static: no moving parts.
const f = (n) => +n.toFixed(2)
const ink = 'var(--ink)'
const P = (p) => `${f(p[0])} ${f(p[1])}`
const svgOf = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">${body}</svg>`
const at = (p, deg, s) => [p[0] + s * Math.cos((deg * Math.PI) / 180), p[1] + s * Math.sin((deg * Math.PI) / 180)]
const strip = (a, b, w) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), nx = (-dy / L) * w / 2, ny = (dx / L) * w / 2; return `M${P([a[0] + nx, a[1] + ny])}L${P([b[0] + nx, b[1] + ny])}L${P([b[0] - nx, b[1] - ny])}L${P([a[0] - nx, a[1] - ny])}Z` }
const sq = (c, s, deg) => `<rect x="${f(c[0] - s / 2)}" y="${f(c[1] - s / 2)}" width="${s}" height="${s}" transform="rotate(${deg} ${f(c[0])} ${f(c[1])})"`

// the disc hangs over the delivery: the arm, its block and the rod are drawn in front of it
const SUN = [1120, 160], RS = 225
// rays from the disc down to the frame's top edge (stop above the web that lies on it)
const rays = [1250, 1330, 1410].map((x) => { const e = [x, 560], a = Math.atan2(e[1] - SUN[1], e[0] - SUN[0]) * 180 / Math.PI; return `M${P(at(SUN, a, RS + 18))}L${P(e)}` }).join('')
// the band: from the left edge, behind the reel and the tower, down under the frame's table (it ends behind the table and its
// left leg, below the frame's border: its top edge is at y ≥ 856 wherever x ≥ 1056)
const BA = [-20, 492], BANG = 20, band = strip(BA, at(BA, BANG, 1213), 56)
// dimension line right of the frame: its height, with a fine ruler
const DX = 1540
let ruler = ''; for (let i = 1; i < 10; i++) ruler += `M${DX} ${600 + i * 25}h${i === 5 ? 14 : 7}`
const dim = `M1496 600H1556M1496 850H1556M${DX} 600V850M${DX - 7} 607l14 -14M${DX - 7} 857l14 -14${ruler}`

export default {
  back: svgOf(`
<circle cx="${SUN[0]}" cy="${SUN[1]}" r="${RS}" data-role="deco" fill="${ink}" fill-opacity=".6"/>
<path d="${band}" data-role="deco" fill="${ink}"/>
<path d="${rays}" data-role="detail" fill="none" stroke="${ink}" stroke-opacity=".6" stroke-width="2"/>
<path d="${dim}" data-role="detail" fill="none" stroke="${ink}" stroke-opacity=".6" stroke-width="2"/>
${sq([1352, 130], 84, -12)} data-role="deco2" fill="${ink}"/>
${sq([1448, 206], 30, -12)} data-role="deco" fill="${ink}"/>
${sq([1500, 250], 12, -12)} data-role="detail" fill="${ink}"/>
`),
}

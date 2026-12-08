// 蒸汽机 · decoration (DECO-CONTRACT.md): a sky disc rising behind the flywheel's upper right, crossed by a prussian band
// (with a paper gap) that runs from the top edge toward the frame's top-right corner and carries on as two squares; the piston
// stroke dimensioned above the guides; a dotted paper ring in the disc with one moving part, a prussian satellite riding it
// once in 24 s (box 22×22, clear of the machine).
const f = (n) => +n.toFixed(2)
const ink = 'var(--ink)', paper = 'var(--canvas)'
const P = (p) => `${f(p[0])} ${f(p[1])}`
const svgOf = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">${body}</svg>`
const strip = (a, b, w) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), nx = (-dy / L) * w / 2, ny = (dx / L) * w / 2; return `M${P([a[0] + nx, a[1] + ny])}L${P([b[0] + nx, b[1] + ny])}L${P([b[0] - nx, b[1] - ny])}L${P([a[0] - nx, a[1] - ny])}Z` }
const at = (p, deg, s) => [p[0] + s * Math.cos((deg * Math.PI) / 180), p[1] + s * Math.sin((deg * Math.PI) / 180)]
const sq = (c, s, deg) => `<rect x="${f(c[0] - s / 2)}" y="${f(c[1] - s / 2)}" width="${s}" height="${s}" transform="rotate(${deg} ${f(c[0])} ${f(c[1])})"`

// the disc rises behind the flywheel's upper right (the rim overlaps it; the belt stays clear of it)
const SUN = [960, 300], RS = 200
// the band: from the top edge down toward the frame's top-right corner, stopping short; two squares carry the line on
const A = [640, -40], ANG = 35, BL = 920, BW = 48
const band = strip(A, at(A, ANG, BL), BW), gap = strip(at(A, ANG, -10), at(A, ANG, BL + 10), BW + 14)
// the piston's stroke, dimensioned above the guides: the crosshead pin runs from x 340 to 480 (2 × crank 70)
const S0 = 340, S1 = 480, SY = 472
const stroke = `M${S0} 512V${SY - 10}M${S1} 512V${SY - 10}M${S0} ${SY}H${S1}M${S0 - 7} ${SY + 7}l14 -14M${S1 - 7} ${SY + 7}l14 -14`
// a satellite riding a dotted ring inside the disc, once in 24 s
const RING = 118, DOT = 9

export default {
  back: svgOf(`
<circle cx="${SUN[0]}" cy="${SUN[1]}" r="${RS}" data-role="deco2" fill="${ink}"/>
<circle cx="${SUN[0]}" cy="${SUN[1]}" r="${RING}" fill="none" stroke="${paper}" stroke-width="3" stroke-dasharray="3 12"/>
<path d="${gap}" fill="${paper}"/>
<path d="${band}" data-role="deco" fill="${ink}"/>
${sq(at(A, ANG, BL + 46), 30, ANG)} data-role="deco" fill="${ink}"/>
${sq(at(A, ANG, BL + 86), 14, ANG)} data-role="detail" fill="${ink}"/>
<path d="${stroke}" data-role="detail" fill="none" stroke="${ink}" stroke-opacity=".6" stroke-width="2"/>
`),
  parts: [{
    id: 'satellite', layer: 'back',
    box: [SUN[0] + RING - DOT - 2, SUN[1] - DOT - 2, 2 * DOT + 4, 2 * DOT + 4],
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${2 * DOT + 4} ${2 * DOT + 4}"><circle cx="${DOT + 2}" cy="${DOT + 2}" r="${DOT}" data-role="deco" fill="${ink}"/></svg>`,
    origin: SUN, period: 24, easing: 'linear',
    keyframes: [{ offset: 0, transform: 'rotate(0deg)' }, { offset: 1, transform: 'rotate(360deg)' }],
  }],
}

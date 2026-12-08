// 车床 — an engine lathe, front elevation.
// The chuck spins the bar; its three jaws, seen from the side, rise and sink 120° apart.
// The carriage traverses along the bed, its apron handwheel rolling on the rack.
// The bar runs into a live centre seated on the product frame's left edge. The red tool post cuts.
// Design space 1600×1000; product frame x1080 y600 w400 h250.

const f = (n) => +n.toFixed(3)
const rad = (d) => (d * Math.PI) / 180
const frames = (n, at) => Array.from({ length: n + 1 }, (_, i) => ({ offset: f(i / n), transform: at(i / n) }))
const svg = ([x, y, w, h], body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><g transform="translate(${-x} ${-y})">${body}</g></svg>`
const ink = 'var(--ink)'
const paper = 'var(--canvas)'
const red = 'var(--accent)'

const AX = 725 // spindle axis, the frame's mid-height
const RB = 34 // bar radius
const SPIN = 3 // seconds per revolution of the chuck

// Jaws: radial blocks on the chuck face, from just inside the bar's skin (30) out to 96.
// Seen from the side, a jaw at angle a (0 = straight up) sits at height AX - 63·cos a.
// Front and back positions fall inside the bar's ink end, so depth order never shows.
const JR = 63
const jawBox = [500, AX - JR - 36, 52, 72]
const jaw = (k) => ({
  id: `jaw${k}`,
  box: jawBox,
  svg: svg(jawBox, `<rect x="502" y="${AX - JR - 33}" width="46" height="66" fill="${ink}"/>`),
  origin: [525, AX - JR],
  period: SPIN,
  easing: 'linear',
  keyframes: frames(72, (u) => `translate(0px, ${f(JR - JR * Math.cos(rad(360 * u + 120 * k)))}px)`),
})

// Carriage: sinusoidal traverse, 12 s there and back. The apron handwheel sits on the
// pinion shaft; the pinion (pitch radius 24) runs under the rack, so it turns -dx/24 rad.
const TRAVERSE = 12
const C0 = 790 // carriage centre at mid-travel
const AMP = 170
const RP = 24
const HW = [C0, 916] // handwheel centre
const dx = (u) => -AMP * Math.cos(rad(360 * u)) // starts at the chuck end
const carBox = [C0 - 104, AX + RB - 2, 208, 952 - (AX + RB - 2) + 4]
const hwBox = [HW[0] - 50, HW[1] - 50, 100, 100]

const rack = Array.from({ length: 86 }, (_, i) => `M${112 + i * 16} 886h8v10h-8z`).join('')

export default {
  id: 'lathe',
  title: '车床',
  static: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">
<rect width="1600" height="1000" fill="var(--canvas)"/>
<circle cx="476" cy="${AX}" r="250" fill="${ink}" fill-opacity=".06"/>
<path d="M226 0V100M836 0V100M1446 0V100" stroke="${ink}" stroke-width="6"/>
<path d="M208 98h36v26h-36zM818 98h36v26h-36zM1428 98h36v26h-36z" fill="${ink}"/>
<rect x="0" y="107" width="1600" height="10" fill="${ink}"/>
<rect x="186" y="36" width="80" height="152" fill="${paper}"/>
<rect x="186" y="36" width="80" height="152" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6"/>
<rect x="207" y="36" width="38" height="152" fill="${ink}"/>
<path d="M210 188V500M242 188V500" stroke="${ink}" stroke-width="6"/>
<circle cx="476" cy="${AX}" r="160" fill="none" stroke="${ink}" stroke-opacity=".4" stroke-width="2" stroke-dasharray="3 12"/>
<path d="M120 856V500H330L430 560V856Z" fill="${paper}"/>
<path d="M120 856V500H330L430 560V856Z" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6"/>
<circle cx="190" cy="690" r="16" fill="${ink}"/><circle cx="250" cy="690" r="16" fill="${ink}"/><circle cx="310" cy="690" r="16" fill="${ink}"/>
<rect x="430" y="${AX - 40}" width="22" height="80" fill="${ink}"/>
<rect x="455" y="${AX - 101}" width="42" height="202" fill="${paper}"/>
<rect x="455" y="${AX - 101}" width="42" height="202" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6"/>
<rect x="500" y="${AX - RB}" width="538" height="${2 * RB}" data-role="accent2" fill="${ink}"/>
<path d="M1074 ${AX - 24}H1048L1030 ${AX}L1048 ${AX + 24}H1074Z" fill="${ink}"/>
<path d="M150 896 180 960H400L430 896ZM1250 896 1270 960H1470L1490 896Z" fill="${paper}"/>
<path d="M150 896 180 960H400L430 896ZM1250 896 1270 960H1470L1490 896Z" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6"/>
<rect x="100" y="856" width="1408" height="30" fill="${ink}"/>
<path d="${rack}" fill="${ink}"/>
<path d="M0 966H1600V1000H0Z" fill="${ink}" fill-opacity=".07"/>
<rect x="0" y="960" width="1600" height="6" fill="${ink}"/>
<rect x="1077" y="597" width="406" height="256" fill="none" stroke="${ink}" stroke-width="6"/>
</svg>`,
  parts: [
    jaw(0),
    jaw(1),
    jaw(2),
    {
      id: 'carriage',
      box: carBox,
      svg: svg(
        carBox,
        `<path d="M${C0 - 70} 856H${C0 + 70}V948H${C0 - 70}Z" fill="${paper}"/>
<path d="M${C0 - 70} 856H${C0 + 70}V948H${C0 - 70}Z" fill="${ink}" fill-opacity=".13" stroke="${ink}" stroke-width="6"/>
<rect x="${C0 - 100}" y="826" width="200" height="30" fill="${ink}"/>
<rect x="${C0 - 62}" y="800" width="124" height="26" fill="${ink}"/>
<path d="M${C0 - 34} 800V772L${C0 - 46} ${AX + RB}H${C0 - 28}L${C0 - 16} 766H${C0 + 34}V800Z" fill="${red}"/>`,
      ),
      origin: [C0, 856],
      period: TRAVERSE,
      easing: 'linear',
      keyframes: frames(96, (u) => `translate(${f(dx(u))}px, 0px)`),
    },
    {
      id: 'handwheel',
      box: hwBox,
      svg: svg(
        hwBox,
        `<circle cx="${HW[0]}" cy="${HW[1]}" r="38" fill="${paper}"/>
<circle cx="${HW[0]}" cy="${HW[1]}" r="34" fill="none" stroke="${ink}" stroke-width="8"/>
${[0, 120, 240].map((a) => `<rect x="${HW[0] - 4}" y="${HW[1] - 32}" width="8" height="32" fill="${ink}" transform="rotate(${a} ${HW[0]} ${HW[1]})"/>`).join('')}
<circle cx="${HW[0]}" cy="${HW[1]}" r="10" fill="${ink}"/>
<circle cx="${HW[0] + 34}" cy="${HW[1]}" r="9" fill="${ink}"/>`,
      ),
      origin: HW,
      period: TRAVERSE,
      easing: 'linear',
      keyframes: frames(96, (u) => `translate(${f(dx(u))}px, 0px) rotate(${f((-dx(u) / RP) * (180 / Math.PI))}deg)`),
    },
  ],
}

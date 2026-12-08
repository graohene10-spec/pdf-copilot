// 「印张」PDF 页边版：每页一张，画在页自己的边框图上（border-image）。
// 几何逐字照抄设计稿的 reader-design-typo/work/gen.mjs 里的 leaf()，只改了三处（主人定的和双页要的）：
//   1. 大数字印完整页码（设计稿只印个位）。版面的其余部分仍按个位数取（折标位置、哪几件、红色）。
//      一位数照原样；多位数挤进一位数的宽度（最宽的「4」，235px），三位数起字也小一号，
//      这样数字旁那几件（u≈100–330）的位置不用动，构图和设计稿一样。
//   2. 数字在哪一边由调用方给：单页时奇左偶右（同设计稿）；双页并排时永远在外侧。
//   3. 双页并排时不画「对侧」（内侧）那一半：内侧挨着另一页，画了会压到另一页上。
// 生成的是 data: URI，cx.js 只给已经渲染出来的页和它前后几页挂上，滚动时不跑。

const THEMES = {
  light: { paper: '#f2efe8', page: '#fefdfa', ink: '#161412', red: '#c3301b', pale: .07, field: .05, line: .42, soft: .2, dot: .38 },
  dark: { paper: '#171614', page: '#1f1e1a', ink: '#eee9df', red: '#e8553d', pale: .1, field: .065, line: .4, soft: .2, dot: .36 },
}
const hex = (h, a) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})` }
const wrap = (w, h, body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`
const FONT = `font-family="Bahnschrift, 'DIN Alternate', sans-serif" font-weight="700" font-stretch="75%"`
function kit(t, id) {
  const ink = a => a === 1 ? t.ink : hex(t.ink, a)
  return {
    ink, red: t.red,
    defs: `<pattern id="d${id}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.05" fill="${ink(t.dot)}"/></pattern><pattern id="r${id}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.05" fill="${t.red}"/></pattern>`,
    dots: `url(#d${id})`, rdots: `url(#r${id})`,
  }
}

const L = 760, MID = 40, TOP = 360, EDGE = 60, OUTX = 640, OUTY = 24
const W = L * 2 + MID, H = TOP + EDGE
// Bahnschrift 700、75% 宽、470px 时每个数字的步进（本机 Chromium 实测）
const ADVANCE = [227, 141, 216, 218, 235, 224, 211, 208, 229, 211]
const BOX = 235

function leaf(number, t, side, inner) {
  const d = number % 10
  const k = kit(t, 'l' + d)
  const other = side === 'l' ? 'r' : 'l'
  const X = (s, u) => s === 'l' ? OUTX - u : L + MID + (L - OUTX) + u
  const Y = v => OUTY + v
  const rect = (s, u, v, w, h, fill, extra = '') => `<rect x="${s === 'l' ? X(s, u) - w : X(s, u)}" y="${Y(v)}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`
  const hl = (s, u, v, len, a = t.line, sw = 1) => `<rect x="${s === 'l' ? X(s, u) - len : X(s, u)}" y="${Y(v)}" width="${len}" height="${sw}" fill="${k.ink(a)}"/>`
  const vl = (s, u, v, len, a = t.line, sw = 1) => `<rect x="${s === 'l' ? X(s, u) - sw : X(s, u)}" y="${Y(v)}" width="${sw}" height="${len}" fill="${k.ink(a)}"/>`
  const SIZE = 470, BASE = Y(329), TUCK = 22
  const digit = mode => {
    const text = String(number), n = text.length
    const size = n <= 2 ? SIZE : n === 3 ? 400 : 352
    const natural = [...text].reduce((sum, c) => sum + ADVANCE[+c], 0) * size / SIZE
    const sx = n === 1 ? 1 : Math.min(1, BOX / natural)
    const x = X(side, -TUCK)
    const anchor = side === 'l' ? 'end' : 'start'
    const paint = mode === 'pale' ? `fill="${k.ink(t.pale)}"` : mode === 'red' ? `fill="none" stroke="${t.red}" stroke-width="1.6"` : `fill="none" stroke="${k.ink(t.line)}" stroke-width="1.2"`
    // 横向压窄用 scale；描边加 non-scaling-stroke，空心数字的竖笔不会跟着变细
    return `<g transform="translate(${x} ${BASE}) scale(${sx.toFixed(4)} 1)"><text x="0" y="0" text-anchor="${anchor}" ${FONT} font-size="${size}" ${paint} vector-effect="non-scaling-stroke">${text}</text></g>`
  }
  let gap = '', edge = ''
  // 裁切线：数字一侧总是有；对侧只在单页时画
  for (const s of inner ? ['l', 'r'] : [side]) { gap += hl(s, 6, 0, 22, t.line); gap += vl(s, 0, -22, 16, t.line) }
  gap += rect(side, -44, -5, 44, 5, k.ink(1))
  const step = rect(side, 4, 12 + d * 31, 7, 22, d === 0 ? t.red : k.ink(1))
  for (let i = 0; i < 5; i++) edge += `<rect x="${side === 'l' ? X('l', 3) - (i ? 5 : 11) : X('r', 3)}" y="${TOP + i * 12}" width="${i ? 5 : 11}" height="1" fill="${k.ink(t.soft + .08)}"/>`

  // 每个个位数：[数字一侧, 对侧]
  const P = {
    0: () => [digit('red'), rect(other, 0, 40, 260, 3, k.ink(.9)) + hl(other, 0, 47, 420) + rect(other, 300, 70, 120, 62, k.dots)],
    1: () => [digit('pale') + rect(side, 118, 252, 190, 6, k.ink(1)) + rect(side, 318, 238, 8, 8, k.ink(1)), hl(other, 0, 118, 640, t.line)],
    2: () => [digit('pale') + hl(side, 196, 60, 330) + hl(side, 196, 66, 250) + hl(side, 196, 72, 170), rect(other, 44, 196, 164, 84, k.dots) + rect(other, 44, 286, 60, 4, k.ink(1))],
    3: () => [rect(side, 96, 150, 250, 179, k.ink(t.field)) + digit('line'), rect(other, 58, 36, 8, 128, k.ink(1)) + vl(other, 72, 36, 220)],
    4: () => [digit('pale') + vl(side, 214, 0, 329) + vl(side, 222, 0, 329) + vl(side, 230, 0, 329, t.line, 3), rect(other, 20, 60, 10, 10, k.ink(1)) + rect(other, 20, 76, 10, 10, k.ink(.45)) + rect(other, 20, 92, 10, 10, 'none', `stroke="${k.ink(t.line)}" stroke-width="1"`)],
    5: () => [digit('pale') + rect(side, 204, 0, 14, 14, t.red) + rect(side, 204, 322, 240, 3, k.ink(.9)) + hl(side, 204, 329, 380), rect(other, 84, 0, 120, 329, k.ink(t.field)) + rect(other, 84, 0, 120, 4, k.ink(1))],
    6: () => [digit('line') + rect(side, 196, 148, 264, 8, k.ink(1)), [0, 1, 2, 3].map(i => vl(other, 40 + i * 60, 40, 180, t.soft + .06) + hl(other, 40, 40 + i * 60, 181, t.soft + .06)).join('')],
    7: () => [digit('pale') + rect(side, 206, 0, 44, 329, k.dots), hl(other, 0, 300, 500) + hl(other, 0, 306, 320)],
    8: () => [digit('pale') + rect(side, 214, 150, 30, 30, k.ink(1)) + hl(side, 214, 186, 300), rect(other, 40, 0, 3, 329, k.ink(.9)) + vl(other, 47, 0, 329)],
    9: () => [rect(side, 0, 0, 150, 329, k.ink(t.field)) + digit('line'), rect(other, 0, 30, 180, 6, k.ink(1)) + hl(other, 0, 42, 360)],
  }
  const [mine, theirs] = P[d]()
  const desk = mine + (inner ? theirs : '') + step
  const clip = `<clipPath id="c"><rect x="0" y="0" width="${OUTX}" height="${TOP}"/><rect x="${L + MID + L - OUTX}" y="0" width="${OUTX}" height="${TOP}"/></clipPath>`
  return wrap(W, H, `<g clip-path="url(#c)">${desk}</g>${gap}${edge}`, k.defs + clip)
}

const uri = text => `url("data:image/svg+xml,${text.replace(/[\r\n%#()<>?[\\\]^`{|}"]/g, encodeURIComponent)}")`
/** 一页的两张版面（浅色、深色），给 CSS 变量用。 */
export const leafUris = (number, side, inner) => [uri(leaf(number, THEMES.light, side, inner)), uri(leaf(number, THEMES.dark, side, inner))]
export const LEAF_MIN = { height: TOP - OUTY, width: L * 2 - OUTX * 2 } // 页比这小时浏览器会把整张边框图缩小，版面离开页边：不画

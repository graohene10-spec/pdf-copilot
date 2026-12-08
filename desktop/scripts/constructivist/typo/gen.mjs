// 生成全部 SVG（明 / 暗各一套）和参考样式 typo.css。用法：node gen.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const OUT = resolve(import.meta.dirname, '..')
const SVG = join(OUT, 'svg'); mkdirSync(SVG, { recursive: true })

export const THEMES = {
  light: { paper: '#f2efe8', page: '#fefdfa', ink: '#161412', red: '#c3301b', pale: .07, field: .05, line: .42, soft: .2, dot: .38 },
  dark: { paper: '#171614', page: '#1f1e1a', ink: '#eee9df', red: '#e8553d', pale: .1, field: .065, line: .4, soft: .2, dot: .36 },
}
const hex = (h, a) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})` }
const mix = (a, b, p) => '#' + [0, 2, 4].map(i => Math.round(parseInt(a.slice(1 + i, 3 + i), 16) * p + parseInt(b.slice(1 + i, 3 + i), 16) * (1 - p)).toString(16).padStart(2, '0')).join('')
const wrap = (w, h, body, defs = '', pa = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"${pa}>${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`
const FONT = `font-family="Bahnschrift, 'DIN Alternate', sans-serif" font-weight="700" font-stretch="75%"`

function kit(t, id) {
  const ink = a => a === 1 ? t.ink : hex(t.ink, a)
  return {
    ink, red: t.red,
    defs: `<pattern id="d${id}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.05" fill="${ink(t.dot)}"/></pattern><pattern id="r${id}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.05" fill="${t.red}"/></pattern>`,
    dots: `url(#d${id})`, rdots: `url(#r${id})`,
  }
}

// ── 页边版（PDF 每页一张，按页码个位数取）────────────────────────────────
// 一张图切成九宫格当 border-image：左上角、右上角各一块 760×360 的版面，贴在页的左上 / 右上角。
// 坐标用 (u, v)：u 是离页边向外的距离（负数在页面上方的缝里），v 是离页顶向下的距离（负数在缝里）。
const L = 760, MID = 40, TOP = 360, EDGE = 60, OUTX = 640, OUTY = 24
export const LEAF = { L, MID, TOP, EDGE, OUTX, OUTY, W: L * 2 + MID, H: TOP + EDGE }
function leaf(d, t) {
  const k = kit(t, 'l' + d)
  const side = d % 2 ? 'l' : 'r'
  const other = side === 'l' ? 'r' : 'l'
  const X = (s, u) => s === 'l' ? OUTX - u : L + MID + (L - OUTX) + u
  const Y = v => OUTY + v
  const rect = (s, u, v, w, h, fill, extra = '') => `<rect x="${s === 'l' ? X(s, u) - w : X(s, u)}" y="${Y(v)}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`
  const hl = (s, u, v, len, a = t.line, sw = 1) => `<rect x="${s === 'l' ? X(s, u) - len : X(s, u)}" y="${Y(v)}" width="${len}" height="${sw}" fill="${k.ink(a)}"/>`
  const vl = (s, u, v, len, a = t.line, sw = 1) => `<rect x="${s === 'l' ? X(s, u) - sw : X(s, u)}" y="${Y(v)}" width="${sw}" height="${len}" fill="${k.ink(a)}"/>`
  const SIZE = 470, BASE = Y(329), TUCK = 22
  const digit = (mode) => {
    const x = side === 'l' ? X('l', -TUCK) : X('r', -TUCK)
    const anchor = side === 'l' ? 'end' : 'start'
    const paint = mode === 'pale' ? `fill="${k.ink(t.pale)}"` : mode === 'red' ? `fill="none" stroke="${t.red}" stroke-width="1.6"` : `fill="none" stroke="${k.ink(t.line)}" stroke-width="1.2"`
    return `<text x="${x}" y="${BASE}" text-anchor="${anchor}" ${FONT} font-size="${SIZE}" ${paint}>${d}</text>`
  }
  let desk = '', gap = '', edge = ''
  // 两侧都有的：裁切线（只在页顶两角，所以每条页缝里只有一组）
  for (const s of ['l', 'r']) { gap += hl(s, 6, 0, 22, t.line); gap += vl(s, 0, -22, 16, t.line) }
  // 数字一侧：页头小黑签、台阶状的折标（个位数越大越靠下）、沿页边的刻度
  gap += rect(side, -44, -5, 44, 5, k.ink(1))
  const step = rect(side, 4, 12 + d * 31, 7, 22, d === 0 ? t.red : k.ink(1))
  for (let i = 0; i < 5; i++) edge += `<rect x="${side === 'l' ? X('l', 3) - (i ? 5 : 11) : X('r', 3)}" y="${TOP + i * 12}" width="${i ? 5 : 11}" height="1" fill="${k.ink(t.soft + .08)}"/>`

  const P = {
    0: () => digit('red') + rect(other, 0, 40, 260, 3, k.ink(.9)) + hl(other, 0, 47, 420) + rect(other, 300, 70, 120, 62, k.dots),
    1: () => digit('pale') + rect(side, 118, 252, 190, 6, k.ink(1)) + rect(side, 318, 238, 8, 8, k.ink(1)) + hl(other, 0, 118, 640, t.line),
    2: () => digit('pale') + hl(side, 196, 60, 330) + hl(side, 196, 66, 250) + hl(side, 196, 72, 170) + rect(other, 44, 196, 164, 84, k.dots) + rect(other, 44, 286, 60, 4, k.ink(1)),
    3: () => rect(side, 96, 150, 250, 179, k.ink(t.field)) + digit('line') + rect(other, 58, 36, 8, 128, k.ink(1)) + vl(other, 72, 36, 220),
    4: () => digit('pale') + vl(side, 214, 0, 329) + vl(side, 222, 0, 329) + vl(side, 230, 0, 329, t.line, 3) + rect(other, 20, 60, 10, 10, k.ink(1)) + rect(other, 20, 76, 10, 10, k.ink(.45)) + rect(other, 20, 92, 10, 10, 'none', `stroke="${k.ink(t.line)}" stroke-width="1"`),
    5: () => digit('pale') + rect(side, 204, 0, 14, 14, t.red) + rect(side, 204, 322, 240, 3, k.ink(.9)) + hl(side, 204, 329, 380) + rect(other, 84, 0, 120, 329, k.ink(t.field)) + rect(other, 84, 0, 120, 4, k.ink(1)),
    6: () => digit('line') + rect(side, 196, 148, 264, 8, k.ink(1)) + [0, 1, 2, 3].map(i => vl(other, 40 + i * 60, 40, 180, t.soft + .06) + hl(other, 40, 40 + i * 60, 181, t.soft + .06)).join(''),
    7: () => digit('pale') + rect(side, 206, 0, 44, 329, k.dots) + hl(other, 0, 300, 500) + hl(other, 0, 306, 320),
    8: () => digit('pale') + rect(side, 214, 150, 30, 30, k.ink(1)) + hl(side, 214, 186, 300) + rect(other, 40, 0, 3, 329, k.ink(.9)) + vl(other, 47, 0, 329),
    9: () => rect(side, 0, 0, 150, 329, k.ink(t.field)) + digit('line') + rect(other, 0, 30, 180, 6, k.ink(1)) + hl(other, 0, 42, 360),
  }
  desk = P[d]() + step
  // 版面只画在页外：页的正上方那 24px 的缝里只放小黑签和裁切线
  const clip = `<clipPath id="c"><rect x="0" y="0" width="${OUTX}" height="${TOP}"/><rect x="${L + MID + L - OUTX}" y="0" width="${OUTX}" height="${TOP}"/></clipPath>`
  return wrap(LEAF.W, LEAF.H, `<g clip-path="url(#c)">${desk}</g>${gap}${edge}`, k.defs + clip)
}

// ── Markdown：纸头（两角的裁切线和小黑签）、每个二级标题旁的版面、文末的版面 ─────────────
function mdHead(side, t) {
  const k = kit(t, 'h' + side); const W = 760, H = 120
  const X = u => side === 'l' ? OUTX - u : (W - OUTX) + u
  const r = (u, v, w, h, fill) => `<rect x="${side === 'l' ? X(u) - w : X(u)}" y="${24 + v}" width="${w}" height="${h}" fill="${fill}"/>`
  let s = r(0, 0, 640, 1, k.ink(t.soft)) + r(6, 0, 22, 1, k.ink(t.line)) + r(0, -22, 1, 16, k.ink(t.line))
  if (side === 'l') s += r(-56, -6, 56, 6, k.ink(1))
  else s += r(40, 0, 3, 96, k.ink(.9)) + r(47, 0, 1, 96, k.ink(t.line))
  return wrap(W, H, s, k.defs)
}
// 二级标题旁的配件：数字本身是 CSS 计数器，这里只是跟它搭的线和块。画在离纸边 u、离标题顶 v 的地方。
function mdSec(i, side, t) {
  const k = kit(t, 's' + i + side); const W = 640, H = 360
  const r = (u, v, w, h, fill, extra = '') => `<rect x="${side === 'l' ? W - u - w : u}" y="${v}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`
  const lead = r(0, 0, 640, 1, k.ink(t.line))
  const P = side === 'l' ? [
    () => lead + r(80, 196, 190, 6, k.ink(1)) + r(278, 182, 8, 8, k.ink(1)),
    () => lead + r(180, 0, 1, 259, k.ink(t.line)) + r(188, 0, 1, 259, k.ink(t.line)) + r(196, 0, 3, 259, k.ink(t.line)),
    () => lead + r(220, 24, 44, 235, k.dots),
    () => lead + r(180, 110, 30, 30, k.ink(1)) + r(180, 146, 300, 1, k.ink(t.line)),
    () => lead + r(170, 252, 240, 3, k.ink(.9)) + r(170, 259, 380, 1, k.ink(t.line)) + r(170, 24, 14, 14, t.red),
  ] : [
    () => lead + r(632, -4, 8, 8, k.ink(1)),
    () => r(0, 0, 260, 3, k.ink(.9)) + r(0, 7, 420, 1, k.ink(t.line)) + r(300, 30, 120, 62, k.dots),
    () => lead + r(58, 0, 8, 128, k.ink(1)) + r(72, 0, 1, 220, k.ink(t.line)),
    () => lead + r(84, 0, 120, 240, k.ink(t.field)) + r(84, 0, 120, 4, k.ink(1)),
    () => lead + [0, 1, 2, 3].map(j => r(40 + j * 60, 30, 1, 180, k.ink(t.soft + .06)) + r(40, 30 + j * 60, 181, 1, k.ink(t.soft + .06))).join(''),
  ]
  return wrap(W, H + 8, `<g transform="translate(0 8)">${P[i]()}</g>`, k.defs)
}
function mdFoot(side, t) {
  const k = kit(t, 'f' + side); const W = 760, H = 300
  const X = u => side === 'l' ? OUTX - u : (W - OUTX) + u
  const r = (u, v, w, h, fill, extra = '') => `<rect x="${side === 'l' ? X(u) - w : X(u)}" y="${v}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`
  let s = ''
  if (side === 'r') {
    // 文末：收尾的黑方块压在纸的右下角外，旁边一大一小两个方块
    s += r(0, 0, 640, 1, k.ink(t.soft)) + r(0, 0, 1, 300, k.ink(t.soft))   // 纸的下边、右边延出去的线
    s += r(-18, 26, 18, 18, k.ink(1))                                   // 黑方块（文末符号），对齐纸右边
    s += r(26, 26, 230, 230, k.ink(t.field))                            // 淡的大方块
    s += r(176, 196, 160, 60, k.dots)                                   // 网点块
    s += r(12, 244, 24, 24, t.red)                                      // 朱红小方块
  } else {
    s += r(0, 0, 640, 1, k.ink(t.soft)) + r(0, 0, 1, 300, k.ink(t.soft))

  }
  return wrap(W, H, s, k.defs)
}

// ── 顶上两条 ───────────────────────────────────────────────────────────
// 标签栏：一幅块面的构成，靠右。
function tabArt(t) {
  const k = kit(t, 'tab'); const W = 340, H = 50
  // 一排立在栏底粗线上的条块：宽窄、高矮、深浅各不相同，像一行没有字的铅字。
  const st = (x, w, h, fill, extra = '') => `<rect x="${x}" y="${H - h}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`
  let s = ''
  s += st(0, 1, 50, k.ink(t.line)) + st(7, 1, 50, k.ink(t.line)) + st(14, 3, 50, k.ink(.85))
  s += st(28, 12, 30, k.ink(1))
  s += st(50, 118, 50, k.ink(t.field + .01))
  s += st(62, 94, 20, k.dots)
  s += st(176, 18, 50, k.ink(1))
  s += `<rect x="202" y="10" width="11" height="11" fill="${t.red}"/>` + st(207, 1, 22, k.ink(t.line))
  s += `<rect x="226.5" y="${H - 15.5}" width="58" height="15" fill="none" stroke="${k.ink(t.line)}" stroke-width="1"/>`
  s += st(296, 6, 36, k.ink(1)) + st(306, 2, 36, k.ink(.85)) + st(312, 1, 36, k.ink(t.line))
  s += st(326, 14, 9, k.ink(1))
  return wrap(W, H, s, k.defs)
}
// 工具栏：一道文武线，三段图：起头、中段（横向拉伸）、收尾。
function ruleArt(part, t) {
  const k = kit(t, 'rule')
  if (part === 'start') return wrap(26, 52, `<rect x="0" y="19" width="14" height="14" fill="${k.ink(1)}"/><rect x="14" y="22" width="12" height="3" fill="${k.ink(.85)}"/><rect x="14" y="29" width="12" height="1" fill="${k.ink(t.line)}"/>`)
  if (part === 'mid') return wrap(8, 52, `<rect x="0" y="22" width="8" height="3" fill="${k.ink(.85)}"/><rect x="0" y="29" width="8" height="1" fill="${k.ink(t.line)}"/>`, '', ' preserveAspectRatio="none"')
  return wrap(120, 52, `<rect x="0" y="22" width="34" height="3" fill="${k.ink(.85)}"/><rect x="0" y="29" width="112" height="1" fill="${k.ink(t.line)}"/><rect x="112" y="19" width="3" height="14" fill="${t.red}"/>`)
}

// ── 助手栏 ─────────────────────────────────────────────────────────────
function bracket(which, t) {
  const k = kit(t, 'b' + which); const W = 150, H = 150
  if (which === 'open') return wrap(W, H, `<rect x="24" y="24" width="126" height="100" fill="${k.ink(t.field)}"/><path d="M0 0H86V9H9V112H0Z" fill="${k.ink(1)}"/><rect x="100" y="4" width="50" height="1" fill="${k.ink(t.line)}"/>`, k.defs)
  return wrap(W, H, `<path d="M150 150H64V141H141V38H150Z" fill="${k.ink(1)}"/><rect x="0" y="145" width="50" height="1" fill="${k.ink(t.line)}"/><rect x="118" y="118" width="12" height="12" fill="${t.red}"/>`, k.defs)
}
function strip(t) { // 色标：五个小方块，立在助手栏头的底线上
  const k = kit(t, 'strip'); const c = [k.ink(1), k.ink(.55), k.ink(.25)]
  return wrap(48, 8, c.map((f, i) => `<rect x="${i * 10}" y="0" width="8" height="8" fill="${f}"/>`).join('') + `<rect x="30.5" y="0.5" width="7" height="7" fill="none" stroke="${k.ink(.6)}" stroke-width="1"/><rect x="40" y="0" width="8" height="8" fill="${t.red}"/>`)
}

export const files = {}
for (const [name, t] of Object.entries(THEMES)) {
  const put = (file, text) => { files[`${file}-${name}.svg`] = text; writeFileSync(join(SVG, `${file}-${name}.svg`), text) }
  for (let d = 0; d < 10; d++) put(`leaf-${d}`, leaf(d, t))
  for (const s of ['l', 'r']) { put(`md-head-${s}`, mdHead(s, t)); put(`md-foot-${s}`, mdFoot(s, t)); for (let i = 0; i < 5; i++) put(`md-sec-${i}-${s}`, mdSec(i, s, t)) }
  put('tab', tabArt(t)); for (const p of ['start', 'mid', 'end']) put(`rule-${p}`, ruleArt(p, t))
  put('bracket-open', bracket('open', t)); put('bracket-close', bracket('close', t))
}

// ── 参考样式 ───────────────────────────────────────────────────────────
export function css(url) {
  const T = n => n === 'light' ? `:root[data-theme="light"]` : `:root[data-theme="dark"]`
  let s = `/* 构成主义 · 阅读区装饰「印张」参考样式。由 work/gen.mjs 生成。全部静态，没有动画，没有滚动监听。 */\n`
  for (const [n, t] of Object.entries(THEMES)) {
    const u = f => url(`${f}-${n}.svg`)
    const ink = a => hex(t.ink, a)
    s += `
/* ===== ${n} ===== */
${T(n)}{--tx-ink:${t.ink};--tx-red:${t.red};--tx-pale:${mix(t.ink, t.paper, t.pale)};--tx-line:${ink(t.line)};--tx-frame:${ink(.6)}}

/* PDF：每页一张页边版，按页码个位数取。画在页自己的边框图上，所以不受页的 contain:paint 影响。 */
${T(n)} .pdf-viewport .page-slot{border-image-slice:${TOP} ${L} 0 ${L};border-image-width:${TOP}px ${L}px 0 ${L}px;border-image-outset:${OUTY}px ${OUTX}px 0 ${OUTX}px;border-image-repeat:stretch round;box-shadow:0 0 0 1px var(--tx-frame)}
${Array.from({ length: 10 }, (_, d) => `${T(n)} .pdf-viewport .page-slot[data-page$="${d}"]{border-image-source:${u('leaf-' + d)}}`).join('\n')}

/* Markdown：纸头、文末各一幅；每个二级标题旁一个真的节号。 */
${T(n)} .markdown-stage{overflow:clip;overflow-clip-margin:30px;padding-bottom:270px}
${T(n)} .markdown-paper{position:relative;box-shadow:0 0 0 1px var(--tx-frame);border-color:transparent;counter-reset:tx-sec}
${T(n)} .markdown-paper::before{content:'';position:absolute;left:-${OUTX+1}px;right:-${OUTX+1}px;top:-25px;height:120px;pointer-events:none;background:${u('md-head-l')} left top no-repeat,${u('md-head-r')} right top no-repeat}
${T(n)} .markdown-paper::after{content:'';position:absolute;left:-${OUTX+1}px;right:-${OUTX+1}px;top:calc(100% + 1px);height:300px;pointer-events:none;background:${u('md-foot-l')} left top no-repeat,${u('md-foot-r')} right top no-repeat}
${T(n)} .markdown-paper h2{counter-increment:tx-sec}
${T(n)} .markdown-paper h2::before{content:counter(tx-sec);position:absolute;top:-8px;right:calc(100% + var(--tx-pad,57px) - 22px);font:700 370px/.7 Bahnschrift,sans-serif;font-stretch:75%;height:259px;color:var(--tx-pale);clip-path:inset(-20px 22px -20px -700px);pointer-events:none;white-space:nowrap}
${T(n)} .markdown-paper h2::after{content:'';position:absolute;top:-16px;left:calc(-1 * var(--tx-pad,57px) - 640px);right:calc(-1 * var(--tx-pad,57px) - 640px);height:368px;pointer-events:none;background:no-repeat left top,no-repeat right top}
${Array.from({ length: 5 }, (_, i) => `${T(n)} .markdown-paper h2:nth-of-type(5n+${i + 1})::after{background-image:${u(`md-sec-${i}-l`)},${u(`md-sec-${i}-r`)}}`).join(String.fromCharCode(10))}

/* 标签栏：空着的那一段里放一幅块面构成，靠右；空间不够时从左边被裁掉。 */
${T(n)} .file-tabs::after{content:'';flex:1 1 0;min-width:0;align-self:stretch;margin:0 0 0 -2px;pointer-events:none;background:${u('tab')} right 14px top no-repeat}
/* 工具栏：最后一个工具和搜索框之间一道文武线，跟着空隙伸缩。 */
${T(n)} .reader-tools::before{content:'';order:1;flex:1 1 0;min-width:0;align-self:stretch;margin:0 -10px 0 0;pointer-events:none;background:${u('rule-start')} left 14px top no-repeat,${u('rule-end')} right 32px top no-repeat,${u('rule-mid')} left 40px top / calc(100% - 192px) 52px no-repeat}
${T(n)} .reader-tools>.reader-search{order:2;margin-left:0}

/* 助手栏 */
${T(n)} .ai-welcome{padding-bottom:48px;background:${u('bracket-open')} left 10px top 30px no-repeat,${u('bracket-close')} right 10px bottom 0 no-repeat}
${T(n)} .ai-welcome .task-pick button{border-radius:0;border:1px solid var(--tx-ink);box-shadow:inset 4px 0 0 var(--tx-ink);padding-left:14px}
${T(n)} .composer-field::before{content:'';position:absolute;left:-1px;top:-4px;width:72px;height:4px;background:var(--tx-ink);pointer-events:none}
`
  }
  return s
}
writeFileSync(join(OUT, 'typo.css'), css(f => `url(svg/${f})`))
console.log(Object.keys(files).length, 'svg')

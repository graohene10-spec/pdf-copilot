// 构成主义「印张」：PDF 每页一张页边版，画在页自己的边框图上（border-image，样式见 constructivist.css 的 tx 层），
// 所以不受页的 contain:paint 裁剪。几何逐字照搬现场版原型 tx-leaf.js（它又照抄设计稿 reader-design-typo/work/gen.mjs 的 leaf()）：
//   1. 大数字印完整页码。版面的其余部分仍按个位数取（折标位置、哪几件、红色）。一位数照原样；多位数挤进一位数的宽度
//      （最宽的「4」，235px），三位数起字也小一号，数字旁那几件的位置不动。
//   2. 数字在哪一边：单页时奇左偶右；双页并排时永远在外侧（读 continuous.mjs 写在页上的 justifySelf）。
//   3. 双页并排时不画内侧那一半（挨着另一页，画了会压到另一页上）。
// 什么时候挂（attachLeaves，照原型 cx.js 的 leaves()）：一页加上 page-ready 时给它和前后各 3 页挂上，离它 10 页以外的摘掉；
// 页的行内样式变了（缩放、单双页、页大小不一）时重算已挂的。只看页的 class 和 style，滚动本身不跑任何脚本。
// 这个文件开头的几何部分不碰 DOM，单元测试直接加载。

type Theme = { paper: string; page: string; ink: string; red: string; pale: number; field: number; line: number; soft: number; dot: number }
export type Side = 'l' | 'r'
const THEMES: Record<'light' | 'dark', Theme> = {
  light: { paper: '#f2efe8', page: '#fefdfa', ink: '#161412', red: '#c3301b', pale: .07, field: .05, line: .42, soft: .2, dot: .38 },
  dark: { paper: '#171614', page: '#1f1e1a', ink: '#eee9df', red: '#e8553d', pale: .1, field: .065, line: .4, soft: .2, dot: .36 },
}
const hex = (h: string, a: number) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})` }
const wrap = (w: number, h: number, body: string, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`
const FONT = `font-family="Bahnschrift, 'DIN Alternate', sans-serif" font-weight="700" font-stretch="75%"`
function kit(t: Theme, id: string) {
  const ink = (a: number) => a === 1 ? t.ink : hex(t.ink, a)
  return {
    ink, red: t.red,
    defs: `<pattern id="d${id}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.05" fill="${ink(t.dot)}"/></pattern><pattern id="r${id}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.05" fill="${t.red}"/></pattern>`,
    dots: `url(#d${id})`, rdots: `url(#r${id})`,
  }
}

const L = 760, MID = 40, TOP = 360, EDGE = 60, OUTX = 640, OUTY = 24
const W = L * 2 + MID, H = TOP + EDGE
// Bahnschrift 700、75% 宽、470px 时每个数字的步进（Chromium 实测）
export const ADVANCE = [227, 141, 216, 218, 235, 224, 211, 208, 229, 211]
const BOX = 235
const SIZE = 470

/** 大数字的字号和横向压缩比：一位数原样；多位数挤进一位数的宽度，三位数起字小一号。 */
export function digitFit(number: number) {
  const text = String(number), n = text.length
  const size = n <= 2 ? SIZE : n === 3 ? 400 : 352
  const natural = [...text].reduce((sum, c) => sum + ADVANCE[+c], 0) * size / SIZE
  return { size, scale: n === 1 ? 1 : Math.min(1, BOX / natural) }
}

/** 一页的页边版（SVG 文本）。side：数字在哪边；inner：画不画对侧那一半（单页画，双页不画）。 */
export function leafSvg(number: number, theme: 'light' | 'dark', side: Side, inner: boolean) {
  const t = THEMES[theme]
  const d = number % 10
  const k = kit(t, 'l' + d)
  const other: Side = side === 'l' ? 'r' : 'l'
  const X = (s: Side, u: number) => s === 'l' ? OUTX - u : L + MID + (L - OUTX) + u
  const Y = (v: number) => OUTY + v
  const rect = (s: Side, u: number, v: number, w: number, h: number, fill: string, extra = '') => `<rect x="${s === 'l' ? X(s, u) - w : X(s, u)}" y="${Y(v)}" width="${w}" height="${h}" fill="${fill}" ${extra}/>`
  const hl = (s: Side, u: number, v: number, len: number, a = t.line, sw = 1) => `<rect x="${s === 'l' ? X(s, u) - len : X(s, u)}" y="${Y(v)}" width="${len}" height="${sw}" fill="${k.ink(a)}"/>`
  const vl = (s: Side, u: number, v: number, len: number, a = t.line, sw = 1) => `<rect x="${s === 'l' ? X(s, u) - sw : X(s, u)}" y="${Y(v)}" width="${sw}" height="${len}" fill="${k.ink(a)}"/>`
  const BASE = Y(329), TUCK = 22
  const digit = (mode: 'pale' | 'red' | 'line') => {
    const text = String(number), { size, scale } = digitFit(number)
    const x = X(side, -TUCK)
    const anchor = side === 'l' ? 'end' : 'start'
    const paint = mode === 'pale' ? `fill="${k.ink(t.pale)}"` : mode === 'red' ? `fill="none" stroke="${t.red}" stroke-width="1.6"` : `fill="none" stroke="${k.ink(t.line)}" stroke-width="1.2"`
    // 横向压窄用 scale；描边加 non-scaling-stroke，空心数字的竖笔不会跟着变细
    return `<g transform="translate(${x} ${BASE}) scale(${scale.toFixed(4)} 1)"><text x="0" y="0" text-anchor="${anchor}" ${FONT} font-size="${size}" ${paint} vector-effect="non-scaling-stroke">${text}</text></g>`
  }
  let gap = '', edge = ''
  // 裁切线：数字一侧总是有；对侧只在单页时画
  for (const s of inner ? ['l', 'r'] as Side[] : [side]) { gap += hl(s, 6, 0, 22, t.line); gap += vl(s, 0, -22, 16, t.line) }
  gap += rect(side, -44, -5, 44, 5, k.ink(1))
  const step = rect(side, 4, 12 + d * 31, 7, 22, d === 0 ? t.red : k.ink(1))
  for (let i = 0; i < 5; i++) edge += `<rect x="${side === 'l' ? X('l', 3) - (i ? 5 : 11) : X('r', 3)}" y="${TOP + i * 12}" width="${i ? 5 : 11}" height="1" fill="${k.ink(t.soft + .08)}"/>`

  // 每个个位数：[数字一侧, 对侧]
  const P: Record<number, () => [string, string]> = {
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

const uri = (text: string) => `url("data:image/svg+xml,${text.replace(/[\r\n%#()<>?[\\\]^`{|}"]/g, encodeURIComponent)}")`
/** 一页的两张版面（浅色、深色），给 CSS 变量 --tx-leaf-l / --tx-leaf-d 用。 */
export const leafUris = (number: number, side: Side, inner: boolean) => [uri(leafSvg(number, 'light', side, inner)), uri(leafSvg(number, 'dark', side, inner))]
/** 页比这小时浏览器会把整张边框图缩小，版面离开页边：不画。 */
export const LEAF_MIN = { height: TOP - OUTY, width: L * 2 - OUTX * 2 }

/** 一页该挂什么：数字在哪边、画不画对侧；页太小时为 null。justify 是 continuous.mjs 写在页上的 justifySelf（双页并排时 start / end）。 */
export function leafPlacement(number: number, justify: string, width: number, height: number): { side: Side; inner: boolean; key: string } | null {
  const spread = justify === 'start' || justify === 'end'
  const side: Side = spread ? (justify === 'end' ? 'l' : 'r') : (number % 2 ? 'l' : 'r')
  if (!(height >= LEAF_MIN.height && width >= LEAF_MIN.width)) return null
  return { side, inner: !spread, key: `${side}${spread ? '-outer' : ''}` }
}

// ---------------------------------------------------------------- 挂到页上（DOM）
const AROUND = 3, KEEP = 10
export function attachLeaves(stack: HTMLElement): () => void {
  const painted = new Map<HTMLElement, string>() // 页 → 已挂的样子；'' = 太小不画
  const slotAt = (n: number) => { const slot = stack.children[n - 1] as HTMLElement | undefined; return slot?.dataset.page === String(n) ? slot : stack.querySelector<HTMLElement>(`:scope > .page-slot[data-page="${n}"]`) }
  const strip = (slot: HTMLElement) => { slot.style.removeProperty('--tx-leaf-l'); slot.style.removeProperty('--tx-leaf-d') }
  const clear = (slot: HTMLElement) => { strip(slot); painted.delete(slot) }
  const paint = (slot: HTMLElement) => {
    const n = Number(slot.dataset.page); if (!n) return
    const place = leafPlacement(n, slot.style.justifySelf, parseFloat(slot.style.width), parseFloat(slot.style.height))
    const key = place?.key || ''
    if (painted.get(slot) === key) return
    if (!place) strip(slot)
    else { const [light, dark] = leafUris(n, place.side, place.inner); slot.style.setProperty('--tx-leaf-l', light); slot.style.setProperty('--tx-leaf-d', dark) }
    painted.set(slot, key)
  }
  const around = (n: number) => {
    for (let k = n - AROUND; k <= n + AROUND; k++) { const slot = slotAt(k); if (slot) paint(slot) }
    for (const slot of [...painted.keys()]) if (!slot.isConnected || Math.abs(Number(slot.dataset.page) - n) > KEEP) clear(slot)
  }
  const relayout = () => { for (const slot of [...painted.keys()]) slot.isConnected ? paint(slot) : painted.delete(slot) }
  const watched = new WeakSet<Element>()
  const observer = new MutationObserver(records => {
    const anchors = new Set<number>(); let layout = false
    for (const record of records) {
      const slot = record.target as HTMLElement
      if (record.attributeName === 'style') layout = true
      else if (slot.classList.contains('page-ready')) anchors.add(Number(slot.dataset.page))
    }
    if (layout) relayout()
    for (const n of anchors) around(n)
  })
  const watch = () => {
    for (const slot of stack.children) if (!watched.has(slot)) { watched.add(slot); observer.observe(slot, { attributes: true, attributeFilter: ['class', 'style'] }) }
    for (const slot of [...painted.keys()]) if (!slot.isConnected) painted.delete(slot)
  }
  const children = new MutationObserver(watch) // 换了文档：整组页换掉
  children.observe(stack, { childList: true })
  watch()
  for (const slot of stack.querySelectorAll<HTMLElement>(':scope > .page-slot.page-ready')) around(Number(slot.dataset.page))
  return () => { observer.disconnect(); children.disconnect(); for (const slot of [...painted.keys()]) clear(slot) }
}

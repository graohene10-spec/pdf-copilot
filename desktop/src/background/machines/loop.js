// 「机器造机器」 recursive zoom engine. Contract: ../CONTRACT.md. Styles: loop.css (the host page loads it).
//
//   import { mount } from './loop.js'
//   const loop = mount(host, { palette: 'relay', variant: 'quiet' })  // palettes: loop.css; variant 'quiet' or 'full'
//   loop.pause(); loop.resume(); loop.destroy()
//   (demo extras: loop.seek(τ), loop.setRate(r), loop.setPalette(p), loop.setVariant(v), loop.time(), loop.levelAt(τ))
//
// The picture. Level n (any integer; machine CHAIN[n mod N]) fills the screen at loop time τ = n·T and is scaled about the
// fixed point F by σ_n(τ) = 4^((τ − n·T)/T). Its child n + 1 sits exactly on its product frame. Every level is drawn
// opaque over its own rect, deeper levels on top. Nothing ever pans: one zoom about one point, forever.
//
// Resolution bands (why the edges stay crisp and GPU memory stays low). Every layer is a canvas drawn once, when it is
// created, at its final size (min(dpr, cap) device px per CSS px); compositor animations then only move, turn, scale and
// show it. A canvas costs exactly its pixels and is freed as soon as it is dropped (Chromium's tiles for an SVG layer
// cost ~1.35× its pixels, and dropped tiles stay pooled for 5 s). So no layer is ever shown above the scale it was drawn
// at, and no layer lives long:
//   · each level is drawn by a short relay of "band" elements, each responsible for one range (lo, hi] of σ and drawn at
//     exactly hi (its keyframes end at scale 1 = its CSS size). Below σ = 1 the bands step by about 2 (a canvas is never
//     minified more than 2×, except a first band while the level is a speck); from σ = 1 to 4 they step by ρ = 4^(1/k);
//   · a screen band only draws what can be seen: the window at its lo, less the child level's frame (opaque on top),
//     cut into strips no wider than the window; a turning part only as far as its drawing reaches from its centre;
//   · a band switches on at the exact instant its range starts (an opacity step inside its compositor animation) and
//     covers the previous band, which shows the same pixels at that instant, so the hand-over is invisible;
//   · JS only creates a band a little ahead of its range (LEAD, wall clock) and removes it a little after, and a level's
//     switches fall half-way between its parent's, so at most one band waits ahead at a time. JS never animates
//     anything: every transform and opacity change is a compositor animation (Web Animations, the same engine as CSS
//     keyframes) on one shared clock, so the zoom and every gear keep running while the main thread is blocked.
// Colours. The machines paint with the theme's variables (--canvas, --ink, --accent); every ink or red paint is given a
// role (ROLES: frame, mech, detail, field, accent, accent2, deco, deco2 — from data-role on the element or an ancestor, else from
// how it is painted), and a canvas paints each role with --m-<role> as one .mch-palette element per machine sees it.
// A palette and its level (loop.css) only set those variables; switching either, or the theme, redraws the live
// canvases (no new layers, no extra memory). Paper (--canvas) is always the theme's.
// The zoom is exponential: keyframes on a global grid of T/8, each segment eased by the cubic Hermite of 4^(t/T), so
// the zoom speed is constant to ~1e-5 and parent and child stay registered to a fraction of a device pixel.

import { CHAIN } from './chain.ts' // 正式版：静态的机器链（原型是 build.mjs 生成的 chain.js）

export const T = 24 // s per level
export const RATIO = 4
export const DESIGN = [1600, 1000]
export const FRAME = [1080, 600, 400, 250]
export const F = [1440, 800] // fixed point of the inset map: FRAME origin · 4/3
export const STILL_TAU = 0.42 * T // reduced motion: the first level at σ ≈ 1.8
const levelOf = v => (String(v).toLowerCase() === 'quiet' ? 'quiet' : 'full')
// Pace: wall-clock seconds per second of loop time. Everything (zoom and every part) runs uniformly 1.5× slower, so a
// level takes T·PACE = 36 s and the machines keep their sync. Loop time τ (seek, time, levelAt, T) stays in the
// machines' own seconds; the rate a caller sets (setRate, rate) is on top of this pace: 1 = the normal pace.
export const PACE = 1.5

const GRID = T / 8 // keyframe grid, s
const PRE = 12 // s of loop time a band's animation covers before its range starts (≥ LEAD × fastest rate)
const K_MIN = 10 // fewest bands per level between σ 1 and 4
export const LEAD = 1.8, LAG = 0.25 // wall-clock s: create a band this early (survives a blocked main thread), remove it this late
const CAP = 1.5 // canvas px per CSS px at most: above it a 2× screen shows the machines very slightly soft, at 9/16 the memory
const ALIGN = [0.75, 0.65] // where the cover crop of a 1600×1000 level sits in the window (0 = start, 1 = end)
const lg4 = x => Math.log(x) / Math.log(4)
const mod = (a, n) => ((a % n) + n) % n

/** Cubic-bezier that follows q^u (normalised) over one segment: Hermite with the exact end slopes; x is linear in t. */
const expEase = q => {
  if (Math.abs(q - 1) < 1e-9) return 'linear'
  const m0 = Math.log(q) / (q - 1), m1 = q * m0
  return `cubic-bezier(${1 / 3},${(m0 / 3).toFixed(9)},${2 / 3},${(1 - m1 / 3).toFixed(9)})`
}

/** σ ranges, relative to the level's own time n·T. k bands cover σ ∈ (1, 4], switching at σ = 4^(j/k). Below 1 the
 *  ranges step by about 2 (√2-ish near 1, where the level is large on screen) and switch half-way between two of those
 *  instants, σ = 4^((j + ½)/k): a level's switches never coincide with its parent's or grandparent's, so at most one
 *  band at a time is mounted ahead of its range. */
export function bandSpecs(k) {
  const half = x => 4 ** ((Math.floor(k * lg4(x)) + 0.5) / k)
  const [s1, s2, s3, s4, s5] = [1 / 32, 1 / 8, 1 / 4, 0.47, 0.72].map(half)
  const specs = [
    { lo: 1 / 128, hi: s1, fade: [1 / 128, 1 / 64] }, // the level arrives as a speck inside its parent's frame
    { lo: s1, hi: s2 },
    { lo: s2, hi: s3 },
    { lo: s3, hi: s4 },
    { lo: s4, hi: s5 },
    { lo: s5, hi: 1 },
  ]
  for (let i = 0; i < k; i++) specs.push({ lo: 4 ** (i / k), hi: 4 ** ((i + 1) / k), screen: true })
  return specs.map((s, i) => ({ ...s, i, t0: T * lg4(s.lo), t1: T * lg4(s.hi) }))
}

// ---------- machine preparation (once per machine) ----------

const TRANSLATE = /translate(X|Y)?\(([^)]*)\)/g
/** translate lengths are design px; the part element is drawn at k CSS px per design px. */
const scaleTranslate = (tf, k) => tf.replace(TRANSLATE, (_, axis, args) => `translate${axis || ''}(${args.split(',').map(v => `${(parseFloat(v) * k).toFixed(4)}px`).join(',')})`)

/** What a part's keyframes do: rotation present? range of translation (design px). */
function motionOf(part) {
  let rot = false, tx0 = 0, tx1 = 0, ty0 = 0, ty1 = 0
  for (const kf of part.keyframes || []) {
    const tf = kf.transform || ''
    if (/rotate\(\s*-?[\d.]+/.test(tf) && !/rotate\(\s*0(deg)?\s*\)/.test(tf)) rot = true
    let x = 0, y = 0
    tf.replace(TRANSLATE, (_, axis, args) => {
      const v = args.split(',').map(parseFloat)
      if (axis === 'X') x += v[0]; else if (axis === 'Y') y += v[0]; else { x += v[0] || 0; y += v[1] || 0 }
    })
    tx0 = Math.min(tx0, x); tx1 = Math.max(tx1, x); ty0 = Math.min(ty0, y); ty1 = Math.max(ty1, y)
  }
  return { rot, tx0, tx1, ty0, ty1 }
}
/** Conservative box swept by a set of corners under a part's motion (design coords). */
function sweep([x0, y0, x1, y1], part, reach = Infinity) {
  const m = part.motion, [ox, oy] = part.origin || [part.box[0] + part.box[2] / 2, part.box[1] + part.box[3] / 2]
  if (m.rot) {
    const r = Math.min(reach, Math.max(...[[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => Math.hypot(x - ox, y - oy))))
    const t = Math.max(Math.abs(m.tx0), Math.abs(m.tx1), Math.abs(m.ty0), Math.abs(m.ty1))
    return [ox - r - t, oy - r - t, ox + r + t, oy + r + t]
  }
  return [x0 + m.tx0, y0 + m.ty0, x1 + m.tx1, y1 + m.ty1]
}

function prepare(machine, doc, probe, useDeco = true) {
  const place = (s, w, h) => {
    const t = doc.createElement('template'); t.innerHTML = s.trim()
    const svg = t.content.firstElementChild
    svg.setAttribute('width', w); svg.setAttribute('height', h) // viewBox 0 0 w h: user units = design px
    probe.appendChild(svg)
    return svg
  }
  // decoration (machines/<id>/deco.js, optional): its back drawing goes under the machine, its front over it, and its
  // moving parts (at most 2) are parts like the machine's: back ones under the machine's parts, front ones over them
  const deco = (useDeco && machine.deco) || null
  const decoParts = (deco?.parts || []).slice(0, 2).map(p => ({ ...p, id: `deco-${p.id}`, parent: p.parent ? `deco-${p.parent}` : null, layer: p.layer === 'front' ? 'front' : 'back' }))
  const parts = [...(machine.parts || []), ...decoParts].map(p => ({ ...p, motion: motionOf(p) }))
  const byId = new Map(parts.map(p => [p.id, p]))
  for (const p of parts) {
    p.parentPart = p.parent ? byId.get(p.parent) : null
    p.children = []
  }
  for (const p of parts) p.parentPart?.children.push(p)
  for (const p of parts) {
    const svg = place(p.svg, p.box[2], p.box[3]) // drawn in box coordinates (its <g> shifts design px by −box)
    p.items = drawList(svg, true)
    p.reach = p.motion.rot ? reach(p, svg) : Infinity
    svg.remove()
  }
  const list = s => { if (!s) return []; const svg = place(s, DESIGN[0], DESIGN[1]), l = drawList(svg, false); svg.remove(); return l }
  const own = list(machine.static), back = list(deco?.back), front = list(deco?.front)
  // the decoration's back goes right after the machine's paper (its leading shapes that paint the whole design in paper)
  const covers = b => b[0] <= 0 && b[1] <= 0 && b[2] >= DESIGN[0] && b[3] >= DESIGN[1]
  let n = 0
  while (n < own.length && own[n].fill === 'var(--canvas)' && own[n].fo >= 1 && covers(own[n].bbox)) n++
  const paper = n ? [] : back.length ? [paperItem()] : []
  const items = [...paper, ...own.slice(0, n), ...back, ...own.slice(n), ...front]
  // swept bound of each part, including everything its ancestors do to it
  const bound = p => {
    let b = sweep([p.box[0], p.box[1], p.box[0] + p.box[2], p.box[1] + p.box[3]], p, p.reach)
    for (let a = p.parentPart; a; a = a.parentPart) b = sweep(b, a)
    return b
  }
  for (const p of parts) p.bound = bound(p)
  const roots = parts.filter(p => !p.parentPart), layerOf = p => (p.layer === 'back' ? 0 : p.layer === 'front' ? 2 : 1)
  return { ...machine, items, parts, roots: roots.map((p, i) => [layerOf(p), i, p]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]) }
}
/** the whole design in paper (for a level whose drawing does not start with it) */
function paperItem() {
  const path = new Path2D(); path.rect(0, 0, DESIGN[0], DESIGN[1])
  return { path, m: [1, 0, 0, 1, 0, 0], fill: 'var(--canvas)', stroke: null, sw: 0, miter: 4, fo: 1, so: 1, rule: 'nonzero', join: 'miter', cap: 'butt', dash: [], dashOff: 0, bbox: [0, 0, DESIGN[0], DESIGN[1]] }
}

/** A placed SVG as a canvas drawing list, in its own user units: every shape with its transform, its paint as written
 *  (e.g. var(--ink), resolved only when drawn, so a theme change is just a redraw) and the box it can mark, stroke
 *  included, to skip what lies outside a crop. Covers what the machines use: path, rect, circle (+ ellipse, line, poly*),
 *  fill/stroke with their opacities, width, joins, caps, dashes, fill-rule, transforms. */
function drawList(svg, inPart) {
  const win = svg.ownerDocument.defaultView, out = []
  for (const g of svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon')) {
    if (g.closest('defs,clipPath,mask,pattern,symbol,marker')) continue
    const cs = win.getComputedStyle(g), M = g.getCTM()
    if (!M || cs.display === 'none' || g.getAttribute('visibility') === 'hidden') continue // (the probe itself is hidden)
    const given = name => { for (let e = g; e && e !== svg.parentNode; e = e.parentElement) { const v = e.getAttribute(name); if (v) return v.trim() } return cs[name] }
    const paintOf = name => { const v = given(name); return !v || v === 'none' || v === 'transparent' ? null : v.replace(/var\(--cx-field\)/g, 'var(--cx-field, var(--mch-field))') }
    const sw = parseFloat(cs.strokeWidth) || 0, op = parseFloat(cs.opacity)
    const fo = parseFloat(cs.fillOpacity) * op, so = parseFloat(cs.strokeOpacity) * op, dashed = cs.strokeDasharray !== 'none'
    const tag = g.closest('[data-role]'), tagged = tag && svg.contains(tag) && ROLES.includes(tag.dataset.role) ? tag.dataset.role : null
    const fill = roleOf(paintOf('fill'), 'fill', fo, sw, dashed, inPart, tagged), stroke = sw > 0 ? roleOf(paintOf('stroke'), 'stroke', so, sw, dashed, inPart, tagged) : null
    if (!fill && !stroke) continue
    const m = [M.a, M.b, M.c, M.d, M.e, M.f], b = g.getBBox(), miter = parseFloat(cs.strokeMiterlimit) || 4
    const xs = [], ys = []
    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) { xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]) }
    const grow = 1 + (stroke ? ((sw * Math.max(miter, Math.SQRT2)) / 2) * Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])) : 0)
    out.push({
      path: shapePath(g), m, fill, stroke, sw, miter,
      fo, so,
      rule: cs.fillRule === 'evenodd' ? 'evenodd' : 'nonzero', join: cs.strokeLinejoin, cap: cs.strokeLinecap,
      dash: !dashed ? [] : cs.strokeDasharray.split(/[\s,]+/).map(parseFloat), dashOff: parseFloat(cs.strokeDashoffset) || 0,
      bbox: [Math.min(...xs) - grow, Math.min(...ys) - grow, Math.max(...xs) + grow, Math.max(...ys) + grow],
    })
  }
  return out
}
/** The roles a palette colours (deco, deco2: the decoration's own hues; decoration names its roles, see DECO-CONTRACT.md).
 *  Paper (var(--canvas)) is not one: it is always the theme's paper. */
export const ROLES = ['frame', 'mech', 'detail', 'field', 'accent', 'accent2', 'deco', 'deco2']
/** A paint's role: an element's data-role wins (for its ink or red paint); otherwise red is the accent, ink at low fill
 *  opacity a field, a thin, dashed or faint ink line a detail, other ink the frame (static) or a mechanism (a part).
 *  Anything else (paper, another variable) stays as written. */
function roleOf(paint, kind, opacity, sw, dashed, inPart, tagged) {
  if (!paint) return null
  const v = paint.replace(/\s+/g, '')
  if (v !== 'var(--ink)' && v !== 'var(--accent)') return paint
  if (tagged) return tagged
  if (v === 'var(--accent)') return 'accent'
  if (kind === 'fill') return opacity < 0.2 ? 'field' : inPart ? 'mech' : 'frame'
  return opacity < 0.6 || dashed || sw <= 2.5 ? 'detail' : inPart ? 'mech' : 'frame'
}
function shapePath(g) {
  const p = new Path2D(), v = a => g[a].baseVal.value
  switch (g.localName) {
    case 'path': return new Path2D(g.getAttribute('d') || '')
    case 'rect': {
      const x = v('x'), y = v('y'), w = v('width'), h = v('height')
      const rx = g.hasAttribute('rx') ? v('rx') : g.hasAttribute('ry') ? v('ry') : 0, ry = g.hasAttribute('ry') ? v('ry') : rx
      if (rx > 0 || ry > 0) p.roundRect(x, y, w, h, [{ x: Math.min(rx, w / 2), y: Math.min(ry, h / 2) }]); else p.rect(x, y, w, h)
      return p
    }
    case 'circle': p.arc(v('cx'), v('cy'), v('r'), 0, 2 * Math.PI); return p
    case 'ellipse': p.ellipse(v('cx'), v('cy'), v('rx'), v('ry'), 0, 0, 2 * Math.PI); return p
    case 'line': p.moveTo(v('x1'), v('y1')); p.lineTo(v('x2'), v('y2')); return p
    default: {
      const pts = [...g.points]
      pts.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y)))
      if (g.localName === 'polygon') p.closePath()
      return p
    }
  }
}
/** Draw a list into a 2D context whose transform maps the list's units to canvas px; only items that meet view. */
function paint(g, items, [x0, y0, x1, y1], pal) {
  const gain = pal.gain // fields: a palette may show them stronger (alpha × gain)
  for (const it of items) {
    const b = it.bbox
    if (b[0] > x1 || b[2] < x0 || b[1] > y1 || b[3] < y0) continue
    g.save()
    g.transform(...it.m)
    if (it.fill) { g.globalAlpha = it.fill === 'field' ? Math.min(1, it.fo * gain) : it.fo; g.fillStyle = pal(it.fill); g.fill(it.path, it.rule) }
    if (it.stroke) {
      g.globalAlpha = it.stroke === 'field' ? Math.min(1, it.so * gain) : it.so; g.strokeStyle = pal(it.stroke)
      g.lineWidth = it.sw; g.lineJoin = it.join; g.lineCap = it.cap; g.miterLimit = it.miter
      g.setLineDash(it.dash); g.lineDashOffset = it.dashOff
      g.stroke(it.path)
    }
    g.restore()
  }
}

/** How far a turning part's drawing reaches from its origin (design px): the farthest point of its outlines, sampled
 *  every design px, plus half a sample step and the stroke's reach past the outline, plus 1. A wheel drawn in
 *  a square box reaches its rim, not the box's corners, so it is dropped or cut much sooner. The box's far corner if
 *  anything can't be measured. */
function reach(p, svg) {
  const [x, y, w, h] = p.box, [ox, oy] = p.origin || [x + w / 2, y + h / 2]
  const far = Math.max(...[[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([u, v]) => Math.hypot(u - ox, v - oy)))
  const win = svg.ownerDocument.defaultView
  try {
    let r = 0
    for (const g of svg.querySelectorAll('*')) {
      if (g instanceof win.SVGGraphicsElement && !(g instanceof win.SVGGeometryElement) && !(g instanceof win.SVGGElement)) return far
      if (!(g instanceof win.SVGGeometryElement)) continue
      const M = g.getCTM(), cs = win.getComputedStyle(g)
      if (!M) return far
      const sc = Math.max(Math.hypot(M.a, M.b), Math.hypot(M.c, M.d)), len = g.getTotalLength(), n = Math.min(4000, Math.max(32, Math.ceil(len)))
      // a stroke reaches half its width past the outline; at a corner up to the miter limit (a circle has no corners)
      const join = g instanceof win.SVGCircleElement || g instanceof win.SVGEllipseElement ? 1 : g instanceof win.SVGRectElement || cs.strokeLinejoin !== 'miter' ? Math.SQRT2 : Math.max(Math.SQRT2, parseFloat(cs.strokeMiterlimit) || 4)
      const sw = cs.stroke !== 'none' ? ((parseFloat(cs.strokeWidth) || 0) * join) / 2 : 0
      const pad = (len / n / 2 + sw) * sc
      for (let i = 0; i <= n; i++) {
        const q = g.getPointAtLength((len * i) / n)
        r = Math.max(r, Math.hypot(x + M.a * q.x + M.c * q.y + M.e - ox, y + M.b * q.x + M.d * q.y + M.f - oy) + pad)
      }
    }
    return Math.min(far, r + 1)
  } catch { return far }
}

/** A screen band's crop less the child level's rect (FRAME): the child is opaque over it from σ_child = 1/64 on, i.e.
 *  through every screen band of its parent. The rest is cut into up to four strips (top and bottom full width, left and
 *  right between them) that overlap by 2 CSS px and reach 3 CSS px under the child's edge, so no seam and no antialiased
 *  edge can show. One crop when the strips would save little. u: design px per CSS px at the band's lo. */
function holed([x0, y0, x1, y1], u) {
  const e = 3 * u, ov = 2 * u
  const hx0 = Math.max(x0, FRAME[0] + e), hy0 = Math.max(y0, FRAME[1] + e)
  const hx1 = Math.min(x1, FRAME[0] + FRAME[2] - e), hy1 = Math.min(y1, FRAME[1] + FRAME[3] - e)
  if (hx1 <= hx0 || hy1 <= hy0) return [[x0, y0, x1, y1]]
  const out = []
  if (hy0 > y0) out.push([x0, y0, x1, Math.min(y1, hy0 + ov)])
  if (hy1 < y1) out.push([x0, Math.max(y0, hy1 - ov), x1, y1])
  if (hx0 > x0) out.push([x0, Math.max(y0, hy0 - ov), Math.min(x1, hx0 + ov), Math.min(y1, hy1 + ov)])
  if (hx1 < x1) out.push([Math.max(x0, hx1 - ov), Math.max(y0, hy0 - ov), x1, Math.min(y1, hy1 + ov)])
  const area = r => (r[2] - r[0]) * (r[3] - r[1])
  return out.reduce((a, r) => a + area(r), 0) < 0.85 * area([x0, y0, x1, y1]) ? out : [[x0, y0, x1, y1]]
}

// ---------- mount ----------

/** 正式版补的类型说明（不改行为）。
 * @param {HTMLElement} host
 * @param {{ palette?: string, variant?: string, chain?: any[], start?: number, reduced?: boolean | null, cull?: boolean, cap?: number, deco?: boolean }} [options] */
export function mount(host, { palette = 'relay', variant = 'quiet', chain = CHAIN, start = 0, reduced = null, cull = true, cap = CAP, deco = true } = {}) {
  const doc = host.ownerDocument, win = doc.defaultView
  const probe = doc.createElement('div')
  probe.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden'
  host.appendChild(probe)
  const machines = chain.map(m => prepare(m, doc, probe, deco))
  probe.remove()
  const N = machines.length
  const still = reduced ?? win.matchMedia('(prefers-reduced-motion: reduce)').matches

  const root = doc.createElement('div')
  root.className = 'mch-root'
  root.dataset.palette = palette
  root.dataset.level = levelOf(variant)
  root.setAttribute('aria-hidden', 'true')
  host.appendChild(root)

  // ----- colours: each machine's roles as its .mch-palette element sees them (palette, level, theme: loop.css) -----
  const palEls = new Map()
  for (const m of machines) if (!palEls.has(m.id)) {
    const e = doc.createElement('i')
    e.className = 'mch-palette'; e.dataset.m = m.id
    root.appendChild(e); palEls.set(m.id, e)
  }
  const VARS = [...ROLES.map(r => `--m-${r}`), '--m-gain', '--canvas', '--ink', '--accent', '--cx-field']
  const palKeyNow = () => [...palEls.values()].map(e => { const cs = win.getComputedStyle(e); return VARS.map(v => cs.getPropertyValue(v)).join(',') }).join('|')
  /** a machine's colours: role or paint → a CSS colour, cached until the next recolour */
  const makePal = id => {
    const e = palEls.get(id), cache = new Map()
    const resolve = s => { e.style.color = ''; e.style.color = ROLES.includes(s) ? `var(--m-${s})` : s; return win.getComputedStyle(e).color }
    const pal = s => { let c = cache.get(s); if (c == null) cache.set(s, (c = resolve(s))); return c }
    pal.gain = parseFloat(win.getComputedStyle(e).getPropertyValue('--m-gain')) || 1
    return pal
  }
  let pals = new Map(), palKey = palKeyNow()
  const palOf = id => { let p = pals.get(id); if (!p) pals.set(id, (p = makePal(id))); return p }
  /** after a theme, palette or level change: new colours → redraw every live canvas (synchronous: no frame shows a mix) */
  function recolour(force = false) {
    const key = palKeyNow()
    if (key === palKey && !force) return
    palKey = key; pals = new Map()
    for (const inst of live.values()) inst.redraw()
  }
  const themeWatch = new win.MutationObserver(() => recolour())
  // 正式版：只听换主题、换风格的几个属性（应用平时还会改 data-view-switch、data-pane-motion 等，每改一次都会白算一遍调色板）
  for (const el of new Set([doc.documentElement, doc.body, host].filter(Boolean))) themeWatch.observe(el, { attributes: true, attributeFilter: ['data-theme', 'data-style', 'data-cx'] })
  const schemeQuery = win.matchMedia('(prefers-color-scheme: dark)')
  const onScheme = () => recolour()
  schemeQuery.addEventListener('change', onScheme)

  /** A canvas of cw × ch CSS px showing view (in the list's units), drawn now and again on recolour or context loss;
   *  clip: a rect (list units) nothing is drawn outside of (a level's design: strokes that run to its edge stop there). */
  function canvas(cw, ch, items, view, out, id, clip = null) {
    const cv = doc.createElement('canvas'), r = Math.min(win.devicePixelRatio || 1, cap)
    cv.width = Math.max(1, Math.round(cw * r)); cv.height = Math.max(1, Math.round(ch * r))
    cv.style.width = `${cw}px`; cv.style.height = `${ch}px`
    const draw = () => {
      const g = cv.getContext('2d') // with alpha: a crop snapped out past the level's edge must stay see-through
      if (!g || !cv.width) return
      const [x0, y0, x1, y1] = view, sx = cv.width / (x1 - x0), sy = cv.height / (y1 - y0)
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height)
      g.setTransform(sx, 0, 0, sy, -x0 * sx, -y0 * sy)
      if (clip) { g.save(); g.beginPath(); g.rect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]); g.clip() }
      paint(g, items, view, palOf(id))
      if (clip) g.restore()
    }
    draw()
    cv.addEventListener('contextrestored', draw)
    out.draws.push(draw); out.canvases.push(cv)
    return cv
  }

  // ----- clock: τ (s of loop time) = (timeline − origin) · rate, or the paused value -----
  let rate = 1 / PACE, held = false, hidden = doc.hidden, pausedAt = null // rate: loop s per wall s
  let origin = doc.timeline.currentTime - start * 1000 / rate
  const now = () => pausedAt ?? (doc.timeline.currentTime - origin) * rate / 1000
  const isPaused = () => still || held || hidden
  const live = new Map() // key → band instance
  const mounts = [] // the last 64 band mounts: τ when created vs τ when it switches on (for checks)
  const allAnims = () => { const out = []; for (const b of live.values()) out.push(...b.anims); return out }
  function syncAnim(a) {
    if (pausedAt != null) { a.pause(); a.currentTime = pausedAt * 1000 }
    else { a.playbackRate = rate; a.startTime = origin }
  }
  function setClock(tau, newRate = rate, pause = isPaused()) {
    rate = newRate
    if (pause) pausedAt = tau
    else { pausedAt = null; origin = doc.timeline.currentTime - tau * 1000 / rate }
    for (const a of allAnims()) syncAnim(a)
    schedule()
  }

  // ----- layout: viewport → cover scale c, fixed point on screen, band specs and crops -----
  let L = null
  function layout() {
    const r = root.getBoundingClientRect(), W = r.width, H = r.height
    if (!W || !H) return false
    const c = Math.max(W / DESIGN[0], H / DESIGN[1])
    const O = [(W - DESIGN[0] * c) * ALIGN[0], (H - DESIGN[1] * c) * ALIGN[1]]
    const Fs = [O[0] + c * F[0], O[1] + c * F[1]]
    // depth-0 bands are cropped to the window; their raster (window × ρ²) must fit in (largest side)²
    const fit = Math.max(W, H) / Math.sqrt(W * H) * 0.97
    // at least K_MIN bands per level: thinner bands are smaller (window × 4^(2/k)), and with a band mounted LEAD ahead
    // the peak is two of them — k ≈ 10 makes that peak smallest at this LEAD and pace
    const k = Math.min(16, Math.max(K_MIN, Math.ceil(Math.log(4) / Math.log(Math.max(fit, 1.0001)))))
    const specs = bandSpecs(k).map(s => {
      // design-space crops: the whole level, or (screen bands) the part of the level inside the window at σ = lo, less
      // what its child covers
      let crops = [[0, 0, DESIGN[0], DESIGN[1]]]
      if (s.screen) {
        const m = 2 // CSS px of slack
        const inv = (x, i) => F[i] + (x - Fs[i]) / (c * s.lo)
        const crop = [Math.max(0, inv(-m, 0)), Math.max(0, inv(-m, 1)), Math.min(DESIGN[0], inv(W + m, 0)), Math.min(DESIGN[1], inv(H + m, 1))]
        crops = cull ? holed(crop, 1 / (c * s.lo)) : [crop]
      }
      // each piece's CSS box at σ = hi, snapped out to whole CSS px (one pixel grid for all); its crop follows the box
      const k2 = c * s.hi, px = (v, i) => Fs[i] + k2 * (v - F[i]), dv = (x, i) => F[i] + (x - Fs[i]) / k2
      // no piece wider than the viewport: Chromium tiles a wider layer in half-viewport columns, so a band a little
      // wider than the window would pay for 3 columns (1.6× its size). Cut it into equal columns overlapping by 2 px.
      const maxW = Math.min(W, win.innerWidth || W), ov = 2 / k2
      crops = crops.flatMap(([x0, y0, x1, y1]) => {
        const n = Math.ceil(((x1 - x0) * k2 + 4) / (maxW - 4))
        return Array.from({ length: n }, (_, j) => [x0 + ((x1 - x0) * j) / n - (j ? ov : 0), y0, x0 + ((x1 - x0) * (j + 1)) / n + (j < n - 1 ? ov : 0), y1])
      })
      const frame = box => ({ box, view: [dv(box[0], 0), dv(box[1], 1), dv(box[2], 0), dv(box[3], 1)] })
      const pieces = crops.map(crop => frame([Math.floor(px(crop[0], 0)), Math.floor(px(crop[1], 1)), Math.ceil(px(crop[2], 0)), Math.ceil(px(crop[3], 1))]))
      const all = frame([0, 1, 2, 3].map(i => (i < 2 ? Math.min : Math.max)(...pieces.map(p => p.box[i]))))
      return { ...s, k: k2, pieces, all }
    })
    L = { W, H, c, O, Fs, k, specs }
    return true
  }

  // ----- one band of one level -----
  // One element per piece, each drawing the static picture of its crop. With one piece the moving parts go inside it;
  // with several they go in one more element over the band's whole box that draws nothing itself (no raster), so a part
  // that spans pieces is a single layer. All of a band's elements run the same zoom and visibility animations.
  function makeBand(n, spec) {
    const m = machines[mod(n, N)], out = { anims: [], draws: [], canvases: [] }, multi = spec.pieces.length > 1
    const els = spec.pieces.map((pc, j) => makeLayer(n, spec, m, pc, j, out, true, multi ? [] : [pc.view]))
    if (multi) els.push(makeLayer(n, spec, m, spec.all, 'parts', out, false, spec.pieces.map(pc => pc.view)))
    for (const a of out.anims) syncAnim(a)
    return { els, n, i: spec.i, ...out, redraw: () => out.draws.forEach(f => f()) }
  }
  function dropBand(inst) {
    for (const a of inst.anims) a.cancel()
    for (const cv of inst.canvases) { cv.width = 0; cv.height = 0 } // free the GPU memory now, not at garbage collection
    for (const e of inst.els) e.remove()
  }
  function makeLayer(n, spec, m, { box, view }, j, out, drawStatic, views) {
    const anims = out.anims
    const [bx0, by0, bx1, by1] = box, [vx0, vy0, vx1, vy1] = view, k = spec.k
    const el = doc.createElement('div')
    el.className = drawStatic ? 'mch-band' : 'mch-band mch-carrier'
    el.dataset.level = n; el.dataset.machine = m.id; el.dataset.band = spec.i; el.dataset.piece = j
    Object.assign(el.style, {
      left: `${bx0}px`, top: `${by0}px`, width: `${bx1 - bx0}px`, height: `${by1 - by0}px`,
      transformOrigin: `${L.Fs[0] - bx0}px ${L.Fs[1] - by0}px`,
    })
    if (drawStatic) {
      const cv = canvas(bx1 - bx0, by1 - by0, m.items, view, out, m.id, [0, 0, DESIGN[0], DESIGN[1]])
      cv.className = 'mch-static'
      el.appendChild(cv)
    }

    // parts that can be seen inside the pieces' crops (with a little slack), back to front, nested under their parents
    const pad = 4, hit = (p, [x0, y0, x1, y1]) => p.bound[0] < x1 + pad && p.bound[2] > x0 - pad && p.bound[1] < y1 + pad && p.bound[3] > y0 - pad
    const wanted = p => !cull || views.some(v => hit(p, v)) || p.children.some(wanted)
    // a part's layer is only as big as the piece of it that can ever be seen in the crops: a translating part needs
    // its box ∩ (crop − its translation range); a turning part (about o) only what lies within the farthest corner of
    // that shifted crop from o, and within its own reach. Parts with a parent or children keep their whole box.
    const clipTo = (p, [vx0, vy0, vx1, vy1]) => {
      const [x, y, w, h] = p.box
      const m = p.motion, [ox, oy] = p.origin || [x + w / 2, y + h / 2]
      const c0 = vx0 - pad - m.tx1, c1 = vy0 - pad - m.ty1, c2 = vx1 + pad - m.tx0, c3 = vy1 + pad - m.ty0
      let a = [c0, c1, c2, c3]
      // (a turning layer's own edge is antialiased by the compositor: keep it 2 CSS px clear of the outline)
      if (m.rot) { const d = Math.min(p.reach + 2 / k, Math.max(...[[c0, c1], [c2, c1], [c0, c3], [c2, c3]].map(([u, v]) => Math.hypot(u - ox, v - oy)))); a = [ox - d, oy - d, ox + d, oy + d] }
      // cut in whole CSS px from the box's own corner, so the piece keeps the full box's pixel phase (same raster)
      const lo = (v, o) => o + Math.max(0, Math.floor((v - o) * k)) / k, hi = (v, o, len) => o + Math.min(len, Math.ceil((v - o) * k) / k)
      return [lo(Math.max(x, a[0]), x), lo(Math.max(y, a[1]), y), hi(Math.min(x + w, a[2]), x, w), hi(Math.min(y + h, a[3]), y, h)]
    }
    const clipped = p => {
      if (!cull || p.parentPart || p.children.length) return p.box
      const r = views.filter(v => hit(p, v)).map(v => clipTo(p, v)).filter(r => r[2] > r[0] && r[3] > r[1])
      if (!r.length) return [0, 0, 0, 0]
      const x0 = Math.min(...r.map(q => q[0])), y0 = Math.min(...r.map(q => q[1]))
      return [x0, y0, Math.max(...r.map(q => q[2])) - x0, Math.max(...r.map(q => q[3])) - y0]
    }
    const addPart = (p, parentEl, px0, py0) => {
      if (!wanted(p)) return
      const [x, y, w, h] = clipped(p), [ox, oy] = p.origin || [p.box[0] + p.box[2] / 2, p.box[1] + p.box[3] / 2]
      if (w <= 0 || h <= 0) return
      // the part's box snapped out to whole CSS px of its parent (whose corner is on the band's pixel grid): its canvas
      // then maps 1:1 onto that grid, and a part cut down to what can be seen keeps the same raster as the whole one
      const l = Math.floor((x - px0) * k + 1e-6), t = Math.floor((y - py0) * k + 1e-6), r = Math.ceil((x + w - px0) * k - 1e-6), b = Math.ceil((y + h - py0) * k - 1e-6)
      const X0 = px0 + l / k, Y0 = py0 + t / k
      const pe = doc.createElement('div')
      pe.className = 'mch-part'
      pe.dataset.part = p.id
      Object.assign(pe.style, { left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${b - t}px`, transformOrigin: `${(ox - X0) * k}px ${(oy - Y0) * k}px` })
      const [bx, by] = p.box // the part's list is in box coordinates
      pe.appendChild(canvas(r - l, b - t, p.items, [X0 - bx, Y0 - by, X0 - bx + (r - l) / k, Y0 - by + (b - t) / k], out, m.id))
      parentEl.appendChild(pe)
      if (p.keyframes?.length) {
        const kfs = p.keyframes.map(f => ({ offset: f.offset, transform: scaleTranslate(f.transform, k), easing: f.easing || p.easing || 'linear' }))
        anims.push(pe.animate(kfs, { duration: p.period * 1000, iterations: Infinity }))
      }
      for (const ch of p.children) addPart(ch, pe, X0, Y0)
    }
    for (const p of m.roots) addPart(p, el, vx0, vy0)

    // zoom: scale(σ_n(τ)/hi) about F on screen, on the global grid, from PRE before the range to its end; holds outside
    const base = n * T, w0 = base + spec.t0 - PRE, w1 = base + spec.t1
    const ts = [w0]
    for (let g = Math.floor(w0 / GRID + 1e-9) * GRID + GRID; g < w1 - 1e-6; g += GRID) if (g > w0 + 1e-6) ts.push(g)
    ts.push(w1)
    const scale = t => (RATIO ** ((t - base) / T)) / spec.hi
    const zoom = ts.map((t, j) => ({
      offset: (t - w0) / (w1 - w0),
      transform: `scale(${scale(t)})`,
      easing: j < ts.length - 1 ? expEase(RATIO ** ((ts[j + 1] - t) / T)) : 'linear',
    }))
    const timing = { delay: w0 * 1000, duration: (w1 - w0) * 1000, fill: 'both' }
    anims.push(el.animate(zoom, timing))
    // visibility: off until the range starts, then on (or, for the first band, a fade while the level is a speck)
    const at = t => (t - w0) / (w1 - w0)
    const vis = spec.fade
      ? [{ offset: 0, opacity: 0 }, { offset: at(base + T * lg4(spec.fade[0])), opacity: 0 }, { offset: at(base + T * lg4(spec.fade[1])), opacity: 1 }, { offset: 1, opacity: 1 }]
      : [{ offset: 0, opacity: 0 }, { offset: at(base + spec.t0), opacity: 0 }, { offset: at(base + spec.t0), opacity: 1 }, { offset: 1, opacity: 1 }]
    anims.push(el.animate(vis, timing))
    return el
  }

  const keyOf = (n, i) => `${n}:${i}`
  const order = (a, b) => a.n - b.n || a.i - b.i
  function place(inst) {
    // DOM order = depth order: deeper levels on top, finer bands on top within a level
    let before = null
    for (const other of live.values()) if (order(other, inst) > 0 && (!before || order(other, before) < 0)) before = other
    for (const el of inst.els) root.insertBefore(el, before ? before.els[0] : null)
  }

  // ----- scheduler: which bands should exist around τ (wall-clock lead/lag scaled by the rate) -----
  let timer = 0
  function alive(tau) {
    const paused = pausedAt != null
    const lead = paused ? 0.05 : LEAD * rate, lag = paused ? 0 : LAG * rate
    const want = []
    const n0 = Math.floor(tau / T)
    for (let n = n0 - 1; n <= n0 + 5; n++) for (const s of L.specs) {
      const a = n * T + s.t0, b = n * T + s.t1
      if (tau >= a - lead && tau < b + lag) want.push([n, s])
    }
    return want
  }
  function nextEvent(tau) {
    const lead = LEAD * rate, lag = LAG * rate
    let next = Infinity
    const n0 = Math.floor(tau / T)
    for (let n = n0 - 1; n <= n0 + 5; n++) for (const s of L.specs) for (const e of [n * T + s.t0 - lead, n * T + s.t1 + lag]) if (e > tau && e < next) next = e
    return next
  }
  function tick() {
    clearTimeout(timer); timer = 0
    if (!L) return
    recolour() // a theme change the observers missed (e.g. on an ancestor) is caught here
    const tau = now(), want = alive(tau), keys = new Set()
    for (const [n, s] of want) {
      const key = keyOf(n, s.i); keys.add(key)
      if (!live.has(key)) {
        const inst = makeBand(n, s); live.set(key, inst); place(inst)
        mounts.push({ key, tau, on: n * T + s.t0, paused: pausedAt != null, rate }); if (mounts.length > 64) mounts.shift()
      }
    }
    for (const [key, inst] of live) if (!keys.has(key)) { dropBand(inst); live.delete(key) }
    if (pausedAt == null) {
      const dt = (nextEvent(tau) - tau) / rate
      timer = win.setTimeout(tick, Math.min(2000, Math.max(16, dt * 1000 + 20)))
    }
  }
  const schedule = () => tick()
  function rebuild() {
    for (const inst of live.values()) dropBand(inst)
    live.clear()
    if (layout()) tick()
  }

  // ----- lifecycle -----
  if (still) { pausedAt = start || STILL_TAU; root.classList.add('mch-still') }
  else if (hidden) pausedAt = start
  rebuild()
  let pending = 0
  const resizer = new win.ResizeObserver(() => { if (!pending) pending = win.requestAnimationFrame(() => { pending = 0; rebuild() }) })
  resizer.observe(root)
  let dprQuery = null
  const onDpr = () => { watchDpr(); rebuild() }
  const watchDpr = () => { dprQuery?.removeEventListener('change', onDpr); dprQuery = win.matchMedia(`(resolution: ${win.devicePixelRatio}dppx)`); dprQuery.addEventListener('change', onDpr) }
  watchDpr()
  const onVisibility = () => {
    const was = isPaused(); hidden = doc.hidden
    if (was !== isPaused()) setClock(now())
  }
  doc.addEventListener('visibilitychange', onVisibility)

  return {
    element: root,
    N, T, chain: machines.map(m => ({ id: m.id, title: m.title, placeholder: !!m.placeholder })),
    pause() { if (!held) { held = true; setClock(now()) } },
    resume() { if (held) { held = false; setClock(now()) } },
    seek(tau) { setClock(tau) },
    setRate(r) { setClock(now(), r / PACE) },
    time: now,
    rate: () => rate * PACE,
    pace: PACE,
    paused: isPaused,
    /** level shown full-screen at τ, its machine, and its zoom σ */
    levelAt(tau = now()) { const n = Math.floor(tau / T); return { n, machine: machines[mod(n, N)].id, index: mod(n, N), sigma: RATIO ** ((tau - n * T) / T) } },
    mounts: () => mounts.slice(),
    /** level: 'quiet' (pale, the default) or 'full' ('a' also means full); the live canvases are redrawn */
    setVariant(v) { root.dataset.level = levelOf(v); recolour(true) },
    variant: () => root.dataset.level,
    /** palette (loop.css): 'relay' (the default: a colour family per level), 'mono' (the theme's ink and red), 'poster',
     *  'blueprint'; the live canvases are redrawn */
    setPalette(p) { root.dataset.palette = p; recolour(true) },
    palette: () => root.dataset.palette,
    stats() {
      const bands = [...live.values()], canvases = bands.flatMap(b => b.canvases)
      return { bands: bands.length, pieces: bands.reduce((s, b) => s + b.els.length, 0), layers: canvases.length, canvasMiB: canvases.reduce((s, c) => s + c.width * c.height * 4, 0) / 2 ** 20, k: L?.k, keys: [...live.keys()] }
    },
    destroy() {
      clearTimeout(timer); resizer.disconnect(); if (pending) win.cancelAnimationFrame(pending)
      dprQuery?.removeEventListener('change', onDpr)
      doc.removeEventListener('visibilitychange', onVisibility)
      themeWatch.disconnect(); schemeQuery.removeEventListener('change', onScheme)
      for (const inst of live.values()) dropBand(inst)
      live.clear(); root.remove()
    },
  }
}

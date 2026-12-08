// Relay (接力) families and the colour maths shared by tools/palettes.mjs and tools/deco-hues.mjs.
import { lab, dE, isOchre } from './lab.mjs'

export const THEME = { light: { paper: '#f2efe8', ink: '#161412', accent: '#c3301b' }, dark: { paper: '#171614', ink: '#eee9df', accent: '#e8553d' } }

// ---- colour maths (sRGB, as color-mix(in srgb) and WCAG contrast) ----
export const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
export const hex = c => '#' + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')
export const mix = (a, b, t) => a.map((v, i) => v * t + b[i] * (1 - t)) // t of a
const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const toHsl = ([r, g, b]) => {
  r /= 255; g /= 255; b /= 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
const fromHsl = ([h, s, l]) => {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [r, g, b].map(v => (v + m) * 255)
}
/** the dark-theme version of a light-theme colour: same hue and saturation, lightness raised until it stands off the
 *  dark paper as much as it stood off the light one (so the palette keeps its weights in both themes) */
export function forDark(h) {
  if (h === 'ink' || h === 'accent') return h
  const c = rgb(h), want = Math.min(contrast(c, rgb(THEME.light.paper)), 11), dark = rgb(THEME.dark.paper), [H, S] = toHsl(c)
  let lo = 0, hi = 1
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (contrast(fromHsl([H, S * 0.92, m]), dark) < want) lo = m; else hi = m }
  return hex(fromHsl([H, S * 0.92, (lo + hi) / 2]))
}

// The families as DECO-CONTRACT.md gave them (light, full). Kept for reference: FAMILIES below is what is drawn.
export const DESIGNED = {
  crane: { main: '#b5532e', deco: '#2f5aa8', deco2: '#d98f8a' }, // terracotta · cobalt · rose
  gears: { main: '#2f5aa8', deco: '#d2412a', deco2: '#3e8f86' }, // cobalt · vermilion · teal
  pumpjack: { main: '#6f7d3a', deco: '#6b5d8c', deco2: '#e07a5f' }, // olive · violet-grey · coral
  press: { main: '#c3301b', deco: '#4a6a9a', deco2: '#d9c7a3' }, // vermilion · slate blue · sand
  excavator: { main: '#2f8a80', deco: '#b02a3a', deco2: '#8aa0b5' }, // teal · crimson · steel
  steam: { main: '#a8323a', deco: '#1d4373', deco2: '#8fb3d9' }, // crimson · prussian · sky
  loom: { main: '#7a4a7a', deco: '#4f9a7a', deco2: '#e39b6b' }, // plum · jade · apricot
  lathe: { main: '#1d4373', deco: '#d9692b', deco2: '#9fc7b0' }, // prussian · orange · mint
  stamp: { main: '#3f6b4a', deco: '#c3301b', deco2: '#a99bc7' }, // forest · red · lilac
}
export const RED_MAIN = new Set(['press', 'steam']) // their accent is the theme's ink, not its red

// 接力 (relay), loop order: each level a main hue (mechanisms, planes; its deep shade draws the structure), deco and
// deco2 for the decoration (deco also colours the machine's second accent), plus the theme's red as the accent.
// Rules (owner, 2026-12-08: 「换开」): no level's deco / deco2 within ΔE2000 15 of any level's main hue (its own
// included) or of the theme's red, in light and in dark; deco and deco2 of a level at least 12 apart; no ochre or
// mustard anywhere. Each deco hue is the nearest colour to the designers' choice (DESIGNED) that keeps the rules
// (tools/deco-hues.mjs finds it); checked on every run of tools/palettes.mjs.
// Changed from DESIGNED (each a hand pick among the nearest rule-keeping colours, keeping the designed colour's
// strength, no brown): crane cobalt → azure; gears vermilion → coral red, teal → light aqua; pumpjack violet-grey →
// a touch bluer, coral → a touch lighter; press slate → steel blue, sand → pale shell; excavator crimson → magenta
// crimson; steam prussian → petrol blue; loom jade → a lighter jade; lathe orange → a lighter orange; stamp red →
// raspberry.
const CHOSEN = {
  crane: { main: '#b5532e', deco: '#4280e0', deco2: '#d98f8a' }, // terracotta · azure · rose
  gears: { main: '#2f5aa8', deco: '#fd6354', deco2: '#6db5b1' }, // cobalt · coral red · light aqua
  pumpjack: { main: '#6f7d3a', deco: '#736f9f', deco2: '#e48064' }, // olive · violet-grey · coral
  press: { main: '#c3301b', deco: '#5d84b1', deco2: '#e2c6b8' }, // vermilion · steel blue · shell
  excavator: { main: '#2f8a80', deco: '#c3136c', deco2: '#8aa0b5' }, // teal · magenta crimson · steel
  steam: { main: '#a8323a', deco: '#076e8c', deco2: '#8fb3d9' }, // crimson · petrol blue · sky
  loom: { main: '#7a4a7a', deco: '#71a878', deco2: '#e39b6b' }, // plum · jade · apricot
  lathe: { main: '#1d4373', deco: '#e77b35', deco2: '#9fc7b0' }, // prussian · orange · mint
  stamp: { main: '#3f6b4a', deco: '#e3476a', deco2: '#a99bc7' }, // forest · raspberry · lilac
}
export const FAMILIES = Object.fromEntries(Object.entries(CHOSEN).map(([id, f]) => [id, { ...f, redMain: RED_MAIN.has(id) }]))

export const MIN_DE = 15, MIN_DE_PAIR = 12
/** every rule violation of a set of families, in light and in dark (empty: all good) + the ΔE matrix rows */
export function decoCheck(F) {
  const ids = Object.keys(F), bad = [], rows = []
  for (const th of ['light', 'dark']) {
    const C = h => (th === 'dark' ? forDark(h) : h), L = h => lab(rgb(C(h)))
    const mains = ids.map(j => [j, L(F[j].main)]), red = ['theme red', lab(rgb(THEME[th].accent))]
    rows.push(`${th}: ΔE2000 of each decoration hue against every level's main hue and the theme's red (min ${MIN_DE})`)
    rows.push(`${''.padEnd(16)}${ids.map(j => j.slice(0, 7).padStart(8)).join('')}     red   pair`)
    for (const i of ids) for (const k of ['deco', 'deco2']) {
      const c = L(F[i][k]), ds = mains.map(([, m]) => dE(c, m)), dr = dE(c, red[1]), dp = dE(L(F[i].deco), L(F[i].deco2))
      rows.push(`${(i + ' ' + k).padEnd(16)}${ds.map(d => d.toFixed(1).padStart(8)).join('')}${dr.toFixed(1).padStart(8)}${k === 'deco2' ? dp.toFixed(1).padStart(7) : ''}`)
      ds.forEach((d, n) => { if (d < MIN_DE) bad.push(`${th} ${i}.${k} ${C(F[i][k])} vs ${ids[n]} main: ΔE ${d.toFixed(1)}`) })
      if (dr < MIN_DE) bad.push(`${th} ${i}.${k} vs theme red: ΔE ${dr.toFixed(1)}`)
      if (k === 'deco2' && dp < MIN_DE_PAIR) bad.push(`${th} ${i}: deco vs deco2 ΔE ${dp.toFixed(1)}`)
    }
    rows.push('')
  }
  for (const i of ids) for (const k of ['main', 'deco', 'deco2']) if (isOchre(F[i][k])) bad.push(`${i}.${k} ${F[i][k]} is ochre / mustard`)
  return { bad, rows }
}

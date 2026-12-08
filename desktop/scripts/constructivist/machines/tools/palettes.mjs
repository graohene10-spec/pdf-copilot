// Palettes for loop.css: node tools/palettes.mjs → rewrites the block between the PALETTES markers in loop.css and
// prints each colour's contrast against the paper (out/palettes.txt).
//
// A palette gives each role (loop.js ROLES) a colour at full strength, for light and dark. The quiet level (the default
// behind the app) mixes every colour towards the paper until its contrast against the paper is that of the theme's own
// quiet ink (structure and decoration roles) or quiet red (accent, accent2): a palette's quiet colours are then no louder
// against the library than the plain quiet look, whatever their hue. 'ink' and 'accent' mean the theme's own colours.
// gain: fields (ink at low opacity in the drawings) are painted at alpha × gain.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

import { THEME, FAMILIES, forDark, decoCheck, rgb, hex, mix, contrast } from './families.mjs'

const here = fileURLToPath(new URL('..', import.meta.url))
// the plain quiet look: the theme's ink / red, this much of it in a mix with the paper
const MONO_Q = { light: { ink: 24, accent: 42 }, dark: { ink: 20, accent: 38 } }
const ROLES = ['frame', 'mech', 'detail', 'field', 'accent', 'accent2', 'deco', 'deco2']
const ACCENTS = new Set(['accent', 'accent2']) // quiet to the red's target; every other role to the ink's

/** share of colour c (0…1) in a mix with paper p whose contrast against p is target (1 if c itself is quieter) */
function shareFor(c, p, target) {
  if (contrast(c, p) <= target) return 1
  let lo = 0, hi = 1
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (contrast(mix(c, p, m), p) > target) hi = m; else lo = m }
  return (lo + hi) / 2
}
/** a deep shade of a hue for structure: towards the theme's ink (dark ink in light, light ink in dark) */
const deep = (h, th, t = 0.55) => hex(mix(rgb(h), rgb(THEME[th].ink), t))

// 接力 (relay): the families (families.mjs) must keep their rules before anything is written
const check = decoCheck(FAMILIES)
if (check.bad.length) throw new Error(['relay families break the rules:', ...check.bad].join(String.fromCharCode(10)))
const relayFor = (f, th) => {
  const c = h => (th === 'dark' ? forDark(h) : h)
  const main = c(f.main)
  return {
    frame: deep(main, th), mech: main, detail: deep(main, th, 0.4), field: main,
    accent: f.redMain ? 'ink' : 'accent', accent2: c(f.deco), deco: c(f.deco), deco2: c(f.deco2), gain: th === 'light' ? 2.4 : 2.1,
  }
}

const PALETTES = {
  // 接力: the default (owner's choice, 2026-12-07)
  relay: Object.fromEntries(Object.entries(FAMILIES).map(([id, f]) => [id, { light: relayFor(f, 'light'), dark: relayFor(f, 'dark') }])),
  // 海报: black structure, Prussian-blue mechanisms, ochre planes, the red accent and an ochre second accent
  poster: {
    light: { frame: 'ink', mech: '#1d4373', detail: 'ink', field: '#cf9512', accent: 'accent', accent2: '#cf9512', deco: '#1d4373', deco2: 'accent', gain: 2.6 },
    dark: { frame: 'ink', mech: '#7fa7dd', detail: 'ink', field: '#dfab3c', accent: 'accent', accent2: '#dfab3c', deco: '#7fa7dd', deco2: 'accent', gain: 2.2 },
  },
  // 蓝图: everything structural in Prussian blue, the accents warm (vermilion, ochre)
  blueprint: {
    light: { frame: '#183a66', mech: '#2d6cc0', detail: '#183a66', field: '#2d6cc0', accent: '#e0431c', accent2: '#cf9512', deco: '#2d6cc0', deco2: '#e0431c', gain: 2.2 },
    dark: { frame: '#9dbfec', mech: '#6ea2e6', detail: '#9dbfec', field: '#4d86d2', accent: '#f0643c', accent2: '#dfab3c', deco: '#6ea2e6', deco2: '#f0643c', gain: 2 },
  },
  // roles: a check, not a choice — every role in its own loud colour
  roles: {
    light: { frame: '#161412', mech: '#1f5fd0', detail: '#1a9a3a', field: '#ff8c00', accent: '#e01010', accent2: '#d010d0', deco: '#00a8a8', deco2: '#8fbf1f', gain: 3, fullOnly: true },
    dark: { frame: '#eee9df', mech: '#6fa0ff', detail: '#4fd070', field: '#ff9c30', accent: '#ff4040', accent2: '#ff50ff', deco: '#30d0d0', deco2: '#b0e040', gain: 3, fullOnly: true },
  },
}

const lines = [], table = []
const rule = (sel, decl) => lines.push(`${sel} {\n${Object.entries(decl).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`)
const themeVar = { ink: 'var(--mch-ink0)', accent: 'var(--mch-accent0)' }
/** one palette's declarations for a theme and level */
function decls(pal, th, level, label) {
  const T = THEME[th], paper = rgb(T.paper), d = {}
  const target = { struct: contrast(mix(rgb(T.ink), paper, MONO_Q[th].ink / 100), paper), accent: contrast(mix(rgb(T.accent), paper, MONO_Q[th].accent / 100), paper) }
  const share = {}
  for (const r of ROLES) {
    const v = pal[r], tok = v === 'ink' || v === 'accent'
    const full = rgb(tok ? T[v] : v)
    let css, shown
    if (level === 'full') { css = tok ? themeVar[v] : v; shown = full }
    else {
      // the theme's ink in a structural role and its red as the accent keep the plain quiet mix; anything else is mixed
      // down to its role's target. deco2 is mixed at least as far as deco: a pale hue (sky, sand) is already near the
      // contrast target, so the target alone would leave it at full colour, the loudest thing in a quiet level
      const own = (v === 'ink' && !ACCENTS.has(r)) || (v === 'accent' && r === 'accent')
      let t = own ? MONO_Q[th][v] / 100 : shareFor(full, paper, ACCENTS.has(r) ? target.accent : target.struct)
      if (r === 'deco2' && share.deco != null) t = Math.min(t, share.deco)
      share[r] = t
      shown = mix(full, paper, t)
      css = tok ? `color-mix(in srgb, ${themeVar[v]} ${+(t * 100).toFixed(1)}%, var(--mch-paper0))` : hex(shown)
    }
    d[`--m-${r}`] = css
    table.push(`${label.padEnd(26)} ${th.padEnd(5)} ${level.padEnd(5)} ${r.padEnd(7)} ${hex(shown)}  contrast ${contrast(shown, paper).toFixed(2)}`)
  }
  d['--m-gain'] = pal.gain ?? 1
  return d
}

// mono: the theme's own ink and red (the first look); as variables, so it follows any theme. Decoration: a mid grey
// and the red.
const MONO_DECO = 45 // % of ink in the decoration grey, full level
const monoFull = { '--m-frame': 'var(--mch-ink0)', '--m-mech': 'var(--mch-ink0)', '--m-detail': 'var(--mch-ink0)', '--m-field': 'var(--mch-ink0)', '--m-accent': 'var(--mch-accent0)', '--m-accent2': 'var(--mch-ink0)', '--m-deco': `color-mix(in srgb, var(--mch-ink0) ${MONO_DECO}%, var(--mch-paper0))`, '--m-deco2': 'var(--mch-accent0)', '--m-gain': 1 }
const monoQuiet = th => {
  const q = MONO_Q[th], ink = `color-mix(in srgb, var(--mch-ink0) ${q.ink}%, var(--mch-paper0))`, red = `color-mix(in srgb, var(--mch-accent0) ${q.accent}%, var(--mch-paper0))`
  return { '--m-frame': ink, '--m-mech': ink, '--m-detail': ink, '--m-field': ink, '--m-accent': red, '--m-accent2': ink, '--m-deco': `color-mix(in srgb, var(--mch-ink0) ${+((q.ink * MONO_DECO) / 100).toFixed(1)}%, var(--mch-paper0))`, '--m-deco2': red, '--m-gain': 1, '--mch-field': `color-mix(in srgb, ${th === 'dark' ? '#a82a17' : 'var(--mch-accent0)'} ${q.accent}%, var(--mch-paper0))` }
}
rule('.mch-palette', monoFull)
rule(".mch-root[data-level='quiet'] > .mch-palette", monoQuiet('light'))
rule("[data-theme='dark'] .mch-root[data-level='quiet'] > .mch-palette", monoQuiet('dark'))
for (const th of ['light', 'dark']) for (const level of ['full', 'quiet']) {
  const q = MONO_Q[th], P = rgb(THEME[th].paper)
  for (const r of ROLES) {
    const tok = r === 'accent' || r === 'deco2' ? 'accent' : 'ink', share = (level === 'full' ? 100 : q[tok]) * (r === 'deco' ? MONO_DECO / 100 : 1)
    const c = mix(rgb(THEME[th][tok]), P, share / 100)
    table.push(`${'mono'.padEnd(26)} ${th.padEnd(5)} ${level.padEnd(5)} ${r.padEnd(7)} ${hex(c)}  contrast ${contrast(c, P).toFixed(2)}`)
  }
}

for (const [name, pal] of Object.entries(PALETTES)) {
  const perMachine = !pal.light
  const entries = perMachine ? Object.entries(pal) : [[null, pal]]
  for (const [id, p] of entries) {
    const m = id ? `[data-m='${id}']` : ''
    const label = id ? `${name}/${id}` : name
    for (const th of ['light', 'dark']) for (const level of p[th].fullOnly ? ['full'] : ['full', 'quiet']) {
      const sel = `${th === 'dark' ? "[data-theme='dark'] " : ''}.mch-root[data-palette='${name}']${level === 'quiet' ? "[data-level='quiet']" : ''} > .mch-palette${m}`
      rule(sel, decls(p[th], th, level, label))
    }
  }
}

const css = readFileSync(join(here, 'loop.css'), 'utf8')
const A = '/* PALETTES (generated by tools/palettes.mjs: edit there) */', B = '/* END PALETTES */'
const i = css.indexOf(A), j = css.indexOf(B)
if (i < 0 || j < 0) throw new Error('loop.css: palette markers not found')
writeFileSync(join(here, 'loop.css'), css.slice(0, i + A.length) + '\n' + lines.join('\n') + '\n' + css.slice(j))
mkdirSync(join(here, 'out'), { recursive: true })
writeFileSync(join(here, 'out', 'palettes.txt'), table.join('\n') + '\n')
// the relay families as JSON (for previews outside the engine)
const fam = Object.fromEntries(Object.keys(FAMILIES).map(id => [id, Object.fromEntries(['light', 'dark'].map(th => [th, Object.fromEntries(Object.entries(relayFor(FAMILIES[id], th)).map(([k, v]) => [k, v === 'ink' || v === 'accent' ? THEME[th][v] : v]))]))]))
writeFileSync(join(here, 'out', 'relay-colours.json'), JSON.stringify(fam, null, 1) + '\n')
writeFileSync(join(here, 'out', 'relay-deco-de.txt'), check.rows.join('\n') + '\n')
console.log(`${lines.length} rules written to loop.css; contrast table: out/palettes.txt; relay colours: out/relay-colours.json; ΔE matrix: out/relay-deco-de.txt`)

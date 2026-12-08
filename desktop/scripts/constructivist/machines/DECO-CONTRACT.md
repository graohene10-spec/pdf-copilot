# 「机器造机器」: decoration layer contract (addendum to CONTRACT.md)

## Owner feedback (2026-12-07, verbatim)
「用B为基底 多加些装饰啊 而且这个一直的屎黄色太单调了」

- Palette B (「接力」) is the base: each level, i.e. each machine, has its own colour family.
- Add **much more decoration** around every machine.
- The ochre/mustard (#cf9512 family) that keeps reappearing is disliked: the crane's counterweights, accent2 blocks, ochre fields. Don't use it as a recurring colour.

Everything in CONTRACT.md still holds unless this file overrides it: geometry, inset, T = 24 s, periods dividing 24, rotate/translate only, no text, Constructivist style, mechanical truth for the machine itself.

## What a decoration is
A Constructivist composition **around** the machine that makes each level a poster, not a technical drawing. Its vocabulary is shared by all machines, so the chain reads as one series:
- large flat discs or circles, partially cropped by the edge (Lissitzky, Klutsis);
- one or two bold diagonal bands at 15–35°, crossing behind the machine;
- floating Proun blocks: small squares, bars and triangles in space, with slight overlaps;
- thin construction geometry:
  - compass arcs;
  - dimension lines with ticks;
  - dotted orbits;
  - a fragment of grid or hatching;
  - a ruler scale;
- rays or a fan of thin lines from a point;
- a few small solid dots or rings as punctuation.

Rules:
- **No text,** no letters or numbers, no stars, no hammer and sickle, no fake Cyrillic.
- **Use 3–5 of these per level, composed.** Balance the machine's silhouette, leave breathing room, and lead the eye toward the product frame (the inset).
- **Keep the inset interior clear.** Nothing may enter the product frame's interior (x 1080–1480, y 600–850).
- **Keep the frame legible.** Decoration must not cross the frame border or the machine's chain of motion in a way that hides it.
- **Mind the library UI on top.** Keep large solid areas off the top-left 640×260 design px: the app's title and toolbar sit there. Thin lines there are fine.

## Colour roles
Every decoration element carries an explicit `data-role`. There is no inference for decoration.

| role | meaning |
|---|---|
| `deco` | the level's secondary hue: big discs, bands |
| `deco2` | a third hue, used sparingly: one block or one disc |
| `detail` | fine construction lines |
| `field` | pale planes |
| `accent` | red, at most one small element |

Paint with any of `var(--ink)` or `var(--accent)`: the engine replaces the colour by role. For pale planes use `fill-opacity`, as the machines do.

The engine lead will:
- define `--m-deco` and `--m-deco2` per machine in palette B, in light and dark, quiet and full;
- rework B so no level falls back on ochre and the structure (frame) is tinted too, not grey on every level.

## Motion (optional)
Decoration may have up to **2 moving parts per machine**, slow and calm: periods 24, 12 or 8 s. Examples:
- a ring turning around a disc;
- a band sliding a little and back (sinusoid, at least 8 keyframes);
- a dotted orbit rotating.

Use the same part format as CONTRACT.md. No blinking and no popping.

## Module format
Write `bg-machines\machines\<id>\deco.js`:
```js
export default {
  back:  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000">…</svg>`, // drawn after paper, before the machine
  front: `<svg …>…</svg>` /* optional, sparse: thin lines only, drawn over the machine */,
  parts: [ /* optional, ≤ 2, same shape as machine parts; layer: 'back' | 'front' */ ],
}
```
- Don't touch `machine.js`, the engine, or other machines' folders.
- Include `deco-preview.html` in the same folder. It shows the machine's static SVG plus the decoration full-window and at 400×250, using palette B's colours. Use the approximations below until the engine supports the roles. Save PNGs in `deco-frames\`.

Approximate palette-B preview colours (light, full); the lead will finalise:

| machine | main hue | `deco` | `deco2` |
|---|---|---|---|
| crane | terracotta `#b5532e` | cobalt `#2f5aa8` | rose `#d98f8a` |
| gears | cobalt `#2f5aa8` | vermilion `#d2412a` | teal `#3e8f86` |
| pumpjack | olive `#6f7d3a` | violet-grey `#6b5d8c` | coral `#e07a5f` |
| press | vermilion `#c3301b` | slate blue `#4a6a9a` | sand `#d9c7a3` |
| excavator | teal `#2f8a80` | crimson `#b02a3a` | steel `#8aa0b5` |
| steam | crimson `#a8323a` | prussian `#1d4373` | sky `#8fb3d9` |
| loom | plum `#7a4a7a` | jade `#4f9a7a` | apricot `#e39b6b` |
| lathe | prussian `#1d4373` | orange `#d9692b` | mint `#9fc7b0` |
| stamp | forest `#3f6b4a` | red `#c3301b` | lilac `#a99bc7` |

## 2026-12-08 re-hue (supersedes the hue table above)
The owner chose 「换开」: no deco or deco2 colour may be within ΔE2000 15 of any level's main hue or the theme red, and there is no ochre. The source of truth is now `engine	oolsamilies.mjs`; the final colours are in `engine-next\outelay-colours.json`.

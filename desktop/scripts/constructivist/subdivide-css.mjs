// 生成「分割」背景循环的样式 src/background/subdivide/loop.css：
//   node scripts/constructivist/subdivide-css.mjs
// 几何取自 loop.js 的 G，@keyframes 取自 timeline.js 的时间线。改了这两样之后跑一遍；单元测试会核对 loop.css 是不是最新的。
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { G, UNIT, PERIOD } from '../../src/background/subdivide/loop.js'
import { T, TL, EASE, STILL, at } from '../../src/background/subdivide/timeline.js'

const FILE = fileURLToPath(new URL('../../src/background/subdivide/loop.css', import.meta.url))
const px = n => `${n * UNIT}px` // 设计单位 → 舞台里的 CSS px
const pos = ({ x, y, w, h }) => `left: ${px(x)}; top: ${px(y)}; width: ${px(w)}; height: ${px(h)};`
const pct = t => `${Number((t / T * 100).toFixed(6))}%`
const VALUE = {
  bar1: ([ty, sy]) => `transform: translateY(${px(ty)}) scaleY(${sy})`,
  bar2: ([tx, sx]) => `transform: translateX(${px(tx)}) scaleX(${sx})`,
  bar3: ([ty, sy]) => `transform: translateY(${px(ty)}) scaleY(${sy})`,
  square: ([tx, ty]) => `transform: translate(${px(tx)}, ${px(ty)})`,
  planeB: ([o]) => `opacity: ${o}`,
  planeC: ([o]) => `opacity: ${o}`,
}
const NAME = { bar1: 'sd-bar1', bar2: 'sd-bar2', bar3: 'sd-bar3', square: 'sd-square', planeB: 'sd-plane-b', planeC: 'sd-plane-c' }

export function css() {
  if (PERIOD !== T) throw new Error(`loop.js 的 PERIOD（${PERIOD}）和 timeline.js 的 T（${T}）不一样`)
  const keyframes = Object.entries(TL).map(([layer, { keys }]) => {
    if (keys[0].t !== 0 || keys.at(-1).t !== T) throw new Error(`${layer}：关键帧要从 0 排到 ${T}`)
    const body = keys.map((k, i) => `  ${pct(k.t)} { ${VALUE[layer](k.v)};${i < keys.length - 1 ? ` animation-timing-function: ${EASE[k.e].css};` : ''} }`).join('\n')
    return `@keyframes ${NAME[layer]} {\n${body}\n}`
  }).join('\n')
  // 建成帧（减少动态效果时显示）：那一刻每一层都得是停着的
  const still = Object.fromEntries(Object.keys(TL).map(layer => {
    const here = at(layer, STILL)
    if (at(layer, STILL - .2).some((v, i) => v !== here[i]) || at(layer, STILL + .2).some((v, i) => v !== here[i])) throw new Error(`${layer} 在 ${STILL} 秒时还在动`)
    return [layer, here]
  }))
  return `/* 「分割」背景循环（loop.js）的样式。由 scripts/constructivist/subdivide-css.mjs 生成，勿手改：几何取自 loop.js 的 G，@keyframes 取自 timeline.js。 */
.sd-root {
  --sd-paper: var(--canvas, #f2efe8);
  --sd-ink: var(--ink, #161412);
  --sd-red: var(--accent, #c3301b);
  position: absolute; inset: 0; overflow: hidden; pointer-events: none; user-select: none;
  background: var(--sd-paper);
}
/* 静态 SVG：画布 1600×1000，右对齐、垂直居中、铺满裁切（窗口里的 SVG 由 loop.js 摆到与底图完全重合） */
.sd-root svg { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: block; overflow: hidden; }
.sd-field-plane { fill: var(--sd-ink); fill-opacity: .045; }
.sd-field-line { fill: none; stroke: var(--sd-ink); stroke-opacity: .5; stroke-width: 1px; vector-effect: non-scaling-stroke; }
.sd-track { fill: none; stroke: var(--sd-red); stroke-opacity: .8; stroke-width: 1.2px; vector-effect: non-scaling-stroke; }
.sd-ring { fill: none; stroke: var(--sd-ink); stroke-opacity: .62; stroke-width: 1.4px; }
.sd-bit { fill: var(--sd-ink); }
.sd-hatch { fill: none; stroke: var(--sd-ink); stroke-opacity: .24; stroke-width: 1px; }
/* 与屏幕对齐的窗口（底图、plane-b、窗口 H）：位置由 loop.js 按 4 CSS px 对齐。
   will-change 让它们各自成一个紧凑的合成层（否则后面的空白绘制块会并进窗口 H 的层，把它撑成整窗大小，已实测）。 */
.sd-win { position: absolute; left: 0; top: 0; width: 0; height: 0; overflow: hidden; will-change: transform; }
/* 动的图层常驻合成层：暂停（被整页界面盖住）时不重新分层、不重绘 */
.sd-bar, .sd-square { will-change: transform; }
.sd-plane-c { will-change: opacity; }
/* 设计空间（静态缩放，尺寸变化时由 loop.js 写 --sd-stage）与倾斜 ${G.field.tilt}° 的场地（局部坐标）。
   舞台里 1 设计单位 = ${UNIT} CSS px（舞台缩放 s/${UNIT}），使 div 的边在常见设备缩放下落在整像素上；下面的 px 与关键帧里的位移都已乘 ${UNIT}。 */
.sd-stage { position: absolute; left: 0; top: 0; width: ${px(1600)}; height: ${px(1000)}; transform-origin: 0 0; transform: var(--sd-stage, none); }
.sd-field { position: absolute; left: ${px(G.field.cx - G.field.w / 2)}; top: ${px(G.field.cy - G.field.h / 2)}; width: ${px(G.field.w)}; height: ${px(G.field.h)}; transform-origin: 50% 50%; transform: rotate(${G.field.tilt}deg); }
.sd-bars { position: absolute; inset: 0; }
/* 淡杠变体：三道杠整体 16% 墨（整组一个透明度，接头处不会叠深） */
.sd-root[data-variant='light'] .sd-bars { opacity: .16; }
.sd-plane-c, .sd-bar, .sd-square { position: absolute; }
.sd-plane-c { ${pos(G.planeC)} background: color-mix(in srgb, var(--sd-ink) 10%, transparent); opacity: 0; }
.sd-plane-b { opacity: 0; }
.sd-bar { background: var(--sd-ink); }
.sd-bar1 { ${pos(G.bar1)} transform-origin: 50% 0; transform: translateY(0px) scaleY(0); }
.sd-bar2 { ${pos(G.bar2)} transform-origin: 100% 50%; transform: translateX(0px) scaleX(0); }
.sd-bar3 { ${pos(G.bar3)} transform-origin: 50% 100%; transform: translateY(0px) scaleY(0); }
.sd-square { left: ${px(G.S0.x - G.sq / 2)}; top: ${px(G.S0.y - G.sq / 2)}; width: ${px(G.sq)}; height: ${px(G.sq)}; background: var(--sd-red); }
/* 6 个动的图层：同一时长、同一起点、delay 0；各段缓动写在关键帧里 */
.sd-anim { animation-duration: ${T}s; animation-delay: 0s; animation-iteration-count: infinite; animation-timing-function: linear; animation-direction: normal; animation-fill-mode: none; }
${Object.values(NAME).map(name => `.${name} { animation-name: ${name}; }`).join('\n')}
/* 被整页界面盖住时暂停（只写 play-state，不用 animation 简写） */
.sd-root.sd-paused .sd-anim { animation-play-state: paused; }
${keyframes}
/* 减少动态效果：不播放，显示建成帧（t = ${STILL} s）：三道杠全长、红方块在小格里、两块平面显出 */
@media (prefers-reduced-motion: reduce) {
  .sd-root .sd-anim { animation-name: none; }
  /* will-change 保留：去掉后所有东西画进根层，整屏铺瓦片，显存反而多（实测 2560×1300：13.8 MiB 对 12.1 MiB） */
  .sd-root .sd-bar { transform: none; }
  .sd-root .sd-square { transform: translate(${px(still.square[0])}, ${px(still.square[1])}); }
  .sd-root .sd-plane-b, .sd-root .sd-plane-c { opacity: 1; }
}
`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = css()
  writeFileSync(FILE, text)
  console.log(`写好 ${FILE}（${text.length} 字节，一轮 ${T} 秒）`)
}

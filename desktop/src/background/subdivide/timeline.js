// 「分割」的时间线：哪一层在哪一秒到哪儿。loop.css 里的 @keyframes 由它生成（scripts/constructivist/subdivide-css.mjs），
// 改了这里就重新生成一遍，不要手改 loop.css。loop.js 不引用这个文件，所以它不进安装包；单元测试直接加载它核对。
//
// 第二版（主人看了第一版说「运动不连贯，没有丝滑的感觉」）。第一版 28 秒一轮：一样东西动完、完全停住，下一样才开始，
// 中间有七秒多什么都不动；缓动是先猛冲再拖长尾（峰值速度是平均的 3.4 倍），黑杠最快每秒走 230 个设计单位。改成：
//   · 72 秒一轮，速度降到和另外两个画面一个档次（黑杠每秒 25–45 个单位，红方块每秒 15–30）；
//   · 前一样还没走完，后一样就起步（交叠 3–5 秒），画面里几乎一直有东西在动；只在「建成」和回到起点时各歇一秒；
//   · 所有运动用同一条两头都缓的曲线（起步、收住都慢，加速度是几条候选里最小的）。
// 故事不变：三道黑杠一道接一道把场地分小，红方块钻进最小的一格；然后倒着拆掉，方块斜着滑回起点。
// 红方块走的路要让开黑杠（方块先过，杠后到；拆的时候杠先退，方块后走），这一条由单元测试逐帧核对。
import { G } from './loop.js'

export const T = 72 // s，一轮
/** 减少动态效果时显示的「建成」那一帧 */
export const STILL = 47.5

const bez = (x1, y1, x2, y2) => p => {
  if (p <= 0) return 0; if (p >= 1) return 1
  let lo = 0, hi = 1, u = p
  for (let i = 0; i < 40; i++) { u = (lo + hi) / 2; const x = 3 * (1 - u) * (1 - u) * u * x1 + 3 * (1 - u) * u * u * x2 + u * u * u; if (x < p) lo = u; else hi = u }
  return 3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u * u * u
}
export const EASE = {
  move: { css: 'cubic-bezier(.42,0,.58,1)', f: bez(.42, 0, .58, 1) },
  hold: { css: 'step-end', f: () => 0 },
}

// 每层一串关键帧 { t, v, e }：e 是从这一帧到下一帧的缓动。杠：[位移, 伸缩]；方块：[横移, 纵移]；平面：[不透明度]。
const dx = G.S2.x - G.S0.x, dy = G.S2.y - G.S0.y, dy1 = G.S1.y - G.S0.y
/** 一层「出现、留着、退掉」的关键帧：rest（不在）→ a 这段时间里变到 shown → 留着 → b 这段时间里变到 gone → 回到 rest（这一下看不见） */
const span = (shown, gone, a, b, rest) => [
  { t: 0, v: rest, e: 'hold' }, { t: a[0], v: rest, e: 'move' }, { t: a[1], v: shown, e: 'hold' },
  { t: b[0], v: shown, e: 'move' }, { t: b[1], v: gone, e: 'hold' }, { t: T, v: rest },
]
export const TL = {
  // 黑杠：长出来（伸缩 0 → 1），留着，再朝自己的另一头缩回去（位移到头、伸缩回 0）
  bar1: { props: ['ty', 'sy'], keys: span([0, 1], [G.bar1.h, 0], [0.6, 17], [55, 71], [0, 0]) },
  bar2: { props: ['tx', 'sx'], keys: span([0, 1], [-G.bar2.w, 0], [20.6, 31.6], [51.5, 62.5], [0, 0]) },
  bar3: { props: ['ty', 'sy'], keys: span([0, 1], [-G.bar3.h, 0], [35, 45], [48, 58], [0, 0]) },
  // 红方块：往下、往左钻进小格，待着，最后斜着滑回起点
  square: { props: ['tx', 'ty'], keys: [
    { t: 0, v: [0, 0], e: 'hold' }, { t: 12.6, v: [0, 0], e: 'move' }, { t: 24.6, v: [0, dy1], e: 'hold' },
    { t: 28, v: [0, dy1], e: 'move' }, { t: 38.5, v: [dx, dy], e: 'hold' },
    { t: 61.6, v: [dx, dy], e: 'move' }, { t: 71.6, v: [0, 0], e: 'hold' }, { t: T, v: [0, 0] } ] },
  // 两块平面：跟着第二、第三道杠显出来，杠一退就淡掉
  planeB: { props: ['o'], keys: span([1], [0], [27, 33.5], [51.5, 58], [0]) },
  planeC: { props: ['o'], keys: span([1], [0], [41, 47], [48, 54], [0]) },
}

/** 某一层在 t 秒时的值 */
export function at(layer, t) {
  const keys = TL[layer].keys
  let i = 0
  while (i < keys.length - 2 && t >= keys[i + 1].t) i++
  const a = keys[i], b = keys[i + 1]
  if (t >= b.t) return b.v
  const p = EASE[a.e].f((t - a.t) / (b.t - a.t))
  return a.v.map((v, k) => v + (b.v[k] - v) * p)
}

/** t 秒时四样实心东西在场地里占的矩形 [左, 上, 右, 下]（场地坐标），给碰撞检查用 */
export function boxes(t) {
  const [t1, s1] = at('bar1', t), [t2, s2] = at('bar2', t), [t3, s3] = at('bar3', t), [sx, sy] = at('square', t), half = G.sq / 2
  const top1 = G.bar1.y + t1, right2 = G.bar2.x + G.bar2.w + t2, bottom3 = G.bar3.y + G.bar3.h + t3
  return {
    bar1: [G.bar1.x, top1, G.bar1.x + G.bar1.w, top1 + G.bar1.h * s1],
    bar2: [right2 - G.bar2.w * s2, G.bar2.y, right2, G.bar2.y + G.bar2.h],
    bar3: [G.bar3.x, bottom3 - G.bar3.h * s3, G.bar3.x + G.bar3.w, bottom3],
    square: [G.S0.x + sx - half, G.S0.y + sy - half, G.S0.x + sx + half, G.S0.y + sy + half],
  }
}

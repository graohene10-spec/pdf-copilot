// 构成主义的文档库背景：几个循环动画，在勾上的之间轮换（和铅笔草稿「轮换的画面」一个用法）。
// 这里只有名单和纯函数，设置与单元测试直接加载；引擎在 engines.ts 里一个画面一个分块，用到才下载。
export const CX_LOOPS = [
  { id: 'orbit', name: '两心相转' },
  { id: 'diagonal', name: '斜轴透镜' },
  { id: 'subdivide', name: '分割' },
  { id: 'machine', name: '机器造机器' },
  { id: 'register', name: '套色印刷' },
  { id: 'balance', name: '悬臂天平' },
  { id: 'sunrise', name: '百叶日出' },
  { id: 'weave', name: '纸带织机' },
] as const
export type LoopId = typeof CX_LOOPS[number]['id']
export const CX_LOOP_IDS: LoopId[] = CX_LOOPS.map(item => item.id)
/** 0.10.171–172 只有「机器造机器」，设置里也没有这一项：读到没有 known 的老设置，就当它只认识这一个，其余的默认勾上。 */
const LOOPS_BEFORE_LIST: string[] = ['machine']

/** 读设置里的名单：只留认识的，按固定顺序；存这份设置时还没有的画面默认勾上（读者自己取消过的不会被勾回来）；一个都不剩就是全部。 */
export function normalizeLoops(saved: unknown, known: unknown): LoopId[] {
  const seen = Array.isArray(known) ? known : LOOPS_BEFORE_LIST
  const chosen = CX_LOOP_IDS.filter(id => Array.isArray(saved) ? saved.includes(id) || !seen.includes(id) : true)
  return chosen.length ? chosen : [...CX_LOOP_IDS]
}

/** 下一个画面：在勾上的里面随机挑一个和现在不一样的；只勾了一个就还是它。 */
export function nextLoop(ids: readonly string[], current: string | undefined, random: () => number = Math.random): LoopId | undefined {
  const pool = CX_LOOP_IDS.filter(id => ids.includes(id))
  if (!pool.length) return undefined
  const others = pool.filter(id => id !== current)
  const from = others.length ? others : pool
  return from[Math.floor(random() * from.length) % from.length]
}

/** 隔多久换一个画面：4–8 分钟之间随机（和铅笔草稿一样）。 */
export const switchDelay = (random: () => number = Math.random) => 240000 + random() * 240000

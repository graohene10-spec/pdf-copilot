// 书内链接按钮的状态：未识别、识别中、已识别（可能一处也没认出）、没有文字层。
// 规则更新（stale）叠在已识别的结果上：旧链接照常显示，只亮一个小点，不自动重新识别。
export type RefPhase = 'none' | 'indexing' | 'done' | 'textless'
export type RefState = { phase: RefPhase; count: number; percent: number; stale: boolean }

export const refIdle: RefState = { phase: 'none', count: 0, percent: 0, stale: false }

const countOf = (links: Map<number, unknown[]>) => [...links.values()].reduce((sum, list) => sum + list.length, 0)

/** 打开书时从本地读回来的索引；读不出来（没识别过、换了文件）就是未识别。 */
export function restoredState(stored: { links: Map<number, unknown[]>; stale: boolean; textless: boolean } | null): RefState {
  if (!stored) return refIdle
  return { phase: stored.textless ? 'textless' : 'done', count: countOf(stored.links), percent: 0, stale: stored.stale }
}

/** 开始识别：记下之前的状态，停止时原样回去（旧链接一直留着）。 */
export function indexingState(before: RefState): RefState {
  return { ...before, phase: 'indexing', percent: 0 }
}

/** 读到第 pages 页（共 total 页）：百分比按已读的页数算，只往整数上取。 */
export function progressState(state: RefState, pages: number, total: number): RefState {
  const percent = Math.floor(pages / total * 100)
  return percent === state.percent ? state : { ...state, percent }
}

export function finishedState(links: Map<number, unknown[]>, textless: boolean): RefState {
  return { phase: textless ? 'textless' : 'done', count: countOf(links), percent: 0, stale: false }
}

/** AI 识别的进度（见 ai-refscan-run.ts）：done / total 是扫过的页 / 有字的页。 */
export type AiScanState = { status: 'idle' | 'scanning' | 'paused' | 'done'; done: number; total: number }

/** 按钮上画什么：规则或 AI 正在识别时是进度环（AI 按扫过的页算）；AI 扫过页，规则没识别过也算已识别。 */
export function refLook(state: RefState, ai?: AiScanState | null): Pick<RefState, 'phase' | 'percent'> {
  if (state.phase !== 'indexing' && ai?.status === 'scanning') return { phase: 'indexing', percent: ai.total ? Math.floor(ai.done / ai.total * 100) : 0 }
  return { phase: state.phase === 'none' && ai?.done ? 'done' : state.phase, percent: state.percent }
}

/** 菜单第一行。count 是铺出来的链接数（规则和 AI 合起来）。 */
export function refStatusText(state: RefState, ai?: AiScanState | null) {
  if (state.phase === 'indexing') return `正在识别 ${state.percent}%`
  if (ai?.status === 'scanning') return `AI 正在识别 ${ai.done}/${ai.total} 页`
  if (state.phase === 'textless') return '没有文字层'
  if (state.phase === 'done' || ai?.done) return state.count ? `已识别 ${state.count} 处` : '没有认出书内链接'
  return '未识别'
}

/** 状态下面一行小字：AI 扫过几页（没扫完写成 200/531）；AI 没扫过或正在扫时没有。 */
export function refAiNote(ai?: AiScanState | null) {
  if (!ai?.done || ai.status === 'scanning') return ''
  return `AI 扫过 ${ai.status === 'done' ? ai.done : `${ai.done}/${ai.total}`} 页`
}

/** 按钮的悬停提示。 */
export function refTip(state: RefState, ai?: AiScanState | null) {
  const { phase } = refLook(state, ai)
  if (phase === 'done' && state.count) return `书内链接 ${state.count} 处`
  return phase === 'none' ? '识别书内链接' : refStatusText(state, ai)
}

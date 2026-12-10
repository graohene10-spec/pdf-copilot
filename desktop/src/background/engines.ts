// 四个背景循环的引擎：一个画面一个按需加载的分块（脚本和样式都在里面），没勾上的不会下载。
import type { LoopId } from './loops'
export type LoopHandle = { pause(): void; resume(): void; destroy(): void }
/** reduced：减少动态效果（只有「机器造机器」要靠它；另外几个由各自样式里的媒体查询处理）。 */
export type LoopStart = (host: HTMLElement, options: { reduced: boolean }) => LoopHandle
export const ENGINES: Record<LoopId, () => Promise<LoopStart>> = {
  orbit: () => import('./orbit/index').then(module => module.start),
  diagonal: () => import('./diagonal/index').then(module => module.start),
  subdivide: () => import('./subdivide/index').then(module => module.start),
  machine: () => import('./machines/index').then(module => module.start),
}

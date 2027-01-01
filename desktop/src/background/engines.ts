// 背景循环的引擎：一个画面一个按需加载的分块（脚本和样式都在里面），没勾上的不会下载。
import type { LoopId } from './loops'
export type LoopHandle = { pause(): void; resume(): void; destroy(): void }
/** Web Animations 引擎用 reduced 选择静帧；纯 CSS 动画通过媒体查询处理。 */
export type LoopStart = (host: HTMLElement, options: { reduced: boolean }) => LoopHandle
export const ENGINES: Record<LoopId, () => Promise<LoopStart>> = {
  orbit: () => import('./orbit/index').then(module => module.start),
  diagonal: () => import('./diagonal/index').then(module => module.start),
  subdivide: () => import('./subdivide/index').then(module => module.start),
  machine: () => import('./machines/index').then(module => module.start),
  register: () => import('./prints/register').then(module => module.start),
  balance: () => import('./prints/balance').then(module => module.start),
  sunrise: () => import('./prints/sunrise').then(module => module.start),
  weave: () => import('./prints/weave').then(module => module.start),
}

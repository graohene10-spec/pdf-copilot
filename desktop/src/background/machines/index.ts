// 「机器造机器」：九台机器一台造出下一台，无限放大循环。配色 B「接力」、安静档（往纸色调淡），和主人看过的现场版一样。
// 「减少动态效果」时静止画第一级的一帧。
import { mount } from './loop.js'
import './loop.css'
import type { LoopStart } from '../engines'
export const start: LoopStart = (host, { reduced }) => mount(host, { palette: 'relay', variant: 'quiet', reduced })

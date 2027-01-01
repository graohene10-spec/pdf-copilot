// 「机器造机器」：九台机器一台造出下一台，无限放大循环。红、墨、纸三色，保留安静档。
// 「减少动态效果」时静止画第一级的一帧。
import { mount } from './loop.js'
import './loop.css'
import type { LoopStart } from '../engines'
export const start: LoopStart = (host, { reduced }) => mount(host, { palette: 'mono', variant: 'quiet', reduced })

// 「分割」：实色的三道黑杠（第二版的时间线，一轮 72 秒，见 timeline.js）。
import { mount } from './loop.js'
import './loop.css'
import type { LoopStart } from '../engines'
export const start: LoopStart = host => mount(host, { variant: 'solid' })

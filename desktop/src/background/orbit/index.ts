// 「两心相转」：实色方案（主人在现场版看过的那一版，一轮 45 秒）。
import { mount } from './loop.js'
import './loop.css'
import type { LoopStart } from '../engines'
export const start: LoopStart = host => mount(host, { variant: 'A' })

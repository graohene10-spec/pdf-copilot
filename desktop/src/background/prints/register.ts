import { print } from './stage'

// 两块版沿相反方向过纸。两个半圆、版心十字和两侧的裁切线每半周合成一套。
const half = 'M-202 -5A202 202 0 0 1 202 -5H83A83 83 0 0 0 -83 -5Z'
const marks = [-1, 1].map(sign => `
  <g transform="translate(${sign * 293} 0)">
    <circle r="13"/><path d="M-25 0H25M0-25V25"/>
  </g>`).join('')
const ticks = Array.from({ length: 43 }, (_, i) => `M${i * 10 - 210} -240v${i % 7 ? 7 : 15}`).join('')

export const start = print('register', 40, ({ draw, move }) => {
  draw(`
    <g transform="translate(545 444) rotate(-26)">
      <path class="wash" d="M-242-258H242V258H-242Z"/>
      <path class="rule" d="M-1020 0H800M0-570V590M-860 258H286M-285-258H750"/>
      <path class="line" d="M-278-258h22m14-14v-22M278-258h-22m-14-14v-22M-278 258h22m14 14v22M278 258h-22m-14 14v22"/>
      <path class="rule" d="${ticks}"/>
      <path class="line" d="M-210 230h420"/>
      <path class="red" d="M184 242h26v5h-26Z"/>
    </g>`)
  const black = draw(`
    <g transform="translate(545 444) rotate(-26)">
      <path d="${half}"/>
      <g class="line">${marks}<circle r="50"/><path d="M-223 11H223M0-70V70"/></g>
      <path d="M-228 21h80v12h-80Z"/>
    </g>`, [236, 166, 618, 548])
  const red = draw(`
    <g transform="translate(545 444) rotate(-26)">
      <path class="red" transform="rotate(180)" d="${half}"/>
      <g class="key">${marks}<path d="M-223-11H223M-64 0H64"/></g>
      <circle class="red" r="22"/><path class="red" d="M148-33h80v12h-80Z"/>
    </g>`, [236, 166, 618, 548])
  const run = (sign: number) => [1, 0, -1, 0, 1].map(t => `translate(${sign * 5 * t}%, ${sign * 1.8 * t}%)`)
  move(black, run(-1))
  move(red, run(1))
})

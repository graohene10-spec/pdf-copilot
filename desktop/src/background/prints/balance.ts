import { print } from './stage'

// 主梁与副梁各有一组铰接点。每根吊线抵消上一级的转角，配重始终垂直。
export const start = print('balance', 48, ({ draw, pivot, move }) => {
  const swings = (angle: number) => [angle, -angle, angle].map(a => `rotate(${a}deg)`)
  const joint = '<circle r="10"/><circle class="paper" r="4"/>'
  const scale = Array.from({ length: 13 }, (_, i) =>
    `<path transform="rotate(${i * 2 - 12})" d="M-333 0h${i % 3 ? 9 : 18}"/>`).join('')
  draw(`
    <path class="rule" d="M508 0V800M98 309H971M-30 782H886M840 174V735"/>
    <path class="line" d="M508 0V309M488 96H528"/>
    <g transform="translate(508 309)" class="line">${scale}</g>
    <path class="wash" d="M508 309L443 782H573Z"/>
    <path class="rule" d="M508 309L443 782H573ZM177 279V699M203 699H151"/>
    <path d="M408 782h200v9H408Z"/><circle class="red" cx="508" cy="96" r="7"/>`)
  const beam = pivot(508, 309)
  move(beam, swings(-9), 2)
  draw(`
    <path d="M210 300H873V318H210Z"/>
    <path class="red" d="M410 294H447V324H410Z"/>
    <g transform="translate(508 309)"><circle class="paper" r="25"/><circle class="line" r="23"/>${joint}</g>
    <g transform="translate(235 309)">${joint}</g>
    <g transform="translate(840 309)">${joint}</g>`, [204, 278, 675, 62], beam)

  const weight = pivot(235, 309, beam)
  move(weight, swings(9), 2)
  draw(`
    <path class="line" d="M235 319V572"/>
    <circle class="red" cx="235" cy="572" r="99"/>
    <circle class="paper" cx="235" cy="572" r="22"/>
    <path class="line" d="M235 540V604"/>`, [132, 312, 206, 365], weight)

  const hanger = pivot(840, 309, beam)
  move(hanger, swings(9), 2)
  draw('<path class="line" d="M840 319V477"/>', [836, 315, 8, 167], hanger)
  const arm = pivot(840, 477, hanger)
  move(arm, swings(13))
  draw(`<path d="M673 472H970V482H673Z"/>
    <g transform="translate(840 477)">${joint}</g>`, [668, 464, 310, 25], arm)
  for (const x of [695, 936]) {
    const plumb = pivot(x, 477, arm)
    move(plumb, swings(-13))
    draw(x === 695 ? `
      <path class="line" d="M695 477V620"/>
      <path d="M658 604h74v83h-74Z"/><path class="paper" d="M658 667h74v5h-74Z"/>` : `
      <path class="line" d="M936 477V550"/>
      <path class="red" d="M936 550L884 651H988Z"/>`, [x - 56, 477, 112, 214], plumb)
  }
})

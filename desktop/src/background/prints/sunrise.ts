import { print } from './stage'

// 红日从一排纸色百叶后升起。槽越靠近地平线越窄，叶片切出的圆弦随高度变化。
export const start = print('sunrise', 52, ({ draw, move }) => {
  const ticks = Array.from({ length: 17 }, (_, i) => `M${247 + 36 * i} 696v${i % 4 ? 6 : 16}`).join('')
  draw(`
    <path class="wash" d="M157 681L800 98H903V681Z"/>
    <path class="rule" d="M-50 856L925-28M122 772L1097-112M299 158V720M770 42V720M535 120V778"/>
    <circle class="rule" cx="535" cy="415" r="293"/>
    <path class="rule" stroke-dasharray="4 11" d="M178 681A357 357 0 0 1 892 681"/>
    <path class="line" d="M124 681H958M245 736H864M184 658V704${ticks}"/>
    <path d="M834 669h58v12h-58ZM187 732h41v7h-41Z"/>
    <path class="red" d="M792 184h19v19h-19Z"/>`)

  const sky = draw('')
  sky.style.clipPath = 'inset(0 0 24.33%)'
  const sun = draw('<circle class="red" cx="535" cy="410" r="198"/>', [335, 210, 400, 400], sky)
  move(sun, ['translate(-5%, 26%)', 'translate(6%, -21%)', 'translate(-5%, 26%)'])
  for (let i = 0; i < 7; i++) {
    const y = 364 + 46 * i, h = 10 + 4 * i
    const blade = draw(`
      <path class="paper" d="M266 ${y}h538v${h}H266Z"/>
      <path d="M${240 - 9 * i} ${y}h${590 + 18 * i}l-8 5H${232 - 9 * i}Z"/>`,
      [160, y, 750, h])
    blade.style.transformOrigin = '50% 0'
    move(blade, ['scaleY(1)', 'scaleY(.46)', 'scaleY(1)'])
  }
  draw(`
    <path class="line" d="M251 325V681M820 325V681"/>
    <circle cx="251" cy="325" r="5"/><circle cx="820" cy="325" r="5"/>
    <path class="red" d="M442 733H628V739H442Z"/>`, [222, 312, 630, 430])
})

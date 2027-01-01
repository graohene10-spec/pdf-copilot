import { print } from './stage'

// 三条经带固定。穿孔纬带匀速送纸，奇偶交点交替盖回经带；每圈正好走整数个孔距。
export const start = print('weave', 48, ({ draw, pivot, move }) => {
  const loom = pivot(515, 453)
  loom.style.transform = 'rotate(-29deg)'
  const warp = [350, 505, 660]
  const weft = [295, 450, 605]
  const tape = (x: number, y: number, h: number) => `
    <path class="red" d="M${x - 42} ${y}h84v${h}h-84Z"/>
    <path class="paper" d="M${x + 23} ${y}h4v${h}h-4Z"/>`
  draw(`
    <path class="rule" d="M-255 188H1080M-185 712H1123M242-90V1000M768-130V1060M230 200L793 763"/>
    <path class="line" d="M214 188h56m-28-28v56M740 712h56m-28-28v56M733 188h35v35M242 677v35h35"/>
    <path class="wash" d="M242 188H768V712H242Z"/>
    ${warp.map((x, i) => tape(x, 102 - i * 44, 680 + i * 32)).join('')}
    <circle cx="505" cy="129" r="9"/><circle class="paper" cx="505" cy="129" r="5"/>
    <path d="M325 800h50v7h-50ZM480 781h50v7h-50ZM635 762h50v7h-50Z"/>`, undefined, loom)
  const holes = Array.from({ length: 36 }, (_, i) =>
    `<circle cx="${i * 32}" r="5"/>${i % 4 === 0 ? `<path d="M${i * 32 - 3} 29h6v18h-6Z"/>` : ''}`).join('')
  weft.forEach((y, i) => {
    const start = 82 + i * 39, width = 838 - i * 56
    draw(`
      <path class="line" d="M${start - 18} ${y - 39}v78M${start + width + 18} ${y - 39}v78"/>
      <path d="M${start} ${y - 33}h${width}v66h-${width}Z"/>`,
      [start - 22, y - 42, width + 44, 84], loom)
    const strip = draw('', [start, y - 33, width, 66], loom)
    strip.style.overflow = 'hidden'
    const feed = draw(`<g class="paper" transform="translate(0 12)">${holes}</g>`, [0, 0, 1024, 66], strip)
    feed.style.width = 1024 / width * 100 + '%'
    feed.style.height = '100%'
    const offsets = ['translateX(0)', 'translateX(-12.5%)']
    move(feed, i % 2 ? offsets.reverse() : offsets, 3, true)
    const over = warp.filter((_, j) => (i + j) % 2).map(x => tape(x, y - 36, 72)).join('')
    draw(over, [302, y - 36, 406, 72], loom)
  })
})

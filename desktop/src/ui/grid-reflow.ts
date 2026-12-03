/** 文档库网格换列数时（收放侧栏、改窗口大小），卡片不再一下子跳到新位置：还在同一行的横着滑过去，
 *  换了行的在新位置淡入（斜着穿过别的卡片会很乱）。只在列数变了的那一刻动；位置按卡片在网格里的偏移记，不受滚动影响。 */
export function watchGridReflow(grid: HTMLElement): () => void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const spots = new WeakMap<Element, [number, number]>()
  let columns = 0, pending = 0
  const cards = () => [...grid.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains('document-card'))
  const remember = () => { for (const card of cards()) spots.set(card, [card.offsetLeft, card.offsetTop]) }
  const count = () => grid.classList.contains('grid') ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0
  const resized = new ResizeObserver(() => {
    const next = count()
    if (columns && next && next !== columns && !reduced.matches && !grid.classList.contains('reorder-active')) {
      const view = grid.parentElement?.getBoundingClientRect(), top = grid.getBoundingClientRect().top
      cards().forEach((card, index) => {
        const before = spots.get(card)
        if (!before) return
        const y = top + card.offsetTop
        if (view && (y > view.bottom || y + card.offsetHeight < view.top)) return
        const dx = before[0] - card.offsetLeft, dy = before[1] - card.offsetTop
        if (Math.abs(dy) < 2) { if (Math.abs(dx) >= 1) card.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2, .8, .2, 1)', composite: 'add' }) }
        else {
          const timing = { duration: 300, delay: Math.min(index, 10) * 12, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'backwards' as const }
          card.animate([{ opacity: 0 }, { opacity: 1 }], timing)
          card.animate([{ transform: 'scale(.96)' }, { transform: 'none' }], { ...timing, composite: 'add' })
        }
      })
    }
    columns = next
    remember()
  })
  // 筛选、排序、增删卡片时网格大小可能不变：下一帧补记一次位置。
  const changed = new MutationObserver(() => { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => { columns = count(); remember() }) })
  resized.observe(grid)
  changed.observe(grid, { childList: true })
  return () => { resized.disconnect(); changed.disconnect(); cancelAnimationFrame(pending) }
}

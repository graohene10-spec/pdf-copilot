// 先二分分组外框，避免测量屏外子段落时强迫浏览器排版整组公式。
export function groupAtY(groups: ArrayLike<Element>, y: number) {
  let low = 0, high = groups.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (groups[mid]!.getBoundingClientRect().top <= y) low = mid + 1
    else high = mid
  }
  return Math.max(0, low - 1)
}

// 切走时保留到视口底部为止的占位，测高时更新整批。先一起读完再写，避免每组触发一次布局。
export function rememberBlockHeights(groups: Iterable<Element>, zoom: number, bottom = Infinity) {
  const sizes: [HTMLElement, number][] = []
  for (const group of groups) {
    const box = group.getBoundingClientRect()
    sizes.push([group as HTMLElement, box.height / zoom])
    if (box.bottom >= bottom) break
  }
  for (const [group, height] of sizes) group.style.containIntrinsicBlockSize = 'auto ' + height + 'px'
}

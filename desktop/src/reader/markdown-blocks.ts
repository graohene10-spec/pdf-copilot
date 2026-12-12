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

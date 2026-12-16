import { writePdf } from './lib.mjs'

// 每页一层。每个结论用到前一层的两个命题，页码和编号可以互相核对。
export function graphBook() {
  const text = (text, y, size = 12) => ({ text, x: 50, y, size })
  const pages = [[text('群论讲义', 500, 25)]]
  const outline = []
  for (const [c, title] of [[1, '群与子群'], [2, '群同态']]) {
    outline.push([title, pages.length + 1])
    for (let row = 0; row < 5; row++) {
      const page = [text(title, 660, 16)]
      const kind = ['定义', '引理', '命题', '定理', '推论']
      for (let j = 1; j <= 4; j++) {
        const n = 4 * row + j, y = 700 - j * 140
        page.push(text(`${kind[row]} ${c}.${n}. 子群的交仍为子群。`, y, 14))
        if (row) page.push(text(`证明：由${kind[row - 1]} ${c}.${n - 4} 和${kind[row - 1]} ${c}.${j < 4 ? n - 3 : n - 7} 可得。`, y - 26))
        page.push(text('任取交集中的两个元素，它们的乘积仍属于交集。', y - 50))
      }
      pages.push(page)
    }
  }
  return writePdf(pages, { outline })
}

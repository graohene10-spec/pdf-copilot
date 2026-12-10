// 「预览小窗跟着书页走」检查用的合成文档：不用任何真书。
// followPdf：几十页的 PDF，前几页上有原生链接（XYZ 目标）指向后面的页；Base-14 Helvetica，不嵌字体。
// FOLLOW_MD：带编号引用和 #标题 链接的 Markdown，够长，能滚、能远跳。FOLLOW_MD_LONG：同一份再加长，走长文的排版。

/** 每页 46 行字（600 × 800，行距 14，第 r 行的基线在 740 - 14r）。links：哪一页的第几行是链接、指向第几页；x 是链接的横向范围。 */
export const PDF_LINKS = {
  1: [{ row: 4, to: 3, x: [100, 400] }, { row: 14, to: 4, x: [100, 400] }, { row: 24, to: 6, x: [330, 560] }],
  2: [{ row: 8, to: 5, x: [100, 400] }],
  12: [{ row: 6, to: 20, x: [100, 400] }],
}
export function followPdf(count = 30) {
  const filler = 'Group theory studies sets with an associative operation and inverses'
  const objects = []
  const add = body => { objects.push(body); return objects.length }
  const catalog = add(''), tree = add(''), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  const pages = Array.from({ length: count }, () => add(''))
  for (let index = 0; index < count; index++) {
    const number = index + 1, links = PDF_LINKS[number] || [], lines = []
    for (let row = 0; row < 46; row++) {
      const link = links.find(item => item.row === row)
      lines.push(link ? `See the argument on page ${link.to}, Section ${link.to}.1` : row === 20 ? `Section ${number}.1 The target paragraph of page ${number} starts on this line` : `${filler} ${number}.${row}`)
    }
    // 靠右的那条链接单独起一段，从它自己的 x 开始写。
    const text = lines.map((line, row) => { const link = links.find(item => item.row === row); return `BT /F1 11 Tf ${link ? link.x[0] : 100} ${740 - row * 14} Td (${line.slice(0, link && link.x[0] > 300 ? 34 : 200)}) Tj ET` }).join(' ')
    const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`)
    const annots = links.map(link => add(`<< /Type /Annot /Subtype /Link /Rect [${link.x[0]} ${740 - link.row * 14 - 4} ${link.x[1]} ${740 - link.row * 14 + 11}] /Border [0 0 0] /Dest [${pages[link.to - 1]} 0 R /XYZ 100 472 0] >>`))
    objects[pages[index] - 1] = `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.map(id => `${id} 0 R`).join(' ')}]` : ''} >>`
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`
  objects[tree - 1] = `<< /Type /Pages /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] /Count ${count} >>`
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (const [index, body] of objects.entries()) { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${body}\nendobj\n` }
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

const filler = count => Array.from({ length: count }, (_, index) => `这是用来拉开距离的第 ${index + 1} 段正文。它只是让文档长一些，好让小窗跟着正文滚动时有足够的路可走，而不是在同一屏里挪一下。`).join('\n\n')
export const FOLLOW_MD = `# 跟着正文走的示例

这份文档用来检查 Markdown 里钉住的预览小窗。下面的定理 2.3 是全文的核心，引理 1 在第一节里证明。

## 1 数列的极限

**定义 1.1** 设 $\\{a_n\\}$ 是一个数列。若对任意 $\\varepsilon>0$ 都存在 $N$，使 $n>N$ 时 $|a_n-a|<\\varepsilon$，就说数列收敛到 $a$。

**引理 1**（极限唯一）收敛数列的极限只有一个。

由定义 1.1 立即得到引理 1。

${filler(10)}

## 2 函数的极限

**定理 2.3**（夹逼定理）设在 $a$ 附近 $f\\le g\\le h$，且 $f$、$h$ 在 $a$ 处的极限都是 $L$，则

$$
\\lim_{x\\to a} g(x) = L \\tag{2.4}
$$

由式 (2.4) 可知 $g$ 的极限存在；把 $f$、$h$ 代入 (2.4) 也成立。

${filler(8)}

## 3 小结

本文的核心是定理 2.3，它的结论写成式 (2.4)。回头看[第 1 节](#1-数列的极限)，或者[函数的极限](#2-函数的极限)。

- 列表里也有引用：见定义 1.1。
- 第二项只是凑数。

${filler(14)}

## 4 附录

${filler(10)}
`
/** 同一份，块多到按长文排版（屏外按组跳过排版）：那一段的前后各多出几十段。 */
export const FOLLOW_MD_LONG = `${FOLLOW_MD.replace('## 3 小结', `${filler(30)}\n\n## 3 小结`)}\n${filler(40)}\n`

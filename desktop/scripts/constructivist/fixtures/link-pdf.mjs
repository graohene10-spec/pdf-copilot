// 4 页的合成 PDF：第 1 页有一个原生链接（XYZ 目标）指向第 3 页（从悬停预览小卡片的检查 peek-e2e.mjs 搬来），给构成主义下的预览小卡片截图用。
// 第 3 页还有一张 2×2 的彩色小图。Base-14 Helvetica，不嵌字体。
export function linkPdf() {
  const filler = 'Group theory studies sets with an associative operation and inverses'
  const pageText = (n, x) => {
    const lines = []
    for (let i = 0; i < 46; i++) lines.push(n === 3 && i === 20 ? 'Section 2. The target paragraph starts on this line' : `${filler} ${n}.${i}`)
    return `${n === 3 ? 'q 100 0 0 100 300 200 cm /Im1 Do Q ' : ''}BT /F1 11 Tf 14 TL ${x} 740 Td ${lines.map(l => `(${l}) Tj T*`).join(' ')} ET`
  }
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [5 0 R 7 0 R 9 0 R 11 0 R] /Count 4 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    // 第 1 页第 5 行（y = 740 - 4 × 14 = 684）上的链接，去第 3 页「Section 2」那一行（第 21 行，基线 740 - 20 × 14 = 460，行顶约 470）。
    '<< /Type /Annot /Subtype /Link /Rect [100 680 400 695] /Border [0 0 0] /Dest [9 0 R /XYZ 100 472 0] >>']
  for (const [index, x] of [100, 140, 100, 140].entries()) {
    const stream = pageText(index + 1, x)
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >>${index === 2 ? ' /XObject << /Im1 13 0 R >>' : ''} >> /Contents ${6 + index * 2} 0 R${index === 0 ? ' /Annots [4 0 R]' : ''} >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  }
  objects.push(`<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n${String.fromCharCode(230, 30, 30, 30, 160, 60, 40, 60, 220, 240, 200, 20)}\nendstream`)
  let pdf = '%PDF-1.4\n'; const offsets = []
  for (const [i, o] of objects.entries()) { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` }
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

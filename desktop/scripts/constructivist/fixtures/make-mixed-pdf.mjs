// 生成 books/mixed-sizes.pdf：12 页、页大小各不相同（A4 竖横、A5、Letter、300×300、200×842），给「印张」页边版测大小不一的页用。
// node make-mixed-pdf.mjs [desktop root] [out dir]（拷进仓库时加了输出目录参数）
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
const sizes = [[595, 842], [842, 595], [420, 595], [612, 792], [300, 300], [200, 842], [595, 842], [842, 595], [420, 595], [612, 792], [595, 842], [842, 595]]
const objs = []
const add = s => { objs.push(s); return objs.length }
const catalog = add(''), pages = add('')
const kids = []
for (const [w, h] of sizes) {
  const body = `0.2 w 20 20 ${w - 40} ${h - 40} re S 40 ${h - 80} ${Math.min(200, w - 80)} 20 re f`
  const content = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`)
  kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${content} 0 R >>`))
}
objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`
objs[pages - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
let out = '%PDF-1.4\n'; const offsets = []
objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
const xref = out.length
out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
writeFileSync(process.argv[3] ? join(process.argv[3], 'mixed-sizes.pdf') : new URL('../books/mixed-sizes.pdf', import.meta.url), out)
console.log('pages', sizes.length, 'bytes', out.length)

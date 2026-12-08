// 生成测试书：refbook.pdf（多章、大量「定理 x.y」定义与引用、式号），plain600.pdf（samplePdf(600)）。
// node make-books.mjs <desktop root> <out dir> <pages>
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { writeFileSync, mkdirSync } from 'node:fs'
const [root, out, pagesArg] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const total = Number(pagesArg || 600)
const { chromium } = await import(pathToFileURL(join(root, 'node_modules/playwright/index.mjs')).href)
const { samplePdf } = await import(pathToFileURL(join(root, '../tests/fixtures/pdf.mjs')).href)

let seed = 12345
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const pick = list => list[Math.floor(rand() * list.length)]
const kinds = ['定理', '引理', '命题', '推论', '定义']
const filler = ['度量空间里的距离满足正定性、对称性与三角不等式，这些性质在后面反复用到。', '紧集上的连续函数一致连续，并且取得最大值与最小值。',
  '完备性保证柯西列收敛，这是许多存在性论证的出发点。', '我们只在需要时才引入拓扑的语言，尽量保持论证直观。']
const perChapter = 50, sectionsEvery = 5
const defs = [] // { kind, label, chapter }
const eqs = []
let html = `<!doctype html><meta charset="utf-8"><style>@page { size: 640px 840px; margin:0 }
*{box-sizing:border-box}body{margin:0;font:15px/1.55 'Times New Roman','Microsoft YaHei',serif}
article{height:840px;overflow:hidden;position:relative;break-after:page;padding:56px 46px}article:last-child{break-after:auto}
p,h1,h2{margin:0 0 11px}h1{font-size:22px}h2{font-size:18px}.eq{position:relative;text-align:center;padding-right:42px}.eq span{position:absolute;right:0}
.folio{position:absolute;bottom:22px;left:0;right:0;text-align:center;font-size:12px}</style>`
for (let page = 1; page <= total; page++) {
  const chapter = Math.floor((page - 1) / perChapter) + 1, k = (page - 1) % perChapter
  let body = ''
  if (k === 0) body += `<h1>第${chapter}章　度量空间之${chapter}</h1>`
  if (k % sectionsEvery === 0) body += `<h2>${chapter}.${k / sectionsEvery + 1}　小节 ${k / sectionsEvery + 1}</h2>`
  const ref = () => {
    // 多数引用往前指，少数往后指（同章编号范围里随便取一个）
    const r = rand()
    if (r < .2 && eqs.length) { const e = pick(eqs.slice(-30)); return `式 (${e})` }
    if (r < .3) return `(${chapter}.${1 + Math.floor(rand() * 40)})`
    if (defs.length && r < .85) { const d = pick(defs.slice(-60)); return d.label }
    return `${pick(kinds)} ${chapter}.${1 + Math.floor(rand() * 90)}`
  }
  const sentence = () => `由${ref()}与${ref()}可知，${pick(filler)}再结合${ref()}，即得所需估计；这一步也可参看${ref()}。`
  const parts = []
  for (let d = 0; d < 2; d++) {
    const kind = pick(kinds), n = defs.filter(x => x.chapter === chapter).length + 1, label = `${kind} ${chapter}.${n}`
    defs.push({ kind, label, chapter })
    parts.push(`<p><b>${label}</b>　（性质 ${n}）设 X 为度量空间，则 ${pick(filler)}</p>`)
    parts.push(`<p>${sentence()}</p>`)
  }
  const eq = `${chapter}.${eqs.filter(e => e.startsWith(chapter + '.')).length + 1}`
  eqs.push(eq)
  parts.splice(2, 0, `<p class="eq"><i>d(x, z) ≤ d(x, y) + d(y, z) + ε</i><span>(${eq})</span></p>`)
  parts.push(`<p>证明：${sentence()}${sentence()}</p>`)
  if (!k) parts.pop()
  body += parts.join('') + `<p>${pick(filler)}${pick(filler)}</p><div class="folio">${page}</div>`
  html += `<article>${body}</article>`
}
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const maker = await browser.newPage()
  await maker.setContent(html, { timeout: 120000 })
  const started = Date.now()
  const bytes = await maker.pdf({ width: '640px', height: '840px', printBackground: true, outline: true, tagged: true, timeout: 0 })
  writeFileSync(join(out, 'refbook.pdf'), bytes)
  console.log('refbook.pdf', total, 'pages', bytes.length, 'bytes', Date.now() - started, 'ms; defs', defs.length, 'eqs', eqs.length)
} finally { await browser.close() }
const plain = samplePdf(600)
writeFileSync(join(out, 'plain600.pdf'), plain)
console.log('plain600.pdf', plain.length, 'bytes')

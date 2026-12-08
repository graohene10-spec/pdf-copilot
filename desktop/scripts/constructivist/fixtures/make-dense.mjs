// 高密度测试书：每页 ~500 个文字块（行内斜体变量把文字切碎）、~30 处引用。node make-dense.mjs <desktop root> <out dir> <pages>
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
const [root, out, pagesArg] = process.argv.slice(2)
const total = Number(pagesArg || 800)
const { chromium } = await import(pathToFileURL(join(root, 'node_modules/playwright/index.mjs')).href)
let seed = 777
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const pick = list => list[Math.floor(rand() * list.length)]
const kinds = ['定理', '引理', '命题', '推论', '定义', 'Theorem', 'Lemma']
const vars = ['x', 'y', 'z', 'f', 'g', 'u', 'v', 'ε', 'δ', 'n', 'k']
const v = () => `<i>${pick(vars)}</i><sub>${pick(['n', 'k', '0', '1'])}</sub>`
const defs = [], eqs = []
let html = `<!doctype html><meta charset="utf-8"><style>@page { size: 640px 840px; margin:0 }
*{box-sizing:border-box}body{margin:0;font:12px/1.42 'Times New Roman','Microsoft YaHei',serif}
article{height:840px;overflow:hidden;position:relative;break-after:page;padding:44px 40px}article:last-child{break-after:auto}
p,h1,h2{margin:0 0 6px}h1{font-size:20px}h2{font-size:15px}.eq{position:relative;text-align:center;padding-right:42px}.eq span{position:absolute;right:0}
.folio{position:absolute;bottom:16px;left:0;right:0;text-align:center;font-size:10px}</style>`
for (let page = 1; page <= total; page++) {
  const chapter = Math.floor((page - 1) / 40) + 1, k = (page - 1) % 40
  let body = ''
  if (k === 0) body += `<h1>第${chapter}章　函数空间 ${chapter}</h1>`
  if (k % 4 === 0) body += `<h2>${chapter}.${k / 4 + 1}　小节</h2>`
  const ref = () => {
    const r = rand()
    if (r < .2 && eqs.length) return `式 (${pick(eqs.slice(-40))})`
    if (r < .3) return `(${chapter}.${1 + Math.floor(rand() * 60)})`
    if (defs.length && r < .9) return pick(defs.slice(-80))
    return `${pick(kinds)} ${chapter}.${1 + Math.floor(rand() * 120)}`
  }
  const sentence = () => `设 ${v()}, ${v()} ∈ <i>X</i>，由${ref()}与${ref()}可知 ‖${v()} − ${v()}‖ ≤ <i>C</i>‖${v()}‖，再由${ref()}得 ${v()} → ${v()}。`
  const parts = []
  for (let d = 0; d < 3; d++) {
    const kind = pick(kinds.slice(0, 5)), n = defs.filter(x => x.startsWith(kind) || true).filter(x => x.includes(` ${chapter}.`)).length + 1, label = `${kind} ${chapter}.${n}`
    defs.push(label)
    parts.push(`<p><b>${label}</b>　设 ${v()} ∈ <i>X</i> 且 ${v()} ≤ ${v()}，则 ${sentence()}</p>`)
    parts.push(`<p>${sentence()}${sentence()}</p>`)
    const eq = `${chapter}.${eqs.filter(e => e.startsWith(chapter + '.')).length + 1}`
    eqs.push(eq)
    parts.push(`<p class="eq"><i>d</i>(<i>x</i>, <i>z</i>) ≤ <i>d</i>(<i>x</i>, <i>y</i>) + <i>d</i>(<i>y</i>, <i>z</i>)<span>(${eq})</span></p>`)
  }
  parts.push(`<p>证明：${sentence()}${sentence()}${sentence()}</p>`)
  body += parts.join('') + `<div class="folio">${page}</div>`
  html += `<article>${body}</article>`
}
const browser = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const maker = await browser.newPage()
  await maker.setContent(html, { timeout: 120000 })
  const bytes = await maker.pdf({ width: '640px', height: '840px', printBackground: true, outline: true, tagged: false, timeout: 0 })
  writeFileSync(join(out, 'dense800.pdf'), bytes)
  console.log('dense800.pdf', total, bytes.length)
} finally { await browser.close() }

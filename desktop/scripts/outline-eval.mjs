import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createOutlineDetector } from '../src/reader/outline-detect.ts'
import { createReferenceIndex, layout } from '../src/reader/references.ts'

async function* pdfs(path) {
  if ((await stat(path)).isDirectory()) {
    for (const child of (await readdir(path)).sort()) yield* pdfs(join(path, child))
  } else if (/\.pdf$/i.test(path)) yield resolve(path)
}
async function bookmarks(pdf, nodes, depth = 0) {
  const rows = []
  for (const node of nodes) {
    const dest = typeof node.dest === 'string' ? await pdf.getDestination(node.dest) : node.dest
    const ref = dest?.[0]
    const page = ref == null ? null : 1 + (typeof ref === 'number' ? ref : await pdf.getPageIndex(ref))
    rows.push({ title: node.title, page, depth }, ...await bookmarks(pdf, node.items, depth + 1))
  }
  return rows
}
const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '')
const numbering = /^(?:(?:第\s*([\d零〇一二三四五六七八九十百]+)\s*[章节])|(?:chapter\s+|part\s+|section\s+|appendix\s+|§\s*)?((?:\d+|[A-Z])(?:\.\d+)*|[IVXLCDM]+)[.:]?(?=\s|[\u3400-\u9fff]))\s*/i
function similar(a, b) {
  const x = numbering.exec(a), y = numbering.exec(b)
  if (x && normalize(a.slice(x[0].length)) === normalize(b) || y && normalize(b.slice(y[0].length)) === normalize(a)) return true
  if (x && y && (x[1] || x[2]).toLowerCase() !== (y[1] || y[2]).toLowerCase()) return false
  if (normalize(a) === normalize(b)) return true
  const left = normalize(a.slice(x?.[0].length ?? 0)), right = normalize(b.slice(y?.[0].length ?? 0))
  // 书签常省掉排印的章号；短标题逐字比，长标题容许一个 OCR 错字。
  if (!left || !right) return false
  if (left === right) return true
  if (Math.min(left.length, right.length) < 12 || Math.abs(left.length - right.length) > 1) return false
  let i = 0
  while (i < left.length && left[i] === right[i]) i++
  return left.slice(i + +(left.length >= right.length)) === right.slice(i + +(right.length >= left.length))
}
const rate = (n, d) => d ? (100 * n / d).toFixed(1) + '%' : '—'
function score(found, gold) {
  const missing = [...gold]
  // 先配完全相同的标题，避免近似项抢走同页另一条书签。
  let rest = [...found]
  for (const equal of [(a, b) => a === b, similar]) {
    rest = rest.filter(row => {
      const i = missing.findIndex(g => g.page === row.page && g.depth === row.depth && equal(g.title, row.title))
      if (i < 0) return true
      missing.splice(i, 1)
      return false
    })
  }
  const extra = rest
  const counts = []
  for (const depth of [...new Set([0, 1, 2, ...gold.map(g => g.depth)])].sort((a, b) => a - b)) {
    const f = found.filter(n => n.depth === depth).length, g = gold.filter(n => n.depth === depth).length
    const t = f - extra.filter(n => n.depth === depth).length
    counts.push({ depth, f, g, t })
    console.log('层', depth, '查准', rate(t, f), '查全', rate(t, g), '命中/检出/书签', t, f, g)
  }
  const show = n => 'L' + n.depth + ' p' + (n.page ?? '?') + ' ' + n.title
  for (const [label, rows] of [['错认', extra], ['漏认', missing]]) console.log(label, rows.slice(0, 6).map(show).join(' | '))
  return counts
}

const here = name => fileURLToPath(new URL('../node_modules/pdfjs-dist/' + name + '/', import.meta.url)).split(sep).join('/')
async function evaluate(path, bench) {
  const task = getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0,
    cMapUrl: here('cmaps'), cMapPacked: true, standardFontDataUrl: here('standard_fonts'), useSystemFonts: true })
  try {
    const pdf = await task.promise, detector = createOutlineDetector(), tops = []
    const refs = createReferenceIndex(), shared = createOutlineDetector(), separate = createOutlineDetector()
    let baseline = 0, sharedMs = 0, separateMs = 0
    for (let n = 1; n <= pdf.numPages; n++) {
      const start = performance.now(), p = await pdf.getPage(n), content = await p.getTextContent()
      const page = { page: n, ...content, view: p.view }
      tops[n] = p.view[3]
      const arranged = layout(page)
      if (bench && n <= 800) {
        refs.addPage(page, arranged)
        const t = performance.now()
        baseline += t - start
        shared.addPage(page, arranged)
        const u = performance.now()
        separate.addPage(page)
        sharedMs += u - t
        separateMs += performance.now() - u
      }
      detector.addPage(page, arranged)
      p.cleanup()
    }
    if (bench) {
      let t = performance.now()
      refs.finish()
      baseline += performance.now() - t
      t = performance.now()
      shared.finish()
      sharedMs += performance.now() - t
      t = performance.now()
      separate.finish()
      separateMs += performance.now() - t
      console.log('计时页数', Math.min(pdf.numPages, 800), '原扫描 ms', baseline.toFixed(1), '重复排版 ms', separateMs.toFixed(1),
        rate(separateMs, baseline), '共用排版 ms', sharedMs.toFixed(1), rate(sharedMs, baseline))
    }
    const found = detector.finish(), outline = await pdf.getOutline()
    console.log(relative('.', path), 'PDF页数', pdf.numPages, '共检出', found.length, '落在页顶', found.filter(h => h.y === tops[h.page]).length)
    if (!outline?.length) {
      console.log('没有内置书签，前 40 条')
      for (const row of found.slice(0, 40)) console.log('  '.repeat(row.depth), row.page, row.title)
      return
    }
    const levels = score(found, await bookmarks(pdf, outline))
    const sum = k => levels.filter(c => c.depth < 2).reduce((s, c) => s + c[k], 0)
    console.log('章节合计', sum('t'), sum('f'), sum('g'), rate(sum('t'), sum('f')), rate(sum('t'), sum('g')))
    return [sum('t'), sum('f'), sum('g')]
  } finally { await task.destroy() }
}
const paths = process.argv.slice(2).filter(p => p !== '--bench')
if (!paths.length) { console.error('用法: node desktop/scripts/outline-eval.mjs [--bench] <PDF 文件或文件夹>...'); process.exitCode = 1 }
const visited = new Set(), totals = [0, 0, 0]
for (const input of paths) for await (const path of pdfs(input)) {
  if (visited.has(path)) continue
  visited.add(path)
  try {
    const counts = await evaluate(path, process.argv.includes('--bench'))
    counts?.forEach((n, i) => { totals[i] += n })
  } catch (e) { console.error(relative('.', path), e.message); process.exitCode = 1 }
}
if (totals[2]) console.log('全部有书签的书（章、节）', ...totals, rate(totals[0], totals[1]), rate(totals[0], totals[2]))

import { readFile } from 'node:fs/promises'
import { sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { buildReferenceIndex } from '../src/reader/ref-links.ts'
import { buildRuleGraph } from '../src/graph/rules.ts'

const path = process.argv[2]
if (!path) {
  console.error('node scripts/graph-trial.mjs <pdf 路径>')
  process.exit(1)
}

const asset = name => fileURLToPath(new URL(`../node_modules/pdfjs-dist/${name}/`, import.meta.url)).split(sep).join('/')
const task = getDocument({
  data: new Uint8Array(await readFile(path)), verbosity: 0,
  cMapUrl: asset('cmaps'), cMapPacked: true, standardFontDataUrl: asset('standard_fonts'), useSystemFonts: true,
})
try {
  const pdf = await task.promise
  const book = await buildReferenceIndex(pdf, undefined, () => false, () => {})
  const { chapters, nodes, edges } = buildRuleGraph(book, pdf.numPages)
  const byId = new Map(nodes.map(node => [node.id, node]))
  const counts = chapters.map(() => ({ nodes: 0, edges: 0, forward: 0 }))
  for (const node of nodes) counts[node.chapter].nodes++
  // 跨章边归入使用它的章。向前引用计入边数，另列其中的条数。
  for (const edge of edges) {
    const row = counts[byId.get(edge.to).chapter]
    row.edges++
    if (edge.forward) row.forward++
  }
  console.log('章\t节点数\t边数\t向前引用数')
  for (const { index, title } of chapters) {
    const row = counts[index]
    console.log([title, row.nodes, row.edges, row.forward].join('\t'))
  }
  console.log(['合计', nodes.length, edges.length, edges.filter(edge => edge.forward).length].join('\t'))

  const lines = new Map()
  for (const line of book.lines) for (const ref of line.references) lines.set(ref.at, line.text)
  const describe = id => {
    const node = byId.get(id)
    return `${node.label} (p.${node.anchor.page})`
  }
  const sample = Math.min(30, edges.length)
  for (let i = 0; i < sample; i++) {
    const [edge] = edges.splice(Math.floor(Math.random() * edges.length), 1)
    const { at, quote } = edge.evidence[0]
    console.log(`${i + 1}. ${describe(edge.from)} → ${describe(edge.to)}${edge.forward ? '（向前引用）' : ''}  p.${at.page}「${quote}」  ${lines.get(at)}`)
  }
} finally {
  await task.destroy()
}

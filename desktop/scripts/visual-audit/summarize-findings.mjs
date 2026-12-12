// 把 capture.mjs 量到的毛病按「界面 / 哪一类 / 在哪个元素上」合并：同一个元素在几张图里都有，只列一次、记下出现在哪几张图里。
//   node scripts/visual-audit/summarize-findings.mjs <outDir> [clipped,contrast,radius,light]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [outArg, kindsArg] = process.argv.slice(2)
const OUT = resolve(outArg)
// capture.mjs 每个 section 写一份 findings-<section>.json（老的 findings.json 也认）
const findings = Object.assign({}, ...readdirSync(OUT).filter(name => /^findings(-[a-z]+)?\.json$/.test(name)).map(name => JSON.parse(readFileSync(join(OUT, name), 'utf8'))))
const kinds = (kindsArg || 'clipped,contrast,radius,light').split(',')
const lines = []
for (const [state, files] of Object.entries(findings)) {
  const merged = new Map()
  for (const [file, found] of Object.entries(files)) {
    if (found.overflowX) (merged.get('overflowX') || merged.set('overflowX', { kind: 'overflowX', at: '整页横向溢出', files: [] }).get('overflowX')).files.push(file)
    for (const kind of kinds) for (const item of found[kind] || []) {
      const key = `${kind}|${item.at}|${item.text || ''}`
      const entry = merged.get(key) || merged.set(key, { kind, at: item.at, text: item.text, sample: item, files: [] }).get(key)
      entry.files.push(file)
    }
  }
  for (const entry of merged.values()) lines.push({ state, ...entry, count: entry.files.length })
}
lines.sort((a, b) => a.kind.localeCompare(b.kind) || b.count - a.count)
writeFileSync(join(OUT, 'summary.json'), JSON.stringify(lines, null, 1))
for (const line of lines) console.log(`${line.kind.padEnd(9)} ${String(line.count).padStart(2)}  ${line.state}  ${line.at}  「${line.text || ''}」 ${JSON.stringify({ ...line.sample, at: undefined, text: undefined })} ${line.files.slice(0, 3).join(' ')}`)

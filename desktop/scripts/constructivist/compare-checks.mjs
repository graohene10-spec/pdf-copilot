// 现有检查前后对照：两次 run-checks.mjs 的结果（改动前的基线、改动后），逐个比通过与否、失败在哪一行、报的什么错。
//   node scripts/constructivist/compare-checks.mjs <基线目录> <改动后目录> [report.json]
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [a, b, out] = process.argv.slice(2).map(p => p && resolve(p))
const ansi = s => s.replace(/\x1b\[[0-9;]*m/g, '')
function signature(dir, name) {
  const file = join(dir, `${name}.log`)
  if (!existsSync(file)) return null
  const text = ansi(readFileSync(file, 'utf8'))
  const at = text.match(new RegExp(`scripts[\\\\/]${name}\\.mjs:(\\d+)`))?.[1] || null
  const error = (text.match(/^(\w*Error[^\n]*|AssertionError[^\n]*|locator\.[^\n]*|page\.[^\n]*Timeout[^\n]*)$/m)?.[1] || '').replace(/\d+ms/g, 'Nms').slice(0, 200)
  const waiting = (text.match(/waiting for ([^\n]*)/)?.[1] || '').slice(0, 160)
  return { at, error, waiting }
}
const before = JSON.parse(readFileSync(join(a, 'report.json'), 'utf8')), after = JSON.parse(readFileSync(join(b, 'report.json'), 'utf8'))
const rows = before.map(x => {
  const y = after.find(r => r.name === x.name)
  const sa = signature(a, x.name), sb = signature(b, x.name)
  const same = !!y && (x.code === 0) === (y.code === 0) && (x.code === 0 || (sa?.at === sb?.at && sa?.error === sb?.error && sa?.waiting === sb?.waiting))
  return { name: x.name, before: x.code === 0 ? 'pass' : `fail @${sa?.at}`, after: !y ? 'missing' : y.code === 0 ? 'pass' : `fail @${sb?.at}`, same, blocked: [x.blocked, y?.blocked], ...(same ? {} : { beforeError: sa, afterError: sb }) }
})
for (const r of rows) console.log(`${r.same ? 'SAME' : 'DIFF'}  ${r.name}  ${r.before} → ${r.after}  blocked ${r.blocked.join('/')}`)
const summary = { checks: rows.length, passBefore: rows.filter(r => r.before === 'pass').length, passAfter: rows.filter(r => r.after === 'pass').length, same: rows.filter(r => r.same).length, different: rows.filter(r => !r.same).map(r => r.name) }
console.log(JSON.stringify(summary))
if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 1))

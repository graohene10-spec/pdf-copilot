// 构建产物的大小（原始 / gzip），给「安装包增量」用。node scripts/constructivist/measure-build.mjs <outDir> <report.json>
// 直接调 Vite 的 build()（同 vite.config.ts），不跑 npm run build：prepare-assets 会往工作树里写东西。
// 产物里顺带确认：CSS 嵌套保留（构成主义的规则以 & 开头）。
import { build } from 'vite'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const [outArg, reportArg] = process.argv.slice(2)
if (!outArg || !reportArg) throw new Error('用法：measure-build.mjs <outDir> <report.json>')
const root = resolve(import.meta.dirname, '../..'), outDir = resolve(outArg)
await build({ root, logLevel: 'warn', build: { outDir, emptyOutDir: true, reportCompressedSize: false, chunkSizeWarningLimit: 100000 }, cacheDir: join(outDir, '..', '.vite-measure-cache') })
const files = []
const walk = dir => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else files.push(path) } }
walk(outDir)
const rows = files.map(path => { const data = readFileSync(path); return { file: relative(outDir, path).replace(/\\/g, '/'), raw: data.length, gzip: gzipSync(data, { level: 9 }).length } })
const total = rows.reduce((a, r) => ({ raw: a.raw + r.raw, gzip: a.gzip + r.gzip }), { raw: 0, gzip: 0 })
const css = rows.filter(r => r.file.endsWith('.css')).map(r => readFileSync(join(outDir, r.file), 'utf8')).join('\n')
const nesting = { constructivist: (css.match(/\[data-cx=constructivist\]|\[data-cx='constructivist'\]|\[data-cx="constructivist"\]/g) || []).length, ampersand: (css.match(/[{;]&[ .:[]/g) || []).length }
writeFileSync(resolve(reportArg), JSON.stringify({ total, files: rows.length, nesting, rows }, null, 1))
console.log(`files ${rows.length}, raw ${total.raw} B, gzip ${total.gzip} B; nesting ${JSON.stringify(nesting)}`)

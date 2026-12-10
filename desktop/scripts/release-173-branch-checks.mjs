// 把各条分支自带的检查脚本在合并后的树上各跑一遍（一条一条来，不并行，免得计时类的检查互相拖慢）。
// 端口一律换到 1700–1719：脚本本身给了参数 / 环境变量的就用参数；把端口写死或限定了范围的，加载时用
// release-173/patch-hook.mjs 换掉那一小段原文（脚本文件不动），换不到就报错。constructivist/lib.mjs 的 startVite
// 没给 configLoader，Vite 默认会往 node_modules/.vite-temp 写临时配置：同样在加载时补上 configLoader: 'native'。
//
// 用法（在 desktop 目录下）：node scripts/release-173-branch-checks.mjs out=<输出目录> [only=present,assistant,toc,md,peek-1280,peek-2576,library]
// 每个脚本的输出放 <输出目录>/<名字>/，控制台日志放 <输出目录>/<名字>.log，汇总写 <输出目录>/branch-checks.json。
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, createWriteStream } from 'node:fs'
import { join, resolve } from 'node:path'
import { ROOT } from './constructivist/lib.mjs'

const args = Object.fromEntries(process.argv.slice(2).map(item => { const at = item.indexOf('='); return at < 0 ? [item, '1'] : [item.slice(0, at), item.slice(at + 1)] }))
if (!args.out) { console.error('用法：node scripts/release-173-branch-checks.mjs out=<输出目录> [only=present,assistant,toc,md,peek-1280,peek-2576,library]'); process.exit(2) }
const out = resolve(args.out); mkdirSync(out, { recursive: true })
const only = args.only ? args.only.split(',') : null
const NATIVE = { file: '/scripts/constructivist/lib.mjs', from: 'createServer({ root: ROOT, cacheDir:', to: "createServer({ root: ROOT, configLoader: 'native', cacheDir:", skipIf: 'configLoader' }

const RUNS = [
  { name: 'present', script: 'present-rail-ui-check.mjs', args: dir => [dir], env: { PRESENT_PORT: '1701' }, patches: [NATIVE],
    summary: dir => { const r = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')); return { passed: r.passed, failed: r.failed, results: r.results.map(item => ({ name: item.name, ok: item.ok })), errors: r.errors?.length || 0 } } },
  { name: 'assistant', script: 'assistant-keys-ui-check.mjs', args: dir => [dir], patches: [{ file: '/scripts/assistant-keys-ui-check.mjs', from: 'const VITE_PORT = 1620, MODEL_PORT = 1621', to: 'const VITE_PORT = 1702, MODEL_PORT = 1703' }],
    summary: dir => { const r = JSON.parse(readFileSync(join(dir, 'assistant-keys-ui-check.json'), 'utf8')); return { passed: r.results.filter(item => item.ok).length, failed: r.results.filter(item => !item.ok).length, results: r.results.map(item => ({ name: item.label, ok: item.ok })), notes: r.notes, errors: r.errors?.length || 0 } } },
  { name: 'toc', script: 'pdf-toc-ui-check.mjs', args: dir => ['port=1704', `out=${dir}`], patches: [{ file: '/scripts/pdf-toc-ui-check.mjs', from: 'port >= 1580 && port <= 1599', to: 'port >= 1700 && port <= 1719' }],
    summary: dir => { const r = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')); return { passed: r.passed, failed: r.failed, results: r.results.map(item => ({ name: item.name, ok: item.ok })), errors: r.errors?.length || 0 } } },
  { name: 'md', script: 'md-links-ui-check.mjs', args: dir => ['port=1705', `shots=${dir}`, `cache=${join(ROOT, 'artifacts', 'release-173', 'vite-1705')}`], patches: [{ file: '/scripts/md-links-ui-check.mjs', from: 'port >= 1560 && port <= 1579', to: 'port >= 1700 && port <= 1719' }],
    summary: dir => { const r = JSON.parse(readFileSync(join(dir, 'md-links-ui-check.json'), 'utf8')); return { passed: r.checks.length, failed: r.passed ? 0 : 1, allPassed: r.passed, error: r.error, results: r.checks.map(name => ({ name: String(name).split('：')[0], ok: true })), errors: r.errors?.length || 0 } } },
  ...[['peek-1280', '1280x800', 1707], ['peek-2576', '2576x1378', 1708]].map(([name, size, port]) => ({ name, script: 'peek-follow-ui-check.mjs',
    args: dir => [`port=${port}`, `shots=${dir}`, `cache=${join(ROOT, 'artifacts', 'release-173', `vite-${port}`)}`, `size=${size}`],
    patches: [{ file: '/scripts/peek-follow-ui-check.mjs', from: 'port >= 1680 && port <= 1699', to: 'port >= 1700 && port <= 1719' }],
    summary: dir => { const r = JSON.parse(readFileSync(join(dir, 'peek-follow-ui-check.json'), 'utf8')); return { passed: r.checks.length, failed: r.passed ? 0 : 1, allPassed: r.passed, error: r.error, results: r.checks.map(name => ({ name: String(name).split('：')[0], ok: true })), errors: r.errors?.length || 0 } } })),
  { name: 'library', script: 'library-states-check.mjs', args: dir => [dir, '1706'], patches: [NATIVE],
    summary: dir => { const r = JSON.parse(readFileSync(join(dir, 'measure.json'), 'utf8')); return { measureOnly: true, styles: Object.keys(r.styles), errors: r.errors || [] } } },
]

const summary = {}
for (const run of RUNS) {
  if (only && !only.includes(run.name)) continue
  const dir = join(out, run.name); mkdirSync(dir, { recursive: true })
  const log = createWriteStream(join(out, `${run.name}.log`))
  const started = Date.now()
  console.log(`== ${run.name}: ${run.script}`)
  const code = await new Promise(done => {
    const child = spawn(process.execPath, ['--import', './scripts/release-173/patch-hook.mjs', join('scripts', run.script), ...run.args(dir)], { cwd: ROOT, env: { ...process.env, ...run.env, REL173_PATCHES: JSON.stringify(run.patches) }, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false })
    child.on('close', done)
  })
  log.end()
  let result
  try { result = run.summary(dir) } catch (error) { result = { unreadable: String(error.message) } }
  summary[run.name] = { script: run.script, exitCode: code, minutes: +((Date.now() - started) / 60000).toFixed(1), ...result }
  console.log(`   退出码 ${code}，${result.passed ?? '-'} 过 / ${result.failed ?? '-'} 败，用时 ${summary[run.name].minutes} 分钟`)
  writeFileSync(join(out, 'branch-checks.json'), JSON.stringify(summary, null, 1))
}

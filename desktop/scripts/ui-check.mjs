// 界面检查的统一入口：一个接一个跑 scripts/ui-check/registry.mjs 里的检查（不并行，免得计时类的检查互相拖慢），
// 统一分配端口和输出目录，最后出一张汇总表和一份汇总 JSON。
//   node scripts/ui-check.mjs [名字…] [--quick] [out=目录] [ports=1700-1719] [compare=上次的 ui-check.json] [--resume] [--list]
//   npm run ui-check -- [同上]
//   名字      不写就全跑（只拍图 / 只量的、在浏览器预览里测不了的除外，见 --list）；可以用清单里的名字，也可以用文件名
//   --quick   跳过耗时长的那一组
//   out       输出目录，默认 artifacts/ui-check。每个检查的截图、报告放 <out>/<名字>/，控制台输出放 <out>/<名字>.log，
//             汇总写 <out>/ui-check.json（每跑完一个就更新一次，断了可以 --resume 接着跑）
//   ports     这一轮能用的端口段，默认 1700-1719。每个检查用前三个：Vite、假模型、第二个假服务
//   compare   和上次的汇总比，列出结果变了的
//   --resume  <out>/ui-check.json 里已经有结果的跳过
// 每个检查都套上 ui-check/offline-guard.mjs：浏览器里非本机请求一律 abort，也不许连已有的浏览器 / 应用。
// 环境变量（给各脚本）：UI_CHECK_PORT、UI_CHECK_MODEL_PORT、UI_CHECK_MODEL_PORT2、UI_CHECK_OUT。
// 退出码约定：0 全过；2 只有已知的应用问题（脚本每条打一行 [known-issue] …，照常跑完）；其他是不过 / 跑不起来。入口自己也照这个约定退出。
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CHECKS, MANUAL } from './ui-check/registry.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const argv = process.argv.slice(2)
const flags = new Set(argv.filter(item => item.startsWith('--')))
const opts = Object.fromEntries(argv.filter(item => !item.startsWith('--') && item.includes('=')).map(item => [item.slice(0, item.indexOf('=')), item.slice(item.indexOf('=') + 1)]))
const names = argv.filter(item => !item.startsWith('--') && !item.includes('='))

if (flags.has('--list')) {
  console.log('会跑的（[慢] 的 --quick 时跳过）：')
  for (const item of CHECKS.filter(item => !item.optional)) console.log(`  ${item.slow ? '[慢] ' : '     '}${item.name.padEnd(18)} ${item.file.padEnd(34)} ${item.what}`)
  console.log('\n只拍图 / 只量、默认不跑（点名才跑）的：')
  for (const item of CHECKS.filter(item => item.optional)) console.log(`       ${item.name.padEnd(18)} ${item.file.padEnd(34)} ${item.optional}：${item.what}`)
  console.log('\n在浏览器预览里测不了、入口不跑的：')
  for (const item of MANUAL) console.log(`       ${item.name.padEnd(18)} ${item.file.padEnd(34)} ${item.manual}`)
  process.exit(0)
}

const find = name => CHECKS.find(item => item.name === name || item.file === name || item.file === `${name}.mjs`)
const manualOf = name => MANUAL.find(item => item.name === name || item.file === name || item.file === `${name}.mjs`)
for (const name of names) if (!find(name)) { console.error(manualOf(name) ? `${name}：在浏览器预览里测不了（${manualOf(name).manual}），入口不跑，请照脚本开头的说明手动跑。` : `不认识的检查：${name}（node scripts/ui-check.mjs --list 看清单）`); process.exit(2) }
const picked = names.length ? names.map(find) : CHECKS.filter(item => !item.optional && !(flags.has('--quick') && item.slow))

const [low, high] = (opts.ports || '1700-1719').split('-').map(Number)
if (!(low > 0 && high >= low + 2)) { console.error('ports 要写成 起-止，至少 3 个端口，例如 1700-1719'); process.exit(2) }
const ports = { port: low, model: low + 1, model2: low + 2 }
const out = resolve(ROOT, opts.out || 'artifacts/ui-check'); mkdirSync(out, { recursive: true })
const summaryFile = join(out, 'ui-check.json')
const summary = flags.has('--resume') && existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, 'utf8')) : { started: new Date().toISOString(), ports: `${low}-${high}`, results: {} }

// ---- 读各检查的结果：统一成 { passed, failed, total, note } -------------------------------------------
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const READERS = {
  // 老检查：一处不过就停，边过边记在 progress.jsonl；全过时总数就是过的项数
  progress(dir, code) {
    const file = join(dir, 'progress.jsonl')
    const done = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0
    return code === 0 || code === 2 ? { passed: done, failed: 0, total: done } : { passed: done, failed: 1, total: null, note: `过了 ${done} 项，第 ${done + 1} 项不过就停了` }
  },
  report: dir => { const r = json(join(dir, 'report.json')); return { passed: r.passed, failed: r.failed, total: r.passed + r.failed, note: r.errors?.length ? `页面报错 ${r.errors.length} 条` : '' } },
  'assistant-keys': dir => { const r = json(join(dir, 'assistant-keys-ui-check.json')); const failed = r.results.filter(item => !item.ok).length; return { passed: r.results.length - failed, failed, total: r.results.length } },
  'passed-failed': (dir, code, arg) => { const r = json(join(dir, arg)); return { passed: r.passed, failed: r.failed, total: r.passed + r.failed } },
  'checks-json': (dir, code, arg) => { const r = json(join(dir, arg)); return r.passed ? { passed: r.checks.length, failed: 0, total: r.checks.length } : { passed: r.checks.length, failed: 1, total: null, note: String(r.error || '').slice(0, 200) } },
  'cross-check': dir => {
    const r = json(join(dir, 'cross-check.json')); const all = Object.values(r.scenarios).flatMap(item => item.checks || [])
    const failed = all.filter(item => !item.ok)
    return { passed: all.length - failed.length, failed: failed.length, total: all.length, note: failed.map(item => item.label).join('；').slice(0, 300) }
  },
  'tour-audit': dir => {
    const file = readFileSync(join(dir, 'tour-audit-glass-run.txt'), 'utf8').split('\n')
    const parts = file.filter(line => /^\S+\/\S+ L\d/.test(line)), bad = parts.filter(line => !line.trim().endsWith('✓'))
    return { passed: parts.length - bad.length, failed: bad.length, total: parts.length, note: file.at(-1) }
  },
  measure: dir => { const r = json(join(dir, 'measure.json')); return { passed: null, failed: r.errors.length ? 1 : 0, total: null, note: `量了 ${Object.keys(r.styles).length} 种风格，报错 ${r.errors.length} 条` } },
  shots: dir => { const r = json(join(dir, 'shots.json')); return { passed: null, failed: (r.problems?.length || 0) + (r.errors?.length || 0) ? 1 : 0, total: null, note: `截图 ${r.taken.length} 张，问题 ${r.problems?.length || 0} 处，页面报错 ${r.errors?.length || 0} 条` } },
}
function readResult(item, dir, code) {
  const [kind, arg] = (item.result || 'progress').split(':')
  try { return READERS[kind](dir, code, arg) } catch (error) { return { passed: null, failed: null, total: null, note: `读不到结果：${String(error.message).slice(0, 160)}` } }
}

// ---- 端口要先空着 --------------------------------------------------------------------------------------
const free = port => new Promise(done => { const probe = createServer(); probe.once('error', () => done(false)); probe.listen(port, '127.0.0.1', () => probe.close(() => done(true))) })
for (const port of Object.values(ports)) if (!(await free(port))) { console.error(`端口 ${port} 被占着。换一段：ports=起-止`); process.exit(2) }

// ---- 一个接一个跑 ------------------------------------------------------------------------------------
const guard = pathToFileURL(join(ROOT, 'scripts', 'ui-check', 'offline-guard.mjs')).href
const killTree = pid => { try { if (process.platform === 'win32') execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' }); else process.kill(pid, 'SIGKILL') } catch {} }
for (const item of picked) {
  if (summary.results[item.name] && flags.has('--resume')) { console.log(`== ${item.name}：上次跑过了，跳过`); continue }
  const dir = join(out, item.name); mkdirSync(dir, { recursive: true })
  const ctx = { out: dir, ...ports }
  const env = { ...process.env, UI_CHECK_PORT: String(ports.port), UI_CHECK_MODEL_PORT: String(ports.model), UI_CHECK_MODEL_PORT2: String(ports.model2), UI_CHECK_OUT: dir, CX_GUARD_LOG: join(out, `${item.name}.guard.log`), ...(item.env?.(ctx) || {}) }
  const log = createWriteStream(join(out, `${item.name}.log`)), started = Date.now()
  console.log(`== ${item.name}：${item.what}`)
  let blocked = null, known = 0
  const code = await new Promise(done => {
    const child = spawn(process.execPath, ['--import', guard, join('scripts', item.file), ...(item.args?.(ctx) || [])], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const keep = data => { const text = String(data); log.write(text); const hit = /\[offline-guard\] blocked (\d+)/.exec(text); if (hit) blocked = Number(hit[1]); known += (text.match(/^\[known-issue\]/gm) || []).length }
    child.stdout.on('data', keep); child.stderr.on('data', keep)
    const timer = setTimeout(() => { log.write(`\n[ui-check] 超过 ${item.minutes || 20} 分钟，停掉\n`); killTree(child.pid) }, (item.minutes || 20) * 60000)
    child.on('close', code => { clearTimeout(timer); done(code) })
  })
  await new Promise(done => log.end(done))
  const result = readResult(item, dir, code)
  summary.results[item.name] = { file: item.file, kind: item.kind || 'check', slow: !!item.slow, exitCode: code, minutes: +((Date.now() - started) / 60000).toFixed(1), blocked, ...result, known }
  summary.finished = new Date().toISOString()
  writeFileSync(summaryFile, JSON.stringify(summary, null, 1))
  const r = summary.results[item.name]
  console.log(`   ${code === 0 ? '过' : code === 2 ? '过（有已知应用问题）' : '不过'}：${r.total != null ? `${r.passed}/${r.total}` : r.passed != null ? `${r.passed} 项后停` : '-'}，退出码 ${code}，${r.minutes} 分钟${r.known ? `，已知应用问题 ${r.known} 条` : ''}${r.note ? `（${r.note}）` : ''}`)
}

// ---- 汇总表 ------------------------------------------------------------------------------------------
const rows = Object.entries(summary.results)
const cell = r => r.kind === 'measure' ? '只量测' : r.kind === 'shots' ? '只截图' : r.total != null ? `${r.passed}/${r.total}` : r.passed != null ? `${r.passed} 项后停` : '-'
const table = ['| 检查 | 通过 / 总数 | 用时（分钟） | 退出码 | 备注 |', '|---|---|---|---|---|',
  ...rows.map(([name, r]) => `| ${name} | ${cell(r)} | ${r.minutes} | ${r.exitCode} | ${[r.known ? `已知应用问题 ${r.known} 条` : '', r.note, r.blocked ? `拦下外部请求 ${r.blocked} 个` : ''].filter(Boolean).join('；').replace(/\|/g, '/')} |`)]
const minutes = rows.reduce((sum, [, r]) => sum + r.minutes, 0)
table.push('', `共 ${rows.length} 个：全过 ${rows.filter(([, r]) => r.exitCode === 0).length} 个，只有已知应用问题 ${rows.filter(([, r]) => r.exitCode === 2).length} 个，不过 ${rows.filter(([, r]) => r.exitCode !== 0 && r.exitCode !== 2).length} 个；合计 ${minutes.toFixed(1)} 分钟。`)
if (!names.length) table.push(`没跑的：只拍图 / 只量的 ${CHECKS.filter(item => item.optional).map(item => item.name).join('、')}；在浏览器预览里测不了的 ${MANUAL.map(item => item.name).join('、')}${flags.has('--quick') ? `；--quick 跳过的：${CHECKS.filter(item => item.slow && !item.optional).map(item => item.name).join('、')}` : ''}。`)
if (opts.compare) {
  const before = json(resolve(opts.compare)).results, changed = []
  for (const [name, r] of rows) { const b = before[name]; if (!b) changed.push(`${name}：上次没有`); else if (b.exitCode !== r.exitCode || b.passed !== r.passed || b.total !== r.total) changed.push(`${name}：${cell(b)}（退出码 ${b.exitCode}）→ ${cell(r)}（退出码 ${r.exitCode}）`) }
  table.push('', changed.length ? `和上次比，变了的：\n- ${changed.join('\n- ')}` : '和上次比：没有变化。')
}
writeFileSync(join(out, 'ui-check.md'), table.join('\n') + '\n')
console.log('\n' + table.join('\n'))
console.log(`\n汇总：${summaryFile}`)
process.exitCode = rows.every(([, r]) => r.exitCode === 0) ? 0 : rows.every(([, r]) => r.exitCode === 0 || r.exitCode === 2) ? 2 : 1

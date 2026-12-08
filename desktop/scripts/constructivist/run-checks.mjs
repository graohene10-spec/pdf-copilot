// 一个接一个跑现有的浏览器预览检查（端口有重复，不能并行），每个都套上 offline-guard（非本机请求一律 abort）。
// node scripts/constructivist/run-checks.mjs <desktop 根目录> <report.json> [检查名…]
// 不跑：native-*、package / release / prepare 这些会启动或打包真应用的；learning-trial（要真模型）；几个只出预览图的脚本。
// 带 --native 才连真应用的检查（fullscreen-search、reader-render、tabs）在这里只跑浏览器模式。
import { spawn } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

export const CHECKS = ['ai-attachment-ui-check', 'ai-controls-ui-check', 'ai-conversation-ui-check', 'ai-pane-actions-check', 'ai-r7-ui-check', 'ai-ui-check',
  'capture-quick-ui-check', 'drop-wheel-ui-check', 'fullscreen-search-ui-check', 'glass-background-ui-check', 'glass-contrast-ui-check', 'glass-shape-ui-check',
  'liquid-glass-ui-check', 'markdown-search-ui-check', 'outline-check', 'pdf-hscroll-dark-ui-check', 'pdf-ink-ui-check', 'pdf-search-ui-check',
  'r8-ui-check', 'r9-ui-check', 'r10-ui-check', 'r11-ui-check', 'r12-ui-check', 'r13-ui-check', 'r14-ui-check',
  'reader-fit-check', 'reader-render-check', 'reader-tabs-cache-check', 'release-ui-review-check', 'same-book-ui-check',
  'settings-ui-check', 'split-view-ui-check', 'tabs-ui-check', 'theme-sync-ui-check']

const [rootArg, reportArg, ...only] = process.argv.slice(2)
const root = resolve(rootArg), report = resolve(reportArg)
mkdirSync(dirname(report), { recursive: true })
const guard = pathToFileURL(join(import.meta.dirname, 'offline-guard.mjs')).href
const results = []
for (const name of only.length ? only : CHECKS) {
  const started = Date.now(), log = join(dirname(report), `${name}.log`)
  const out = []
  const code = await new Promise(done => {
    const child = spawn(process.execPath, ['--import', guard, join('scripts', `${name}.mjs`)], { cwd: root, env: { ...process.env, CX_GUARD_LOG: log + '.guard' }, stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => { out.push('\n[run-checks] timeout 12 min'); child.kill() }, 12 * 60 * 1000)
    child.stdout.on('data', d => out.push(String(d))); child.stderr.on('data', d => out.push(String(d)))
    child.on('exit', code => { clearTimeout(timer); done(code) })
  })
  const text = out.join('')
  writeFileSync(log, text)
  const blocked = /\[offline-guard\] blocked (\d+)/.exec(text)?.[1]
  results.push({ name, code, seconds: Math.round((Date.now() - started) / 1000), blocked: blocked === undefined ? null : +blocked, tail: text.trim().split('\n').slice(-4).join(' | ').slice(0, 600) })
  console.log(`${code === 0 ? 'PASS' : 'FAIL'} ${name} (${results.at(-1).seconds}s, blocked ${blocked})`)
  writeFileSync(report, JSON.stringify(results, null, 1))
}
console.log(`${results.filter(r => r.code === 0).length}/${results.length} passed`)

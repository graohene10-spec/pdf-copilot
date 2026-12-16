import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { checkedExecutable, startApp } from './native-smoke/runtime.mjs'
import { checkWebAssistant } from './native-smoke/web-assistant.mjs'
import { checkWebFeatures } from './native-smoke/web-features.mjs'
import { checkWebLayout } from './native-smoke/web-layout.mjs'
import { startTimingSites, checkWebTiming } from './native-smoke/web-timing.mjs'
import { checkPaste } from './native-smoke/paste.mjs'
import { checkBrowserPdf } from './native-smoke/browser-pdf.mjs'
import { plan, needsSamples, checkLaunch, checkCommands, importSamples, checkOpen, checkRestart, checkDenied, checkTemporary, openSamplePdf } from './native-smoke/checks.mjs'

const desktop = resolve(import.meta.dirname, '..')

async function build() {
  execSync('npm run build:host', { cwd: dirname(desktop), stdio: 'inherit' })
  execSync('npm run tauri -- build --debug --no-bundle --config scripts/native-smoke/override.json', {
    cwd: desktop, stdio: 'inherit', env: { ...process.env, CARGO_NET_OFFLINE: 'true', npm_config_offline: 'true', KAIZHI_NATIVE_SMOKE: '1' },
  })
  await checkedExecutable(process.env.CARGO_TARGET_DIR)
}

async function run(args) {
  const { out, selected, steps } = plan(args)
  const output = resolve(desktop, out)
  mkdirSync(output, { recursive: true })
  const root = resolve(tmpdir())
  const samples = mkdtempSync(join(root, 'kaizhi-smoke-'))
  let app, ids, canvas, timing
  const separateTiming = selected.some(name => ['web-features', 'web-layout', 'web-assistant', 'paste'].includes(name))
  async function prepareReader() {
    if (canvas) return canvas
    canvas = await openSamplePdf(app.page, ids[0])
    await app.page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
    await app.page.locator('.tour.mini .tour-dismiss').click()
    await app.page.locator('.tour').waitFor({ state: 'detached' })
    return canvas
  }
  const checks = {
    async launch() {
      if (selected.includes('web-timing') && !separateTiming) timing = await startTimingSites()
      app = await startApp(true, timing?.ports)
      return checkLaunch(app.page)
    },
    commands: () => checkCommands(app.page),
    async import() {
      ids = await importSamples(app.page, samples)
      return '文档库中各有一份 PDF 和 Markdown'
    },
    open: () => checkOpen(app.page, output, ids[0]),
    async restart() {
      await app.stop()
      app = await startApp(false, timing?.ports)
      return checkRestart(app.page, ids)
    },
    denied: () => checkDenied(app.page),
    'browser-pdf': () => checkBrowserPdf(app),
    temporary: () => checkTemporary(app.page, samples),
    'web-features': () => checkWebFeatures(app, output),
    async 'web-timing'() {
      if (separateTiming) {
        await app.stop()
        timing = await startTimingSites()
        app = await startApp(true, timing.ports)
        canvas = undefined
        await checks.import()
      }
      await prepareReader()
      return checkWebTiming(app.page, timing)
    },
    async 'web-layout'() {
      await prepareReader()
      return checkWebLayout(app, output)
    },
    'web-assistant': () => checkWebAssistant(app.page),
    async paste() {
      return checkPaste(app.page, await prepareReader())
    },
  }

  const results = []
  let cleanupError
  try {
    for (const name of steps) {
      const result = { name, ok: false }
      const prerequisite = results.find(r => !r.ok && (r.name === 'launch' ||
        (r.name === 'import' && needsSamples(name))))
      if (prerequisite) {
        result.reason = `${prerequisite.name} 未通过：${prerequisite.reason}`
      } else {
        try {
          result.reason = await checks[name]()
          await app.page.screenshot({ path: join(output, name + '.png') })
          result.ok = true
        } catch (error) {
          result.reason = error.message ?? String(error)
          result.detail = error.stack
          if (app && !app.page.isClosed()) {
            await app.page.screenshot({ path: join(output, name + '-failed.png'), timeout: 3000 })
              .catch(e => { result.screenshotError = e.message })
          }
        }
      }
      result.pid = app?.pid
      results.push(result)
      if (selected.includes(name)) console.log(result.ok ? '过' : '不过', name, result.reason.replace(/\s+/g, ' '))
    }
  } finally {
    timing?.close()
    try {
      await app?.stop()
      assert(dirname(samples) === root && basename(samples).startsWith('kaizhi-smoke-'))
      await rm(samples, { recursive: true, force: true, maxRetries: 10 })
    } catch (error) {
      cleanupError = error.message
      console.log('不过 cleanup', cleanupError.replace(/\s+/g, ' '))
    }
  }
  const failed = results.filter(r => selected.includes(r.name) && !r.ok).length + (cleanupError ? 1 : 0)
  writeFileSync(join(output, 'report.json'), JSON.stringify({ selected, results, cleanupError, failed }, null, 2))
  console.log(`不过 ${failed} 个`)
  process.exitCode = failed ? 1 : 0
}

const [mode, ...args] = process.argv.slice(2)
if (mode === 'build') await build()
else if (mode === 'run') await run(args)
else throw new Error('用法：node scripts/native-smoke.mjs build | run [项目名…] [out=目录]')

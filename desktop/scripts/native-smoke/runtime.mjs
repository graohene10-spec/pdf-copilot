import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream, lstatSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'

export const identifier = 'dev.kaizhi.smoke'

export async function checkedExecutable(target) {
  assert(target && isAbsolute(target), '缺少 CARGO_TARGET_DIR 绝对路径')
  const exe = resolve(target, 'debug', 'phydog.exe')
  const marker = Buffer.from(identifier)
  let tail = Buffer.alloc(0)
  for await (const chunk of createReadStream(exe)) {
    const bytes = Buffer.concat([tail, chunk])
    if (bytes.includes(marker)) return exe
    tail = bytes.subarray(1 - marker.length)
  }
  throw new Error(`调试程序缺少标识 ${identifier}`)
}

export function smokeDirectories({ APPDATA, LOCALAPPDATA }) {
  return [APPDATA, LOCALAPPDATA].map(root => {
    assert(root && isAbsolute(root), '缺少应用数据目录绝对路径')
    return resolve(root, identifier)
  })
}

export async function clearSmokeDirectory(dir) {
  const path = resolve(dir)
  assert(isAbsolute(dir) && basename(path) === identifier, '非冒烟目录')
  assert(!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink(), '冒烟目录不能是链接')
  return rm(path, { recursive: true, force: true, maxRetries: 10 })
}

export async function unusedPort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  await once(server, 'close')
  return [1719, 1720, 1723, 1949, 1981].includes(port) ? unusedPort() : port
}

export async function prepareChildEnvironment(env, port, fresh) {
  const dirs = smokeDirectories(env)
  if (fresh) {
    for (const dir of dirs) await clearSmokeDirectory(dir)
  }
  const [, local] = dirs
  const temp = join(local, 'Temp')
  const downloads = join(temp, 'downloads')
  mkdirSync(downloads, { recursive: true })
  const proxy = 'http://127.0.0.1:1'
  // 由 Tauri 按隔离标识分配主资料和助手资料，进程级覆盖会合并两者。
  const { WEBVIEW2_USER_DATA_FOLDER, ...childEnv } = env
  return {
    ...childEnv, TEMP: temp, TMP: temp,
    KAIZHI_SMOKE_DOWNLOAD_DIR: downloads,
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_PROXY: 'localhost,127.0.0.1',
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-background-networking --proxy-server=${proxy}`,
  }
}

async function waitFor(child, description, probe) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    assert(child.exitCode === null && child.signalCode === null, `进程提前退出 ${child.exitCode ?? child.signalCode}`)
    const result = await probe()
    if (result) return result
    await sleep(150)
  }
  throw new Error(`${description}超时`)
}

export async function startApp(fresh, timingPorts) {
  const port = await unusedPort()
  const exe = await checkedExecutable(process.env.CARGO_TARGET_DIR)
  const env = await prepareChildEnvironment(process.env, port, fresh)
  if (timingPorts) {
    env.KAIZHI_SMOKE_PORT_A = String(timingPorts.A)
    env.KAIZHI_SMOKE_PORT_B = String(timingPorts.B)
  }
  const child = spawn(exe, [], {
    cwd: dirname(exe), env, windowsHide: true, stdio: 'ignore',
  })
  async function forwardPdf(id) {
    assert.equal(await checkedExecutable(env.CARGO_TARGET_DIR), exe)
    const second = spawn(exe, ['--browser-pdf', id], {
      cwd: dirname(exe), env, windowsHide: true, stdio: 'ignore', timeout: 15_000,
    })
    const [code, signal] = await once(second, 'exit')
    assert.equal(code, 0, `第二进程 ${second.pid} 未正常退出：${signal ?? code}`)
    assert(child.exitCode === null && child.signalCode === null, '原进程已退出')
    return second.pid
  }
  await once(child, 'spawn')
  let browser
  function kill() {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
  process.once('exit', kill)
  async function stop() {
    kill()
    if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
    process.off('exit', kill)
    await browser?.close()
  }
  try {
    const endpoint = `http://127.0.0.1:${port}`
    browser = await waitFor(child, '连接 WebView2', () =>
      chromium.connectOverCDP(endpoint, { timeout: 3000 }).catch(() => null))
    const page = await waitFor(child, '等待开智主页面', async () => {
      for (const candidate of browser.contexts().flatMap(context => context.pages())) {
        if (!/^https?:\/\/tauri\.localhost\//.test(candidate.url())) continue
        if (await candidate.locator('#app .app-shell').isVisible() &&
            await candidate.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWebview.label === 'main')) return candidate
      }
    })
    page.setDefaultTimeout(15_000)
    assert.equal(await invoke(page, 'plugin:app|identifier'), identifier)
    return { page, stop, pid: child.pid, forwardPdf, downloads: env.KAIZHI_SMOKE_DOWNLOAD_DIR }
  } catch (error) {
    await stop()
    throw error
  }
}

export function invoke(page, command, args = {}) {
  return page.evaluate(async ({ command, args }) => {
    const ipc = window.__TAURI_INTERNALS__.invoke(command, args)
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(command + ' 超时')), 10_000)
    })
    try { return await Promise.race([ipc, timeout]) }
    finally { clearTimeout(timer) }
  }, { command, args })
}

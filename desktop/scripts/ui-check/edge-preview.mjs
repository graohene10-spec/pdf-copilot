import { chromium } from 'playwright'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

export async function startEdgePreview(root, port, cacheDir) {
  const { createServer } = await import('vite')
  const server = await createServer({ root, configLoader: 'native', cacheDir, logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false, fs: { allow: [root, realpathSync(resolve(root, 'node_modules'))] } } })
  await server.listen()
  const origin = `http://127.0.0.1:${port}`
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  return { server, origin, browser }
}

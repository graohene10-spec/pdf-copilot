import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, toNamespacedPath } from 'node:path'
import { writePdf } from '../ui-check/lib.mjs'
import { until } from '../ui-check/reader-actions.mjs'
import { list } from './checks.mjs'
import { invoke, smokeDirectories } from './runtime.mjs'

export function publishPdf(env) {
  const [, local] = smokeDirectories(env)
  const id = randomUUID(), name = 'external.pdf'
  const dir = join(local, 'browser-inbox', id)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'body.pdf')
  writeFileSync(path, writePdf([[{ raw: '0 0.6 0 rg 100 200 300 300 re f' }]]))
  writeFileSync(join(dir, 'request.json'), JSON.stringify({ v: 1, id, name }))
  return { id, name, path, result: join(dir, 'result.json') }
}

export async function checkBrowserPdf({ page, forwardPdf }, env = process.env) {
  await page.evaluate(() => window.nativeSmoke.listenPdf())
  const { id, name, path, result } = publishPdf(env)
  const pid = await forwardPdf(id)
  await page.waitForFunction(() => window.nativeSmoke.pending)
  await until(() => existsSync(result), '浏览器 PDF 回执', 300)
  assert.deepEqual(JSON.parse(readFileSync(result, 'utf8')), { id, ok: true })
  await page.getByRole('tab', { name, selected: true, exact: true }).waitFor()
  const activeId = await page.locator('.file-tab.selected').getAttribute('data-id')
  const temps = await invoke(page, 'list_temporary_documents')
  const doc = temps.find(item => item.id === activeId)
  assert(doc?.temporary && doc.kind === 'pdf' && doc.name === name, '当前标签不是本次临时 PDF')
  assert.equal(toNamespacedPath(doc.path).toLowerCase(), toNamespacedPath(path).toLowerCase())
  assert(!(await list(page)).some(item => item.id === doc.id))
  await page.locator(`.reader-pane[data-pane-id="${doc.id}"] .page-ready[data-page="1"] canvas.pdf-canvas`).waitFor()
  return `第二进程 ${pid} 已退出，原窗口打开临时 PDF，回执匹配`
}

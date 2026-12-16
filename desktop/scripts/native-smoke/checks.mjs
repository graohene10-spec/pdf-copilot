import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writePdf } from '../ui-check/lib.mjs'
import { invoke } from './runtime.mjs'

const names = ['launch', 'commands', 'import', 'open', 'restart', 'denied', 'browser-pdf', 'temporary', 'web-features', 'web-layout', 'web-assistant', 'capture-web', 'paste', 'web-timing', 'web-corner', 'ocr']
export const needsSamples = name => ['open', 'restart', 'web-features', 'web-timing', 'web-layout', 'capture-web', 'paste', 'web-corner'].includes(name)

export function plan(args) {
  const requested = new Set()
  let out = '../.astra/out/smoke'
  for (const arg of args) {
    if (arg.startsWith('out=')) {
      out = arg.slice(4)
      assert(out, '缺少输出目录')
    } else {
      assert(names.includes(arg), `未知项目 ${arg}`)
      requested.add(arg)
    }
  }
  const selected = names.filter(name => requested.size ? requested.has(name) : !['web-assistant', 'web-corner', 'ocr'].includes(name))
  const steps = names.filter(name => selected.includes(name) || name === 'launch' ||
    (name === 'import' && selected.some(needsSamples)))
  return { out, selected, steps }
}

const pdf = 'smoke.pdf', md = 'smoke.md', body = 'Markdown 正文'
export const sampleText = '阅读助手粘贴测试'
export const sampleLine = `《${sampleText}》`
export const list = page => invoke(page, 'list_documents', { query: '' })
const card = (page, name) => page.getByRole('button', { name: `打开 ${name}`, exact: true })

export function writeSamples(dir) {
  const paths = [join(dir, pdf), join(dir, md)]
  writeFileSync(paths[0], writePdf([[
    { text: sampleLine, x: 70, y: 620, size: 18 },
    { text: 'PDF text layer sample', x: 70, y: 580, size: 12 },
    { raw: '0 0 1 rg 100 200 300 300 re f' },
  ]]))
  writeFileSync(paths[1], `# Markdown\n\n${body}\n`)
  return paths
}

export function documentIds(docs) {
  const find = (name, kind) => docs.find(doc => doc.name === name && doc.kind === kind)?.id
  const ids = [find(pdf, 'pdf'), find(md, 'markdown')]
  assert(docs.length === 2 && ids.every(Boolean) && ids[0] !== ids[1], '文档列表与导入的两份文件不符')
  return ids
}

async function library(page) {
  await page.locator('.app-sidebar .brand').click()
  await card(page, pdf).waitFor()
  await card(page, md).waitFor()
}

export async function checkLaunch(page) {
  const title = await invoke(page, 'plugin:window|title', { label: 'main' })
  assert.equal(title, '开智')
  return `主窗口「${title}」`
}

export async function checkCommands(page) {
  assert.deepEqual(await list(page), [])
  const key = 'app.preferences.v1', value = JSON.stringify({ updates: { autoCheck: false } })
  await invoke(page, 'set_setting', { key, value })
  assert.equal(await invoke(page, 'get_setting', { key }), value)
  return '空库，设置读写一致'
}

export async function importSamples(page, temp) {
  const ids = documentIds(await invoke(page, 'import_documents', { paths: writeSamples(temp) }))
  assert.deepEqual(documentIds(await list(page)), ids)
  await library(page)
  return ids
}

export async function openSamplePdf(page, id) {
  await library(page)
  await card(page, pdf).click()
  const canvas = page.locator(`.reader-pane[data-pane-id="${id}"] .page-slot.page-ready[data-page="1"] canvas.pdf-canvas`)
  await canvas.waitFor()
  return canvas
}

export async function checkOpen(page, out, id) {
  const canvas = await openSamplePdf(page, id)
  const [center, edge] = await canvas.evaluate(el => {
    const ctx = el.getContext('2d')
    return [0.5, 0.05].map(x => [...ctx.getImageData(el.width * x, el.height / 2, 1, 1).data])
  })
  assert(center[2] > 200 && center[0] < 50 && center[1] < 50 && center[3] === 255 && edge.every(c => c > 220),
    `PDF 首页画布异常：${center} / ${edge}`)
  await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
  await page.screenshot({ path: join(out, 'open-pdf.png') })
  await library(page)
  await card(page, md).click()
  await page.locator('.markdown-paper').getByText(body, { exact: true }).waitFor()
  await page.locator('html[data-view-switch]').waitFor({ state: 'detached' })
  return 'PDF 首页与 Markdown 正文'
}

export async function checkRestart(page, ids) {
  assert.deepEqual(documentIds(await list(page)), ids)
  await page.locator('.workspace-nav button').filter({ hasText: '全部文档' }).getByText('2', { exact: true }).waitFor()
  await library(page)
  return '两份文档 ID 不变'
}

export async function checkDenied(page) {
  await assert.rejects(invoke(page, 'smoke_missing_command'), /not allowed|not found|denied/i)
  assert(Array.isArray(await list(page)))
  return '未知命令被拒，主窗口仍可调用 IPC'
}

export async function checkTemporary(page, temp) {
  const path = join(temp, 'temporary.md')
  writeFileSync(path, '# Temporary')
  const [doc] = await invoke(page, 'import_documents', { paths: [path], temporary: true })
  assert(doc.id && doc.previous === 'new' && doc.temporary === true)
  const matches = docs => docs.filter(item => item.id === doc.id).map(item => [item.name, item.temporary])
  const temporary = async () => matches(await invoke(page, 'list_temporary_documents'))
  assert.deepEqual(matches(await list(page)), [])
  assert.deepEqual(await temporary(), [['temporary.md', true]])
  await invoke(page, 'set_documents_temporary', { ids: [doc.id], temporary: false })
  assert.deepEqual(matches(await list(page)), [['temporary.md', false]])
  assert.deepEqual(await temporary(), [])
  return '临时文档加入文档库，ID 不变'
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

// bookmarks.ts 的相对导入不带扩展名（交给 Vite 解析）：这里补上 .ts；文档库换成内存里的设置表。
const sdk = 'export const library = { getSetting: async key => globalThis.settings.get(key) ?? null, setSetting: async (key, value) => { globalThis.settings.set(key, value) } }'
const hook = `export async function resolve(specifier, context, next) {
  if (specifier === '../sdk') return { url: 'data:text/javascript,' + ${JSON.stringify(encodeURIComponent(sdk))}, shortCircuit: true }
  try { return await next(specifier, context) } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND' || !/^\\.\\.?\\//.test(specifier)) throw error
    return next(specifier + '.ts', context)
  }
}`
register('data:text/javascript,' + encodeURIComponent(hook))
globalThis.settings = new Map()
const { bookmarks, loadBookmarks, anchorBookmarks } = await import('../src/library/bookmarks.ts')

const mark = (id, position) => ({ id, name: '', position, createdAt: 1 })

test('Markdown 书签的行首字是非负整数、行内像素是有限数才收下', async () => {
  settings.set('bookmarks.v1.a', JSON.stringify([
    mark('ok', { progress: .2, line: 12, part: .4, offset: 37, dy: -3.5 }),
    mark('zero', { progress: .2, line: 12, part: 0, offset: 0 }),
    mark('old', { progress: .2, line: 12, part: .4 }),
    mark('negative', { progress: .2, line: 12, part: .4, offset: -1 }),
    mark('fraction', { progress: .2, line: 12, part: .4, offset: 2.5 }),
    mark('text', { progress: .2, line: 12, part: .4, offset: '3' }),
    mark('dy null', { progress: .2, line: 12, part: .4, offset: 3, dy: null }),
    mark('dy text', { progress: .2, line: 12, part: .4, offset: 3, dy: '4' }),
  ]))
  await loadBookmarks('a')
  assert.deepEqual(bookmarks.get('a').map(item => item.id), ['ok', 'zero', 'old'])
  assert.deepEqual(bookmarks.get('a')[0].position, { progress: .2, line: 12, part: .4, offset: 37, dy: -3.5 })
})

test('旧书签补位置时连行首字和行内像素一起补上，并存下来', async () => {
  settings.set('bookmarks.v1.b', JSON.stringify([mark('L1', { progress: .25 }), mark('L2', { progress: .6 }), mark('L3', { progress: 0 })]))
  await loadBookmarks('b')
  anchorBookmarks('b', new Map([['L1', { line: 40, part: .5, offset: 12, dy: 6.2 }], ['L2', { line: 90, part: .1 }]]))
  const stored = JSON.parse(settings.get('bookmarks.v1.b'))
  assert.deepEqual(stored.map(item => item.position), [{ progress: .25, line: 40, part: .5, offset: 12, dy: 6.2 }, { progress: .6, line: 90, part: .1 }, { progress: 0 }])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { buildRows, replaceVisibleOrder } from '../src/library/sections.ts'
import { byRecent, sortValue } from '../src/library/sort.ts'

const members = { a: 'A', b: 'B', c: 'A', d: 'A', e: 'B' }
const docs = [...'axbcdye'].map((id, index) => ({ id, name: id, lastOpenedAt: 10 - index }))
const keys = rows => rows.map(row => row.key)

test('最近阅读按原排名分段，未分组文档原位保留，段首段尾独立', () => {
  const rows = buildRows([...docs].reverse().sort(byRecent), members, new Set())
  assert.deepEqual(keys(rows), ['group:A:a', 'a', 'x', 'group:B:b', 'b', 'group:A:c', 'c', 'd', 'y', 'group:B:e', 'e'])
  assert.deepEqual(rows.filter(r => r.type === 'document').map(r => [r.doc.id, r.grouped, r.start, r.end]), [
    ['a', true, true, true], ['x', false, false, false], ['b', true, true, true],
    ['c', true, true, false], ['d', true, false, true], ['y', false, false, false], ['e', true, true, true],
  ])
})

test('搜索按本页统计，折叠分散的组只保留首个标题，重新展开恢复排名', () => {
  const hits = docs.filter(doc => !['a', 'd', 'x'].includes(doc.id)).sort((a, b) => sortValue(a, b, 'name'))
  const rows = buildRows(hits, members, new Set(['B']))
  assert.deepEqual(keys(rows), ['group:B:b', 'group:A:c', 'c', 'y'])
  assert.deepEqual(rows.filter(row => row.type === 'heading').map(row => row.count), [2, 1])
  assert.deepEqual(keys(buildRows(hits, members, new Set())), ['group:B:b', 'b', 'group:A:c', 'c', 'group:B:e', 'e', 'y'])
})

test('单组全部折叠仍有标题，空组无行，手排只替换可见位置', () => {
  const one = docs.filter(doc => members[doc.id] === 'A')
  assert.deepEqual(buildRows(one, members, new Set(['A'])), [{ type: 'heading', key: 'group:A:a', groupId: 'A', count: 3 }])
  assert.deepEqual(buildRows([], members, new Set()), [])
  assert.deepEqual(replaceVisibleOrder(docs, ['e', 'y', 'b', 'x']), [...'aeycdbx'])
})

// 用内存设置表运行实际的分组读写与撤销。
const sdk = 'export const library = { getSetting: async key => globalThis.settings.get(key), setSetting: async (key, value) => globalThis.settings.set(key, value) }'
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(specifier, context, next) {
  if (specifier === '../sdk') return { url: ${JSON.stringify('data:text/javascript,' + encodeURIComponent(sdk))}, shortCircuit: true }
  return next(specifier, context)
}`))
const { loadGroups, loadFolds, folded, toggleFold, renameGroup, snapshotGroups, removeGroup, restoreGroups } = await import('../src/library/groups.ts')
const key = 'library.folds.v1'

test('旧分组默认展开，独立的临时键默认折叠，只记录偏离默认的选择', async () => {
  globalThis.settings = new Map()
  await loadFolds()
  assert.deepEqual([...folded.value], ['@temporary'])
  await toggleFold('A')
  await toggleFold('@temporary')
  assert.deepEqual(JSON.parse(settings.get(key)), { A: true, '@temporary': false })
  await loadFolds()
  assert.deepEqual([...folded.value], ['A'])
  await toggleFold('@temporary')
  await toggleFold('A')
  assert.deepEqual(JSON.parse(settings.get(key)), {})
})

test('改名保留折叠，删除清键，撤销并重新加载还原组名、成员和折叠状态', async () => {
  const groups = [{ id: 'A', name: '甲' }, { id: 'B', name: '乙' }]
  globalThis.settings = new Map([['library.groups.v1', JSON.stringify({ groups, members })]])
  await loadGroups()
  await loadFolds()
  await toggleFold('A')
  await toggleFold('B')
  await renameGroup('A', '临时')
  const snapshot = snapshotGroups()
  assert.equal(snapshot.groups[0].name, '临时')
  assert.deepEqual(snapshot.folds, { A: true, B: true })
  await removeGroup('A')
  assert.deepEqual(JSON.parse(settings.get(key)), { B: true })
  assert.deepEqual(snapshotGroups().members, { b: 'B', e: 'B' })
  await restoreGroups(snapshot)
  await loadGroups()
  await loadFolds()
  assert.deepEqual(snapshotGroups(), snapshot)
})

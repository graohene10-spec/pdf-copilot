import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { computed, createRenderer, nextTick, reactive, ref } from 'vue'

// 和 composer-images.test.mjs 一样补齐 workspace 的导入。标注只模拟合成结果，保留异步边界。
const hook = `export async function resolve(specifier, context, next) {
  if (specifier.endsWith('/ImageViewer.vue')) return next('data:text/javascript,export const flattenStrokes = async base => base + "-drawn"', context)
  try { return await next(specifier, context) } catch (error) {
    if (!/^\\.\\.?\\//.test(specifier)) throw error
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return next(specifier + '/index.ts', context)
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    return next(specifier + '.ts', context)
  }
}`
register('data:text/javascript,' + encodeURIComponent(hook))
globalThis.window = globalThis
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
// 导入 workspace 时会预约后台整理，不让它拖住测试进程。
const timer = globalThis.setTimeout
globalThis.setTimeout = (...args) => timer(...args).unref()
const { useComposerImages } = await import('../src/ai/use-composer-images.ts')
const { keepImage, pendingImages, setPendingImages } = await import('../src/ai/workspace.ts')
globalThis.setTimeout = timer

function composer(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const props = reactive({ document: { id: 'book' }, side: false, context: { selection: { image: 'first' } } })
  const selected = computed(() => ({ ...props.context.selection }))
  const events = []
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} })
  let images
  const app = renderer.createApp({
    setup() {
      images = useComposerImages({ props, selected, composerField: ref(), emit: event => events.push(event), attachNote: assert.fail })
      return () => null
    },
  })
  app.mount({})
  t.after(() => {
    app.unmount()
    for (const key of ['book', 'book#side', 'other']) setPendingImages(key, [])
  })
  return { ...images, props, events }
}

test('已留住的图排在前面，新截图编码期间暂留旧图，选区清空后不再沿用', async t => {
  const { props, shots } = composer(t)
  keepImage('book', 'kept', 'k')
  props.context.selection = { imagePending: Promise.resolve('second') }
  await nextTick()
  assert.deepEqual(shots.value.map(s => s.image), ['kept', 'first'])
  props.context.selection.image = 'second'
  await nextTick()
  assert.deepEqual(shots.value.map(s => s.image), ['kept', 'second'])
  props.context.selection = undefined
  await nextTick()
  props.context.selection = { imagePending: Promise.resolve('third') }
  assert.deepEqual(shots.value.map(s => s.image), ['kept'])
})

test('单击满 220ms 才留住同一张截图，保留原键且不重复显示', t => {
  const { props, shots, tapShot, events } = composer(t)
  tapShot(shots.value[0])
  props.context.selection.image = 'second'
  t.mock.timers.tick(220)
  assert.deepEqual(events, [])
  const shot = shots.value[0]
  tapShot(shot)
  t.mock.timers.tick(219)
  assert.equal(shots.value[0].kept, false)
  t.mock.timers.tick(1)
  assert.deepEqual(events, ['clearSelection'])
  assert.deepEqual(shots.value.map(s => [s.key, s.kept]), [[shot.key, true]])
})

test('双击放大取消单击，标注才留住截图，撤销后晚到的合成结果作废', async t => {
  const { shots, tapShot, viewShot, viewing, drawOn, events } = composer(t)
  tapShot(shots.value[0])
  viewShot(shots.value[0])
  t.mock.timers.tick(220)
  assert.deepEqual(events, [])
  assert.equal(viewing.value.fresh, true)
  const drawing = drawOn([{ tool: 'pen' }])
  await drawOn([])
  await drawing
  assert.deepEqual(events, ['clearSelection'])
  assert.equal(viewing.value.entry.image, 'first')
  await drawOn([{ tool: 'pen' }])
  assert.equal(viewing.value.entry.image, 'first-drawn')
  assert.equal(viewing.value.entry.base, 'first')
})

test('请求接受时只清理原文档原侧栏已发送的图片，保留后来加的图片', t => {
  const { props, snapshotImages, attachments } = composer(t)
  keepImage('book', 'main')
  props.side = true
  keepImage('book#side', 'side')
  const { sentImages, removeSentImages } = snapshotImages()
  keepImage('book#side', 'later')
  props.side = false
  props.document.id = 'other'
  keepImage('other', 'other')
  removeSentImages()
  assert.deepEqual(sentImages.map(item => item.image), ['side'])
  assert.deepEqual(pendingImages('book#side').map(item => item.image), ['later'])
  assert.equal(pendingImages('book')[0].image, 'main')
  assert.equal(attachments.value[0].image, 'other')
})

test('面板卸载时取消待执行的单击', t => {
  const { tapShot, shots, events } = composer(t)
  tapShot(shots.value[0])
  t.after(() => {
    t.mock.timers.tick(220)
    assert.deepEqual(events, [])
  })
})

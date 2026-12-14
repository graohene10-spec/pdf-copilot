import assert from 'node:assert/strict'
import test from 'node:test'
import { createBrowserPdfReader } from '../src/library/browserPdf.ts'
import { browserPdfMock } from '../src/sdk/browser.ts'
import { createReaderBindings } from '../src/reader/bindings.ts'

function fixture(...ids) {
  const queue = ids.map(id => ({ id, name: id + '.pdf', path: id + '/body.pdf' }))
  const log = []
  const inbox = {
    async listen(fn) {
      log.push('listen')
      this.notify = fn
      return () => { log.push('stop'); delete this.notify }
    },
    async next() { return queue[0] ?? null },
    async finish(id, ok) {
      assert.equal(queue.shift().id, id)
      log.push([id, ok])
      if (id === 'late') throw new Error('expired')
    },
  }
  const app = {
    active: 'old',
    activeId() { return this.active },
    async open(file) {
      log.push(file)
      if (file.name === 'invalid.pdf') throw new Error('invalid')
      const id = 'doc-' + file.name
      reader.attach(id)
      this.active = id
      reader.settle(id, true)
      return { ...file, id }
    },
    opened(doc) { log.push('opened ' + doc.id) },
    discard(id, previous) {
      log.push(['discard', id, previous])
      if (this.active === id) this.active = previous
    },
  }
  const reader = createBrowserPdfReader(inbox, app)
  return { reader, app, inbox, queue, log }
}

test('先监听再取件，按文档就绪回执，重复通知和其他阅读器的事件不会提前开下一份', async () => {
  const { reader, inbox, app, log } = fixture('first', 'second')
  const started = Promise.withResolvers()
  const open = app.open
  app.open = async file => {
    if (file.name === 'second.pdf') return open.call(app, file)
    reader.attach('doc')
    app.active = 'doc'
    started.resolve()
    return { id: 'doc' }
  }
  const done = reader.start()
  await started.promise
  assert.equal(reader.settle('old', true), false)
  await Promise.all([inbox.notify(), inbox.notify()])
  assert.deepEqual(log, ['listen'])
  assert.ok(reader.waiting('doc'))
  reader.settle('doc', true)
  await done
  assert.deepEqual(log, ['listen', ['first', true], 'opened doc',
    { name: 'second.pdf', path: 'second/body.pdf' }, ['second', true], 'opened doc-second.pdf'])
  assert.equal(reader.settle('doc', true), false)
  reader.stop()
  assert.equal(inbox.notify, undefined)
})

test('取空期间收到通知仍会重取，导入失败和过期回执不阻塞下一份', async () => {
  const { reader, inbox, log } = fixture('invalid', 'late', 'last')
  const next = inbox.next
  inbox.next = async () => {
    inbox.next = next
    await inbox.notify()
    return null
  }
  await reader.start()
  assert.deepEqual(log, ['listen',
    { name: 'invalid.pdf', path: 'invalid/body.pdf' }, ['invalid', false],
    { name: 'late.pdf', path: 'late/body.pdf' }, ['late', true], ['discard', 'doc-late.pdf', 'old'],
    { name: 'last.pdf', path: 'last/body.pdf' }, ['last', true], 'opened doc-last.pdf'])
})

test('读失败、切签和关闭不回成功，撤页不覆盖用户选中的标签', async () => {
  for (const active of ['doc', 'another', undefined]) {
    const { app, reader, log } = fixture('a')
    app.open = async () => {
      reader.attach('doc')
      app.active = active
      reader.settle('doc', active !== 'doc')
      return { id: 'doc' }
    }
    await reader.start()
    assert.deepEqual(log, ['listen', ['a', false], ['discard', 'doc', 'old']])
    assert.equal(app.active, active === 'doc' ? 'old' : active)
  }
})

test('卸载取消等待并保留未回执队首，重载可以继续', async () => {
  const { reader, app, log, queue } = fixture('pending')
  app.open = async () => {
    reader.attach('reading')
    reader.stop()
    return { id: 'reading' }
  }
  await reader.start()
  assert.deepEqual(log, ['listen', 'stop'])
  assert.equal(queue[0].id, 'pending')
})

test('迟到的导入不能盖过新标签，阅读器超时后继续取下一份', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { reader, app, log } = fixture('stale', 'slow', 'last')
  const open = app.open
  const loading = Promise.withResolvers()
  app.open = async file => {
    if (file.name === 'stale.pdf') app.active = 'new'
    if (file.name !== 'slow.pdf') return open.call(app, file)
    reader.attach('loading')
    app.active = 'loading'
    loading.resolve()
    return { id: 'loading' }
  }
  const done = reader.start()
  await loading.promise
  t.mock.timers.tick(30000)
  await done
  assert.deepEqual(log, ['listen', { name: 'stale.pdf', path: 'stale/body.pdf' }, ['stale', false],
    ['slow', false], ['discard', 'loading', 'new'], { name: 'last.pdf', path: 'last/body.pdf' },
    ['last', true], 'opened doc-last.pdf'])
})

test('预览队列同名文件分开，回执释放内存，错误编号不消费队首', async () => {
  let events = 0
  const stop = await browserPdfMock.listen(() => events++)
  const first = await browserPdfMock.enqueue('样本.pdf', '%PDF-1')
  const second = await browserPdfMock.enqueue('样本.pdf', '%PDF-2')
  const file = await browserPdfMock.next()
  assert.deepEqual(file, { id: first, name: '样本.pdf', path: `browser-inbox/${first}/body.pdf` })
  assert.equal(await browserPdfMock.file(file.path).text(), '%PDF-1')
  await assert.rejects(browserPdfMock.finish(second, true))
  assert.deepEqual(await browserPdfMock.next(), file)
  await browserPdfMock.finish(first, true)
  assert.equal(browserPdfMock.file(file.path), undefined)
  assert.notEqual((await browserPdfMock.next()).path, file.path)
  await browserPdfMock.finish(second, false)
  assert.equal(await browserPdfMock.next(), null)
  assert.deepEqual(browserPdfMock.results, [{ id: first, ok: true }, { id: second, ok: false }])
  stop()
  assert.equal(events, 2)
})

test('只给待开 PDF 传静默密码标记，缓存恢复和普通阅读不带标记', () => {
  const settings = { preferences: { pdf: {}, markdown: {} }, externalPending: true }
  const bind = kind => createReaderBindings({ id: 'book', kind }, new Uint8Array(), undefined, settings, {})
  const pdf = bind('pdf')
  assert.equal(pdf()['external-pending'], true)
  assert.ok(!('external-pending' in bind('markdown')()))
  settings.externalPending = false
  assert.ok(!('external-pending' in pdf()))
})

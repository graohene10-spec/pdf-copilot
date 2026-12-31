import test from 'node:test'
import assert from 'node:assert/strict'
import { finishedState, indexingState, progressState, refAiNote, refIdle, refLook, refStatusText, refTip, restoredState } from '../src/reader/reference-status.ts'

const links = new Map([[3, [{}, {}]], [7, [{}]]])

test('打开书：本地读不出索引是未识别；读得出来是已识别 N 处，规则旧了另记一笔', () => {
  assert.deepEqual(restoredState(null), refIdle)
  assert.equal(refStatusText(refIdle), '未识别')
  assert.equal(refTip(refIdle), '识别书内链接')
  const fresh = restoredState({ links, stale: false, textless: false })
  assert.deepEqual(fresh, { phase: 'done', count: 3, percent: 0, stale: false })
  assert.equal(refStatusText(fresh), '已识别 3 处')
  assert.equal(refTip(fresh), '书内链接 3 处')
  const old = restoredState({ links, stale: true, textless: false })
  assert.equal(old.stale, true)
  assert.equal(refTip(old), '书内链接 3 处')
})

test('识别中按已读页数报百分比，只取整、不重复更新；停止回到之前的状态', () => {
  const before = restoredState({ links, stale: true, textless: false })
  const running = indexingState(before)
  assert.deepEqual(running, { phase: 'indexing', count: 3, percent: 0, stale: true })
  const third = progressState(running, 179, 537)
  assert.equal(third.percent, 33)
  assert.equal(progressState(third, 180, 537), third)
  assert.equal(refStatusText(third), '正在识别 33%')
  assert.equal(refTip(third), '正在识别 33%')
  assert.equal(progressState(third, 537, 537).percent, 100)
  // 停止：PdfReader 把识别前记下的状态原样放回。
  assert.deepEqual(before, { phase: 'done', count: 3, percent: 0, stale: true })
})

test('识别完：规则更新的小点消失；一处也没认出、没有文字层各有说法', () => {
  const done = finishedState(links, false)
  assert.deepEqual(done, { phase: 'done', count: 3, percent: 0, stale: false })
  const none = finishedState(new Map(), false)
  assert.equal(refStatusText(none), '没有认出书内链接')
  assert.equal(refTip(none), '没有认出书内链接')
  const textless = finishedState(new Map(), true)
  assert.equal(textless.phase, 'textless')
  assert.equal(refStatusText(textless), '没有文字层')
  assert.equal(refTip(textless), '没有文字层')
  assert.equal(restoredState({ links: new Map(), stale: false, textless: true }).phase, 'textless')
})

test('AI 识别：扫描中进度环跟着扫过的页走；扫过页后小字写明 LLM 扫过几页，规则没识别过也算已识别；规则正在识别时以规则为准', () => {
  const scanning = { status: 'scanning', done: 12, total: 531 }
  assert.deepEqual(refLook(refIdle, scanning), { phase: 'indexing', percent: 2 })
  assert.equal(refStatusText(refIdle, scanning), 'LLM 正在识别 12/531 页')
  assert.equal(refTip(refIdle, scanning), 'LLM 正在识别 12/531 页')
  assert.equal(refAiNote(scanning), '')
  const done = { status: 'done', done: 531, total: 531 }, shown = { ...finishedState(links, false), count: 1132 }
  assert.equal(refStatusText(shown, done), '已识别 1132 处')
  assert.equal(refAiNote(done), 'LLM 扫过 531 页')
  assert.equal(refTip(shown, done), '书内链接 1132 处')
  assert.equal(refStatusText(finishedState(new Map(), false), done), '没有认出书内链接')
  // 规则没识别过、AI 扫了一半停下：按已识别画，写明扫到哪儿了。
  const paused = { status: 'paused', done: 200, total: 531 }, aiOnly = { ...refIdle, count: 40 }
  assert.deepEqual(refLook(aiOnly, paused), { phase: 'done', percent: 0 })
  assert.equal(refStatusText(aiOnly, paused), '已识别 40 处')
  assert.equal(refAiNote(paused), 'LLM 扫过 200/531 页')
  assert.equal(refTip(aiOnly, paused), '书内链接 40 处')
  const running = progressState(indexingState(shown), 179, 537)
  assert.deepEqual(refLook(running, paused), { phase: 'indexing', percent: 33 })
  assert.equal(refStatusText(running, paused), '正在识别 33%')
  // AI 还没扫过页：和没有 AI 时一样。
  assert.equal(refStatusText(refIdle, { status: 'idle', done: 0, total: 531 }), '未识别')
  assert.equal(refTip(refIdle, { status: 'idle', done: 0, total: 531 }), '识别书内链接')
  assert.equal(refAiNote({ status: 'idle', done: 0, total: 531 }), '')
  assert.equal(refAiNote(null), '')
})

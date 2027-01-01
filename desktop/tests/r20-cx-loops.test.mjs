// 构成主义的背景：几个循环动画轮换（background/loops.ts）和它在设置里的名单。
import test from 'node:test'
import assert from 'node:assert/strict'
import { CX_LOOPS, CX_LOOP_IDS, normalizeLoops, nextLoop, switchDelay } from '../src/background/loops.ts'
import { normalizePreferences, preferenceErrors, defaultPreferences } from '../src/settings/model.ts'

test('名单：保留原画面顺序，新增四个印刷风格画面', () => {
  assert.deepEqual(CX_LOOPS.map(item => item.name), ['两心相转', '斜轴透镜', '分割', '机器造机器', '套色印刷', '悬臂天平', '百叶日出', '纸带织机'])
  assert.deepEqual(CX_LOOP_IDS, ['orbit', 'diagonal', 'subdivide', 'machine', 'register', 'balance', 'sunrise', 'weave'])
  assert.equal(new Set(CX_LOOP_IDS).size, CX_LOOP_IDS.length)
  assert.ok(CX_LOOPS.every(item => item.name.length >= 2))
})

test('读设置：老设置没有这一项就是全部；存过的照存的来，顺序固定；不认识的丢掉；空了回到全部', () => {
  assert.deepEqual(normalizeLoops(undefined, undefined), CX_LOOP_IDS)
  assert.deepEqual(normalizeLoops(['machine', 'orbit'], CX_LOOP_IDS), CX_LOOP_IDS.filter(id => id === 'orbit' || id === 'machine'))
  assert.deepEqual(normalizeLoops(['machine', 'nope', 'machine'], CX_LOOP_IDS), ['machine'])
  assert.deepEqual(normalizeLoops([], CX_LOOP_IDS), CX_LOOP_IDS)
  assert.deepEqual(normalizeLoops(['nope'], CX_LOOP_IDS), CX_LOOP_IDS)
})

test('读设置：存的时候还没有的画面默认勾上，读者取消过的不会被勾回来', () => {
  // 存的时候只认识 machine：别的是后来加的，勾上
  assert.deepEqual(normalizeLoops(['machine'], ['machine']), CX_LOOP_IDS)
  // 上一版的四个画面中只留了机器，新增的默认加入，取消过的三个仍然关闭。
  const saved = normalizePreferences({ appearance: { manifold: { loops: ['machine'], loopsKnown: CX_LOOP_IDS.slice(0, 4) } } })
  assert.deepEqual(saved.appearance.manifold.loops, ['machine', 'register', 'balance', 'sunrise', 'weave'])
  // 存的时候全都认识，读者只留了 orbit：照旧
  assert.deepEqual(normalizeLoops(['orbit'], CX_LOOP_IDS), ['orbit'])
  // 没有 known（0.10.171–172 只有机器）：当它只认识 machine
  assert.deepEqual(normalizeLoops(['machine'], undefined), CX_LOOP_IDS)
})

test('设置模型：默认全选；存一遍再读不变；一个都不选报错', () => {
  const fresh = defaultPreferences()
  assert.deepEqual(fresh.appearance.manifold.loops, CX_LOOP_IDS)
  assert.deepEqual(fresh.appearance.manifold.loopsKnown, CX_LOOP_IDS)
  const old = normalizePreferences({ appearance: { style: 'constructivist', manifold: { show: true, reader: false, shapes: ['klein'] } } })
  assert.deepEqual(old.appearance.manifold.loops, CX_LOOP_IDS)
  const picked = normalizePreferences({ appearance: { style: 'constructivist', manifold: { loops: ['diagonal'], loopsKnown: CX_LOOP_IDS } } })
  assert.deepEqual(picked.appearance.manifold.loops, ['diagonal'])
  assert.deepEqual(normalizePreferences(JSON.parse(JSON.stringify(picked))).appearance.manifold.loops, ['diagonal'])
  assert.deepEqual(preferenceErrors(picked), [])
  const none = { ...picked, appearance: { ...picked.appearance, manifold: { ...picked.appearance.manifold, loops: [] } } }
  assert.ok(preferenceErrors(none).includes('请至少选择一个背景画面。'))
  const unknown = { ...picked, appearance: { ...picked.appearance, manifold: { ...picked.appearance.manifold, loops: ['nope'] } } }
  assert.ok(preferenceErrors(unknown).includes('请至少选择一个背景画面。'))
})

test('轮换：挑一个和现在不一样的；只勾一个就还是它；没勾上的不会被挑到', () => {
  for (let i = 0; i < 200; i++) {
    const next = nextLoop(CX_LOOP_IDS, 'machine')
    assert.ok(next && next !== 'machine')
  }
  assert.equal(nextLoop(['orbit'], 'orbit'), 'orbit')
  assert.equal(nextLoop(['orbit'], undefined), 'orbit')
  assert.equal(nextLoop([], undefined), undefined)
  assert.equal(nextLoop(['nope'], undefined), undefined)
  const pair = ['orbit', 'machine']
  for (let i = 0; i < 50; i++) assert.equal(nextLoop(pair, 'orbit'), 'machine')
  // 每次回到文档库都换：连着挑下去，几个画面都会出现
  const seen = new Set(); let now
  for (let i = 0; i < CX_LOOP_IDS.length; i++) {
    const pool = CX_LOOP_IDS.filter(id => id !== now)
    now = nextLoop(CX_LOOP_IDS, now, () => (pool.indexOf(CX_LOOP_IDS[i]) + 0.5) / pool.length)
    seen.add(now)
  }
  assert.equal(seen.size, CX_LOOP_IDS.length)
  assert.equal(nextLoop(CX_LOOP_IDS, undefined, () => 0), CX_LOOP_IDS[0])
  assert.equal(nextLoop(CX_LOOP_IDS, undefined, () => 0.999999), CX_LOOP_IDS.at(-1))
})

test('轮换间隔：4–8 分钟', () => {
  assert.equal(switchDelay(() => 0), 240000)
  assert.ok(switchDelay(() => 0.999999) < 480000)
  for (let i = 0; i < 50; i++) { const ms = switchDelay(); assert.ok(ms >= 240000 && ms < 480000) }
})

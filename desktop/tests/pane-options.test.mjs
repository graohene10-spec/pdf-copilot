import test from 'node:test'
import assert from 'node:assert/strict'
import { MEMORY_MODES, EFFORT_LABELS } from '../src/ai/pane-options.ts'

test('新对话的记忆选项按本书、全局、不用排列，提示与各自的读写范围一致', () => {
  assert.deepEqual(MEMORY_MODES.map(({ id, label, note }) => [id, label, note]), [
    ['book', '本书', '只用这本书里记下的'],
    ['all', '全局', '用所有书里记下的'],
    ['off', '不用', '不读记忆，这段对话也不记'],
  ])
})

test('思考强度区分默认和不思考，保留各档的顺序和名称', () => {
  assert.deepEqual(Object.entries(EFFORT_LABELS), [
    ['', '默认'], ['none', '不思考'], ['minimal', '极低'],
    ['low', '低'], ['medium', '中'], ['high', '高'],
    ['xhigh', '超高'], ['max', '最高'], ['ultra', '极致'],
  ])
})

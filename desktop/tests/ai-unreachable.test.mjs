import test from 'node:test'
import assert from 'node:assert/strict'
import { AI_UNREACHABLE, aiErrorText, aiUnreachable } from '../src/ai/unreachable.ts'

test('连不上 AI 服务：浏览器 fetch 的网络错误、桌面端原生传输层的两句，换成中文说明', () => {
  for (const error of [new TypeError('Failed to fetch'), new TypeError('NetworkError when attempting to fetch resource.'), new TypeError('Load failed'),
    new Error('网络请求未能完成，请检查接口与连接'), new Error('读取接口响应失败，请检查连接')]) {
    assert.equal(aiUnreachable(error), true, error.message)
    assert.equal(aiErrorText(error), AI_UNREACHABLE)
  }
})

test('服务端回的具体报错、程序本身的错照旧显示原文', () => {
  for (const message of ['请求失败（401）：Invalid API key', '429 Too Many Requests', 'model not found']) assert.equal(aiErrorText(new Error(message)), message)
  const bug = new TypeError("Cannot read properties of undefined (reading 'content')")
  assert.equal(aiUnreachable(bug), false)
  assert.equal(aiErrorText(bug), bug.message)
  assert.equal(aiErrorText('纯文字'), '纯文字')
})

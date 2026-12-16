import assert from 'node:assert/strict'
import test from 'node:test'
import { ocrImageSize } from '../src/reader/ocr/engine.ts'

test('OCR 绘制尺寸按引擎长边上限缩小，保留原尺寸或至少一个像素', () => {
  assert.deepEqual(ocrImageSize(1200, 1600, 4096), { width: 1200, height: 1600 })
  assert.deepEqual(ocrImageSize(4500, 6000, 4096), { width: 3072, height: 4096 })
  assert.deepEqual(ocrImageSize(6000, 4500, 3000), { width: 3000, height: 2250 })
  assert.deepEqual(ocrImageSize(1, 10000, 4096), { width: 1, height: 4096 })
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defaultPreferences, normalizePreferences, preferenceErrors, UI_STYLES, SKETCH_ANSWER_FONTS, isGlassStyle } from '../src/settings/model.ts'

test('interface style defaults to the sketch theme and keeps the sketch answer font choice', () => {
  const defaults = defaultPreferences()
  assert.equal(defaults.appearance.style, 'sketch')
  assert.equal(normalizePreferences(undefined).appearance.style, 'sketch')
  assert.equal(defaults.appearance.sketchAnswerFont, 'mashanzheng')
  assert.deepEqual(UI_STYLES.map(item => item.id), ['glass', 'crystal', 'warm', 'sketch', 'constructivist'])
  // 新液态玻璃是另一套玻璃材质：能保存，并与原版共用玻璃设置。
  assert.equal(normalizePreferences({ appearance: { style: 'crystal' } }).appearance.style, 'crystal')
  assert.deepEqual(UI_STYLES.map(item => isGlassStyle(item.id)), [true, true, false, false, false])
  // 构成主义排在最后，提示语照现场版；存得住，校验通过；新装默认仍是铅笔草稿。
  assert.deepEqual(UI_STYLES.at(-1), { id: 'constructivist', label: '构成主义', hint: '网格、色块与粗黑体' })
  const constructivist = normalizePreferences({ appearance: { style: 'constructivist' } })
  assert.equal(constructivist.appearance.style, 'constructivist')
  assert.deepEqual(preferenceErrors(constructivist), [])
  const sketch = normalizePreferences({ appearance: { style: 'sketch', sketchAnswerFont: 'xiaowei' } })
  assert.equal(sketch.appearance.style, 'sketch')
  assert.equal(sketch.appearance.sketchAnswerFont, 'xiaowei')
  const invalid = normalizePreferences({ appearance: { style: 'neon', sketchAnswerFont: 'comic' } })
  assert.equal(invalid.appearance.style, 'glass')
  assert.equal(invalid.appearance.sketchAnswerFont, 'mashanzheng')
  assert.deepEqual(preferenceErrors(sketch), [])
  assert.ok(preferenceErrors({ ...sketch, appearance: { ...sketch.appearance, style: 'neon' } }).includes('请选择有效界面风格。'))
})

test('the default sketch answer font is a readable regular script, with bundled faces for every handwritten choice', () => {
  const stack = SKETCH_ANSWER_FONTS.find(item => item.id === 'mashanzheng').stack
  assert.match(stack, /'Ma Shan Zheng'/)
  const faces = readFileSync(new URL('../src/styles/fonts.css', import.meta.url), 'utf8')
  for (const family of ['Long Cang', 'Caveat', 'Patrick Hand', 'Ma Shan Zheng', 'ZCOOL XiaoWei', 'ZCOOL KuaiLe']) assert.match(faces, new RegExp(`font-family: '${family}'`))
})

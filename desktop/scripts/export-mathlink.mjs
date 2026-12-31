// 将 MathLink 4.2 推理包里的 LightGBM 数值树转成数据，去掉参数、训练路径和计数等非推理字段。
// node scripts/export-mathlink.mjs <解压后的 engine 目录>
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
const root = process.argv[2]
if (!root) throw Error('请提供 MathLink 4.2 的 engine 目录')
const models = {
  role: 'models-v2/role.txt',
  pair: 'models-v2/pair.txt',
  order: 'models-v2/order.txt',
  verify: 'models-v2/verify.txt',
  winner: 'models-r3/winner.txt',
  slides: 'slides.lgb',
  scan: 'models-r4/final.lgb',
  brackets: 'models-r41/brackets.lgb',
}
const output = {}
for (const [name, file] of Object.entries(models)) {
  const raw = (await readFile(resolve(root, file), 'utf8')).split('end of trees')[0]
  const [header, ...parts] = raw.split(/^Tree=\d+\r?\n/m)
  assert.match(header, /objective=(binary sigmoid:1|multiclass num_class:3)\s/)
  const columns = 1 + Number(header.match(/max_feature_idx=(\d+)/)[1])
  const classes = Number(header.match(/num_class=(\d+)/)[1])
  assert(parts.length && !(parts.length % classes))
  const trees = parts.map((part) => {
    const values = Object.fromEntries(
      part
        .trim()
        .split(/\r?\n/)
        .map((l) => l.split('='))
    )
    const read = (key) => values[key].trim().split(/ +/).map(Number)
    const nodes = ['split_feature', 'threshold', 'left_child', 'right_child', 'leaf_value'].map(read)
    assert(nodes.flat().every(Number.isFinite))
    assert(
      read('decision_type').every((t) => !(t & 1)),
      '不支持离散分裂'
    )
    assert(nodes.every((a, i) => a.length === Number(values.num_leaves) - Number(i < 4)))
    return JSON.stringify(nodes)
  })
  output[name] = '{"columns":' + columns + ',"classes":' + classes + ',"trees":[\n' + trees.join(',\n') + '\n]}'
}
const data = Object.entries(output)
  .map(([key, value]) => JSON.stringify(key) + ':' + value)
  .join(',\n')
await writeFile(new URL('../src/reader/mathlink/weights.json', import.meta.url), '{\n' + data + '\n}\n')

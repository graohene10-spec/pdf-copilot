// 只接受本地打包的数值树。特征先转为与训练端相同的 float32，阈值、叶子与累加保留双精度。
import weights from './weights.json' with { type: 'json' }
import recovery from './recovery.json' with { type: 'json' }
import clauses from './clauses.json' with { type: 'json' }
import pairing from './pairing.json' with { type: 'json' }

export type Features = (number | boolean)[]
const models = { ...weights, recovery, clauses, pairing }
export function predict(name: keyof typeof models, features: Features) {
  const { columns, classes, trees } = models[name]
  if (features.length !== columns) throw Error(`MathLink ${name}: ${features.length}/${columns}`)
  const row = Float32Array.from(features, Number)
  if (!row.every(Number.isFinite)) throw Error('MathLink 特征无效')
  const logits = Array<number>(classes).fill(0)
  let k = 0
  for (const [column, threshold, left, right, leaf] of trees) {
    let i = 0
    while (i >= 0) i = row[column[i]] <= threshold[i] ? left[i] : right[i]
    logits[k++ % classes] += leaf[~i]
  }
  if (classes === 1) return [1 / (1 + Math.exp(-logits[0]))]
  const top = Math.max(...logits)
  const values = logits.map((x) => Math.exp(x - top))
  const sum = values.reduce((a, b) => a + b)
  return values.map((x) => x / sum)
}

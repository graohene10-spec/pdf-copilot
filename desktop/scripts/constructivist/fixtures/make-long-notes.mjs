// 长笔记（240 节，每节四段；每 5 节一组要点），印张的长笔记节号和滚动开销都用它测。
// node make-long-notes.mjs <out.md>   原样重现计划阶段用的 long-notes.md（383 KB，不进仓库）。
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
const BASE = '熵度量的是不确定性：一个随机变量取值越分散，平均下来要用越多的比特才能描述它。条件熵、互信息、相对熵都可以从这里推出来，读的时候把每个量对应到一个具体的编码问题，会好理解很多。'
const para = j => BASE.repeat(2).slice(0, 118 + 7 * j)
export function longNotes(sections = 240) {
  let md = '# 长笔记：信息论读书会全记录\n'
  for (let i = 1; i <= sections; i++) {
    md += `\n## ${i}. 第 ${i} 次讨论\n\n` + [0, 1, 2, 3].map(para).join('\n\n') + '\n'
    if (i % 5 === 0) md += '\n- 要点一：对数的底只影响单位\n- 要点二：链式法则\n- 要点三：数据处理不等式\n'
  }
  return md
}
// 只在直接运行时写文件（被 lib.mjs 导入时不写）
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2]) writeFileSync(process.argv[2], longNotes())

// 第七轮：把设计稿「印张」的参考样式（reader-design-typo/typo.css）原样搬进现场版，输出 css/tx.css。
// node scripts/build-tx.mjs
// 只做机械的改动，不动任何几何和颜色：
//   1. 选择器前缀：:root[data-theme="light|dark"] → 只在构成主义 + 「印张」档时生效
//      （:root[data-cx='a'][data-cxr='tx'][data-style][data-theme] / [data-theme='dark']）。
//   2. 图的路径：url(svg/…) → url(/cx/typo/…)（build-live.mjs 把 svg/ 拷到 live/cx/typo/）。
//   3. PDF 页边版：设计稿按页码个位数挑十张静态图之一（[data-page$="d"]）；主人要印完整页码，
//      所以改成每页一张，由 cx.js 生成后写在页上的 --tx-leaf-l / --tx-leaf-d 里（见 live-src/tx-leaf.js）。
//      还没挂上版面的页用一张透明的渐变占位，而不是 none：没有边框图时页的绘制范围不含页外那一圈，
//      之后再挂上版面，Chromium 只重画页本身那块，页外的版面要等下一次重排才出来（实测：刚跳到的那几页看不到版面）。
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const HERE = resolve(import.meta.dirname, '..')
export const DESIGN = resolve(HERE, '../reader-design-typo')
const LIGHT = `:root[data-cx='a'][data-cxr='tx'][data-style][data-theme]`
const DARK = `:root[data-cx='a'][data-cxr='tx'][data-style][data-theme='dark']`

let css = readFileSync(join(DESIGN, 'typo.css'), 'utf8')
const before = (css.match(/\[data-page\$=/g) || []).length
css = css.replace(/^(:root\[data-theme="(light|dark)"\]) \.pdf-viewport \.page-slot\[data-page\$="0"\]\{border-image-source:[^}]*\}$/gm,
  (_, sel, theme) => `${sel} .pdf-viewport .page-slot{border-image-source:var(--tx-leaf-${theme === 'light' ? 'l' : 'd'},linear-gradient(transparent,transparent))}`)
css = css.replace(/^:root\[data-theme="(light|dark)"\] \.pdf-viewport \.page-slot\[data-page\$="[1-9]"\]\{[^}]*\}\n/gm, '')
css = css.replaceAll(':root[data-theme="light"]', LIGHT).replaceAll(':root[data-theme="dark"]', DARK).replaceAll('url(svg/', 'url(/cx/typo/')
if (before !== 20 || /data-page\$=|data-theme="/.test(css)) throw new Error('typo.css 的结构变了，build-tx.mjs 要跟着改')
css = `/* 由 scripts/build-tx.mjs 从设计稿 reader-design-typo/typo.css 生成，不要手改。\n * 改动只有：选择器前缀（只在「印张」档生效）、图的路径、PDF 页边版改成每页一张（印完整页码，见 live-src/tx-leaf.js）。 */\n`
  + css.replace(/^\/\*[^\n]*\*\/\n/, '')
writeFileSync(join(HERE, 'css', 'tx.css'), css)
console.log('tx.css', css.length, 'bytes')

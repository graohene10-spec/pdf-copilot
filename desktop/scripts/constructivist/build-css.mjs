// 把现场版的八层原型样式机械合成 src/styles/constructivist.css。node scripts/constructivist/build-css.mjs
// 来源：proto/css/（从现场版原样拷来，顺序同 proto/scripts/build-live.mjs 的 LAYERS）。只做下面这些改动，不动任何几何和颜色：
//   1. 前缀的值：[data-cx='a'] → [data-cx='constructivist']（整串前缀保留，每条规则的特异性和原型一样）；
//   2. 「原 | 印张」开关：[data-cxr='tx'] → [data-cx]（同样是一个属性选择器，特异性不变；正式版印张常开）；
//   3. 印张的图：url(/cx/typo/…) → url(../assets/typo/…)，交给 Vite 处理；
//   4. 删掉原型专用的几段（见 CUTS）：用 CSS 藏 / 显设置里背景动画几行（改由设置模板控制）、风格卡缩略图（挪进
//      SettingsDialog.vue，不分风格都显示）、原型左下的两个开关。
// 合成后核对：原型专用的写法一个不剩；规则数 = 原型规则数 − 删掉的规则数。
// 正式版另有改动（放映不画印张、长笔记节号等）不在这里，写在 src/styles/constructivist-app.css。
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const HERE = import.meta.dirname
const OUT = resolve(HERE, '../../src/styles/constructivist.css')
export const LAYERS = ['a', 'ae1', 'ae2', 'ae2f', 'geo', 'motion', 'rd', 'tx']

// 每段：所在层、原文（必须恰好出现一次）、里面有几条规则
const CUTS = [
  { layer: 'a', rules: 1, text: "  & .setting-check:has(input[aria-label='背景动画']), & .setting-check:has(input[aria-label='阅读时也显示背景动画']), & .scene-list { display: none; }\n" },
  { layer: 'a', rules: 6, text: `
  /* 风格选择里的缩略图：新闻纸、墨黑侧栏条、朱红圆。 */
  & .style-constructivist .style-art { background: #efebe3; }
  & .style-constructivist .style-art i { background: #f8f6f1; border: 1px solid #161412; border-radius: 0; }
  & .style-constructivist .style-art .art-side { background: #efebe3; box-shadow: inset 0 9px 0 -4px #c3301b; }
  & .style-constructivist .style-art .art-pane::after { content: ''; position: absolute; left: 18%; right: 18%; top: 20%; height: 9px; background: #161412; }
  & .style-constructivist .style-art::after { content: ''; position: absolute; right: 30%; bottom: 14%; width: 16px; height: 16px; border-radius: 50%; background: #c3301b; }
  & .style-constructivist .style-art::before { content: ''; position: absolute; left: -10%; right: -10%; top: 62%; height: 3px; background: #161412; rotate: -18deg; z-index: 1; }
` },
  { layer: 'a', rules: 5, text: `  & .style-constructivist .style-art { background: #171614; }
  & .style-constructivist .style-art i { background: #201e1b; border-color: #eee9df; }
  & .style-constructivist .style-art .art-side { background: #171614; }
  & .style-constructivist .style-art .art-pane::after, & .style-constructivist .style-art::before { background: #eee9df; }
  & .style-constructivist .style-art::after { background: #e8553d; }
` },
  { layer: 'ae2f', rules: 2, text: `
  /* ---- 设置：背景动画的两行和画面列表重新显示（a.css 当时把它们藏了） ---- */
  & .setting-check:has(input[aria-label='背景动画']), & .setting-check:has(input[aria-label='阅读时也显示背景动画']) { display: flex; }
  & .scene-list { display: grid; border-radius: 0; border-color: var(--cx-hair-strong); }
` },
  { layer: 'rd', rules: 9, text: `
/* 原型自己的两个开关（不属于主题）：阅读视图「原 | 印张」、背景循环 */
:is(#cx-strength, #cx-bg) { position: fixed; left: 14px; z-index: 9000; display: flex; align-items: stretch; font: 600 11px/1 Bahnschrift, 'Microsoft YaHei UI', sans-serif; letter-spacing: .04em;
  border: 1px solid #161412; background: #fefdfa; box-shadow: 2px 2px 0 #c3301b; }
#cx-strength { bottom: 64px; }
#cx-bg { bottom: 96px; }
:is(#cx-strength, #cx-bg) > span { padding: 5px 6px 5px 8px; color: #6b655c; }
:is(#cx-strength, #cx-bg) button { all: unset; cursor: pointer; padding: 5px 8px; color: #161412; }
:is(#cx-strength, #cx-bg) > * + * { border-left: 1px solid rgb(22 20 18 / .35); }
:is(#cx-strength, #cx-bg) button[aria-checked='true'] { font-weight: 800; box-shadow: inset 0 -3px 0 #c3301b; }
:is(#cx-strength, #cx-bg) button:disabled { cursor: default; color: #a39d93; }
:is(#cx-strength, #cx-bg) button:focus-visible { outline: 2px solid #c3301b; outline-offset: 1px; }
` },
]

/** 规则数：去掉注释后的 `{` 个数（含嵌套规则、@media 块、@keyframes 及其关键帧）。 */
export const countRules = css => (css.replace(/\/\*[\s\S]*?\*\//g, '').match(/\{/g) || []).length

const read = name => readFileSync(join(HERE, 'proto', 'css', `${name}.css`), 'utf8').replace(/\r\n/g, '\n')
let before = 0, cut = 0
const parts = LAYERS.map(name => {
  let css = read(name)
  before += countRules(css)
  for (const c of CUTS.filter(c => c.layer === name)) {
    const n = css.split(c.text).length - 1
    if (n !== 1) throw new Error(`${name}.css：要删的那段出现了 ${n} 次（原型改过了？）\n${c.text}`)
    if (countRules(c.text) !== c.rules) throw new Error(`${name}.css：要删的那段数出 ${countRules(c.text)} 条规则，应为 ${c.rules}`)
    css = css.replace(c.text, '\n'); cut += c.rules
  }
  css = css.replaceAll("[data-cx='a']", "[data-cx='constructivist']").replaceAll("[data-cxr='tx']", '[data-cx]').replaceAll('url(/cx/typo/', 'url(../assets/typo/')
  return `/* ==== ${name}.css ==== */\n${css.trimEnd()}\n`
})
let out = `/* 构成主义（AE-2 · 印张）：由 scripts/constructivist/build-css.mjs 从现场版的八层原型样式机械合成，不要手改。
 * 挂法：根上 data-style='warm'（暖色极简的底子）+ data-cx='constructivist'（App.vue applyTheme）。
 * 正式版自己的改动在 constructivist-app.css。 */\n` + parts.join('\n')

const left = ["data-cx='a'", 'data-cxr', '/cx/typo/', '#cx-strength', '#cx-bg', 'style-constructivist']
const code = out.replace(/\/\*[\s\S]*?\*\//g, '') // 注释里提到原型的不算
for (const s of left) if (code.includes(s)) throw new Error(`合成后还剩原型专用的写法：${s}`)
const after = countRules(out)
if (after !== before - cut) throw new Error(`规则数对不上：原型 ${before}，删掉 ${cut}，合成后 ${after}`)
writeFileSync(OUT, out)
console.log(`constructivist.css：原型 ${before} 条规则，删掉 ${cut} 条，合成 ${after} 条；${out.length} 字节`)

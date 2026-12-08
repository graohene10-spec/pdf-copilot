// node build-live.mjs — 把浏览器版（SDK 浏览器 mock）构建到 ../live，再把原型样式和一小段脚本放进构建出来的 index.html。
// 不改源码、不跑 npm run build / prepare-assets（它们会往 kaizhi/desktop 里写 dist、public/vendor、src-tauri/resources）：
// 这里直接调 Vite 的 build()，configFile:false，照抄 vite.config.ts 的 vue() 与 target:'es2022'，输出与缓存都在本目录。
// 唯一的构建期改动：在内存里给 src/main.ts 末尾追加三行，把 sdk 的 library / importDroppedDocuments 和 useSettings 挂到 window.__cx，
// 好让现场页第一次打开时自己导入样例文档（源文件不动）。
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, realpathSync, readdirSync, existsSync } from 'node:fs'

const ROOT = process.env.KAIZHI_DESKTOP || '<kaizhi>/desktop' // 拷进仓库时把本机路径换成了占位
const HERE = resolve(import.meta.dirname, '..')
const OUT = join(HERE, 'live')
const modules = realpathSync(join(ROOT, 'node_modules'))
const { build } = await import(pathToFileURL(join(modules, 'vite/dist/node/index.js')).href)
const vue = (await import(pathToFileURL(join(modules, '@vitejs/plugin-vue/dist/index.mjs')).href)).default
const { samplePdf } = await import(pathToFileURL(resolve(ROOT, '../tests/fixtures/pdf.mjs')).href)
const { NOTES, CONVERSATION } = await import(pathToFileURL(join(HERE, 'scripts/live-data.mjs')).href)

// 现场版的样式层：A → AE-1 → AE-2 → AE-2 定稿 → 几何母题 → 交互动画 → 色块的结构词汇 → 「印张」（第七轮）。
export const LAYERS = ['a', 'ae1', 'ae2', 'ae2f', 'geo', 'motion', 'rd', 'tx']
// 文档库的背景循环：各自的 inject.js（自带样式）。src 为空的那一格在开关里灰着，拿到 inject.js 后把路径填上再构建。
const SCRATCH = resolve(HERE, '..')
export const BACKGROUNDS = [
  { id: 'orbit', label: '两心相转', src: join(SCRATCH, 'bg-impl-orbit', 'inject.js') },
  { id: 'diagonal', label: '斜轴透镜', src: join(SCRATCH, 'bg-impl-diagonal', 'inject.js') },
  { id: 'machine', label: '机器造机器', src: join(SCRATCH, 'bg-machines', 'engine', 'inject.js') },
]
await import(pathToFileURL(join(HERE, 'scripts/build-tx.mjs')).href) // css/tx.css 跟着设计稿的 typo.css 重新生成

const expose = {
  name: 'cx-expose-sdk', enforce: 'pre',
  transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('/src/main.ts')) return
    return code + `
import { library as __cxLibrary, importDroppedDocuments as __cxImport } from './sdk/index.ts'
import { useSettings as __cxSettings } from './settings/index.ts'
import { watch as __cxWatch } from 'vue'
;(window as any).__cx = { library: __cxLibrary, importDroppedDocuments: __cxImport, useSettings: __cxSettings, watch: __cxWatch }
`
  },
}

await build({
  configFile: false, root: ROOT, cacheDir: join(HERE, '.cache', 'vite-live'), logLevel: 'warn',
  plugins: [vue(), expose],
  build: { target: 'es2022', outDir: OUT, emptyOutDir: true, reportCompressedSize: false, chunkSizeWarningLimit: 100000 },
})

// 原型样式与脚本
mkdirSync(join(OUT, 'cx'), { recursive: true })
mkdirSync(join(OUT, 'fx'), { recursive: true })
const css = LAYERS.map(name => `/* ==== css/${name}.css ==== */\n` + readFileSync(join(HERE, 'css', `${name}.css`), 'utf8')).join('\n')
for (const name of ['cx-head.js', 'cx.js', 'tx-leaf.js']) copyFileSync(join(HERE, 'live-src', name), join(OUT, 'cx', name))
// 「印张」的图（设计稿 svg/，原样拷贝）
const DESIGN = resolve(HERE, '../reader-design-typo')
mkdirSync(join(OUT, 'cx', 'typo'), { recursive: true })
for (const name of readdirSync(join(DESIGN, 'svg'))) copyFileSync(join(DESIGN, 'svg', name), join(OUT, 'cx', 'typo', name))
// 背景循环
mkdirSync(join(OUT, 'cx', 'bg'), { recursive: true })
// 各家 inject.js 的 gate() 在生产构建里只能跟着旧背景的元素走（拿不到 App 的状态），而旧背景只在设置里「背景动画」开着时才挂；
// 构成主义下要的是「文档库默认就有循环」，所以拷贝时在 gate() 开头接一句：有 window.__CX_BG_GATE 就用它（cx.js 里定义）。
const GATE = /^([ \t]*)function gate\(\) \{\r?\n/m
const backgrounds = BACKGROUNDS.map(({ id, label, src }) => {
  const ready = !!src && existsSync(src)
  if (ready) {
    const code = readFileSync(src, 'utf8')
    if ((code.match(new RegExp(GATE.source, 'gm')) || []).length !== 1) throw new Error(`${src}：找不到唯一的 function gate()，build-live.mjs 要跟着改`)
    writeFileSync(join(OUT, 'cx', 'bg', `${id}.js`), code.replace(GATE, (line, indent) => `${line}${indent}  if (window.__CX_BG_GATE) return window.__CX_BG_GATE() // 现场版接上的（build-live.mjs）\n`))
  }
  return { id, label, ready }
})
writeFileSync(join(OUT, 'cx', 'bg', 'list.js'), `export const BACKGROUNDS = ${JSON.stringify(backgrounds)}
`)
writeFileSync(join(OUT, 'cx', 'data.js'), `export const NOTES = ${JSON.stringify(NOTES)}\nexport const CONVERSATION = ${CONVERSATION.toString()}\n`)
// 样例 PDF：refbook（600 页）和两份短 PDF
copyFileSync(resolve(HERE, '../tC/books/refbook.pdf'), join(OUT, 'fx', 'refbook.pdf'))
writeFileSync(join(OUT, 'fx', 'attention.pdf'), samplePdf(3))
writeFileSync(join(OUT, 'fx', 'probability.pdf'), samplePdf(6))

const htmlPath = join(OUT, 'index.html')
let html = readFileSync(htmlPath, 'utf8')
html = html.replace('<head>', '<head><script src="/cx/cx-head.js"></script>')
html = html.replace('</head>', `<style id="cx-proto">\n${css.replaceAll('</style', '<\\/style')}\n</style><script type="module" src="/cx/cx.js"></script></head>`)
writeFileSync(htmlPath, html)
console.log('built', OUT, `(${LAYERS.join(' + ')}; 背景 ${backgrounds.filter(b => b.ready).map(b => b.label).join(' / ')})`)

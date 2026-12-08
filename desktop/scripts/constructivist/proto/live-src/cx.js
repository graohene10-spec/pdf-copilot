// 现场版的小脚本（原型用；正式实现时这些要写进组件）：
//   S  第一次打开时导入样例文档、写入一段助手对话、切到暖色极简底子（构成主义挂在它上面）。
//   C  设置 → 外观里，把「暖色极简」卡换成「构成主义」卡，放在最后。
//   M5 当前文件标签的斜切块在标签之间滑动（三段：左边线、可伸缩的中段、斜切的右端，只用 transform）。
//   M4 目录当前项的斜切块滑到新位置——只在用户点目录、在目录里按键之后的一秒内滑；
//      读者翻页带动的变化直接就位，不在阅读时播放动画。
//   M8 收藏时，星星周围迸出几块小方块和短杠。
//   R  阅读视图开关（原 / 印张）。
//   B  文档库背景循环开关（只加载选中的那一个）。
//   T  「印张」PDF 页边版：每页印完整页码（tx-leaf.js 生成，挂在页上）。
import { NOTES, CONVERSATION } from './data.js'
import { BACKGROUNDS } from './bg/list.js'
import { leafUris, LEAF_MIN } from './tx-leaf.js'

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const frame = () => new Promise(r => requestAnimationFrame(() => r()))
const waitFor = async (get, tries = 400) => { for (let i = 0; i < tries; i++) { const v = get(); if (v) return v; await frame() } return null }

// ---------------------------------------------------------------- S：样例数据
const SEED = 'cx.live.seed.v1'
async function seed() {
  if (localStorage.getItem(SEED)) return
  const cx = await waitFor(() => window.__cx)
  if (!cx) return
  const { preferences, save, load } = cx.useSettings(); await load()
  const value = JSON.parse(JSON.stringify(preferences.value))
  Object.assign(value.appearance, { style: 'warm', theme: 'light', libraryView: 'grid' })
  value.appearance.manifold.show = true; value.appearance.manifold.reader = false
  await save(value)
  const existing = new Set((await cx.library.list()).map(d => d.name))
  const files = []
  for (const [url, name] of [['/fx/refbook.pdf', 'refbook.pdf'], ['/fx/attention.pdf', '论文精读：Attention Is All You Need.pdf'], ['/fx/probability.pdf', '概率论讲义 · 第二版.pdf']]) {
    if (!existing.has(name)) files.push(new File([await (await fetch(url)).blob()], name, { lastModified: 1 }))
  }
  for (const [name, text] of Object.entries(NOTES)) if (!existing.has(name)) files.push(new File([text], name, { type: 'text/markdown', lastModified: 2 }))
  if (files.length) await cx.importDroppedDocuments(files)
  const docs = await cx.library.list()
  const byName = name => docs.find(d => d.name === name)
  const ref = byName('refbook.pdf')
  if (ref) await cx.library.setSetting('ai.conversations.v1.' + ref.id, CONVERSATION(ref.id))
  // 几张卡片带上阅读进度，让分段进度条有东西可看。
  for (const [name, progress] of [['概率论讲义 · 第二版.pdf', .62], ['线性代数复习提纲.md', .25], ['论文精读：Attention Is All You Need.pdf', 1]]) {
    const doc = byName(name); if (doc) await cx.library.update(doc.id, { progress })
  }
  localStorage.setItem(SEED, '1')
  location.reload()
}

// ---------------------------------------------------------------- C：风格卡
function styleCard(grid) {
  if (grid.querySelector('.style-constructivist')) return
  const warm = grid.querySelector('.style-warm'); if (!warm) return
  const card = warm.cloneNode(true)
  card.classList.remove('style-warm'); card.classList.add('style-constructivist')
  card.setAttribute('aria-label', '构成主义风格')
  const name = card.querySelector('.style-name'); if (name) name.textContent = '构成主义'
  const hint = card.querySelector('small'); if (hint) hint.textContent = '网格、色块与粗黑体'
  card.style.setProperty('--i', String(grid.children.length))
  warm.style.display = 'none'
  grid.append(card)
  card.addEventListener('click', event => { event.preventDefault(); warm.click() })
  const mirror = () => card.setAttribute('aria-checked', warm.getAttribute('aria-checked') || 'false')
  new MutationObserver(mirror).observe(warm, { attributes: true, attributeFilter: ['aria-checked', 'disabled'] }); mirror()
}

// ---------------------------------------------------------------- M5：标签滑块
const tabStates = new WeakMap()
function tabSlider(strip) {
  if (tabStates.has(strip)) return
  const slider = document.createElement('span')
  slider.className = 'cx-tabslider'; slider.setAttribute('aria-hidden', 'true')
  slider.innerHTML = '<i class="l"></i><i class="m"></i><i class="r"></i>'
  strip.prepend(slider)
  const state = { slider, key: '', frame: 0 }
  tabStates.set(strip, state)
  const place = (animate = true) => {
    state.frame = 0
    if (!slider.isConnected) strip.prepend(slider)
    const tab = strip.querySelector(':scope > .file-tab.selected')
    if (!tab) { slider.classList.remove('visible'); strip.classList.remove('cx-sliding'); state.key = ''; return }
    const left = tab.offsetLeft, top = tab.offsetTop, width = tab.offsetWidth, height = tab.offsetHeight
    const key = `${left},${top},${width},${height}`
    if (key === state.key) return
    const first = !slider.classList.contains('visible')
    slider.classList.toggle('instant', first || !animate || reduced.matches)
    slider.style.setProperty('--h', `${height}px`)
    const [l, m, r] = slider.children
    l.style.transform = `translate(${left}px, ${top}px)`
    m.style.transform = `translate(${left + 1}px, ${top}px) scaleX(${Math.max(0, width - 14) / 100})`
    r.style.transform = `translate(${left + width - 14}px, ${top}px)`
    if (first || !animate) void slider.offsetWidth
    slider.classList.remove('instant')
    slider.classList.add('visible'); strip.classList.add('cx-sliding')
    state.key = key
  }
  const schedule = (animate = true) => { if (!state.frame) state.frame = requestAnimationFrame(() => place(animate)) }
  new MutationObserver(() => schedule()).observe(strip, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  new ResizeObserver(() => schedule(false)).observe(strip)
  place(false)
}

// ---------------------------------------------------------------- M4：目录滑块
const outlineStates = new WeakMap()
function outlineSlider(aside) {
  if (outlineStates.has(aside)) return
  const slider = document.createElement('span')
  slider.className = 'cx-outslider'; slider.setAttribute('aria-hidden', 'true')
  aside.prepend(slider); aside.classList.add('cx-has-slider')
  const state = { key: '', touched: 0, frame: 0 }
  outlineStates.set(aside, state)
  const touch = () => { state.touched = performance.now() }
  aside.addEventListener('pointerdown', touch, true); aside.addEventListener('keydown', touch, true)
  const place = () => {
    state.frame = 0
    if (!slider.isConnected) aside.prepend(slider)
    const current = aside.querySelector(':scope > button.current')
    if (!current) { slider.classList.remove('visible'); state.key = ''; return }
    if (getComputedStyle(aside).position === 'static') aside.style.position = 'relative'
    const left = current.offsetLeft, top = current.offsetTop, width = current.offsetWidth, height = current.offsetHeight
    const key = `${left},${top},${width},${height}`
    if (key === state.key) return
    const first = !slider.classList.contains('visible')
    const animate = !first && !reduced.matches && performance.now() - state.touched < 1000
    slider.classList.toggle('instant', !animate)
    slider.style.width = `${width}px`; slider.style.height = `${height}px`
    slider.style.transform = `translate(${left}px, ${top}px)`
    if (!animate) void slider.offsetWidth
    slider.classList.remove('instant'); slider.classList.add('visible')
    state.key = key
  }
  const schedule = () => { if (!state.frame) state.frame = requestAnimationFrame(place) }
  new MutationObserver(schedule).observe(aside, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  new ResizeObserver(() => { state.key = ''; state.touched = 0; schedule() }).observe(aside)
  place()
}

// ---------------------------------------------------------------- M8：收藏迸发
const PARTS = [[0, 'sq'], [45, 'bar'], [90, 'sq'], [135, 'bar'], [180, 'sq'], [225, 'bar'], [270, 'sq'], [315, 'bar']]
function burst(button) {
  if (reduced.matches || !document.documentElement.dataset.cx) return
  const box = button.getBoundingClientRect()
  const host = document.createElement('div')
  host.className = 'cx-burst'; host.setAttribute('aria-hidden', 'true')
  host.style.left = `${box.left + box.width / 2}px`; host.style.top = `${box.top + box.height / 2}px`
  for (const [angle, kind] of PARTS) {
    const part = document.createElement('i'); part.className = kind
    const rad = angle * Math.PI / 180, reach = kind === 'sq' ? 24 : 20
    part.style.setProperty('--dx', `${Math.cos(rad) * reach}px`); part.style.setProperty('--dy', `${Math.sin(rad) * reach}px`)
    part.style.setProperty('--r', `${angle}deg`)
    host.append(part)
  }
  document.body.append(host)
  setTimeout(() => host.remove(), 480)
}
document.addEventListener('click', event => {
  const star = event.target instanceof Element && event.target.closest('.card-star')
  if (!star) return
  const was = star.classList.contains('is-starred')
  // 等 Vue 把 is-starred 换上（收藏写入 IndexedDB 后才刷新），最多等半秒。
  let tries = 0
  const check = () => { if (!star.isConnected) return; if (!was && star.classList.contains('is-starred')) burst(star); else if (++tries < 30) requestAnimationFrame(check) }
  requestAnimationFrame(check)
}, true)

// ---------------------------------------------------------------- R：阅读视图开关（原型用）
// 左下角一个小开关：原 / 印张，点一下立刻换（只换 <html data-cxr>，不重建、不刷新），记在本机。
// 网址里带 ?cxr=0|tx 也行；?cxui=0 把两个开关都藏起来（截图用）。
const noUi = new URLSearchParams(location.search).get('cxui') === '0'
function strengthSwitch() {
  if (document.getElementById('cx-strength') || noUi) return
  const box = document.createElement('div')
  box.id = 'cx-strength'; box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', '原型：阅读视图')
  for (const [value, label, title] of [['0', '原', '上一轮（只提亮颜色，阅读视图不加装饰）'], ['tx', '印张', '印张：阅读区当成一张还没裁切的印张']]) {
    const button = document.createElement('button')
    button.type = 'button'; button.textContent = label; button.title = title; button.dataset.value = value; button.setAttribute('role', 'radio')
    button.addEventListener('click', () => {
      document.documentElement.dataset.cxr = value; try { localStorage.setItem('cx.live.cxr', value) } catch {}
      sync(); if (value === 'tx') for (const stack of document.querySelectorAll('.page-stack')) stackStates.get(stack)?.refresh()
    })
    box.append(button)
  }
  const sync = () => { for (const b of box.children) b.setAttribute('aria-checked', String(b.dataset.value === document.documentElement.dataset.cxr)) }
  sync(); document.body.append(box)
}

// ---------------------------------------------------------------- B：文档库的背景循环（原型用）
// 三个设计各有一个自带样式的 inject.js（挂在 .app-shell 第一个子元素、藏掉旧背景），这里只加载选中的那一个。
// 显示条件由这里定（window.__CX_BG_GATE），不跟着旧背景走。
// 换背景要刷新页面（各家的注入脚本只挂一次）。还没交付的那一格灰着。
const BG_KEY = 'cx.live.bg'
function chosenBackground() {
  const ready = BACKGROUNDS.filter(b => b.ready)
  let id = null; try { id = localStorage.getItem(BG_KEY) } catch {}
  return ready.find(b => b.id === id) || ready[0] || null
}
// 什么时候显示（各家 inject.js 的 gate() 在拷贝时接到这里，见 build-live.mjs）：
//   构成主义下文档库默认就显示——不看设置里「背景动画」开没开，也不看旧背景挂没挂（旧背景一直藏着）；
//   开着文档时不显示，除非「阅读时也显示」开着；管理对话整页盖住时暂停（同应用：盖上 380ms 后才算盖住）。
const COVER_DELAY = 380
let bgCovered = false, bgCoverTimer = 0, bgSettings = null
window.__CX_BG_GATE = () => {
  const shell = document.querySelector('.app-shell')
  if (document.documentElement.dataset.cx !== 'a' || !shell) return { on: false, covered: false }
  const reader = Boolean(bgSettings?.effectiveAppearance.value?.manifold?.reader)
  return { on: !shell.classList.contains('has-reader') || reader, covered: bgCovered }
}
const syncBackground = () => { for (const handle of [window.__orbInjected, window.__dlInjected, window.__mchInjected]) handle?.sync() }
function watchBackground() {
  const root = document.documentElement
  let shell = null
  const check = () => {
    const manager = Boolean(shell?.querySelector(':scope > .cm-page'))
    if (manager && !bgCovered && !bgCoverTimer) bgCoverTimer = setTimeout(() => { bgCoverTimer = 0; bgCovered = true; syncBackground() }, COVER_DELAY)
    if (!manager) { clearTimeout(bgCoverTimer); bgCoverTimer = 0; bgCovered = false }
    syncBackground()
  }
  // 外壳的 class（has-reader = 开着文档）、外壳的子节点（管理对话）、<html> 的 data-cx（换风格）
  const shellObserver = new MutationObserver(check)
  const attach = () => {
    const el = document.querySelector('.app-shell')
    if (el && el !== shell) { shell = el; shellObserver.observe(el, { attributes: true, attributeFilter: ['class'], childList: true }); check() }
  }
  new MutationObserver(attach).observe(document.querySelector('#app') || document.body, { childList: true })
  new MutationObserver(check).observe(root, { attributes: true, attributeFilter: ['data-cx'] })
  attach()
  // 「阅读时也显示」改了（设置里一改就生效）
  waitFor(() => window.__cx).then(cx => {
    if (!cx) return
    bgSettings = cx.useSettings()
    cx.watch(() => bgSettings.effectiveAppearance.value?.manifold?.reader, syncBackground)
    syncBackground()
  })
}
function loadBackground() {
  // 外观设置是应用启动后异步读的：等 <html> 挂上构成主义（data-cx="a"）再加载，只加载一次
  const root = document.documentElement
  if (root.dataset.cx !== 'a') {
    const observer = new MutationObserver(() => { if (root.dataset.cx === 'a') { observer.disconnect(); loadBackground() } })
    observer.observe(root, { attributes: true, attributeFilter: ['data-cx'] })
    return
  }
  if (document.querySelector('script[data-cx-bg]')) return
  const bg = chosenBackground(); if (!bg) return
  watchBackground()
  const script = document.createElement('script')
  script.src = `/cx/bg/${bg.id}.js`; script.dataset.cxBg = bg.id
  document.head.append(script)
}
function backgroundSwitch() {
  if (document.getElementById('cx-bg') || noUi) return
  const current = chosenBackground()?.id
  const box = document.createElement('div')
  box.id = 'cx-bg'; box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', '原型：文档库背景')
  const label = document.createElement('span'); label.textContent = '背景'; box.append(label)
  for (const bg of BACKGROUNDS) {
    const button = document.createElement('button')
    button.type = 'button'; button.textContent = bg.label; button.setAttribute('role', 'radio')
    button.setAttribute('aria-checked', String(bg.id === current))
    if (!bg.ready) { button.disabled = true; button.title = '还没交付' }
    else button.addEventListener('click', () => { if (bg.id === current) return; try { localStorage.setItem(BG_KEY, bg.id) } catch {} ; location.reload() })
    box.append(button)
  }
  document.body.append(box)
}

// ---------------------------------------------------------------- T：「印张」PDF 页边版（每页印完整页码）
// 页边版画在每页自己的边框图上（样式见 tx.css），图由 tx-leaf.js 按页码生成，写在页上的 --tx-leaf-l / --tx-leaf-d。
// 原型里的替身：正式实现时这件事放进 PdfReader.vue。什么时候挂：
//   · 一页渲染好（加上 page-ready）时，给它和前后 3 页挂上；离它 10 页以外的摘掉（内存里只留二三十张）。
//   · 版式变了（缩放、单双页、页面大小不一时量到新尺寸——这些都会改页上的行内样式）时，已挂的重新算一遍：
//     数字在哪边（单页奇左偶右；双页并排时永远在外侧，也不画内侧那一半）、页够不够大（太小时浏览器会把整张图缩小，就不画）。
// 只看页的 class 和 style 两个属性，不看页里面；滚动本身不触发任何脚本（只有应用自己渲染、释放页面时才有事件）。
const stackStates = new WeakMap()
const AROUND = 3, KEEP = 10
function leaves(stack) {
  if (stackStates.has(stack)) return
  const painted = new Map() // 页 → 已挂的样子（边、单双页）；'' = 太小不画
  const slotAt = n => { const slot = stack.children[n - 1]; return slot?.dataset.page === String(n) ? slot : stack.querySelector(`:scope > .page-slot[data-page="${n}"]`) }
  const clear = slot => { slot.style.removeProperty('--tx-leaf-l'); slot.style.removeProperty('--tx-leaf-d'); painted.delete(slot) }
  const paint = slot => {
    const n = Number(slot.dataset.page); if (!n) return
    const justify = slot.style.justifySelf, spread = justify === 'start' || justify === 'end'
    const side = spread ? (justify === 'end' ? 'l' : 'r') : (n % 2 ? 'l' : 'r')
    const fits = parseFloat(slot.style.height) >= LEAF_MIN.height && parseFloat(slot.style.width) >= LEAF_MIN.width
    const key = fits ? `${side}${spread ? '-outer' : ''}` : ''
    if (painted.get(slot) === key) return
    if (!key) { slot.style.removeProperty('--tx-leaf-l'); slot.style.removeProperty('--tx-leaf-d') }
    else { const [light, dark] = leafUris(n, side, !spread); slot.style.setProperty('--tx-leaf-l', light); slot.style.setProperty('--tx-leaf-d', dark); window.__txPaints = (window.__txPaints || 0) + 1 } // 计数只给滚动测试看
    painted.set(slot, key)
  }
  const around = n => {
    for (let k = n - AROUND; k <= n + AROUND; k++) { const slot = slotAt(k); if (slot) paint(slot) }
    for (const slot of [...painted.keys()]) if (!slot.isConnected || Math.abs(Number(slot.dataset.page) - n) > KEEP) clear(slot)
  }
  const relayout = () => { for (const slot of [...painted.keys()]) slot.isConnected ? paint(slot) : painted.delete(slot) }
  const refresh = () => { relayout(); for (const slot of stack.querySelectorAll(':scope > .page-slot.page-ready')) around(Number(slot.dataset.page)) }
  const watched = new WeakSet()
  const observer = new MutationObserver(records => {
    if (document.documentElement.dataset.cxr !== 'tx') return
    const anchors = new Set(); let layout = false
    for (const record of records) {
      if (record.attributeName === 'style') layout = true
      else if (record.target.classList.contains('page-ready')) anchors.add(Number(record.target.dataset.page))
    }
    if (layout) relayout()
    for (const n of anchors) around(n)
  })
  const watch = () => {
    for (const slot of stack.children) if (!watched.has(slot)) { watched.add(slot); observer.observe(slot, { attributes: true, attributeFilter: ['class', 'style'] }) }
    for (const slot of [...painted.keys()]) if (!slot.isConnected) painted.delete(slot)
  }
  new MutationObserver(watch).observe(stack, { childList: true }) // 换了文档：整组页换掉
  stackStates.set(stack, { refresh })
  watch()
  if (document.documentElement.dataset.cxr === 'tx') refresh()
}

// ---------------------------------------------------------------- 统一观察
function scan(root = document) {
  for (const grid of root.querySelectorAll('.style-grid')) styleCard(grid)
  for (const strip of root.querySelectorAll('.tab-strip')) tabSlider(strip)
  for (const aside of root.querySelectorAll('aside.document-outline')) outlineSlider(aside)
  for (const stack of root.querySelectorAll('.page-stack')) leaves(stack)
  strengthSwitch(); backgroundSwitch()
}
let scanning = 0
new MutationObserver(() => { if (!scanning) scanning = requestAnimationFrame(() => { scanning = 0; scan() }) }).observe(document.body, { childList: true, subtree: true })
scan()
loadBackground()
seed()

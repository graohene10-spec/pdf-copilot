// 构成主义的背景画面轮换：浏览器预览里的检查。一次性的浏览器配置，非本机请求一律 abort，不调用任何 AI 模型。
//   node scripts/cx-loops-ui-check.mjs [outDir=artifacts/constructivist/loops] [section…]
// section：each contrast canvas return timer settings reduced covered（不写就全跑）
// 「主人的真实用法」：2576×1378 的窗口、列表视图、分了组的二十多份文档；每个画面浅色、深色各拍一张，自己看图。
// 结果写在 <outDir>/report.json，截图在 <outDir>/*.png。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GPU_ARGS, startVite, launch, newPage, seed, setAppearance, openDoc, toLibrary, openSettings, closeSettings, sleep, settled } from './constructivist/lib.mjs'
import { seedOwnerLibrary } from './constructivist/owner-library.mjs'
import { CX_LOOPS, CX_LOOP_IDS } from '../src/background/loops.ts'

const [outArg, ...only] = process.argv.slice(2)
const OUT = resolve(outArg || 'artifacts/constructivist/loops'); mkdirSync(OUT, { recursive: true })
const SECTIONS = only.length ? only : ['each', 'contrast', 'canvas', 'return', 'timer', 'settings', 'reduced', 'covered']
const WIDE = { width: 2576, height: 1378 }
const ROOTS = { orbit: 'orb-root', diagonal: 'dl-root', subdivide: 'sd-root', machine: 'mch-root',
  register: 'register-root', balance: 'balance-root', sunrise: 'sunrise-root', weave: 'weave-root' }
const NAME = Object.fromEntries(CX_LOOPS.map(item => [item.id, item.name]))
const PERIOD = { orbit: 45, diagonal: 45, subdivide: 72, register: 40, balance: 48, sunrise: 52, weave: 48 } // 一轮多少秒（机器那个按时钟走，另算）
const results = [], errorsAll = []
let blockedAll = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`) }
const save = () => writeFileSync(join(OUT, 'report.json'), JSON.stringify({ passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, blocked: blockedAll, errors: errorsAll, results }, null, 1))
const shot = (page, name, options = {}) => page.screenshot({ path: join(OUT, `${name}.png`), caret: 'hide', ...options })
const tone = theme => theme === 'light' ? '浅色' : '深色'

/** 背景的状态：挂没挂、现在是哪个画面、几层（换画面时短暂两层）、在跑 / 停着的动画 */
const bg = page => page.evaluate(() => {
  const host = document.querySelector('.app-shell > .machine-background')
  if (!host) return { mounted: false }
  const anims = host.getAnimations({ subtree: true })
  return { mounted: true, loop: host.dataset.loop ?? null, layers: host.children.length, roots: [...host.querySelectorAll('.orb-root,.dl-root,.sd-root,.mch-root,.cx-print')].map(e => e.classList[0]),
    running: anims.filter(a => a.playState === 'running').length, paused: anims.filter(a => a.playState === 'paused').length, still: !!host.querySelector('.mch-still') }
})
/** 等到背景放的是 id（不写 id：随便哪个），而且换画面的淡入已经结束（只剩一层） */
const waitLoop = (page, id) => page.waitForFunction(id => { const h = document.querySelector('.app-shell > .machine-background'); return !!h && h.children.length === 1 && (id ? h.dataset.loop === id : !!h.dataset.loop) }, id, { timeout: 20000 })
const only1 = async (page, id) => { await setAppearance(page, { manifold: { loops: [id] } }); await waitLoop(page, id); await sleep(500) }
const savedLoops = page => page.evaluate(async () => { const { useSettings } = await import('/src/settings/index.ts'); return useSettings().preferences.value.appearance.manifold.loops })

/** 字压在背景上的对比度：把字设成透明拍一张，量字框里背景的每个像素和字色的对比度，取最低的 2%（抗锯齿边缘不算）。 */
// 不量 .summary-note：那行「浏览器预览」只在浏览器预览里有，安装版没有。
const TEXT = ['.library-heading h1', '.library-summary > div']
async function textContrast(page) {
  const boxes = await page.evaluate(sels => sels.flatMap(sel => [...document.querySelectorAll(sel)].flatMap((e, i) => {
    const out = [], walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
    for (let n; (n = walker.nextNode());) { if (!n.textContent.trim() || n.parentElement.closest('.heading-count')) continue; const range = document.createRange(); range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width > 2 && r.height > 2) out.push({ key: `${sel}#${i}「${n.textContent.trim().slice(0, 8)}」`, color: getComputedStyle(n.parentElement).color, box: [r.left, r.top, r.width, r.height] }) }
    return out
  })), TEXT)
  return contrastOf(page, boxes, `${TEXT.join(',')}, ${TEXT.map(x => x + ' *').join(',')} { color: transparent !important; } .library-summary svg { visibility: hidden }`)
}
/** 文档库里没垫底色、直接压在背景上的字：从字往上找到 .library-view，一路都没有不透明的底。给这些字的父元素打上 data-cx-probe。 */
const canvasTexts = page => page.evaluate(() => {
  const view = document.querySelector('.library-view'); if (!view) return []
  document.querySelectorAll('[data-cx-probe]').forEach(e => e.removeAttribute('data-cx-probe'))
  const alpha = text => { if (!text || text === 'transparent') return 0; const n = text.match(/[\d.]+/g)?.map(Number) ?? []; return text.includes('/') ? n[n.length - 1] : text.startsWith('rgba') ? n[3] : 1 }
  const backed = el => { for (let e = el; e && e !== view; e = e.parentElement) { const cs = getComputedStyle(e); if (alpha(cs.backgroundColor) > .5 || cs.backgroundImage !== 'none') return true } return false }
  const out = [], walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
  for (let n; (n = walker.nextNode());) {
    const el = n.parentElement, text = n.textContent.trim()
    if (!text || el.closest('.summary-note') || backed(el)) continue // .summary-note 只在浏览器预览里有
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || !el.checkVisibility?.({ checkOpacity: true })) continue
    const range = document.createRange(); range.selectNodeContents(n)
    for (const r of range.getClientRects()) if (r.width > 2 && r.height > 2 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth) {
      el.setAttribute('data-cx-probe', ''); out.push({ key: `${el.closest('[class]')?.classList[0] ?? el.tagName.toLowerCase()}「${text.slice(0, 10)}」`, color: cs.color, box: [r.left, r.top, r.width, r.height] })
    }
  }
  return out
})
const canvasContrast = async page => contrastOf(page, await canvasTexts(page), '[data-cx-probe] { color: transparent !important; -webkit-text-fill-color: transparent !important; }')
async function contrastOf(page, boxes, hide) {
  await page.addStyleTag({ content: hide }).then(tag => tag.evaluate(t => t.id = 'cx-hide'))
  await sleep(120)
  const png = await page.screenshot()
  await page.evaluate(() => document.getElementById('cx-hide')?.remove())
  return page.evaluate(async ({ png, boxes }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode()
    const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0)
    const lum = ([r, g2, b]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(g2) + .0722 * f(b) }
    return boxes.map(({ key, color, box }) => {
      const rgb = color.match(/[\d.]+/g).slice(0, 3).map(Number), L1 = lum(rgb)
      const [x, y, w, h] = box.map(Math.round); if (w < 2 || h < 2) return { key, ratio: null }
      const data = g.getImageData(x, y, w, h).data, rs = []
      for (let i = 0; i < data.length; i += 4) { const L2 = lum([data[i], data[i + 1], data[i + 2]]); rs.push((Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05)) }
      rs.sort((a, b) => a - b)
      return { key, ratio: +rs[Math.floor(rs.length * .02)].toFixed(2), min: +rs[0].toFixed(2) }
    })
  }, { png: png.toString('base64'), boxes })
}
/** 把背景里的动画停住、整体拨到「停住那一刻 + ms」；ms 为 null 时放开接着走。使用固定周期的画面可以这样逐帧看，机器那个不行（它按时钟排画布）。 */
const scrub = (page, ms) => page.evaluate(ms => {
  const host = document.querySelector('.app-shell > .machine-background'); window.__loopBase ??= new Map()
  for (const a of host.getAnimations({ subtree: true })) {
    if (ms == null) { a.play(); continue }
    if (!window.__loopBase.has(a)) { a.pause(); window.__loopBase.set(a, Number(a.currentTime) || 0) }
    a.currentTime = window.__loopBase.get(a) + ms
  }
  if (ms == null) window.__loopBase = undefined
}, ms)

const { server, origin } = await startVite(Number(process.env.CX_PORT || process.env.UI_CHECK_PORT || 1501))
const browser = await launch(GPU_ARGS)
async function session({ owner = false, ...options } = {}, appearance = {}) {
  const s = await newPage(browser, { origin, ...options })
  await s.page.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })); if (!localStorage.getItem('tour.v1')) localStorage.setItem('tour.v1', JSON.stringify({ done: [], hidden: true })) } catch {} })
  await s.page.goto(origin)
  if (owner) { await seedOwnerLibrary(s.page); await s.page.reload(); await s.page.locator('.app-shell').waitFor() }
  else await seed(s.page, { style: 'warm', manifold: true })
  await toLibrary(s.page)
  await setAppearance(s.page, { style: 'constructivist', theme: 'light', libraryView: 'list', ...appearance })
  return s
}
async function done(s) { errorsAll.push(...s.errors); blockedAll += s.blocked.length; await s.context.close() }

try {
  // ---------------------------------------------------------------- 每个画面：大窗口、主人的文档库
  if (['each', 'contrast', 'canvas', 'frames', 'return'].some(name => SECTIONS.includes(name))) {
    const s = await session({ owner: true, ...WIDE }), { page } = s
    if (SECTIONS.includes('each')) {
      for (const id of CX_LOOP_IDS) {
        await only1(page, id)
        let m = await bg(page)
        check(`画面「${NAME[id]}」：只勾它就只放它，在动`, m.mounted && m.loop === id && m.layers === 1 && m.roots.join() === ROOTS[id] && m.running > 0, m)
        for (const theme of ['light', 'dark']) {
          await setAppearance(page, { theme, libraryView: 'list' }); await sleep(1800)
          await shot(page, `${id}-${tone(theme)}-列表`)
          if (theme === 'light') { await setAppearance(page, { libraryView: 'grid' }); await sleep(1500); await shot(page, `${id}-浅色-卡片`); await setAppearance(page, { libraryView: 'list' }) }
        }
        await setAppearance(page, { theme: 'light' })
        // 过几秒再拍一张：确认画面真的在走
        const a = await page.screenshot({ clip: { x: WIDE.width - 1100, y: 100, width: 1100, height: 1200 } }); await sleep(3000)
        const b = await page.screenshot({ clip: { x: WIDE.width - 1100, y: 100, width: 1100, height: 1200 } })
        check(`画面「${NAME[id]}」：隔 3 秒画面变了`, !a.equals(b))
      }
      save()
    }
    // ------------------------------------------------------------ 压在背景上的字
    if (SECTIONS.includes('contrast')) {
      // 画面靠右、随窗口大小缩放，压到字的地方各不相同：大窗口、普通窗口、窄窗口各量一遍
      // 临时只量几种：CX_SIZES=1100x760,1000x680  CX_ONLY=orbit,diagonal
      const sizes = process.env.CX_SIZES ? process.env.CX_SIZES.split(',').map(text => { const [width, height] = text.split('x').map(Number); return { width, height } }) : [WIDE, { width: 1440, height: 900 }, { width: 1100, height: 760 }, { width: 1000, height: 680 }]
      const ids = process.env.CX_ONLY ? CX_LOOP_IDS.filter(id => process.env.CX_ONLY.split(',').includes(id)) : CX_LOOP_IDS
      for (const size of sizes) for (const id of ids) for (const theme of ['light', 'dark']) {
        await page.setViewportSize(size); await sleep(400)
        await only1(page, id); await setAppearance(page, { theme, libraryView: 'list' }); await sleep(1500); await page.mouse.move(size.width - 10, size.height - 10)
        const worst = {}; let samples = 0
        const take = async at => { for (const r of await textContrast(page)) if (r.ratio != null && (!worst[r.key] || r.ratio < worst[r.key].ratio)) worst[r.key] = { ...r, at }; samples++ }
        if (id === 'machine') for (let i = 0; i < 6; i++) { await take(i); await sleep(6000) } // 机器按时钟走，只能等；完整的 5.5 分钟在 constructivist-ui-check.mjs 的 contrast 里
        else { for (let ms = 0; ms <= PERIOD[id] * 1000 + 1000; ms += PERIOD[id] * 1000 / 36) { await scrub(page, ms); await take(Math.round(ms)) } await scrub(page, null) } // 一轮里看 37 帧
        const lowest = Math.min(...Object.values(worst).map(w => w.ratio))
        check(`对比度（${NAME[id]}，${tone(theme)}，${size.width}×${size.height}）：文档库标题、统计行压在背景上，最深的一帧也 ≥ 4.5`, lowest >= 4.5, { samples, lowest, worst })
        if (size.width < WIDE.width) await shot(page, `${id}-${tone(theme)}-${size.width}x${size.height}`)
        save()
      }
      await page.setViewportSize(WIDE); await setAppearance(page, { theme: 'light' })
    }
    // ------------------------------------------------------------ 别的直接压在背景上的字
    if (SECTIONS.includes('canvas')) {
      // 列表、卡片有自己的底；搜不到东西时的那几行字、「按最近阅读排列」那一行没有，画面会从它们后面过。
      const sizes = process.env.CX_SIZES ? process.env.CX_SIZES.split(',').map(text => { const [width, height] = text.split('x').map(Number); return { width, height } }) : [WIDE, { width: 1440, height: 900 }, { width: 1100, height: 760 }, { width: 1000, height: 680 }]
      const ids = process.env.CX_ONLY ? CX_LOOP_IDS.filter(id => process.env.CX_ONLY.split(',').includes(id)) : CX_LOOP_IDS
      const themes = process.env.CX_THEMES ? process.env.CX_THEMES.split(',') : ['light', 'dark']
      const STATES = {
        搜不到: async () => { await page.locator('.library-search input').fill('zzqqxx 找不到'); await page.locator('.library-empty h2').waitFor() },
        最近阅读: async () => { await page.locator('.library-search input').fill(''); await page.locator('.app-sidebar button', { hasText: '最近阅读' }).first().click(); await page.locator('.library-list-heading').waitFor() },
      }
      for (const size of sizes) for (const id of ids) for (const theme of themes) for (const [state, enter] of Object.entries(STATES)) {
        await page.setViewportSize(WIDE); await enter() // 侧栏在大窗口里一定在，先进到那个状态再缩窗口
        await page.setViewportSize(size); await sleep(300)
        await only1(page, id); await setAppearance(page, { theme, libraryView: 'list' }); await sleep(1200); await page.mouse.move(size.width - 10, size.height - 10)
        const worst = {}; let samples = 0
        const take = async at => { for (const r of await canvasContrast(page)) if (r.ratio != null && (!worst[r.key] || r.ratio < worst[r.key].ratio)) worst[r.key] = { ...r, at }; samples++ }
        if (id === 'machine') for (let i = 0; i < 3; i++) { await take(i); await sleep(4000) }
        else { for (let ms = 0; ms <= PERIOD[id] * 1000; ms += PERIOD[id] * 1000 / 18) { await scrub(page, ms); await take(Math.round(ms)) } await scrub(page, null) }
        const lowest = Math.min(...Object.values(worst).map(w => w.ratio))
        const low = Object.fromEntries(Object.entries(worst).filter(([, w]) => w.ratio < 4.5).map(([k, w]) => [k, [w.ratio, w.at]]))
        check(`压在背景上的字（${state}，${NAME[id]}，${tone(theme)}，${size.width}×${size.height}）：最深的一帧也 ≥ 4.5`, lowest >= 4.5, { samples, lowest, texts: Object.keys(worst), low })
        if (theme === 'light' || Object.keys(low).length) await shot(page, `字-${state}-${id}-${tone(theme)}-${size.width}x${size.height}`)
        save()
      }
      await page.setViewportSize(WIDE); await page.locator('.library-search input').fill(''); await page.locator('.app-sidebar button', { hasText: '全部文档' }).first().click()
      await setAppearance(page, { theme: 'light' })
    }
    // ------------------------------------------------------------ 一轮里均匀取 12 帧，拼图用（只在点名时跑：frames）
    if (SECTIONS.includes('frames')) {
      for (const id of CX_LOOP_IDS.filter(id => PERIOD[id])) for (const theme of process.env.CX_THEMES ? process.env.CX_THEMES.split(',') : ['light']) {
        await only1(page, id); await setAppearance(page, { theme, libraryView: 'list' }); await sleep(1200); await page.mouse.move(WIDE.width - 10, WIDE.height - 10)
        for (let i = 0; i < 12; i++) { await scrub(page, PERIOD[id] * 1000 * i / 12); await sleep(150); await page.screenshot({ path: join(OUT, `帧-${id}-${tone(theme)}-${String(i).padStart(2, '0')}.png`) }) }
        await scrub(page, null)
      }
      await setAppearance(page, { theme: 'light' })
    }
    // ------------------------------------------------------------ 回到文档库就换一个
    if (SECTIONS.includes('return')) {
      await setAppearance(page, { manifold: { loops: CX_LOOP_IDS } }); await waitLoop(page); await sleep(400)
      const seen = [(await bg(page)).loop]
      for (let round = 0; round < 6; round++) {
        await openDoc(page, '数学物理方法.pdf', { outline: false, assistant: false })
        if (round === 0) check('打开文档：背景摘掉', !(await bg(page)).mounted)
        await toLibrary(page); await waitLoop(page); seen.push((await bg(page)).loop)
      }
      check('全勾上：每次回到文档库都换一个画面（和上一次不同）', seen.every((id, i) => i === 0 || id !== seen[i - 1]), seen.map(id => NAME[id]).join(' → '))
      const before = (await bg(page)).loop
      await page.reload(); await page.locator('.app-shell').waitFor(); await toLibrary(page); await waitLoop(page)
      const after = (await bg(page)).loop
      check('重新启动后，放的也不是上次最后那个', after && after !== before, `${NAME[before]} → ${NAME[after]}`)
      await setAppearance(page, { manifold: { loops: ['machine', 'orbit'] } }); await waitLoop(page)
      const pair = []
      for (let round = 0; round < 4; round++) { await openDoc(page, '数学物理方法.pdf', { outline: false, assistant: false }); await toLibrary(page); await waitLoop(page); pair.push((await bg(page)).loop) }
      check('只勾两个：两个来回换，没勾的不出现', pair.every(id => id === 'machine' || id === 'orbit') && pair.every((id, i) => i === 0 || id !== pair[i - 1]), pair.map(id => NAME[id]).join(' → '))
      save()
    }
    await done(s); save()
  }

  // ---------------------------------------------------------------- 停在文档库不动：4–8 分钟换一个
  if (SECTIONS.includes('timer')) {
    const s = await session({ width: 1440, height: 900 }), { page } = s
    await page.clock.install()
    await setAppearance(page, { manifold: { loops: ['orbit'] } }); await waitLoop(page, 'orbit')
    await setAppearance(page, { manifold: { loops: CX_LOOP_IDS } }); await sleep(600) // 名单变了：重新计时（这回是装了假时钟之后排的）
    check('名单里加了别的画面：现在放的没被取消，不马上换', (await bg(page)).loop === 'orbit')
    await page.clock.fastForward('03:58'); await sleep(1500)
    check('不到 4 分钟：不换', (await bg(page)).loop === 'orbit', await bg(page))
    await page.clock.fastForward('04:04'); await sleep(400)
    const mid = await bg(page)
    await page.waitForFunction(() => { const h = document.querySelector('.app-shell > .machine-background'); return h.dataset.loop !== 'orbit' && h.children.length === 1 }, null, { timeout: 15000 }).catch(() => {})
    const m = await bg(page)
    check('过了 8 分钟：换成另一个画面，旧的淡出后销毁（只剩一层）', m.loop && m.loop !== 'orbit' && m.layers === 1 && m.roots.length === 1, { 换的时候: mid, 之后: m })
    const second = m.loop
    await page.clock.fastForward('08:02'); await sleep(400)
    await page.waitForFunction(was => { const h = document.querySelector('.app-shell > .machine-background'); return h.dataset.loop !== was && h.children.length === 1 }, second, { timeout: 15000 }).catch(() => {})
    check('再过 8 分钟：又换一个', (await bg(page)).loop !== second, `${NAME[second]} → ${NAME[(await bg(page)).loop]}`)
    await setAppearance(page, { manifold: { loops: ['diagonal'] } }); await waitLoop(page, 'diagonal')
    await page.clock.fastForward('09:00'); await sleep(1200)
    const one = await bg(page)
    check('只勾一个：到点也不换', one.loop === 'diagonal' && one.layers === 1, one)
    await done(s); save()
  }

  // ---------------------------------------------------------------- 设置里的名单
  if (SECTIONS.includes('settings')) {
    for (const theme of ['light', 'dark']) {
      const s = await session({ width: 1440, height: 900, colorScheme: theme }, { theme }), { page } = s
      await setAppearance(page, { manifold: { loops: CX_LOOP_IDS } }); await waitLoop(page)
      let dialog = await openSettings(page, '外观')
      const list = dialog.locator('.scene-list.loops'), items = list.locator('.scene-item')
      await list.scrollIntoViewIfNeeded(); await sleep(400)
      const state = async () => ({ names: await items.evaluateAll(all => all.map(e => e.textContent.trim())), on: await items.evaluateAll(all => all.map(e => e.getAttribute('aria-pressed') === 'true')), count: (await list.locator('.scene-list-head small').textContent()).trim(), button: (await list.locator('.scene-list-head button').textContent()).trim() })
      let st = await state()
      if (theme === 'light') {
        check('设置：构成主义下有「轮换的画面」，列出全部画面，默认全勾', st.names.join() === CX_LOOPS.map(item => item.name).join() && st.on.every(Boolean) && st.count === `${CX_LOOPS.length} / ${CX_LOOPS.length}` && st.button === '只留一个', st)
        check('设置：没有流形的那张名单', await dialog.locator('.scene-list:not(.loops)').count() === 0)
        const fit = await items.evaluateAll(all => all.map(e => ({ name: e.textContent.trim(), cut: e.scrollWidth > e.clientWidth + 1 })))
        check('设置：画面的名字都显示得全', fit.every(f => !f.cut), fit)
      }
      await shot(page, `设置-${tone(theme)}`)
      await shot(page, `设置-${tone(theme)}-名单`, { clip: await list.boundingBox().then(b => ({ x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 90), width: b.width + 48, height: b.height + 130 })) })
      // 只记录缩略图内的几何读取。把原来的数万次路径采样、以及再次悬停时的重复解析都挡住。
      await page.evaluate(() => {
        window.machineReads = { boxes: 0, samples: 0 }
        for (const [prototype, name, key] of [[SVGGeometryElement.prototype, 'getPointAtLength', 'samples'], [SVGGraphicsElement.prototype, 'getBBox', 'boxes']]) {
          const original = prototype[name]
          prototype[name] = function (...args) {
            if (this.closest('.scene-peek')) window.machineReads[key]++
            return original.apply(this, args)
          }
        }
      })
      // 悬停出缩略图（活的）
      for (const [index, loop] of CX_LOOPS.entries()) {
        await items.nth(index).hover(); const peek = page.locator('.scene-peek').last() // 换到下一项的那一瞬间新旧两张都在
        await peek.waitFor(); await page.waitForFunction(id => { const all = document.querySelectorAll('.scene-peek'); return all.length === 1 && all[0].querySelector('.machine-background.preview')?.dataset.loop === id }, loop.id, { timeout: 15000 }).catch(() => {})
        await sleep(900)
        const p = await page.evaluate(root => { const figure = [...document.querySelectorAll('.scene-peek')].at(-1), host = figure.querySelector('.machine-background.preview'), box = figure.getBoundingClientRect(), inner = host?.querySelector('.' + root)?.getBoundingClientRect()
          return { loop: host?.dataset.loop, root: !!inner, fills: !!inner && Math.abs(inner.width - host.clientWidth) < 1 && Math.abs(inner.height - host.clientHeight) < 1, box: [Math.round(box.width), Math.round(box.height)], caption: figure.querySelector('figcaption')?.textContent } }, ROOTS[loop.id])
        if (theme === 'light') check(`设置：鼠标停在「${loop.name}」上，旁边浮出它的缩略图`, p.loop === loop.id && p.root && p.fills && p.caption === loop.name, p)
        if (loop.id === 'machine') {
          const info = await peek.locator('.mch-root').evaluate(el => ({
            palette: el.dataset.palette, running: el.getAnimations({ subtree: true }).some(a => a.playState === 'running'),
            ...window.machineReads,
          }))
          check(`机器缩略图（${tone(theme)}）使用红黑白动态画面，不逐点采样`, info.palette === 'mono' && info.running && !info.samples, info)
        }
        await shot(page, `缩略图-${tone(theme)}-${loop.id}`, { clip: await peek.boundingBox() })
      }
      await page.evaluate(() => { window.machineReads = { boxes: 0, samples: 0 } })
      await items.nth(CX_LOOP_IDS.indexOf('machine')).hover()
      await page.locator('.scene-peek .mch-root canvas').first().waitFor({ state: 'attached' })
      const reads = await page.evaluate(() => window.machineReads)
      check(`机器缩略图（${tone(theme)}）再次悬停复用几何`, !reads.boxes && !reads.samples, reads)
      await page.mouse.move(700, 20); await sleep(400)
      if (theme === 'light') {
        check('设置：鼠标移开，缩略图收起', await page.locator('.scene-peek').count() === 0)
        const shownNow = (await bg(page)).loop, at = CX_LOOP_IDS.indexOf(shownNow)
        await items.nth(at).click(); st = await state()
        check('设置：点一下取消一个', st.on[at] === false && st.count === `${CX_LOOPS.length - 1} / ${CX_LOOPS.length}` && st.button === '全选', st)
        await closeSettings(page, true); await sleep(1500)
        await page.waitForFunction(was => { const h = document.querySelector('.app-shell > .machine-background'); return h?.dataset.loop !== was && h?.children.length === 1 }, shownNow, { timeout: 15000 }).catch(() => {})
        const now = await bg(page)
        check('设置：正在放的画面被取消，保存后马上换成别的', now.loop && now.loop !== shownNow && now.layers === 1, { 取消的: shownNow, 现在: now.loop })
        check('设置：名单存下来了', (await savedLoops(page)).join() === CX_LOOP_IDS.filter(id => id !== shownNow).join(), await savedLoops(page))
        await page.reload(); await page.locator('.app-shell').waitFor(); await toLibrary(page); await waitLoop(page)
        check('设置：重新启动后名单还在，放的是勾着的', (await savedLoops(page)).join() === CX_LOOP_IDS.filter(id => id !== shownNow).join() && (await bg(page)).loop !== shownNow, { 名单: await savedLoops(page), 现在: (await bg(page)).loop })
        dialog = await openSettings(page, '外观'); await list.scrollIntoViewIfNeeded()
        await list.locator('.scene-list-head button').click(); st = await state()
        check('设置：「全选」全勾上', st.on.every(Boolean) && st.button === '只留一个', st)
        await list.locator('.scene-list-head button').click(); st = await state()
        check('设置：「只留一个」只剩第一个', st.on.filter(Boolean).length === 1 && st.on[0] && st.count === `1 / ${CX_LOOPS.length}`, st)
        await items.nth(0).click(); st = await state()
        check('设置：最后一个取消不掉（至少留一个）', st.on.filter(Boolean).length === 1 && st.on[0], st)
        await dialog.getByLabel('背景动画', { exact: true }).uncheck(); await sleep(300)
        const off = await list.evaluate(e => ({ dim: e.classList.contains('off'), disabled: [...e.querySelectorAll('button')].every(b => b.disabled) }))
        check('设置：关掉「背景动画」，名单变灰、点不了', off.dim && off.disabled, off)
        await closeSettings(page, false)
      }
      await done(s); save()
    }
  }

  // ---------------------------------------------------------------- 减少动态效果
  if (SECTIONS.includes('reduced')) {
    const s = await session({ width: 1440, height: 900, reducedMotion: 'reduce' }), { page } = s
    for (const id of CX_LOOP_IDS) {
      await only1(page, id)
      const m = await bg(page)
      check(`减少动态效果：「${NAME[id]}」是静止的一帧`, m.loop === id && m.layers === 1 && m.running === 0, m)
      await shot(page, `减少动态-${id}`)
    }
    await page.clock.install()
    await setAppearance(page, { manifold: { loops: CX_LOOP_IDS } }); await sleep(600)
    const was = (await bg(page)).loop
    await page.clock.fastForward('09:00'); await sleep(1200)
    check('减少动态效果：到点也不换画面', (await bg(page)).loop === was && (await bg(page)).layers === 1, await bg(page))
    await done(s); save()
  }

  // ---------------------------------------------------------------- 整页盖住时暂停
  if (SECTIONS.includes('covered')) {
    const s = await session({ width: 1440, height: 900 }), { page } = s
    for (const id of CX_LOOP_IDS) {
      await only1(page, id)
      await openSettings(page, '记忆'); await page.locator('.mem-head button', { hasText: '管理对话' }).click(); await page.locator('.cm-page').waitFor(); await sleep(1500)
      let m = await bg(page); check(`「${NAME[id]}」：管理对话整页盖住时暂停（在跑的动画 0）`, m.mounted && m.running === 0 && m.paused > 0, m)
      await page.locator('.cm-tools .cm-tool', { hasText: '返回' }).click(); await page.locator('.cm-page').waitFor({ state: 'detached' }); await sleep(1000)
      m = await bg(page); check(`「${NAME[id]}」：关掉管理对话接着走`, m.running > 0, m)
      if (await page.getByRole('dialog', { name: '设置', exact: true }).count()) await closeSettings(page, false)
    }
    await setAppearance(page, { manifold: { show: false } }); await sleep(800)
    check('关掉「背景动画」：什么画面都不挂', !(await bg(page)).mounted)
    await done(s); save()
  }
  check('整个过程没有报错', errorsAll.length === 0, errorsAll.slice(0, 6))
} catch (error) {
  check('检查脚本本身出错', false, String(error?.stack || error).slice(0, 1500))
} finally {
  save(); await browser.close(); await server.close()
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} passed; blocked ${blockedAll}; errors ${errorsAll.length}`)
  process.exit(failed ? 1 : 0)
}

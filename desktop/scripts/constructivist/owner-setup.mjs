// 按真实用法截图：很大的窗口、列表和卡片两种视图、分了组的二十多份文档、浅色和深色。
// 发任何外观改动前跑一遍，自己看图：小窗口、几份样例文档上好看，不等于这里好看。
// node scripts/constructivist/owner-setup.mjs <输出目录> [端口] [风格,风格…] [宽x高] [另加的样式文件]
// 最后一项：比较几种做法时用，把一个样式文件临时加到页面上再截图。
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GPU_ARGS, launch, newPage, setAppearance, settled, sleep, startVite, toLibrary } from './lib.mjs'
import { seedOwnerLibrary } from './owner-library.mjs'

const [out = 'artifacts/constructivist/owner-setup', port = '1501', styles = 'constructivist', size = '2576x1378', variant = ''] = process.argv.slice(2)
const [width, height] = size.split('x').map(Number)
mkdirSync(resolve(out), { recursive: true })

const { server, origin } = await startVite(+port)
const browser = await launch(GPU_ARGS)
try {
  const { page, errors } = await newPage(browser, { origin, width, height })
  await page.goto(origin)
  await seedOwnerLibrary(page)
  // 先不关教程小窗：隔几秒拍一次右下角，看它是不是一直有画面。
  await page.reload(); await page.locator('.app-shell').waitFor(); await toLibrary(page)
  await setAppearance(page, { style: styles.split(',')[0], theme: 'light', libraryView: 'list' })
  for (let shot = 1; shot <= 4; shot++) {
    await sleep(2600)
    const box = await page.locator('.tour.mini .tour-dialog').boundingBox().catch(() => null)
    if (box) await page.screenshot({ path: join(resolve(out), `教程小窗-${shot}.png`), clip: box })
  }
  await page.evaluate(() => localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })))
  await page.reload(); await page.locator('.app-shell').waitFor(); await toLibrary(page)
  if (variant) await page.addStyleTag({ content: readFileSync(variant, 'utf8') })
  for (const style of styles.split(',')) for (const theme of ['light', 'dark']) for (const view of ['list', 'grid']) {
    await setAppearance(page, { style, theme, libraryView: view })
    await settled(page); await sleep(2500)
    await page.screenshot({ path: join(resolve(out), `${style}-${theme === 'light' ? '浅色' : '深色'}-${view === 'list' ? '列表' : '卡片'}.png`) })
  }
  // 细节：整屏截图看不清 1–4 像素的东西，下面按原大小截局部，再量几样东西。只看第一种风格。
  const first = styles.split(',')[0], shot = (name, clip) => page.screenshot({ path: join(resolve(out), name), clip })
  const card = name => page.locator('.document-card', { has: page.locator('h3', { hasText: name }) }).first()
  for (const theme of ['light', 'dark']) {
    const tone = theme === 'light' ? '浅色' : '深色'
    await setAppearance(page, { style: first, theme, libraryView: 'list' }); await settled(page); await sleep(1500)
    await shot(`细节-${tone}-列表-左.png`, { x: 232, y: 216, width: 1180, height: 640 })
    await shot(`细节-${tone}-列表-右.png`, { x: width - 1000, y: 216, width: 1000, height: 640 })
    await card('经典力学习题选').hover(); await sleep(500)
    await shot(`细节-${tone}-列表-悬停-左.png`, { x: 232, y: 216, width: 1180, height: 640 })
    await shot(`细节-${tone}-列表-悬停-右.png`, { x: width - 1000, y: 216, width: 1000, height: 640 })
    await page.mouse.move(width / 2, 8)
    if (theme === 'light') {
      console.log('列表各行：' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.document-collection.list > .document-card')].slice(0, 14).map(row => {
        const box = row.getBoundingClientRect(), star = row.querySelector('.card-star'), at = star.getBoundingClientRect(), cover = row.querySelector('.document-cover').getBoundingClientRect(), bin = row.querySelector('.card-remove').getBoundingClientRect()
        return { 名: row.querySelector('h3')?.textContent.slice(0, 8), 行高: Math.round(box.height), 封面: [Math.round(cover.width), Math.round(cover.height)], 图: !!row.querySelector('.cover-image'), 星离行右: Math.round(box.right - at.right), 星离行顶: Math.round(at.top - box.top), 星宽: Math.round(at.width), 星显: getComputedStyle(star).opacity, 星点得到: star.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)), 删离行右: Math.round(box.right - bin.right) }
      })), null, 0))
      await card('数学物理方法').click({ modifiers: ['Control'] }); await card('大学物理实验').click({ modifiers: ['Control'] }); await page.mouse.move(width / 2, 8); await sleep(500)
      await shot(`细节-${tone}-列表-选中.png`, { x: 232, y: 216, width: 1180, height: 640 })
      await page.keyboard.press('Escape'); await sleep(300)
      await card('待读清单').focus(); await page.keyboard.press('F2'); await sleep(500)
      await shot(`细节-${tone}-列表-改名.png`, { x: 232, y: 216, width: 1180, height: 400 })
      await page.keyboard.press('Escape'); await sleep(300)
    }
    await setAppearance(page, { style: first, theme, libraryView: 'grid' }); await settled(page); await sleep(1500)
    await shot(`细节-${tone}-卡片.png`, { x: 232, y: 200, width: 1500, height: 700 })
    await shot(`细节-${tone}-卡片-右.png`, { x: width - 1200, y: 200, width: 1200, height: 700 })
    if (theme === 'light') console.log('卡片视图的组名：' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.document-collection.grid .group-name')].map(chip => {
      const heading = chip.closest('.group-heading'), first = heading.nextElementSibling
      const box = heading.getBoundingClientRect(), star = first.querySelector('.card-star').getBoundingClientRect(); let shown = true
      for (let up = heading.parentElement; up && shown; up = up.parentElement) { const clip = getComputedStyle(up).overflow !== 'visible', area = up.getBoundingClientRect(); if (clip && (box.top < area.top - .5 || box.left < area.left - .5 || box.bottom > area.bottom + .5 || box.right > area.right + .5)) shown = false }
      return { 名: chip.textContent, 位置: [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)], 没被裁: shown, 对齐: Math.abs(box.left - first.getBoundingClientRect().left) <= 1, 不压星标: box.bottom <= star.top, 长名截断: chip.scrollWidth > chip.clientWidth + 1 }
    }))))
  }
  await shot('侧栏.png', { x: 0, y: 0, width: 232, height })
  if (errors.length) console.log('页面报错：\n' + [...new Set(errors)].slice(0, 8).join('\n'))
  console.log('截图在', out)
} finally { await browser.close(); await server.close() }

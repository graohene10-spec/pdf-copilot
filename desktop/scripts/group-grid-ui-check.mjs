// 首组只有一张卡，未分组文档另起一排。用实际列数校验排序，避免把首排张数当成列数。
import { STYLES, startVite, launch, GPU_ARGS, session, setAppearance, settled, output } from './ui-regressions/lib.mjs'

const { check, save, failed } = output('../.astra/out/group-grid')
const { server, origin } = await startVite(Number(process.argv[3] || 1644))
const browser = await launch(GPU_ARGS)
const group = '二〇二六年秋季学期李群与李代数讨论班的全部讲义、习题解答与参考资料汇编'
const order = 'ABCDEFGHIJK'

async function fixture(page, style) {
  await page.locator('.app-shell').waitFor()
  await page.evaluate(async ({ group, order }) => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    for (const doc of await library.list()) await library.remove(doc.id)
    const docs = await importDroppedDocuments([...order].map(name => new File([name], name + '.md')))
    await library.setSetting('library.order.v1', JSON.stringify(docs.map(doc => doc.id)))
    await library.setSetting('library.groups.v1', JSON.stringify({
      groups: [{ id: 'one', name: group }], members: { [docs[0].id]: 'one' },
    }))
    const [temp] = await importDroppedDocuments([new File(['T'], 'T.md')], 'temporary')
    await library.setSetting('bookmarks.v1.' + temp.id, JSON.stringify([
      { id: temp.id, name: '书签', position: { line: 1, progress: 0 }, createdAt: Date.now() },
    ]))
  }, { group, order })
  await setAppearance(page, { style, libraryView: 'grid', manifold: { show: false } })
  await page.reload()
  await page.locator('.document-collection.grid > .group-heading + .grouped').waitFor()
  await settled(page)
}

async function arrange(page, style) {
  const root = page.locator('.document-collection.grid')
  const card = name => root.locator(`.document-card[aria-label="打开 ${name}.md"]`)
  const names = async (filter = '') => (await root.locator('.document-card' + filter + ' h3').allTextContents()).join('')
  const layout = await root.evaluate(grid => {
    const [a, b, c] = grid.querySelectorAll('.document-card')
    return {
      cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      newRow: b.offsetLeft === a.offsetLeft && b.offsetTop >= a.offsetTop + a.offsetHeight,
      aligned: b.offsetTop === c.offsetTop && b.offsetLeft < c.offsetLeft,
    }
  })
  check(style + ' 组后首卡另起一排，同排顶边对齐', layout.cols > 1 && layout.newRow && layout.aligned, layout)
  await card('C').press('Alt+ArrowDown')
  const down = await names()
  check(style + ' Alt+↓ 移至下一排同列，焦点随卡片移动', down.indexOf('C') === 2 + layout.cols &&
    await card('C').evaluate(el => document.activeElement === el), down)
  await page.keyboard.press('Alt+ArrowUp')
  check(style + ' Alt+↑ 还原', await names() === order)

  // 从组内首卡右侧的空位向左下方拉框，只碰到两排的首卡。
  const a = await card('A').boundingBox(), b = await card('B').boundingBox()
  await page.mouse.move(a.x + a.width + 5, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + 40, { steps: 5 })
  await page.mouse.up()
  check(style + ' 跨行框选只命中 A、B', await names('.picked') === 'AB')
  await page.getByRole('button', { name: '取消选择', exact: true }).click()

  // 拖至组首之前，随后用方向键跨过标题回到组后。
  await page.mouse.move(b.x + 60, b.y + 60)
  await page.mouse.down()
  await page.mouse.move(a.x + 60, a.y + 60)
  await root.locator('.reorder-lifted').waitFor()
  await root.locator(':scope > .document-card.reorder-lifted:first-child').waitFor()
  await page.mouse.up()
  await page.waitForFunction(async () => {
    const { library } = await import('/src/sdk/index.ts')
    return JSON.parse(await library.getSetting('library.order.v1'))[0] === document.querySelector('.document-card').dataset.reorderId
  })
  await page.reload()
  await root.locator('.group-heading + .grouped').waitFor()
  check(style + ' 跨行拖排重载后保留顺序和分组', await names() === 'BACDEFGHIJK' && await names('.grouped') === 'A')
  await card('B').press('Alt+ArrowRight')
  check(style + ' Alt+→ 跨过分组还原', await names() === order)
}

async function narrow(page, style) {
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  for (const view of ['grid', 'list']) {
    if (view === 'list') await setAppearance(page, { libraryView: 'list' })
    const root = page.locator('.document-collection.' + view)
    const button = root.locator('[data-fold-id="one"]')
    const lines = await root.evaluate(el => {
      const rule = el.querySelector('.group-rule'), tab = getComputedStyle(el.querySelector('.group-tab'))
      const side = getComputedStyle(el.querySelector('.grouped'), '::after')
      return {
        top: rule.offsetWidth > 0 && parseFloat(getComputedStyle(rule).borderTopWidth) > 0 && getComputedStyle(rule).opacity === '1',
        side: side.content !== 'none' && parseFloat(side.borderLeftWidth) > 0,
        inverse: tab.forcedColorAdjust === 'none' && tab.backgroundColor !== tab.color && tab.backgroundColor !== 'rgba(0, 0, 0, 0)',
      }
    })
    const cx = style === 'constructivist'
    check(style + ' ' + view + ' 对比主题横线、竖线和反色标签', lines.top &&
      (cx ? lines.side && lines.inverse : view === 'grid' || lines.side), lines)
    await button.press('Enter')
    const folded = await button.evaluate(el => {
      const name = el.querySelector('.group-name'), count = el.querySelector('.group-count')
      return {
        cut: name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis',
        fits: el.scrollWidth <= el.clientWidth + 1 && count.scrollWidth <= count.clientWidth + 1,
        still: [el, el.querySelector('.group-tab'), el.querySelector('.group-caret'), count].every(node =>
          !node.getAnimations().some(a => a.effect.getTiming().duration > 0)),
        seal: getComputedStyle(el, '::after').borderLeftWidth,
      }
    })
    check(style + ' ' + view + ' 1000px 长组名省略，份数和完整名称保留，减少动效', folded.cut && folded.fits && folded.still &&
      await button.getAttribute('aria-label') === '展开 ' + group && await button.locator('.group-count').textContent() === '1 份', folded)
    if (cx) {
      const box = await button.boundingBox()
      await page.mouse.click(box.x + box.width / 2, box.y + box.height + 6)
      check(view + ' 对比主题封条保留竖线，点击可展开', folded.seal === '4px' && await button.getAttribute('aria-expanded') === 'true')
    } else await button.press('Space')
  }
  const temp = page.locator('.temp-shelf .group-toggle')
  if (style !== 'constructivist') {
    check(style + ' 对比主题收起的临时组虚线框无遮挡', await temp.evaluate(el => {
      const css = getComputedStyle(el)
      return el.getAttribute('aria-expanded') === 'false' && css.borderTopStyle === 'dashed' && css.outlineStyle === 'none'
    }))
  } else {
    await temp.click()
    check('对比主题临时组保留虚线', await page.locator('.temp-list').evaluate(el =>
      getComputedStyle(el).borderLeftStyle === 'dashed' && getComputedStyle(document.querySelector('.system .group-rule')).borderTopStyle === 'dashed'))
  }
}

try {
  for (const style of STYLES) {
    const { page, context, errors } = await session(browser, origin, { width: 1600, height: 1200, reducedMotion: 'reduce' })
    try {
      await fixture(page, style)
      await arrange(page, style)
      await narrow(page, style)
      check(style + ' 页面无错误', !errors.length, errors)
    } finally { await context.close(); save() }
  }
} catch (error) { check('分组卡片检查中断', false, String(error.stack)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

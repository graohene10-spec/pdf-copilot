// 文档库分组折叠。每种风格和主题使用新的预览库，同一批文档切换卡片与列表。
import { STYLES, startVite, launch, GPU_ARGS, session, setAppearance, settled, output, sleep } from './ui-regressions/lib.mjs'

const { check, save, failed } = output('artifacts/group-fold')
const { server, origin } = await startVite(Number(process.argv[3] || 1643))
const browser = await launch(GPU_ARGS)

async function fixture(page, style, theme) {
  await page.locator('.app-shell').waitFor()
  await page.evaluate(async () => {
    const { library, importDroppedDocuments } = await import('/src/sdk/index.ts')
    for (const doc of await library.list()) await library.remove(doc.id)
    const docs = await importDroppedDocuments([...'ABCDEF'].map(name => new File([name], name + '.md')))
    const now = Date.now()
    for (const [i, doc] of docs.entries()) {
      await library.update(doc.id, { lastOpenedAt: now - i * 1000, starred: [0, 2, 5].includes(i), tags: i < 3 ? ['检索样本'] : [] })
    }
    const [a, , c, , e, f] = docs
    const groups = [{ id: 'one', name: '甲组' }, { id: 'two', name: '乙组' }, { id: 'empty', name: '空组' }]
    const members = { [a.id]: 'one', [c.id]: 'one', [e.id]: 'one', [f.id]: 'two' }
    await library.setSetting('library.groups.v1', JSON.stringify({ groups, members }))
  })
  await setAppearance(page, { style, theme, libraryView: 'grid', manifold: { show: false } })
  await page.reload()
  await page.locator('.document-collection.grid > .group-heading').first().waitFor()
}

async function exercise(page, label, view) {
  const root = page.locator('.document-collection.' + view)
  const heads = root.locator(':scope > .group-heading[role="heading"][aria-level="2"] > .group-toggle[data-fold-id="one"]'), first = heads.first()
  const card = name => root.locator(`:scope > .document-card[aria-label="打开 ${name}.md"]`)
  const names = async (filter = '') => (await root.locator(':scope > .document-card' + filter + ' h3').allTextContents()).join('')
  const selected = () => names('.picked')
  const count = () => page.locator('.library-heading .heading-count').textContent()
  const focused = el => el.evaluate(node => document.activeElement === node)
  const nav = text => page.locator('.workspace-nav button', { hasText: text }).click()
  const cancel = () => page.getByRole('button', { name: '取消选择', exact: true }).click()
  const verify = (name, ok) => check(`${label} ${view} ${name}`, ok)
  await first.waitFor()
  verify('标题按钮占满整行，箭头和细线各一处', await first.evaluate((button, height) =>
    button.offsetHeight === height && button.offsetWidth >= button.parentElement.clientWidth - 8 &&
    button.querySelectorAll('.group-caret').length === 1 && button.querySelector('.group-rule').offsetWidth > 0, view === 'grid' ? 32 : 34))
  verify('默认聚拢，空组只在侧栏，标题不参加拖排', await names() === 'ACEBDF' && await root.locator(':scope > .group-heading').count() === 2 &&
    await root.locator(':scope > [data-reorder-id]').count() === 6 && await page.locator('.group-nav [data-group-id="empty"]').count() === 1)
  await first.focus()
  await page.keyboard.press('Tab')
  verify('标题和首卡的 Tab 顺序', await focused(card('A')))
  await page.keyboard.press('Shift+Tab')
  verify('键盘回到标题', await focused(first) && await first.getAttribute('aria-label') === '收起 甲组')
  await card('C').click({ modifiers: ['Control'] })
  await first.press('Enter')
  await page.locator('.batch-bar').waitFor({ state: 'detached' })
  verify('收起后剔除选中，统计不减', await names() === 'BDF' && await count() === '6' && !await page.locator('.batch-bar').count() &&
    await first.getAttribute('aria-expanded') === 'false' && await first.getAttribute('aria-label') === '展开 甲组' &&
    await first.locator('.group-count').textContent() === '3 份' && await page.locator('.group-nav [data-group-id="one"] span').textContent() === '3')
  await card('D').click({ modifiers: ['Shift'] })
  verify('隐藏锚点不参与范围选择', await selected() === 'D')
  await page.keyboard.press('Control+a')
  verify('全选只包含展开卡片', await selected() === 'BDF' && await page.locator('.batch-count b').textContent() === '3')
  await cancel()
  await page.locator('.group-nav [data-group-id="one"]').click()
  verify('单组筛选、全部折叠仍有标题', await count() === '3' && !await names() && await heads.count() === 1 && !await page.locator('.library-empty').count())
  await first.press('Space')
  verify('空格展开单组', await names() === 'ACE' && await first.getAttribute('aria-expanded') === 'true')
  await nav('全部文档')
  const search = page.getByRole('textbox', { name: '搜索文档' })
  await search.fill('检索样本')
  await page.waitForFunction(() => document.querySelector('.heading-count').textContent === '3')
  verify('搜索保留分段排名', await heads.count() === 2 && await names() === 'ABC')
  await heads.nth(1).press('Enter')
  verify('收起后焦点回首段，只计本次命中', await heads.count() === 1 && await focused(first) &&
    await first.locator('.group-count').textContent() === '2 份' && await names() === 'B')
  await page.keyboard.press('Space')
  verify('展开还原搜索排名', await names() === 'ABC')
  await page.getByRole('button', { name: '清除搜索' }).click()
  await page.waitForFunction(() => document.querySelector('.heading-count').textContent === '6')
  await nav('最近阅读')
  verify('最近阅读分三段', await heads.count() === 3 && await names() === 'ABCDEF')
  await heads.last().click()
  verify('最近阅读合并各段', await focused(first) && await heads.count() === 1 && await names() === 'BDF')
  await nav('我的收藏')
  verify('收藏只统计本页', await first.locator('.group-count').textContent() === '2 份' && await names() === 'F')
  await root.locator('[data-fold-id="two"]').click()
  verify('两组全折叠没有空态', !await names() && await count() === '3' && !await page.locator('.library-empty').count())
  await root.locator('[data-fold-id="two"]').click()
  await nav('全部文档')
  await settled(page)
  await sleep(700)

  // 从集合左侧留白框入第一张可见卡，避开标题和按钮。
  const b = await card('B').boundingBox(), d = await card('D').boundingBox()
  await page.mouse.move(b.x - 5, b.y + 12)
  await page.mouse.down()
  await page.mouse.move(b.x + 55, b.y + 45, { steps: 5 })
  await page.mouse.up()
  verify('框选仅包含可见卡片', await selected() === 'B')
  await cancel()
  await page.mouse.move(b.x + 60, b.y + 40)
  await page.mouse.down()
  await page.mouse.move(d.x + 60, d.y + 40)
  await root.locator('.reorder-lifted').waitFor()
  await sleep(150)
  await page.mouse.up()
  await sleep(600)
  const stored = () => page.evaluate(async () => {
    const { library } = await import('/src/sdk/index.ts')
    const docs = new Map((await library.list()).map(doc => [doc.id, doc.name[0]]))
    return JSON.parse(await library.getSetting('library.order.v1')).map(id => docs.get(id)).join('')
  })
  verify('拖排保留折叠成员原位', await names() === 'DBF' && await stored() === 'ADCBEF')
  await card('B').press('Alt+ArrowLeft')
  await sleep(550)
  verify('键盘排序跳过标题和隐藏卡片', await names() === 'BDF' && await stored() === 'ABCDEF')
}

try {
  for (const style of STYLES) for (const theme of ['light', 'dark']) {
    const label = style + ' ' + theme
    const { page, context, errors } = await session(browser, origin, { width: 1600, height: 1200, colorScheme: theme })
    try {
      await fixture(page, style, theme)
      await exercise(page, label, 'grid')
      await page.locator('.view-switch [aria-label="列表视图"]').click()
      const folded = page.locator('.document-collection.list > .group-heading.collapsed > [data-fold-id="one"][aria-expanded="false"]')
      await folded.waitFor()
      check(label + ' 切换视图沿用折叠', await folded.isVisible())
      await page.reload()
      await folded.waitFor()
      check(label + ' 重载保留折叠', await page.locator('.document-collection > .document-card').count() === 3)
      await folded.click()
      await exercise(page, label, 'list')
      check(label + ' 页面无错误', !errors.length, errors)
    } finally { await context.close(); save() }
  }
} catch (error) { check('分组折叠检查中断', false, String(error.stack)) }
finally { save(); await browser.close(); await server.close(); process.exit(failed() ? 1 : 0) }

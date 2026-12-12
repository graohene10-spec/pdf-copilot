import { sleep } from './lib.mjs'

const MAIN = '.ai-pane:not(.embedded):not(.translate-pane)'

export async function until(condition, label, tries = 150) { for (let i = 0; i < tries; i++) { if (await condition()) return; await sleep(100) } throw new Error(`等不到：${label}`) }

// 截图脚本换窗口尺寸时会新建页面，每次操作都取当前页。
export function readerActions(getPage) {
  const main = () => getPage().locator(MAIN).first()
  const column = () => main().locator(':scope > .ai-columns > .ai-main')
  const prompt = () => column().locator('textarea[aria-label="向 AI 提问"]')
  const busy = () => column().locator('.send-button.stop').count().then(count => count > 0)
  const settled = () => getPage().waitForFunction(() => !document.documentElement.dataset.themeTransition && !document.documentElement.dataset.viewSwitch && !document.querySelector('.view-enter-active,.view-leave-active,.pane-enter-active,.pane-leave-active,.dialog-enter-active'), null, { timeout: 8000 }).catch(() => {})

  async function toLibrary() {
    const page = getPage()
    for (let i = 0; i < 6 && !(await page.locator('.document-card').count()); i++) {
      const back = page.getByRole('button', { name: '返回文档库' })
      if (await back.count()) await back.first().click().catch(() => {}); else await page.locator('.tab-library').first().click().catch(() => {})
      await sleep(700)
    }
    await page.locator('.document-card').first().waitFor(); await settled()
  }

  async function newConversation() {
    const button = main().locator('.ai-header .header-button[aria-label="新对话"]')
    if (await button.isEnabled()) await button.click()
    await sleep(300)
    const toggle = column().getByRole('switch', { name: '文档上下文', exact: true })
    if (await toggle.count() && await toggle.isChecked()) await toggle.uncheck({ force: true })
  }

  return { MAIN, main, column, prompt, busy, settled, toLibrary, newConversation }
}

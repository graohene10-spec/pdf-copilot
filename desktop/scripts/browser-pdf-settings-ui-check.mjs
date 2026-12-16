import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { newSession, passed, ROOT, setAppearance, showLibrary, startVite, vitePort } from './ui-check/lib.mjs'

const checks = passed()
const { server, origin } = await startVite(vitePort(1501))
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const { page, errors, blocked } = await newSession(browser, { allowed: [origin] })
  await page.goto(origin)
  await showLibrary(page)
  await page.evaluate(async () => {
    const { browserPdfMock } = await import('/src/sdk/browser.ts')
    window.bridge = browserPdfMock
    window.writes = []
    window.copies = []
    Object.defineProperty(navigator, 'clipboard', { value: {
      async writeText(text) {
        if (window.failCopy) throw Error('denied')
        window.copies.push(text)
      },
    } })
    const set = browserPdfMock.setEnabled
    browserPdfMock.setEnabled = async value => {
      window.writes.push(value)
      if (window.failWrite) throw new Error('write')
      await set(value)
    }
    browserPdfMock.showFolder = () => new Promise((resolve, reject) => {
      window.finishFolder = ok => ok ? resolve() : reject(new Error('folder'))
    })
  })
  const dialog = page.getByRole('dialog', { name: '设置', exact: true })
  const button = name => dialog.getByRole('button', { name, exact: true })
  const toggle = dialog.getByRole('checkbox', { name: '浏览器 PDF 跳转', exact: true })
  const install = button('安装扩展')
  const guide = dialog.getByRole('list', { name: '安装步骤', exact: true })
  const writes = () => page.evaluate(() => window.writes)
  async function open(expected) {
    await page.getByRole('button', { name: '打开设置', exact: true }).click()
    await button('阅读').click()
    assert.equal(await toggle.isChecked(), expected)
    assert.equal(await dialog.locator('.bridge-steps').count(), 0)
  }
  async function close(name) {
    await button(name).click()
    await dialog.waitFor({ state: 'detached' })
  }
  await open(false)
  assert.ok(await toggle.evaluate(input => {
    const row = input.closest('.bridge-row')
    const button = row.querySelector('button')
    const previous = row.previousElementSibling.querySelector('input')
    return row === row.parentElement.lastElementChild && !button.closest('label') &&
      button.getBoundingClientRect().right < input.getBoundingClientRect().left &&
      Math.abs(previous.getBoundingClientRect().right - input.getBoundingClientRect().right) < 1
  }))
  await install.click()
  await guide.waitFor()
  assert.deepEqual(await guide.locator('li > span').allTextContents(), [
    '复制扩展页地址', '粘贴到地址栏，开启开发者模式', '加载已解压的扩展，选择已打开的文件夹', '打开上方开关',
  ])
  assert.equal(await guide.getByRole('listitem').count(), 4)
  assert.equal(await install.isDisabled(), true)
  assert.equal(await install.getAttribute('aria-busy'), 'true')
  await page.evaluate(() => window.finishFolder(false))
  await dialog.locator('.settings-error[role=status]').filter({ hasText: /^打开失败$/ }).waitFor()
  await install.click()
  await page.evaluate(() => window.finishFolder(true))
  await dialog.locator('.settings-error').waitFor({ state: 'detached' })
  await toggle.focus()
  for (const [name, key, address] of [['Chrome', 'Enter', 'chrome://extensions'], ['Edge', 'Space', 'edge://extensions']]) {
    await page.keyboard.press('Tab')
    assert(await button(name).evaluate(el => el === document.activeElement))
    await page.keyboard.press(key)
    await guide.getByRole('status').filter({ hasText: '已复制 ' + address }).waitFor()
  }
  await page.evaluate(() => { window.failCopy = true })
  await button('Chrome').click()
  await guide.getByText('复制失败', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.copies), ['chrome://extensions', 'edge://extensions'])
  await page.evaluate(() => { window.failCopy = false })
  assert.equal(await toggle.isChecked(), false)
  await close('取消')
  checks.push('安装按钮与开关分离，打开期间禁用，失败后可以重试，不产生草稿。')

  await open(false)
  await dialog.locator('label[for=pdf-bridge]').click()
  await page.keyboard.press('Escape')
  await button('继续编辑').click()
  assert.equal(await toggle.isChecked(), true)
  await button('取消').click()
  await close('放弃')
  assert.deepEqual(await writes(), [])
  await open(false)
  await toggle.check()
  await button('外观').click()
  await close('保存')
  assert.deepEqual(await writes(), [true])
  assert.equal(await page.evaluate(async () => {
    const { library } = await import('/src/sdk/index.ts')
    return library.getSetting('app.preferences.v1')
  }), null)
  checks.push('Esc 与取消沿用放弃确认，切页保存只写登记，重开读取登记。')

  await open(true)
  await button('恢复默认').click()
  assert.equal(await toggle.isChecked(), false)
  assert.deepEqual(await writes(), [true])
  await page.evaluate(() => { window.failWrite = true })
  await button('保存').click()
  await dialog.getByText('登记失败', { exact: true }).waitFor()
  assert.equal(await toggle.isChecked(), true)
  assert.equal(await page.evaluate(() => window.bridge.status()), true)
  await page.evaluate(() => { window.failWrite = false })
  await button('恢复默认').click()
  await close('保存')
  await open(false)
  await close('取消')
  assert.deepEqual(await writes(), [true, false, false])
  checks.push('恢复默认等待保存，写入失败还原开关，重试后关闭登记。')

  for (const style of ['sketch', 'constructivist', 'warm', 'glass', 'crystal']) {
    await setAppearance(page, { style })
    await open(false)
    await install.click()
    await page.evaluate(() => window.finishFolder(true))
    await button('Chrome').click()
    await guide.getByText('已复制 chrome://extensions', { exact: true }).waitFor()
    await guide.scrollIntoViewIfNeeded()
    assert(await guide.evaluate(list => {
      const card = list.closest('.settings-group').getBoundingClientRect()
      return [list, ...list.querySelectorAll('*')].every(node => {
        const r = node.getBoundingClientRect()
        return r.width > 0 && r.left >= card.left && r.right <= card.right && r.top >= card.top && r.bottom <= card.bottom
      })
    }), style + ' 安装步骤越界')
    await close('取消')
  }
  checks.push('安装后显示具名四步列表，键盘复制两种地址，复制失败提示，五种风格不越出卡片。')

  const popup = origin + '/mock-popup/'
  for (const file of ['popup.html', 'popup.css', 'popup.js']) {
    await page.route(popup + file, route => route.fulfill({ path: resolve(ROOT, '../browser-extension', file) }))
  }
  await page.route(popup + 'transfer.mjs', route => route.fulfill({
    contentType: 'text/javascript', body: 'export async function ping() { return location.hash === "#on" }',
  }))
  await page.addInitScript(() => {
    window.chrome.storage = { local: {
      async get(defaults) { return JSON.parse(sessionStorage.getItem('popup')) ?? defaults },
      async set(value) { sessionStorage.setItem('popup', JSON.stringify(value)) },
    } }
  })
  const enabled = page.getByRole('switch', { name: '在开智中打开 PDF' })
  await page.goto(popup + 'popup.html')
  await page.locator('.status[data-state="off"]').getByText('未连接').waitFor()
  assert.equal(await page.locator('body').evaluate(body => body.offsetWidth), 240)
  assert.deepEqual(await enabled.evaluate(el => [el.offsetWidth, el.offsetHeight]), [38, 23])
  assert.equal(await enabled.isChecked(), true)
  await enabled.press('Space')
  assert.equal(await enabled.isChecked(), false)
  assert.match(await page.locator('.dot').evaluate(dot => getComputedStyle(dot).boxShadow), /inset/)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.evaluate(() => { location.hash = 'on' })
  await page.reload()
  await page.locator('.status[data-state="on"]').getByText('已连接').waitFor()
  assert.equal(await enabled.isChecked(), false)
  assert.equal(await page.locator('.dot').evaluate(dot => getComputedStyle(dot).backgroundColor), 'rgb(108, 196, 154)')
  assert.equal(await enabled.evaluate(el => getComputedStyle(el, '::before').transitionDuration), '0s')
  assert.deepEqual(errors, [])
  assert.deepEqual(blocked, [])
  checks.push('弹窗尺寸、离线键盘操作、独立连接状态、深色与减少动效。')
} finally {
  await browser?.close()
  await server.close()
}

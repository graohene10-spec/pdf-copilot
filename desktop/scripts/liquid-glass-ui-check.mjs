// Real hover, keyboard and dialog interaction in an isolated browser library.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { viteOptions, vitePort, outDir, showLibrary, setAppearance, passed } from './ui-check/lib.mjs';

const port = vitePort(1464), origin = `http://127.0.0.1:${port}`;
const artifacts = outDir();
const errors = [], remoteRequests = [], checks = passed(artifacts);
let server, browser, page;
const ready = () => page.waitForFunction(() => document.querySelector('#page-surface')?.classList.contains('page-ready') && !document.querySelector('#page-surface')?.classList.contains('pdf-preview') && !document.querySelector('.pane-enter-active,.pane-leave-active,.sidebar-enter-active,.sidebar-leave-active') && !document.querySelector('.pdf-scroll')?.getAnimations().length);
const shot = name => page.screenshot({ path: resolve(artifacts, name), animations: 'disabled' });
const dialog = () => page.getByRole('dialog', { name: '设置', exact: true });
try {
  await mkdir(artifacts, { recursive: true });
  server = await createServer(viteOptions('liquid-glass-ui', { server: { host: '127.0.0.1', port, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/artifacts/**'] } } }));
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 }, deviceScaleFactor: 1, colorScheme: 'light' });
  // 使用教程会在打开应用 1.4 秒后自己弹出小窗（App.vue，tour.v2 里 hidden 为真时不弹）：写这个检查时还没有它，先关掉。
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })); } catch {} });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\//, route => {
    if (route.request().url().startsWith(origin)) return route.continue();
    remoteRequests.push(route.request().url()); return route.abort();
  });
  await page.goto(origin);
  // 写这个检查时默认风格还是液态玻璃；现在默认是铅笔草稿（没有玻璃高光、玻璃提示框）。打开时文档库收着，先展开。
  await setAppearance(page, { style: 'glass' });
  await showLibrary(page);
  await page.getByRole('button', { name: '打开 阅读工作台指南.md', exact: true }).click();
  await page.locator('.markdown-paper').waitFor();
  await page.getByRole('button', { name: '文档库', exact: true }).click();
  await page.getByRole('button', { name: '打开 PDF 阅读示例.pdf', exact: true }).click();
  await ready();
  await page.getByRole('button', { name: '阅读助手', exact: true }).click();
  await page.locator('.ai-pane').waitFor(); await ready(); await page.waitForTimeout(200);
  const control = page.getByRole('button', { name: '阅读助手', exact: true });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') { await page.locator('[data-tip="切换深色主题"]').click(); await page.waitForFunction(() => !document.documentElement.dataset.themeTransition); }
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
    const paperBefore = await page.locator('#page-surface').boundingBox();
    const internalLink = page.locator('#page-surface .pdf-link').first();
    await internalLink.hover(); await page.waitForTimeout(200);
    assert.equal(await internalLink.evaluate(element => getComputedStyle(element).boxShadow), 'none', 'Document links must not become glass cards.');
    assert.equal(await internalLink.getAttribute('data-glass-live'), null, 'Glass pointer feedback stays outside document content.');
    const bounds = await control.boundingBox();
    await page.mouse.move(bounds.x + 10, bounds.y + bounds.height / 2);
    await page.waitForTimeout(240);
    const left = await control.screenshot();
    await page.mouse.move(bounds.x + bounds.width - 10, bounds.y + bounds.height / 2);
    await page.waitForTimeout(240);
    const right = await control.screenshot();
    assert.notEqual(Buffer.compare(left, right), 0, 'Moving the cursor changes the rendered glass highlight.');
    assert.deepEqual(await page.locator('#page-surface').boundingBox(), paperBefore, 'Hover never transforms the PDF paper.');
    await page.mouse.move(1430, 920);
    await control.focus();
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(240);
    assert.equal(await control.evaluate(element => document.activeElement === element), true);
    // The highlight fades in; with the glass assistant open, software rendering can take longer than one fixed wait.
    await control.evaluate(element => new Promise(resolve => { const start = performance.now(); const poll = () => Number(getComputedStyle(element, '::after').opacity) > 0 || performance.now() - start > 3000 ? resolve() : requestAnimationFrame(poll); poll(); }));
    assert.ok(await control.evaluate(element => Number(getComputedStyle(element, '::after').opacity) > 0), 'Keyboard focus illuminates the material.');
    await page.evaluate(() => document.activeElement?.blur());
    await shot(`liquid-glass-main-${theme}.png`);
    checks.push(`${theme}: cursor-dependent rendered control highlight; stable PDF geometry; keyboard focus; full reading screenshot`);
  }
  const originalGlass = await page.locator('html').getAttribute('data-glass');
  await page.evaluate(() => { document.documentElement.dataset.glass = 'solid'; });
  await control.hover(); await page.waitForTimeout(200);
  assert.deepEqual(await control.evaluate(element => ({ translate: getComputedStyle(element).translate, scale: getComputedStyle(element).scale })), { translate: 'none', scale: 'none' });
  assert.equal(await control.evaluate(element => getComputedStyle(element, '::after').content), 'none');
  await page.evaluate(value => { document.documentElement.dataset.glass = value; }, originalGlass);
  checks.push('Opaque glass disables hover movement and reflection; internal PDF links remain transparent document hit areas.');
  // Delayed glass tooltip: name + current shortcut, instant hand-off, dismissed by clicks.
  const tooltip = page.locator('.glass-tooltip');
  const fullscreen = page.getByRole('button', { name: '进入全屏', exact: true });
  // Rest on the PDF page (no tooltips) long enough to leave the warm hand-off window.
  await page.locator('#page-surface').hover(); await page.waitForTimeout(700);
  assert.equal(await tooltip.isVisible(), false);
  await fullscreen.hover(); await page.waitForTimeout(250);
  assert.equal(await tooltip.isVisible(), false, 'The tooltip waits for the pointer to rest.');
  await page.waitForTimeout(650);
  assert.equal(await tooltip.isVisible(), true);
  assert.equal(await tooltip.locator('span').innerText(), '进入全屏');
  assert.equal(await tooltip.locator('kbd').innerText(), 'F11');
  const anchor = await fullscreen.boundingBox(), bubble = await tooltip.boundingBox();
  assert.ok(Math.abs(bubble.x + bubble.width / 2 - (anchor.x + anchor.width / 2)) < 2 || bubble.x <= 9 || bubble.x + bubble.width >= 1431, 'The tooltip centres under its control unless clamped to the window.');
  await page.getByRole('button', { name: '打开设置', exact: true }).hover(); await page.waitForTimeout(80);
  assert.equal(await tooltip.locator('span').innerText(), '设置', 'Neighbouring controls answer at once while a tooltip is open.');
  assert.match(await tooltip.locator('kbd').innerText(), /Ctrl \+ ,/);
  await page.mouse.down(); await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.glass-tooltip')?.hidden);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.settings-dialog'));
  await page.locator('#page-surface').hover(); await page.waitForTimeout(900);
  assert.equal(await tooltip.isVisible(), false, 'Document content never shows glass tooltips.');
  assert.equal(await page.locator('[title]').evaluateAll(elements => elements.filter(element => element.closest('#app') && !element.closest('.pdf-scroll, .markdown-paper')).length), 0, 'No native title tooltips remain in the app chrome.');
  checks.push('Glass tooltip appears after a rest with the control name and shortcut, hands off instantly, hides on click and never covers document content.');
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await dialog().waitFor();
  await page.waitForFunction(() => !document.querySelector('.settings-pop-enter-active'));
  await shot('liquid-glass-settings-dark.png');
  await dialog().getByRole('button', { name: '关闭设置', exact: true }).click();
  await page.waitForFunction(() => !!document.querySelector('.settings-pop-leave-active'));
  assert.equal(await dialog().count(), 1, 'Dialog remains mounted while shrinking.');
  await dialog().waitFor({ state: 'detached' });
  checks.push('Settings closes through a visible shrink transition before unmounting.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await control.hover(); await page.waitForTimeout(150);
  assert.deepEqual(await control.evaluate(element => ({ translate: getComputedStyle(element).translate, scale: getComputedStyle(element).scale })), { translate: 'none', scale: 'none' });
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await dialog().waitFor();
  await page.waitForTimeout(60);
  assert.equal(await dialog().evaluate(element => getComputedStyle(element).transform), 'none');
  await dialog().getByRole('button', { name: '关闭设置', exact: true }).click();
  await dialog().waitFor({ state: 'detached' });
  checks.push('Reduced motion removes popup transforms and retains working dismissal.');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1000, height: 740 });
  await ready();
  assert.ok(await page.locator('.app-topbar').evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  assert.ok(await page.locator('.app-shell').evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  const prompt = page.getByRole('textbox', { name: '向 AI 提问', exact: true });
  const promptBounds = await prompt.boundingBox();
  assert.ok(promptBounds.width > 100 && promptBounds.y + promptBounds.height <= 740, 'Composer remains usable at minimum window width.');
  await shot('liquid-glass-minimum.png');
  checks.push('Minimum 1000px window keeps compact tab strip, floating panes and AI composer usable.');
  assert.deepEqual(errors, []); assert.deepEqual(remoteRequests, []);
  console.log(JSON.stringify({ passed: true, checks, errors, remoteRequests }, null, 2));
} finally {
  await mkdir(artifacts, { recursive: true });
  await writeFile(resolve(artifacts, 'liquid-glass-ui.json'), JSON.stringify({ checks, errors, remoteRequests }, null, 2));
  await browser?.close(); await server?.close();
}

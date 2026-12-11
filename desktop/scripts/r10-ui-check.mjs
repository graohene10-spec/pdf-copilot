// Round 10 (6.0): bookmarks with a glass rail, the glass sort menu, collapsing the chrome in a window,
// the faded reading edges, the segmented effort control, and the assistant's Enter-to-send / sent context.
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { viteOptions, vitePort, outDir, showLibrary, setAppearance, passed } from './ui-check/lib.mjs';

const artifacts = outDir(), checks = passed(artifacts), errors = [];
const port = vitePort(1480), origin = `http://127.0.0.1:${port}`;
let server, browser;
const MARKDOWN = ['# 书签', '', ...Array.from({ length: 80 }, (_, index) => `第 ${index + 1} 段：用于滚动与书签跳转的填充文字，足够长以便折行，让页面可以上下滚动。\n`)].join('\n');

try {
  await mkdir(artifacts, { recursive: true });
  server = await createViteServer(viteOptions('r10-ui', { server: { host: '127.0.0.1', port, strictPort: true, watch: null } })); await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  // 使用教程会在打开应用 1.4 秒后自己弹出小窗（App.vue，tour.v2 里 hidden 为真时不弹）：写这个检查时还没有它，先关掉。
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })); } catch {} });
  const page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\//, route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await page.goto(origin);
  await setAppearance(page, { style: 'glass' }); // 写这个检查时默认风格还是液态玻璃
  await showLibrary(page);

  // ---- Library: the sort control opens the app's glass menu, not a native select ----------------------------
  await page.getByRole('button', { name: '排序方式', exact: true }).click();
  const menu = page.locator('.context-menu');
  await menu.waitFor();
  assert.ok((await menu.getByRole('menuitem').allTextContents()).some(text => text.includes('文件大小')));
  assert.equal(await page.locator('select[aria-label="排序方式"]').count(), 0);
  await menu.getByRole('menuitem', { name: /文件名称/ }).click();
  await page.waitForFunction(() => document.querySelector('.library-sort')?.textContent.includes('文件名称'));
  checks.push('The library sort control opens the liquid-glass menu and switches to name order.');

  // ---- Markdown: edge fade, bookmarks with Alt+B, rename, Ctrl+Up/Down -----------------------------------------
  const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '加入文档', exact: true }).click();
  await (await chooser).setFiles([{ name: '书签.md', mimeType: 'text/markdown', buffer: Buffer.from(MARKDOWN) }]);
  await page.locator('.markdown-paper p').first().waitFor();
  assert.match(await page.locator('.markdown-scroll').evaluate(element => getComputedStyle(element).maskImage), /linear-gradient/, 'The reading edges fade out.');
  const scrollTo = ratio => page.locator('.markdown-scroll').evaluate((element, ratio) => { element.scrollTop = (element.scrollHeight - element.clientHeight) * ratio; }, ratio);
  await page.locator('.markdown-paper').click({ position: { x: 40, y: 40 } });
  await scrollTo(.2); await page.keyboard.press('Alt+KeyB');
  await scrollTo(.7); await page.keyboard.press('Alt+KeyB');
  // 书签栏改过版（src/components/BookmarkRail.vue）：滚动条旁一根细线（.bookmark-guide），每个书签在线上一道刻度
  // （.bookmark-layer > .bookmark，top 按 px 排：细线顶 + 比例 × 细线高）；书页上另有一枚小书签（.bookmark.on-page）。
  // 远跳时自动留下的「跳转前」是空心的（.hollow），不是自己加的书签，不算在内。
  const RAIL = '.bookmark-layer > .bookmark:not(.hollow)';
  await page.waitForFunction(rail => document.querySelectorAll(rail).length === 2 && parseFloat(document.querySelector('.bookmark-layer > .bookmark-guide')?.style.height) > 0, RAIL);
  const tops = await page.evaluate(rail => {
    const guide = document.querySelector('.bookmark-layer > .bookmark-guide'), top = parseFloat(guide.style.top), height = parseFloat(guide.style.height);
    return [...document.querySelectorAll(rail)].map(mark => Math.round((parseFloat(mark.style.top) - top) / height * 1000) / 10);
  }, RAIL);
  assert.ok(Math.abs(tops[0] - 20) < 2 && Math.abs(tops[1] - 70) < 2, `Rail marks sit at their place in the book (${tops}% down the rail).`);
  await scrollTo(.45); await page.waitForTimeout(150);
  const at = () => page.locator('.markdown-scroll').evaluate(element => element.scrollTop / (element.scrollHeight - element.clientHeight));
  await page.keyboard.press('Control+ArrowDown');
  await page.waitForFunction(() => { const element = document.querySelector('.markdown-scroll'); return Math.abs(element.scrollTop / (element.scrollHeight - element.clientHeight) - .7) < .02; });
  await page.keyboard.press('Control+ArrowUp');
  await page.waitForFunction(() => { const element = document.querySelector('.markdown-scroll'); return Math.abs(element.scrollTop / (element.scrollHeight - element.clientHeight) - .2) < .02; });
  checks.push(`Alt+B drops bookmarks on the right rail; Ctrl+↓ / Ctrl+↑ move to the next / previous one (now at ${(await at()).toFixed(2)}).`);
  const second = await page.locator(RAIL).nth(1).getAttribute('data-mark');
  await page.locator(`${RAIL} .bookmark-hit`).nth(1).click({ button: 'right' });
  await page.locator('.context-menu').getByRole('menuitem', { name: /命名/ }).click();
  await page.getByRole('textbox', { name: '书签名称' }).fill('第二章');
  await page.keyboard.press('Enter');
  await page.locator('.bookmark.on-page .bookmark-label', { hasText: '第二章' }).waitFor();
  // 改版后起了名字的书签在两处都带名字：书页上的小书签旁边，和细线上的刻度（指上去才显示）。没起名字的一处都没有。
  const labelled = await page.locator('.bookmark-label').evaluateAll(labels => [...new Set(labels.map(label => label.closest('.bookmark')?.dataset.mark))]);
  assert.deepEqual(labelled, [second], 'Only the named bookmark shows text.');
  await scrollTo(0); await page.waitForTimeout(150);
  // 名字不再常显在细线旁，点的是那道刻度本身（指上去名字和画才伸出来）。
  await page.locator(`.bookmark-layer > .bookmark[data-mark="${second}"] .bookmark-hit`).click();
  await page.waitForFunction(() => { const element = document.querySelector('.markdown-scroll'); return Math.abs(element.scrollTop / (element.scrollHeight - element.clientHeight) - .7) < .02; });
  await page.screenshot({ path: resolve(artifacts, 'r10-bookmarks.png') });
  await page.locator(`${RAIL} .bookmark-hit`).first().click({ button: 'right' });
  await page.locator('.context-menu').getByRole('menuitem', { name: /删除书签/ }).click();
  await page.waitForFunction(rail => document.querySelectorAll(rail).length === 1, RAIL);
  checks.push('Right-click names a bookmark (shown as text beside its mark) or deletes it; clicking a mark jumps there.');

  // ---- Chrome collapses in a normal window too, into a tag as tall as the reader toolbar ---------------------
  await page.getByRole('button', { name: '收起顶栏与侧栏', exact: true }).click();
  const tag = page.locator('.chrome-tag'); await tag.waitFor();
  // 阅读工具条上现在挂着一条随滚动走的进度线（滚动驱动的动画，时间线不是 document.timeline，永远是 running）：只等普通的过渡和动画结束。
  await page.waitForFunction(() => !document.querySelector('.app-topbar:not([style*="display: none"])') && document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity || animation.timeline !== document.timeline), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  const tagBox = await tag.boundingBox();
  // 改版（commit 41dcabe「收起界面后的展开按钮改为左缘细把手」，src/styles.css .app-shell > .chrome-tag）：不再是「和阅读工具条同高、顶边对齐」的一格，
  // 而是贴着窗口左缘的一道细把手（left: 0，宽 20px，指上去 24px）。原来「和工具条同高对齐」的断言不再适用，改查它贴在左缘、是细把手。
  assert.ok(tagBox.x === 0 && tagBox.width <= 24, `The tag is a slim handle on the window's left edge (x ${tagBox.x}, width ${tagBox.width}).`);
  await tag.click(); await page.locator('.app-topbar').waitFor();
  checks.push('The top bar and sidebar collapse outside fullscreen into a slim handle on the window\'s left edge; clicking it brings them back.');

  assert.deepEqual(errors, []);
  await writeFile(resolve(artifacts, 'r10-ui-check.json'), JSON.stringify({ checks }, null, 2));
  console.log(checks.join('\n'));
} finally { await browser?.close(); await server?.close(); }

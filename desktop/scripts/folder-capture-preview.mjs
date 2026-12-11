// Isolated visual preview: synthetic documents, no AI calls or user preferences.
// Browser screenshots omit OS cursors. The preview places the exact cursor asset
// at its real hotspot while dragging; this overlay is never part of the app.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { samplePdf } from '../../tests/fixtures/pdf.mjs';
import { useClassicCapture } from './classic-capture.mjs';
import { viteOptions, vitePort, outDir, passed } from './ui-check/lib.mjs';

const artifacts = outDir();
const port = vitePort(1463), origin = `http://127.0.0.1:${port}`;
const names = ['论文阅读.pdf', '数学笔记.pdf', '阅读清单.md'];
const files = [
  samplePdf(3, false, true, { lines: { 1: ['Reading, thinking, understanding', '1. A simple model', 'E = mc^2', 'Compare the assumptions and the evidence.'], 2: ['Notes and references'], 3: ['Further reading'] } }),
  samplePdf(2, false, true, { lines: { 1: ['Mathematical notes'], 2: ['Examples'] } }),
  Buffer.from('# 阅读清单\n\n## 正在阅读\n\n- 论文与资料\n- 数学笔记\n\n## 笔记\n\n记录问题、证据与新的想法。'),
];
const errors = [], checks = passed(artifacts), knownIssues = [];
let server, browser;
try {
  await mkdir(artifacts, { recursive: true });
  server = await createServer(viteOptions('folder-capture-preview', { server: { host: '127.0.0.1', port, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/artifacts/**'] } } }));
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
  context.setDefaultTimeout(15000);
  // 新手教程（0.10 起）启动后会自己弹出来挡住界面：一次性浏览器里先记成「不再自动弹出」。
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, route => route.abort());
  await page.goto(origin);
  // 这张预览拍的是「框选 → 阅读助手带着截图打开」的老流程；现在默认先弹框选快捷提问，关掉它（同 ai-attachment 等）。
  await useClassicCapture(page);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '加入文档', exact: true }).click();
  await (await chooser).setFiles(names.map((name, index) => ({ name, mimeType: index < 2 ? 'application/pdf' : 'text/markdown', buffer: files[index] })));
  const ready = () => page.waitForFunction(() => document.querySelector('#page-surface')?.classList.contains('page-ready') && !document.querySelector('#page-surface')?.classList.contains('pdf-preview'));
  await ready();
  await page.waitForTimeout(300);
  await page.locator('.toast-message').waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('tab').count(), 3);
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.locator('[data-tip="切换深色主题"]').click();
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
    await page.locator('[data-tip="框选公式或图表，发给阅读助手"]').click();
    const bounds = await page.locator('#page-surface').boundingBox();
    const start = { x: bounds.x + bounds.width * .065, y: bounds.y + bounds.width * .09 };
    const end = { x: bounds.x + bounds.width * .83, y: bounds.y + bounds.width * .34 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    const cursor = await page.locator('#page-surface canvas').evaluate(element => getComputedStyle(element).cursor);
    assert.match(cursor, /url\(.*\) 16 16, crosshair$/);
    const cursorUrl = cursor.match(/url\("?([^"\)]+)"?\)/)?.[1];
    assert.ok(cursorUrl);
    const svg = await page.evaluate(async url => (await fetch(url)).text(), cursorUrl);
    assert.match(svg, /width=["']32["'] height=["']32["']/);
    assert.match(svg, /stroke=["']#fff["']/);
    assert.match(svg, /stroke=["']#15352b["']/);
    await page.evaluate(({ cursorUrl, end }) => {
      const image = document.createElement('img');
      image.id = 'preview-cursor'; image.src = cursorUrl;
      image.setAttribute('aria-hidden', 'true');
      Object.assign(image.style, { position: 'fixed', left: `${end.x - 16}px`, top: `${end.y - 16}px`, width: '32px', height: '32px', zIndex: '1000', pointerEvents: 'none' });
      document.body.append(image);
      return image.decode();
    }, { cursorUrl, end });
    const filter = await page.locator('#page-surface canvas').evaluate(element => getComputedStyle(element).filter);
    // 深色主题的 PDF 早已从 invert(0.87) 换成色调曲线滤镜 url(#kaizhi-pdf-dark)（styles.css「深色主题：文字与线条用一条色调曲线反相」，reader/dark-pages.mjs）。
    assert.equal(theme === 'dark' ? filter.includes('#kaizhi-pdf-dark') : filter === 'none', true, `${theme}: PDF filter ${filter}`);
    await page.screenshot({ path: resolve(artifacts, `folder-capture-${theme}.png`), animations: 'disabled' });
    await page.screenshot({ path: resolve(artifacts, `folder-capture-overview-${theme}.png`), clip: { x: 226, y: 0, width: 1174, height: 510 }, animations: 'disabled' });
    await page.screenshot({ path: resolve(artifacts, `folder-tabs-${theme}.png`), clip: { x: 226, y: 0, width: 1174, height: 95 }, animations: 'disabled' });
    const clip = { x: end.x - 95, y: end.y - 65, width: 190, height: 130 };
    await page.screenshot({ path: resolve(artifacts, `capture-detail-${theme}.png`), clip, animations: 'disabled' });
    await page.evaluate(() => document.getElementById('preview-cursor')?.remove());
    await page.mouse.up();
    // 输入框上方的截图预览改成「随问题发送的图片」一排缩略图，刚截的那张 alt「刚截的图」，右上角 × 移除（AiPane.vue .composer-shots）。
    await page.locator('.composer-shots').getByAltText('刚截的图', { exact: true }).waitFor();
    await page.locator('.composer-shots').getByRole('button', { name: '移除第 1 张图片', exact: true }).click();
    await page.locator('.composer-shots').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '关闭阅读助手', exact: true }).click();
    await ready(); await page.waitForTimeout(300);
    checks.push(`${theme}: cursor asset / 16px hotspot, dual outline capture, real PDF filter, capture context`);
  }
  const headerHeight = await page.locator('.app-topbar').evaluate(element => element.getBoundingClientRect().height);
  assert.equal(headerHeight, 48);
  // Keyboard focus and selection use the real buttons inside the curved tabs.
  await page.getByRole('tab', { name: names[0], exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(name => document.activeElement?.getAttribute('aria-label') === name && document.activeElement?.getAttribute('aria-selected') === 'true', names[1]);
  await ready();
  await page.getByRole('tab', { name: names[1], exact: true }).click({ button: 'middle' });
  await page.getByRole('tab', { name: names[1], exact: true }).waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('tab').count(), 2);
  await page.locator('.markdown-paper').waitFor();
  // Enough tabs to require overflow; active tab must still scroll into view.
  const manyNames = Array.from({ length: 10 }, (_, index) => `文档-${index + 1}.md`);
  const more = page.waitForEvent('filechooser');
  await page.locator('.import-button').click();
  await (await more).setFiles(manyNames.map(name => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(`# ${name}\n\n用于验证标签溢出和键盘切换。`) })));
  await page.getByRole('tab', { name: manyNames[0], exact: true }).waitFor();
  await page.setViewportSize({ width: 1000, height: 680 });
  await page.getByRole('tab', { name: manyNames[0], exact: true }).focus();
  await page.keyboard.press('End');
  // 已知应用问题（只记录，不改断言、不改应用）：中键关掉的那个标签退场时还留在标签条里（已 inert），
  // FileTabs.vue navigate() 按 querySelectorAll('[role="tab"]')[next] 找要聚焦的标签时把它也数进去，End 选中了最后一个、焦点却落在倒数第二个。
  // 不过时不抛错：记一条不过的结果、截一张图，接着往下查；其余全过时以退出码 2 结束。
  const endFocus = await page.waitForFunction(name => document.activeElement?.getAttribute('aria-label') === name, manyNames.at(-1), { timeout: 5000 }).then(() => true, () => false);
  if (!endFocus) {
    const detail = await page.evaluate(() => ({ focused: document.activeElement?.getAttribute('aria-label'), selected: document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label') }));
    await page.screenshot({ path: resolve(artifacts, 'folder-tabs-end-focus-known.png'), animations: 'disabled' });
    knownIssues.push({ label: 'End moves keyboard focus to the last tab, which it also selects.', detail, screenshot: 'folder-tabs-end-focus-known.png' });
    console.error(`[known-issue] End focus ${JSON.stringify(detail)}`);
  }
  const layout = await page.locator('.tab-strip').evaluate(element => {
    const active = element.querySelector('[aria-selected="true"]');
    const strip = element.getBoundingClientRect(), tab = active.getBoundingClientRect();
    return { overflow: element.scrollWidth > element.clientWidth, visible: tab.left >= strip.left - 1 && tab.right <= strip.right + 1, scrollTop: element.scrollTop, height: document.querySelector('.app-topbar').getBoundingClientRect().height, bodyOverflow: document.documentElement.scrollWidth > innerWidth };
  });
  // 焦点落错时（上面的已知问题），选中的最后一个标签也没滚进可见区：同一个毛病，一并记成已知问题，其余几项照常严格比较。
  if (!endFocus && !layout.visible) {
    knownIssues.push({ label: 'The selected last tab scrolls into view after End.', detail: layout, screenshot: 'folder-tabs-end-focus-known.png' });
    console.error(`[known-issue] Selected tab not visible after End ${JSON.stringify(layout)}`);
    assert.deepEqual({ ...layout, visible: true }, { overflow: true, visible: true, scrollTop: 0, height: 48, bodyOverflow: false });
  } else assert.deepEqual(layout, { overflow: true, visible: true, scrollTop: 0, height: 48, bodyOverflow: false });
  checks.push(`48px header preserved; arrow-key focus and middle-click close; 12 tabs at 1000px: horizontal overflow and active tab visibility${endFocus ? '' : ' (known issue: End focus lands on the wrong tab)'}`);
  assert.deepEqual(errors, []);
  await writeFile(resolve(artifacts, 'folder-capture-preview.json'), JSON.stringify({ checks, knownIssues, errors, headerHeight, layout, cursorPreview: 'Exact 32px asset placed at the pointer hotspot for screenshots only; production uses the CSS cursor.' }, null, 2));
  process.stdout.write(JSON.stringify({ passed: !knownIssues.length, checks, knownIssues, artifacts }) + '\n');
  if (knownIssues.length) process.exitCode = 2;
} finally {
  await browser?.close();
  await server?.close();
}

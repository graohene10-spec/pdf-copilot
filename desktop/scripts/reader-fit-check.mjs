// Isolated browser UI verification; no native app or model API is started.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { viteOptions, vitePort, outDir, passed } from './ui-check/lib.mjs';

const port = vitePort(process.env.PHYDOG_READER_PORT || 1457);
const origin = process.env.PHYDOG_UI_URL || `http://127.0.0.1:${port}`;
const folder = outDir();
const fixtureName = '阅读区域匹配验证.pdf';
const checks = passed(folder), pageErrors = [], consoleErrors = [];
let server, browser, context, page, failure;
// 已知的应用问题（代码本意和界面实际不符，见汇报）：不改断言、不停下，单独记一条（不进 progress.jsonl），后面的检查照跑。
// 约定同 A 组：每条打一行 [known-issue]，结果 JSON 里写 knownIssues: {label, detail, screenshot}；其余都过时退出码为 2（真不过仍是 1）。
const knownIssues = [];
async function knownIssue(label, check) {
  try { await check(); return true; }
  catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error;
    const screenshot = `known-issue-${knownIssues.length + 1}.png`;
    await page.screenshot({ path: resolve(folder, screenshot), animations: 'disabled' }).catch(() => {});
    knownIssues.push({ label, detail: error.message, screenshot });
    console.error(`[known-issue] ${label}：${error.message}（截图 ${screenshot}）`);
    return false;
  }
}
let storedZoom = 'fit-width';
let imported = false;

function pdfFixture() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 10 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [index, width] of [600, 1200, 600].entries()) {
    const pageNumber = index + 1;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 1000] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`);
    const label = index === 1 ? 'WIDE PAGE TWO - 1200 PT' : `NARROW PAGE ${pageNumber} - 600 PT`;
    const lines = Array.from({ length: 23 }, (_, line) => `BT /F1 15 Tf 40 ${900 - line * 36} Td (Document page ${pageNumber} / reading line ${line + 1}) Tj ET`).join('\n');
    const stream = `0.3 0.45 0.3 RG 3 w 18 18 ${width - 36} 964 re S\nBT /F1 26 Tf 40 948 Td (${label}) Tj ET\n${lines}\n`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  }
  objects.push('<< /Type /Outlines /First 11 0 R /Last 11 0 R /Count 1 >>');
  objects.push('<< /Title (Wide second page) /Parent 10 0 R /Dest [6 0 R /Fit] >>');
  let source = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(source));
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(source);
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  source += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(source);
}

async function metrics() {
  return page.evaluate(() => {
    const view = document.querySelector('.pdf-scroll');
    const slot = document.querySelector('.page-ready#page-surface');
    if (!view || !slot) return null;
    const style = getComputedStyle(view);
    const height = slot.getBoundingClientRect().height;
    return {
      page: Number(slot.dataset.page),
      // 0.10.80 起缩放变量写在页面栈上一次、各页继承（src/reader/continuous.mjs layout()），不再写在每个页面框的行内样式里：读继承下来的值。
      scale: Number(getComputedStyle(slot).getPropertyValue('--scale-factor')),
      width: slot.getBoundingClientRect().width,
      available: view.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      top: view.scrollTop,
      maxTop: Math.max(0, view.scrollHeight - view.clientHeight),
      slotTop: slot.offsetTop,
      height,
      fraction: (view.scrollTop - slot.offsetTop) / height,
    };
  });
}
async function settled() {
  let last, stable = 0;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await metrics();
    // A panel's final fit renders after its spring ends; a page still being re-rendered or springing is not settled.
    // A viewport frozen for a panel (inline width) or a panel still springing has not reached its final layout either.
    const busy = await page.evaluate(() => Boolean(document.querySelector('.pdf-reader .page-slot.pdf-preview')) || Boolean(document.querySelector('.pdf-reader .pdf-scroll')?.getAnimations().length) ||
      Boolean(document.querySelector('.pdf-reader .pdf-scroll')?.style.width) ||
      [...document.querySelectorAll('.app-sidebar, .ai-panel, .document-details, .document-outline')].some(panel => panel.getAnimations().some(animation => animation.playState === 'running')));
    const key = value && !busy && [value.page, value.scale, value.width, value.available, value.top].join(':');
    stable = key && key === last ? stable + 1 : 0;
    last = key;
    if (value && stable >= 6) return value;
    await page.waitForTimeout(100);
  }
  throw new Error(`Reader layout did not settle: ${JSON.stringify(await metrics())}`);
}
function assertScale(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < .00001, `${label}: scale ${actual} != ${expected}`);
}
function assertPosition(before, after, label) {
  assert.equal(after.page, before.page, `${label}: current page changed`);
  const expected = Math.max(0, Math.min(after.maxTop, after.slotTop + before.fraction * after.height));
  assert.ok(Math.abs(after.top - expected) < 4, `${label}: reading position moved (${after.top} vs ${expected})`);
}
async function settings({ zoom, enabled }) {
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '阅读', exact: true }).click();
  await dialog.getByLabel('PDF 初始缩放模式', { exact: true }).selectOption('custom');
  await dialog.getByLabel('PDF 初始缩放比例', { exact: true }).fill(String(zoom));
  await dialog.getByLabel('侧栏打开后页面超宽时适应宽度', { exact: true }).setChecked(enabled);
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  storedZoom = zoom;
  const value = await settled();
  assertScale(value.scale, zoom / 100, 'settings applies zoom immediately');
}
async function manual(zoom = 100, enabled = true) {
  if (storedZoom === zoom) await settings({ zoom: zoom === 100 ? 110 : 100, enabled });
  await settings({ zoom, enabled });
}
async function goPage(number, fraction = .18) {
  const input = page.getByRole('spinbutton', { name: '页码', exact: true });
  await input.fill(String(number));
  await input.press('Enter');
  await page.locator(`.page-ready#page-surface[data-page="${number}"]`).waitFor();
  await page.locator('.pdf-scroll').evaluate((view, fraction) => {
    const slot = view.querySelector('#page-surface');
    view.scrollTop = slot.offsetTop + slot.getBoundingClientRect().height * fraction;
  }, fraction);
  const value = await settled();
  assert.equal(value.page, number);
  return value;
}
async function togglePanel(button, selector) {
  const panel = page.locator(selector);
  const wasOpen = await panel.count() > 0;
  await button.click();
  await panel.waitFor({ state: wasOpen ? 'detached' : 'visible' });
  // Panels slide in and out; measure once their transition has ended, not mid-animation.
  await page.waitForFunction(() => !document.querySelector('[class*="-enter-active"],[class*="-leave-active"]'), null, { timeout: 15000 });
}
const panels = {
  sidebar: async () => togglePanel(page.getByRole('button', { name: '切换侧栏', exact: true }), '.app-sidebar'),
  ai: async () => togglePanel(page.getByRole('button', { name: '阅读助手', exact: true }), '.ai-pane'),
  outline: async () => togglePanel(page.locator('.pdf-reader .reader-tools').getByRole('button', { name: '目录', exact: true }), '.pdf-reader .document-outline'),
  // 原来还有「文档详情」侧板（顶栏的「文档详情与标签」按钮）：现在它是从文档库或标签右键菜单打开的居中卡片，不占阅读区
  // （src/App.vue 214 行），也没有那个按钮了，挤不窄阅读区，这一项删掉。
};

try {
  await mkdir(folder, { recursive: true });
  if (!process.env.PHYDOG_UI_URL) {
    server = await createServer(viteOptions('reader-fit', { server: { host: '127.0.0.1', port, strictPort: true } }));
    await server.listen();
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  // 新装的应用第一次打开会自动弹出「使用教程」（也是 role=dialog），先记成不再自动弹出（同 ui-check/lib.mjs 的 newSession）。
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })); } catch {} });
  page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  // No real AI request is permitted during this reader-only test.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, route => route.abort());
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  // 浏览器预览的文档库里现在自带两本示例书，空文档库里的「加入文档」按钮不再出现；只剩侧栏里的那个。
  // 所以先用侧栏的按钮加入测试书，再把侧栏收起（下面各面板的检查都从侧栏收着开始）。
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '加入文档', exact: true }).click();
  await (await chooser).setFiles({ name: fixtureName, mimeType: 'application/pdf', buffer: pdfFixture() });
  imported = true;
  await page.locator('.pdf-reader .page-ready').first().waitFor();
  await panels.sidebar();
  await manual();
  await goPage(2);
  checks.push({ test: 'fixture', result: 'three pages with widths 600/1200/600; second-page reading position selected' });

  for (const [name, toggle] of Object.entries(panels)) {
    await manual();
    const before = await goPage(2);
    await toggle();
    const after = await settled();
    assert.ok(before.width > after.available + 1, `${name}: fixture must overflow the newly reduced viewport`);
    assert.ok(after.scale < before.scale, `${name}: an overflowing page should shrink`);
    assert.ok(after.width <= after.available + 1, `${name}: page must fit the padded viewport`);
    assertPosition(before, after, `${name} opening`);
    await toggle();
    const closed = await settled();
    // 0.10.132 起「自动缩放会复原」（src/components/PdfReader.vue overflowScale() 上面的注释：「阅读区变窄时为了不超出而自动缩小的：
    // 记下缩之前读者自己的比例，变宽以后回到它（放不下就尽量大）」）：面板收起后回到读者自己定的比例，不再停在缩小后的比例。
    const restored = () => assertScale(closed.scale, before.scale, `${name} closing restores the reader's own scale`);
    // 已知应用问题：目录栏收起后停在缩小后的比例（侧栏、阅读助手、详情会复原）。
    if (name === 'outline') await knownIssue('收起 PDF 目录栏后，为它自动缩小的页面不回到读者自己的比例', restored);
    else restored();
    assertPosition(after, closed, `${name} closing`);
    checks.push({ test: `${name} overflowing open / close`, before, after, closed });
  }

  await manual(25);
  await goPage(2);
  for (const [name, toggle] of Object.entries(panels)) {
    const before = await settled();
    await toggle();
    const after = await settled();
    assert.ok(before.width <= after.available + 1, `${name}: this page should already fit`);
    assertScale(after.scale, before.scale, `${name}: a page that fits must retain manual zoom`);
    await toggle();
    assertScale((await settled()).scale, before.scale, `${name}: closing keeps small manual zoom`);
  }
  checks.push({ test: 'non-overflowing panels', result: 'all three openings preserve 25% manual zoom' });

  await manual(100, false);
  await goPage(2);
  for (const [name, toggle] of Object.entries(panels)) {
    const before = await settled();
    await toggle();
    const after = await settled();
    assertScale(after.scale, before.scale, `${name}: disabled auto-fit preserves manual zoom`);
    assert.ok(after.width > after.available + 1, `${name}: disabled auto-fit should leave actual overflow`);
    await toggle();
  }
  await panels.ai();
  await settled();
  await page.screenshot({ path: resolve(folder, 'reader-fit-disabled.png'), animations: 'disabled' });
  await panels.ai();
  checks.push({ test: 'disabled fitting', result: 'all three panel openings preserve overflowing manual zoom' });

  await manual(100, true);
  const beforeResize = await goPage(2);
  await page.setViewportSize({ width: 1180, height: 1000 });
  const smaller = await settled();
  assertScale(smaller.scale, beforeResize.scale, 'ordinary window resize preserves manual zoom');
  assert.ok(smaller.width > smaller.available + 1);
  await page.setViewportSize({ width: 1400, height: 1000 });
  assertScale((await settled()).scale, beforeResize.scale, 'restoring window size keeps manual zoom');
  checks.push({ test: 'manual window resize', before: beforeResize, smaller });

  // 工具条改版后，百分比按钮（ZoomChip 的 .zoom-fit）单击就是适应宽度（220ms 后才生效，等它按下）。
  await page.locator('.pdf-reader .reader-zoom .zoom-fit').click();
  await page.locator('.pdf-reader .reader-zoom .zoom-fit[aria-pressed="true"]').waitFor();
  const fitted = await settled();
  assert.ok(Math.abs(fitted.width - fitted.available) < 2);
  await page.setViewportSize({ width: 1180, height: 1000 });
  const fitSmaller = await settled();
  assert.ok(Math.abs(fitSmaller.width - fitSmaller.available) < 2);
  assert.ok(fitSmaller.scale < fitted.scale);
  await page.setViewportSize({ width: 1400, height: 1000 });
  const fitLarger = await settled();
  assert.ok(Math.abs(fitLarger.width - fitLarger.available) < 2);
  assert.ok(fitLarger.scale > fitSmaller.scale);
  checks.push({ test: 'fit mode follows window width using current landscape page', fitted, fitSmaller, fitLarger });

  await manual(100);
  await goPage(1, 0);
  const narrow = await settled();
  await panels.sidebar();
  assertScale((await settled()).scale, narrow.scale, 'narrow first page fits without change');
  await panels.sidebar();
  const wide = await goPage(2);
  await panels.sidebar();
  const fitWide = await settled();
  assert.ok(fitWide.scale < wide.scale);
  assert.ok(fitWide.width <= fitWide.available + 1);
  await page.screenshot({ path: resolve(folder, 'reader-fit-mixed.png'), animations: 'disabled' });
  checks.push({ test: 'mixed page widths', narrow, wide, fitWide });

  for (const name of ['ai', 'outline']) {
    const before = await settled();
    await panels[name]();
    const after = await settled();
    assert.ok(after.available > 0, `${name}: reader must retain a measurable viewport`);
    assert.ok(after.width <= after.available + 1, `${name}: combined panels should fit`);
    assert.ok(after.scale <= before.scale);
    assertPosition(before, after, `${name} combined opening`);
  }
  const combined = await settled();
  // In a narrow reading pane the outline floats over the page instead of taking width.
  const outlineFloats = await page.locator('.document-outline').evaluate(element => getComputedStyle(element).position === 'absolute');
  // 原来按四个面板（含已不占宽度的文档详情）定了门槛：目录浮着时比例 ≤ 50%，不浮时 < 25%。少了文档详情，剩下的面板挤不到这么窄，
  // 门槛不再适用；改查自动缩小的本意（src/reader/layout.mjs shrinkToFitScale()：按剩下的宽度等比缩小）——页面正好铺满剩下的阅读宽度。
  // 「几个侧栏能把比例挤到手动下限 25% 以下」由 tests/reader-layout.test.mjs 的 'several sidebars can fit below manual 25%…' 盖住。
  assert.ok(combined.available > 0 && combined.scale < wide.scale && Math.abs(combined.width - combined.available) < 2, `${outlineFloats ? 'a floating outline leaves the remaining panels' : 'all panels'} to fit the page exactly: ${JSON.stringify(combined)}`);
  await page.screenshot({ path: resolve(folder, 'reader-fit-panels.png'), animations: 'disabled' });
  checks.push({ test: 'combined panels', combined });
  // 同上（0.10.132「自动缩放会复原」）：一个个收起面板时比例只往回长、放不下就取放得下的最大值，不超过读者自己定的比例；全收起后回到它。
  let previous = combined;
  for (const name of ['outline', 'ai', 'sidebar']) {
    await panels[name]();
    const value = await settled();
    assert.ok(value.scale >= previous.scale - .00001 && value.scale <= wide.scale + .00001, `${name}: combined close grows back toward the reader's own scale (${previous.scale} → ${value.scale}, own ${wide.scale})`);
    if (value.scale < wide.scale - .00001) assert.ok(value.width <= value.available + 1, `${name}: a partly restored page still fits`);
    previous = value;
  }
  assertScale(previous.scale, wide.scale, 'closing every panel restores the reader\'s own scale');
  await page.setViewportSize({ width: 1000, height: 1000 });
  await manual(100);
  await goPage(2);
  for (const name of ['sidebar', 'ai', 'outline']) {
    await panels[name]();
    const value = await settled();
    assert.ok(value.available > 0, `${name}: minimum window needs positive reading width`);
    assert.ok(value.width <= value.available + 1, `${name}: minimum window should fit the current wide page`);
    assert.equal(value.page, 2);
  }
  const minimumWindow = await settled();
  // 同上：原来四个面板时要求 < 25%；少了不占宽度的文档详情后改查页面按剩下的宽度缩小、正好铺满（低于 25% 由 tests/reader-layout.test.mjs 盖住）。
  assert.ok(minimumWindow.scale < 1 && Math.abs(minimumWindow.width - minimumWindow.available) < 2, `minimum window fits the page exactly: ${JSON.stringify(minimumWindow)}`);
  await page.screenshot({ path: resolve(folder, 'reader-fit-min-window.png'), animations: 'disabled' });
  checks.push({ test: '1000px minimum window with all panels', minimumWindow });
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(consoleErrors, []);
} catch (error) {
  failure = error;
  if (page) {
    await page.screenshot({ path: resolve(folder, 'reader-fit-failure.png'), animations: 'disabled' }).catch(() => {});
    // 失败时的现场只写进报告，不算一项通过：绕过 passed() 的 push，不记进 progress.jsonl。
    Array.prototype.push.call(checks, { test: 'failure state', metrics: await metrics().catch(() => null), error: error.message });
  }
} finally {
  if (page && imported) {
    await page.evaluate(async name => {
      const { browserLibrary } = await import('/src/sdk/browser.ts');
      for (const doc of await browserLibrary.list()) if (doc.name === name) await browserLibrary.remove(doc.id);
    }, fixtureName).catch(() => {});
  }
  await context?.close();
  await browser?.close();
  await server?.close();
  const report = { passed: !failure && !knownIssues.length, knownIssues, checks, pageErrors, consoleErrors, cleanup: { browserClosed: !browser?.isConnected(), serverClosed: !server?.httpServer?.listening, fixtureProfileDiscarded: true }, failure: failure?.message };
  await writeFile(resolve(folder, 'reader-fit-check.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
if (failure) throw failure;
if (knownIssues.length) process.exitCode = 2;

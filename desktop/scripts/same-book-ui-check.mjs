// Opening a second copy of the same book beside the first, in an isolated browser library.
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { samplePdf } from '../../tests/fixtures/pdf.mjs';
import { viteOptions, vitePort, outDir, passed } from './ui-check/lib.mjs';

const artifacts = outDir(), checks = passed(artifacts), errors = [];
const port = vitePort(1471), origin = `http://127.0.0.1:${port}`;
let server, browser, page;
// 已知的应用问题（代码本意和界面实际不符，见汇报）：不改断言、不停下，单独记一条（不进 progress.jsonl），后面的检查照跑。
// 约定同 A 组：每条打一行 [known-issue]，结果 JSON 里写 knownIssues: {label, detail, screenshot}；其余都过时退出码为 2（真不过仍是 1）。
const knownIssues = [];
async function knownIssue(label, detail) {
  const screenshot = `known-issue-${knownIssues.length + 1}.png`;
  await page.screenshot({ path: resolve(artifacts, screenshot) }).catch(() => {});
  knownIssues.push({ label, detail, screenshot });
  console.error(`[known-issue] ${label}：${detail}（截图 ${screenshot}）`);
}
const panes = () => page.evaluate(() => [...document.querySelectorAll('.reader-pane')].filter(pane => pane.offsetParent).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).map(pane => ({ page: pane.querySelector('[aria-label="页码"]')?.value, focused: pane.classList.contains('focused') })));
const settled = () => page.waitForFunction(() => {
  const visible = [...document.querySelectorAll('.reader-pane')].filter(pane => pane.offsetParent);
  return visible.length && visible.every(pane => pane.querySelector('#page-surface')?.classList.contains('page-ready')) && !document.querySelector('.reader-pane.pending,.reader-pane.entering,.reading-main > .reader-overlay');
});
try {
  await mkdir(artifacts, { recursive: true });
  server = await createViteServer(viteOptions('same-book-ui', { server: { host: '127.0.0.1', port, strictPort: true, watch: null } })); await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' })).newPage(); page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\//, route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await page.goto(origin);
  const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '加入文档', exact: true }).click();
  await (await chooser).setFiles([{ name: '同书多开.pdf', mimeType: 'application/pdf', buffer: samplePdf(4, false, true, { lines: { 1: ['Copy page one'], 2: ['Page two'], 3: ['Page three'], 4: ['Page four'] } }) }]);
  await settled();

  await page.locator('.file-tab').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: '在右侧再开一份' }).click();
  await settled();
  assert.deepEqual(await page.locator('.file-tab').allInnerTexts().then(list => list.map(text => text.trim())), ['同书多开.pdf', '同书多开.pdf（2）']);
  let layout = await panes();
  assert.equal(layout.length, 2, 'Both copies are on screen side by side.');
  assert.deepEqual(layout.map(pane => pane.focused), [false, true]);
  checks.push('The tab menu opens a second copy of the same book in a pane on the right, labelled （2）.');

  // Each copy keeps its own position.
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForFunction(() => document.querySelector('.reader-pane.focused [aria-label="页码"]')?.value === '2');
  layout = await panes();
  assert.deepEqual(layout.map(pane => pane.page), ['1', '2']);
  checks.push('Turning pages in one copy leaves the other copy where it was.');

  // Closing the copy keeps the original open.
  await page.locator('.file-tab').nth(1).click({ button: 'middle' });
  // 已知应用问题：标签条（.tab-strip，overflow-x: auto）只有两个标签时也比自己宽一点、可以横向滚动，按下中键先进了浏览器的中键自动滚动，
  // 不再发 auxclick，FileTabs.vue 的「中键关闭标签」不生效。记下来，再用标签上的 × 关掉这一份，接着查「原书还开着」。
  const closedByMiddle = await page.waitForFunction(() => document.querySelectorAll('.file-tab').length === 1, null, { timeout: 3000 }).then(() => true, () => false);
  if (!closedByMiddle) {
    const strip = await page.locator('.tab-strip').evaluate(element => `${element.scrollWidth}/${element.clientWidth}`).catch(() => '?');
    await knownIssue('中键点标签关不掉它（标签条可横向滚动时，中键先触发了浏览器的自动滚动）', `中键点「同书多开.pdf（2）」后 3 秒标签还在；标签条 scrollWidth/clientWidth = ${strip}`);
    // 自动滚动开着时，下一次点击只是结束自动滚动：点一下没关掉就再点一下。
    const close = page.getByRole('button', { name: '关闭 同书多开.pdf（2） 标签', exact: true });
    await close.click();
    if (!await page.waitForFunction(() => document.querySelectorAll('.file-tab').length === 1, null, { timeout: 1500 }).then(() => true, () => false)) await close.click();
  }
  await page.waitForFunction(() => document.querySelectorAll('.file-tab').length === 1);
  await settled();
  assert.equal((await panes()).length, 1);
  checks.push('Closing the copy leaves the original book open.');
  assert.deepEqual(errors, []);
  await writeFile(resolve(artifacts, 'same-book-ui-check.json'), JSON.stringify({ checks, knownIssues }, null, 2));
  console.log(checks.join('\n'));
  if (knownIssues.length) process.exitCode = 2;
} finally {
  await browser?.close(); await server?.close();
}

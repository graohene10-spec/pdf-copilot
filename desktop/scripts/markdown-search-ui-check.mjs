// Local synthetic Markdown documents only; no external asset or AI requests.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { viteOptions, vitePort, outDir, passed } from './ui-check/lib.mjs';

const artifacts = outDir(), port = vitePort(1476), origin = `http://127.0.0.1:${port}`;
const report = passed(artifacts), errors = [];
const names = ['搜索验证-A.md', '搜索验证-B.md'];
// 各用一份没打开过的文档，避免命中已排完的阅读器和上次的进度。
const longCases = [1, 4, 6].map(rate => ({ rate, name: rate === 1 ? '首屏切换.md' : `首屏切换-${rate}x.md` }));
const longSource = Array.from({ length: 360 }, (_, i) => `第 ${i} 段 $x_{${i}}^2$ ${'首屏滚动后切换标签，回来应停在同一行。'.repeat(6)}\n\n`).join('') + '# 全文结束';
const source = '# 搜索验证\n\nneedle first\n\nAlpha **beta** 跨节点。\n\n[NEEDLE](https://example.invalid)\n\nＮＥＥＤＬＥ\n\n$\\text{mathunique}$\n\n`<script>window.searchInjected=true</script>`\n\n'
  + Array.from({ length: 180 }, (_, index) => `段落 ${index + 1}：用于验证全文定位与排版安全。\n\n`).join('') + 'needle last\n';
let server, browser, page;
async function count(current, total) {
  await page.waitForFunction(({ current, total }) => {
    const search = document.querySelector('.reader-search');
    return search?.getAttribute('aria-busy') === 'false' && search.querySelector('.reader-search-count')?.textContent?.trim() === `${current} / ${total}`;
  }, { current, total });
}
async function query(value, current, total) { await page.getByLabel('文档内搜索', { exact: true }).fill(value); await count(current, total); }
async function select(index) {
  await page.getByRole('tab', { name: names[index], exact: true }).click();
  await page.locator('.markdown-paper').waitFor();
  await page.waitForFunction(() => !document.querySelector('.reader-overlay'));
}
async function checkEarlySwitch(name, rate) {
  // 首屏刚显示就滚动并同步切走，不给滚动事件或全文生成留一帧。先立即切回，再让它在后台生成完。
  const { shifts, widths } = await page.evaluate(async ([other, current, rate]) => {
    const loading = () => document.querySelector('.reader-overlay');
    const switchTo = name => document.querySelector(`[role="tab"][aria-label="${name}"]`).click();
    const deadline = performance.now() + 30000 * rate;
    const frame = () => {
      if (performance.now() > deadline) throw new Error(`${current} 首屏切换位置检查超时`);
      return new Promise(requestAnimationFrame);
    };
    const panes = document.querySelector('.reader-panes');
    const widths = {};
    const recordWidth = phase => {
      widths[phase] = document.querySelector('.markdown-reader').closest('.reader-pane').offsetWidth - panes.clientWidth;
    };
    const previous = document.querySelector('.markdown-paper');
    switchTo(current);
    let paper;
    do {
      await frame();
      paper = document.querySelector('.markdown-paper.heavy');
    } while (!paper || paper === previous || loading());
    const view = paper.closest('.markdown-scroll');
    // 降速时 6 ms 可能连一组都没生成完。heavy 和遮罩只说明阅读器已挂载，
    // 在第一次有滚动空间的那帧就滚动切走，不能等下一批正文或滚动事件。
    while (view.scrollHeight <= view.clientHeight) await frame();
    if (paper.querySelector('h1')) throw new Error(`${current} 首次可滚动时全文已经生成`);
    view.scrollTop = (view.scrollHeight - view.clientHeight) / 2;
    const top = view.scrollTop;
    if (!top) throw new Error(`${current} 首屏未能滚动`);
    const edge = view.getBoundingClientRect().top;
    const block = [...paper.querySelectorAll('p')].find(p => p.getBoundingClientRect().bottom > edge);
    const offset = () => block.getBoundingClientRect().top - view.getBoundingClientRect().top;
    const before = offset(), shifts = {};
    recordWidth('首屏');
    for (const background of [false, true]) {
      switchTo(other);
      while (paper.isConnected || loading()) await frame();
      if (background) {
        while (!paper.querySelector('h1')) await frame();
        // 长文栏连续两次离场，旧离场回调执行后也不能重新占掉另一栏的宽度。
        recordWidth('后台生成完毕');
      }
      switchTo(current);
      while (!paper.isConnected || loading()) await frame();
      if (!background && paper.querySelector('h1')) throw new Error('第一次切回时全文已经生成');
      const phase = background ? '后台生成完毕切回' : '全文生成中切回';
      recordWidth(phase);
      shifts[phase] = [view.scrollTop - top, offset() - before];
    }
    while (!paper.lastElementChild.style.containIntrinsicBlockSize) await frame();
    shifts['全文量完高度'] = [view.scrollTop - top, offset() - before];
    return { shifts, widths };
  }, [names[0], name, rate]);
  assert.deepEqual(shifts, {
    '全文生成中切回': [0, 0],
    '后台生成完毕切回': [0, 0],
    '全文量完高度': [0, 0],
  });
  assert.deepEqual(widths, { '首屏': 0, '全文生成中切回': 0, '后台生成完毕': 0, '后台生成完毕切回': 0 });
  const prefix = rate === 1 ? '' : `CPU 降速 ${rate} 倍，`;
  for (const [phase, delta] of Object.entries(shifts)) {
    report.push(`${prefix}${phase}，滚动位置差 ${delta[0]} px，正文位置差 ${delta[1]} px`);
  }
}
try {
  await mkdir(artifacts, { recursive: true });
  server = await createServer(viteOptions('markdown-search', { optimizeDeps: { entries: ['index.html'] }, server: { host: '127.0.0.1', port, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/artifacts/**'] } } }));
  await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  page = await browser.newPage({ viewport: { width: 1420, height: 900 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '加入文档', exact: true }).click();
  await (await chooser).setFiles([
    { name: names[0], mimeType: 'text/markdown', buffer: Buffer.from(source) },
    { name: names[1], mimeType: 'text/markdown', buffer: Buffer.from('# Other 文档\n\nOther text.') },
    ...longCases.map(({ name }) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(longSource) })),
  ]);
  await page.locator('.markdown-paper .katex').waitFor();
  // 0.10.158 起长文按块排版，空闲时把每块量出的高度写回块上（src/components/MarkdownReader.vue measureBlocks() 的 containIntrinsicBlockSize），
  // 和搜索无关；等这一轮量完再记原样，后面「搜索不改 DOM」的比对才是比搜索本身。
  await page.waitForFunction(() => { const paper = document.querySelector('.markdown-paper'); return !paper?.classList.contains('heavy') || [...paper.querySelectorAll(':scope > div')].every(block => block.style.containIntrinsicBlockSize); });
  await page.waitForTimeout(300);
  const original = await page.locator('.markdown-paper').innerHTML();
  await query('needle', 1, 4);
  const highlights = await page.evaluate(() => [...CSS.highlights.entries()].filter(([name]) => name.startsWith('kaizhi-md-search-')).map(([name, highlight]) => ({ name, size: highlight.size, texts: [...highlight].map(range => range.toString()) })));
  assert.equal(highlights.find(value => !value.name.endsWith('-current'))?.size, 4);
  assert.deepEqual(highlights.find(value => !value.name.endsWith('-current'))?.texts, ['needle', 'NEEDLE', 'ＮＥＥＤＬＥ', 'needle']);
  await page.getByLabel('文档内搜索', { exact: true }).press('Enter'); await count(2, 4);
  await page.getByLabel('文档内搜索', { exact: true }).press('Shift+Enter'); await count(1, 4);
  await page.getByRole('button', { name: '下一个搜索结果', exact: true }).click(); await count(2, 4);
  await page.getByRole('button', { name: '下一个搜索结果', exact: true }).click(); await count(3, 4);
  await page.getByRole('button', { name: '下一个搜索结果', exact: true }).click(); await count(4, 4);
  assert.ok(await page.locator('.markdown-scroll').evaluate(element => element.scrollTop) > 1000, 'Full-text result beyond the viewport must be revealed');
  await page.getByRole('button', { name: '下一个搜索结果', exact: true }).click(); await count(1, 4);
  assert.ok(await page.locator('.markdown-scroll').evaluate(element => element.scrollTop) < 100, 'Next wraps to the first occurrence');
  report.push('Case-insensitive full-document matching, Unicode compatibility forms, exact counts, Enter/Shift+Enter/buttons and viewport-independent wrap navigation');

  await query('alpha beta', 1, 1);
  assert.equal(await page.evaluate(() => [...CSS.highlights.entries()].find(([name]) => name.startsWith('kaizhi-md-search-') && name.endsWith('-current'))?.[1].values().next().value.toString()), 'Alpha beta');
  await query('mathunique', 1, 1);
  assert.equal(await page.locator('.markdown-paper').innerHTML(), original, 'Search must not rewrite KaTeX, links or the document DOM');
  await query('\\text', 0, 0);
  await query('<script>', 1, 1);
  assert.equal(await page.evaluate(() => window.searchInjected), undefined, 'User text stays literal and cannot inject HTML');
  await page.getByRole('button', { name: '清除搜索', exact: true }).click();
  assert.equal(await page.getByLabel('文档内搜索', { exact: true }).inputValue(), '');
  assert.equal(await page.evaluate(() => [...CSS.highlights.keys()].filter(name => name.startsWith('kaizhi-md-search-')).length), 0);
  report.push('Cross-inline-node phrases, visible formula matches without hidden MathML/TeX duplication, literal HTML safety and clean highlight removal');

  await query('needle', 1, 4);
  await page.getByRole('button', { name: '查看源码', exact: true }).click();
  await count(1, 4);
  assert.equal(await page.locator('.markdown-paper pre').textContent(), source);
  await query('\\text', 1, 1);
  await page.getByRole('button', { name: '阅读视图', exact: true }).click(); await count(0, 0);
  await query('needle', 1, 4);
  await page.locator('.markdown-reader [data-tip="放大"], .reader-zoom [data-tip="放大"]').first().click(); await count(1, 4);
  assert.equal(await page.locator('.markdown-paper .katex').count(), 1);
  report.push('Source mode searches the exact original source, mode changes rebuild ranges, font-size changes preserve safe ranges and formulas');

  await page.getByLabel('文档内搜索', { exact: true }).press('Enter'); await count(2, 4);
  await select(1); await query('other', 1, 2);
  assert.equal(await page.evaluate(() => [...CSS.highlights.keys()].filter(name => name.startsWith('kaizhi-md-search-')).length), 2, 'Only the active reader owns registered highlights');
  await select(0); await count(2, 4);
  assert.equal(await page.getByLabel('文档内搜索', { exact: true }).inputValue(), 'needle');
  await select(1); await count(1, 2);
  await select(0); await count(2, 4);
  await page.getByRole('button', { name: '文档库', exact: true }).click();
  assert.equal(await page.evaluate(() => [...CSS.highlights.keys()].filter(name => name.startsWith('kaizhi-md-search-')).length), 0);
  await page.getByRole('tab', { name: names[0], exact: true }).click(); await count(2, 4);
  assert.equal(await page.getByLabel('文档内搜索', { exact: true }).inputValue(), 'needle');
  await page.getByRole('button', { name: `关闭 ${names[0]} 标签`, exact: true }).click();
  await page.getByRole('button', { name: '文档库', exact: true }).click();
  await page.getByRole('button', { name: `打开 ${names[0]}`, exact: true }).click();
  await page.locator('.markdown-paper .katex').waitFor();
  assert.equal(await page.getByLabel('文档内搜索', { exact: true }).inputValue(), '', 'Closed-tab search state does not leak into a new reader');
  report.push('Per-tab query and current match survive warm switching and cold library round trips; inactive/unmounted/closed readers release highlights and closed-tab state');

  await query('needle', 1, 4);
  // 搜索框的 Esc 改过（src/components/ReaderSearch.vue keydown()：「Esc 第一下只是离开搜索框，结果和高亮留着接着看；框里已经空了才算清掉。
  // 再按一次搜索快捷键回来，Esc 两下清空」）：第一下把焦点还给阅读、结果留着；回到框里再按一下才清掉查询和高亮。
  const field = page.getByLabel('文档内搜索', { exact: true });
  await field.press('Escape');
  assert.equal(await field.inputValue(), 'needle', 'First Esc keeps the query and its results');
  assert.equal(await field.evaluate(element => element === document.activeElement), false);
  await count(1, 4);
  await field.focus(); await field.press('Escape');
  assert.equal(await field.inputValue(), '');
  assert.equal(await field.evaluate(element => element === document.activeElement), false);
  assert.equal(await page.evaluate(() => [...CSS.highlights.keys()].filter(name => name.startsWith('kaizhi-md-search-')).length), 0);
  await page.screenshot({ path: resolve(artifacts, 'markdown-search-ui.png'), animations: 'disabled' });
  report.push('First Esc returns focus to reading with results kept, a second Esc clears query/highlights, with no runtime errors');

  const cdp = await page.context().newCDPSession(page);
  for (const { rate, name } of longCases) {
    if (rate !== 1) {
      await select(0);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    }
    await checkEarlySwitch(name, rate);
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await cdp.detach();
  assert.deepEqual(errors, []);
  await writeFile(resolve(artifacts, 'markdown-search-ui-report.json'), JSON.stringify({ passed: true, checks: report }, null, 2));
  console.log(JSON.stringify({ passed: true, checks: report }, null, 2));
} catch (reason) {
  if (page) {
    await page.screenshot({ path: resolve(artifacts, 'markdown-search-ui-failure.png') }).catch(() => {});
    console.error(JSON.stringify({ error: reason.message, completed: report, query: await page.getByLabel('文档内搜索', { exact: true }).inputValue().catch(() => null), count: await page.locator('.reader-search-count').textContent().catch(() => null), errors }, null, 2));
  }
  throw reason;
} finally { await browser?.close(); await server?.close(); }

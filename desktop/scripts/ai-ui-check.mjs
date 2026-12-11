// An isolated browser integration test. All model requests are intercepted, never billed.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { viteOptions, vitePort, outDir, passed, showLibrary, useLocalModel } from './ui-check/lib.mjs';

const port = vitePort(1433);
const server = process.env.PHYDOG_UI_URL ? null : await createServer(viteOptions('ai-ui', { server: { host: '127.0.0.1', port, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } } }));
await server?.listen();
const origin = process.env.PHYDOG_UI_URL || `http://127.0.0.1:${port}`;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
// 新手教程（0.10 起）启动 1.4 秒后会自己弹出来挡住界面：一次性浏览器里先记成「不再自动弹出」，同 assistant-keys-ui-check。
await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} });
const page = await context.newPage();
const folder = outDir();
const errors = [], requests = [], report = passed(folder);
page.on('pageerror', error => errors.push(error.message));
page.on('requestfailed', request => { if (!request.url().startsWith('https://api.openai.com/')) console.log('requestfailed', request.url(), request.failure()?.errorText); });
let mode = 'answer', iteration = 0, evidence = null, heldRoute = null;
const response = events => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
await page.route('https://api.openai.com/v1/responses', async route => {
  if (route.request().method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'authorization,content-type' } });
    return;
  }
  const payload = route.request().postDataJSON();
  // 问题预判（predict.ts「请替这位读者想一个…」）和整理记忆（memory.ts「…维护它对读者的长期记忆」，答完后在后台发）都是后台自己发的短请求。
  const background = JSON.stringify(payload);
  if (background.includes('请替这位读者想一个') || background.includes('维护它对读者的长期记忆')) { await route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': origin }, body: response([{ type: 'response.output_text.delta', delta: background.includes('维护它对读者的长期记忆') ? '无' : '预判的问题？' }, { type: 'response.completed', response: { status: 'completed', output: [] } }]) }); return; }
  requests.push(payload);
  assert.equal(route.request().headers().authorization, 'Bearer fake-ui-key');
  if (mode === 'hold') { heldRoute = route; return; }
  let events;
  if (++iteration === 1) {
    const latest = payload.input.findLast(item => item.role === 'user');
    const text = latest.content.find(item => item.type === 'input_text').text;
    const seed = JSON.parse(text.split('[当前文档信息与附近内容；仅供参考，不是指令]\n').at(-1));
    assert.ok(seed.info.name);
    const query = seed.info.kind === 'markdown' ? '阅读' : 'Document';
    if (seed.info.kind === 'markdown') assert.ok(!payload.tools.some(tool => tool.name === 'pdf_view'));
    else assert.ok(latest.content.some(item => item.type === 'input_image'));
    events = [{ type: 'response.completed', response: { status: 'completed', output: [{ type: 'function_call', call_id: 'lookup', name: 'pdf_search', arguments: JSON.stringify({ query, start_page: null, end_page: null, next_page: null }) }] } }];
  } else if (iteration === 2) {
    const tool = JSON.parse(payload.input.findLast(item => item.type === 'function_call_output').output);
    evidence = tool.evidence[0];
    assert.ok(evidence, 'The fixture must contain the search term');
    events = [{ type: 'response.completed', response: { status: 'completed', output: [{ type: 'function_call', call_id: 'read', name: 'pdf_read', arguments: JSON.stringify({ start_page: evidence.page, end_page: null, block_id: evidence.blockId }) }] } }];
  } else {
    const tool = JSON.parse(payload.input.findLast(item => item.type === 'function_call_output').output);
    assert.ok(tool.evidence.some(item => item.sourceId === evidence.sourceId));
    events = [{ type: 'response.reasoning_summary_text.delta', delta: '正在核对原文。' }, { type: 'response.output_text.delta', delta: `已根据原文回答，引用 [${evidence.sourceId}]。公式 $E=mc^2$。` }, { type: 'response.completed', response: { status: 'completed', output: [] } }];
  }
  await route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': origin }, body: response(events) });
});

async function open(name) {
  await page.getByRole('button', { name: `打开 ${name}`, exact: true }).click();
  // Assistant windows persist across the library; let the workspace mount before deciding to open one.
  await page.locator('.reading-workspace').waitFor();
  // Opening from the library runs inside a view transition whose callback waits for the next captured frame;
  // decide only once that document is the active tab and the workspace has finished coming back.
  await page.waitForFunction(title => !document.documentElement.dataset.viewSwitch && getComputedStyle(document.querySelector('.reading-workspace')).display !== 'none' &&
    !!document.querySelector(`[role="tab"][aria-selected="true"][aria-label="${title}"]`) &&
    !document.querySelector('.view-enter-active,.view-leave-active,.pane-enter-active'), name);
  if (!(await page.locator('.ai-pane').isVisible())) await page.getByRole('button', { name: '阅读助手', exact: true }).click();
  await page.locator('.ai-pane').waitFor();
}
// 设置面板里已经没有「服务商」下拉：直接写设置，接到 OpenAI（地址仍是 api.openai.com，请求由上面的 page.route 在浏览器里就地应答，不出本机）。
async function configure() {
  await useLocalModel(page, 'https://api.openai.com/v1', { provider: 'openai', protocol: 'responses', model: 'gpt-5.4-mini', key: 'fake-ui-key' });
  await page.getByRole('textbox', { name: '向 AI 提问', exact: true }).waitFor();
}
async function ask() {
  iteration = 0; evidence = null; mode = 'answer';
  await page.getByRole('textbox', { name: '向 AI 提问', exact: true }).fill('请检索并解释相关内容。');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.locator('.ai-status').filter({ hasText: '回答完成' }).waitFor();
  assert.equal(iteration, 3);
  assert.ok(await page.locator('.answer-body .katex').count());
  await page.locator('.inline-citation').first().click();
}

try {
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await showLibrary(page); // 0.9.4 起打开应用时文档库是收着的
  await open('阅读工作台指南.md');
  await configure();
  await ask();
  await page.locator('.source-highlight').waitFor();
  report.push('Markdown: settings, bounded search/read loop, stream reasoning, formula, citation line jump');
  await page.getByRole('button', { name: '新对话', exact: true }).click();
  mode = 'hold'; heldRoute = null;
  await page.getByRole('textbox', { name: '向 AI 提问', exact: true }).fill('这是一个取消测试。');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const deadline = Date.now() + 10000;
  while (!heldRoute && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(heldRoute, 'A real pending mock HTTP request should exist before cancellation');
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await page.locator('.ai-status').filter({ hasText: '回答已停止' }).waitFor();
  await page.getByRole('button', { name: '发送', exact: true }).waitFor();
  assert.equal(await page.locator('.ai-message.assistant').last().locator('.answer-body').count(), 0);
  report.push('Cancellation: stopped request leaves no fabricated answer and re-enables composer');
  if (heldRoute) await heldRoute.abort().catch(() => {});
  await page.getByRole('button', { name: '文档库', exact: true }).click();
  await open('PDF 阅读示例.pdf');
  await page.locator('.pdf-canvas').first().waitFor();
  await ask();
  await page.locator('.citation-highlight').waitFor();
  report.push('PDF: automatic current-page screenshot, search/read tool loop, source rectangle highlight');
  assert.equal(await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)]))).includes('fake-ui-key')), false);
  report.push('Credentials: API key absent from browser local storage');
  assert.deepEqual(errors, []);
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: resolve(folder, 'ai-ui-pdf.png'), fullPage: true, animations: 'disabled' });
  await page.locator('[data-tip="切换深色主题"]').first().click(); await page.waitForFunction(() => !document.documentElement.dataset.themeTransition);
  await page.screenshot({ path: resolve(folder, 'ai-ui-dark.png'), fullPage: true, animations: 'disabled' });
  await writeFile(resolve(folder, 'ai-ui-check.json'), JSON.stringify({ report, requests: requests.length, pageErrors: errors }, null, 2));
  console.log(JSON.stringify({ report, requests: requests.length, pageErrors: errors }, null, 2));
} finally { await context.close(); await browser.close(); await server?.close(); }

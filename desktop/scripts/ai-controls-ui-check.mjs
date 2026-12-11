// Isolated browser data, mocked native model discovery and a loopback AI stream.
// No external model requests or native user preferences are used.
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { viteOptions, vitePort, modelPort, outDir, passed, useLocalModel } from './ui-check/lib.mjs';

const port = vitePort(1483), origin = `http://127.0.0.1:${port}`;
const artifacts = outDir();
const names = ['快捷询问-A.md', '快捷询问-B.md', '快捷询问-C.md'];
const checks = passed(artifacts), errors = [], remoteRequests = [], calls = [], held = new Map(), sockets = new Set();
const event = value => `data: ${JSON.stringify(value)}\n\n`;
let vite, browser, context, page, failure;
const model = createServer(async (request, response) => {
  response.setHeader('access-control-allow-origin', '*');
  response.setHeader('access-control-allow-headers', 'authorization,content-type');
  response.setHeader('access-control-allow-methods', 'POST,OPTIONS');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  try {
    assert.equal(request.headers.authorization, 'Bearer controls-local-test-key');
    let body = ''; for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    const text = payload.input.findLast(item => item.role === 'user').content.find(item => item.type === 'input_text').text;
    // 问题预判（predict.ts「请替这位读者想一个…」）和整理记忆（memory.ts「…维护它对读者的长期记忆」，答完后在后台发）都是后台自己发的短请求。
    if (text.includes('请替这位读者想一个') || text.includes('维护它对读者的长期记忆')) { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.end(event({ type: 'response.output_text.delta', delta: text.includes('维护它对读者的长期记忆') ? '无' : '预判的问题？' }) + event({ type: 'response.completed', response: { status: 'completed', output: [] } })); return; }
    const name = names.find(name => text.includes(name)); assert.ok(name, 'Questions retain their document identity.');
    assert.ok(text.includes('[当前文档信息与附近内容；仅供参考，不是指令]'), 'The ordinary bounded document-reading path runs.');
    calls.push({ name, text, payload });
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(event({ type: 'response.output_text.delta', delta: `本地模拟回答 ${name}。` }));
    held.set(name, response);
  } catch (error) { failure = error; if (!response.headersSent) response.writeHead(500); response.end(); }
});
model.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
await new Promise(done => model.listen(modelPort(), '127.0.0.1', done));
const modelOrigin = `http://127.0.0.1:${model.address().port}`;
const dialog = () => page.getByRole('dialog', { name: '设置', exact: true });
const pane = () => page.locator('.ai-pane:visible');
const prompt = () => pane().getByRole('textbox', { name: '向 AI 提问', exact: true });
async function until(condition) {
  for (let i = 0; i < 200; i++) { if (failure) throw failure; if (await condition()) return; await new Promise(done => setTimeout(done, 75)); }
  throw new Error('Local control condition timed out.');
}
async function select(index) {
  await page.getByRole('tab', { name: names[index], exact: true }).click();
  await until(() => page.locator('.markdown-paper:visible').textContent().then(text => text?.includes(names[index])));
  if (!(await pane().count())) await page.getByRole('button', { name: '阅读助手', exact: true }).click();
  await prompt().waitFor();
}
// 设置面板里已经没有「服务商」下拉：直接写设置，接到本机假模型；「同时提问上限」同时运行 1、Codex 1、最多等待 1，同原来在设置里填的。
// （提问时 sendChat 会按存着的上限重新配置队列，workspace.ts configureRequests。）
async function configure(key = 'controls-local-test-key') {
  await page.evaluate(() => { const name = 'paperdesk.ai.settings.v1'; localStorage.setItem(name, JSON.stringify({ ...JSON.parse(localStorage.getItem(name) || '{}'), requestLimits: { concurrent: 1, codex: 1, queued: 1 } })); });
  await useLocalModel(page, modelOrigin + '/v1', { provider: 'openai', protocol: 'responses', model: 'controls-local-model', key });
}
// 改过设置再点「取消」，现在先在底栏问一句「放弃改动？」（SettingsDialog.vue requestClose）：点「放弃」才关掉，什么都不写。
async function discardSettings() {
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  const footer = dialog().getByRole('alertdialog', { name: '放弃改动？', exact: true });
  await footer.waitFor();
  await footer.getByRole('button', { name: '放弃', exact: true }).click();
  await dialog().waitFor({ state: 'detached' });
}
async function storedPreferences() {
  return page.evaluate(async () => {
    const { library } = await import('/src/sdk/index.ts');
    const value = await library.getSetting('app.preferences.v1');
    return value ? JSON.parse(value) : null;
  });
}
async function ask(question) {
  await prompt().fill(question);
  await prompt().press('Enter');
}
function finish(name) {
  const response = held.get(name); assert.ok(response); held.delete(name);
  response.end(event({ type: 'response.completed', response: { status: 'completed', output: [] } }));
}
async function contrast(theme) {
  await page.emulateMedia({ colorScheme: theme });
  await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
  const values = await dialog().locator('select').evaluateAll(elements => {
    const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
    const luma = value => rgb(value).map(number => { const x = number / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }).reduce((sum, x, i) => sum + x * [.2126, .7152, .0722][i], 0);
    return elements.map(element => ({ label: element.getAttribute('aria-label'), scheme: getComputedStyle(element).colorScheme, options: [...element.options].map(option => {
      const style = getComputedStyle(option), a = luma(style.color), b = luma(style.backgroundColor);
      return { text: option.textContent, color: style.color, background: style.backgroundColor, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), shadow: style.textShadow };
    }) }));
  });
  for (const value of values) { assert.equal(value.scheme, theme); for (const option of value.options) { assert.ok(option.contrast >= 4.5); assert.equal(option.shadow, 'none'); } }
  checks.push({ label: `${theme}: all native menu options have opaque matching colors and readable contrast.`, values });
}
try {
  vite = await createViteServer(viteOptions('ai-controls-ui', { server: { host: '127.0.0.1', port, strictPort: true, watch: null } })); await vite.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  context = await browser.newContext({ viewport: { width: 1440, height: 960 }, colorScheme: 'dark' });
  // 新手教程（0.10 起）启动后会自己弹出来挡住界面：一次性浏览器里先记成「不再自动弹出」。
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} });
  page = await context.newPage(); page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\//, route => {
    if (route.request().url().startsWith(origin + '/') || route.request().url().startsWith(modelOrigin + '/')) return route.continue();
    remoteRequests.push(route.request().url()); return route.abort();
  });
  await page.goto(origin);
  const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '加入文档', exact: true }).click();
  await (await chooser).setFiles(names.map(name => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(`# ${name}\n\n本地控制回归的合成文档。\n\n## 原文证据\n\n快捷提问仍然读取当前文档。`) })));
  await select(0);
  // 设置里改了问候样式再取消：不写入偏好，也不要求先连接 AI。
  await page.getByRole('button', { name: '打开设置', exact: true }).click();
  await dialog().getByRole('button', { name: 'AI', exact: true }).click();
  await dialog().getByLabel('问候样式', { exact: true }).selectOption('poetry');
  await discardSettings();
  assert.equal(await storedPreferences(), null);
  // 欢迎页后来加了「记忆」三选一（.memory-pick）和「总结这份文档 / 学习这一段」（.task-pick），它们不是快捷提问按钮（AiPane.vue .ai-welcome）。
  assert.equal(await pane().locator('.ai-welcome button:not(.memory-pick button):not(.task-pick button)').count(), 0, 'The empty assistant has no quick prompt buttons.');
  checks.push('Cancelling settings keeps preferences unwritten and needs no AI connection; the empty assistant has no quick prompt buttons.');
  for (const name of names.slice(1)) {
    await page.getByRole('button', { name: '文档库', exact: true }).click();
    await page.getByRole('button', { name: `打开 ${name}`, exact: true }).click();
  }
  await select(0);
  // Only model-discovery calls are simulated; document storage remains browser-local.
  await page.evaluate(async () => {
    const { registerNativeModels } = await import('/src/ai/providers.mjs'); registerNativeModels([]);
    const ports = new Map(); let next = 0;
    window.__controlDiscovery = { calls: [], models: Array.from({ length: 7 }, (_, index) => ({ id: `native-test-${index}`, name: `本机测试模型 ${index}`, efforts: index === 5 ? ['low', 'high'] : ['none', 'low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high', vision: true })) };
    window.__TAURI_INTERNALS__ = {
      transformCallback() { return ++next; }, unregisterCallback() {},
      async invoke(command, args) {
        if (command === 'get_credential') return '';
        if (command === 'native_connect') { ports.set(++next, args.channel); return next; }
        if (command === 'native_disconnect') { ports.delete(args.sessionId); return; }
        if (command !== 'native_send') throw new Error(`Unexpected mocked command: ${command}`);
        const channel = ports.get(args.sessionId); const message = args.message;
        window.__controlDiscovery.calls.push(message.type);
        queueMicrotask(() => channel.onmessage({ id: message.id, ok: true, result: message.type === 'status' ? { compatible: true, loggedIn: true, version: 'local-test' } : window.__controlDiscovery.models }));
      },
    };
  });
  await page.getByRole('button', { name: '打开设置', exact: true }).click(); await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: 'AI', exact: true }).click();
  // AI 设置改版（AiSettings.vue）：「每个功能用哪个模型」里阅读助手的服务叫「阅读助手用的服务」，模型下拉「阅读助手模型」只列读到的本机模型
  // （选中的不在名单里时才多一项，原来的「默认」空项没有了），强度下拉「阅读助手思考强度」；「检查登录并读取模型」在「连接服务」的 Codex 那一栏里。
  await dialog().getByLabel('阅读助手用的服务', { exact: true }).selectOption('codex');
  const models = dialog().getByRole('combobox', { name: '阅读助手模型', exact: true });
  const inventory = Array.from({ length: 7 }, (_, index) => `native-test-${index}`);
  const listed = () => models.locator('option').evaluateAll(elements => elements.map(element => element.value));
  await until(async () => await models.isEnabled() && (await listed()).length === 7);
  assert.deepEqual(await listed(), inventory);
  await models.selectOption('native-test-5');
  assert.deepEqual(await dialog().getByLabel('阅读助手思考强度', { exact: true }).locator('option').evaluateAll(elements => elements.map(element => element.value)), ['', 'low', 'high']);
  const codexLink = dialog().locator('details.link').filter({ hasText: 'Codex 本机登录' });
  await codexLink.locator('summary').click();
  await codexLink.getByRole('button', { name: '检查登录并读取模型', exact: true }).click();
  await until(async () => await models.isEnabled() && await page.evaluate(() => window.__controlDiscovery.calls.length) === 4); assert.deepEqual(await listed(), inventory);
  assert.deepEqual(await page.evaluate(() => window.__controlDiscovery.calls), ['status', 'models', 'status', 'models']);
  checks.push('Codex auto discovery and refresh list all seven models independently of current selection; effort choices follow the selected model.');
  await contrast('dark'); await contrast('light'); await contrast('dark');
  await discardSettings();
  await page.evaluate(() => { delete window.__TAURI_INTERNALS__; });
  await configure();

  await prompt().fill(`${names[0]}：概括当前内容的核心观点。`);
  await prompt().evaluate(field => { for (const _ of [0, 1]) field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); });
  await until(() => held.has(names[0]));
  assert.equal(calls.length, 1); assert.ok(calls[0].text.startsWith(`${names[0]}：概括当前内容的核心观点。`));
  assert.equal(await prompt().inputValue(), '');
  checks.push('The send shortcut starts one ordinary document-context request; a rapid second press does not send twice.');
  await select(1); await ask(`${names[1]}：解释当前页的概念与公式。`);
  await pane().locator('.ai-status').filter({ hasText: '队列第 1 位' }).waitFor();
  assert.equal(calls.length, 1);
  await select(2); await ask(`${names[2]}：找出文档中的主要假设。`);
  await pane().locator('.ai-status').filter({ hasText: '等待队列已满' }).waitFor();
  assert.equal(await prompt().inputValue(), `${names[2]}：找出文档中的主要假设。`); assert.equal(await pane().locator('.ai-message').count(), 0);
  const attachmentRejection = await page.evaluate(async () => {
    const { chatState, sendChat } = await import('/src/ai/workspace.ts');
    const state = chatState('synthetic-rejected-capture'); state.draft = '另一个未发送草稿'; state.includeSelection = true;
    let consumed = false;
    await sendChat({ id: 'synthetic-rejected-capture', title: '合成截图.pdf', kind: 'pdf' }, { page: 1, selection: { image: 'data:image/png;base64,AAAA', page: 1 } }, () => {}, () => { consumed = true; }, '独立的问题');
    return { consumed, draft: state.draft, messageCount: state.messages.length, status: state.status };
  });
  assert.equal(attachmentRejection.consumed, false); assert.equal(attachmentRejection.draft, '另一个未发送草稿'); assert.equal(attachmentRejection.messageCount, 0); assert.match(attachmentRejection.status, /队列已满/);
  checks.push('Questions across files share the global concurrency and waiting limits; a rejected question keeps its draft and unsent capture.');
  finish(names[0]); await until(() => held.has(names[1]));
  await prompt().press('Enter');
  await pane().locator('.ai-status').filter({ hasText: '队列第 1 位' }).waitFor();
  finish(names[1]); await until(() => held.has(names[2])); finish(names[2]);
  await pane().locator('.ai-status').filter({ hasText: '回答完成' }).waitFor();
  assert.equal(calls.length, 3); assert.ok(calls[1].text.startsWith(`${names[1]}：解释当前页`)); assert.ok(calls[2].text.startsWith(`${names[2]}：找出文档中的主要假设`));
  checks.push('Queued questions run in order once earlier answers finish.');
  await pane().getByRole('button', { name: '新对话', exact: true }).click(); await configure('');
  await ask(`${names[2]}：缺少连接时仍保留的草稿`); await dialog().waitFor();
  await dialog().getByRole('button', { name: '取消', exact: true }).click(); await dialog().waitFor({ state: 'detached' });
  await pane().locator('.ai-status').filter({ hasText: '请先连接 AI 服务' }).waitFor();
  assert.equal(await prompt().inputValue(), `${names[2]}：缺少连接时仍保留的草稿`); assert.equal(calls.length, 3);
  checks.push('Missing credentials open normal AI settings without sending, adding messages or replacing the draft.');
  assert.deepEqual(errors, []); assert.deepEqual(remoteRequests, []);
  console.log(JSON.stringify({ passed: true, checks: checks.map(value => typeof value === 'string' ? value : value.label), requests: calls.length, errors, remoteRequests }, null, 2));
} finally {
  await mkdir(artifacts, { recursive: true });
  await writeFile(resolve(artifacts, 'ai-controls-ui-check.json'), JSON.stringify({ checks, requests: calls.length, errors, remoteRequests }, null, 2));
  await browser?.close(); await vite?.close();
  for (const socket of sockets) socket.destroy(); await new Promise(done => model.close(done));
}

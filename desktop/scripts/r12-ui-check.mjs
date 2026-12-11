// Round 12: the region quick-ask card appears before the screenshot finishes encoding, Escape keeps the
// screenshot for asking by hand, and the composer takes images (button, paste) that go out with the question.
import { chromium } from 'playwright';
import { createServer as createViteServer } from 'vite';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { viteOptions, vitePort, modelPort, outDir, passed, showLibrary, useLocalModel } from './ui-check/lib.mjs';

const artifacts = outDir(), checks = passed(artifacts), errors = [], requests = [];
const event = value => `data: ${JSON.stringify(value)}\n\n`;
const model = createServer(async (request, response) => {
  response.setHeader('access-control-allow-origin', '*');
  response.setHeader('access-control-allow-headers', 'authorization,content-type');
  response.setHeader('access-control-allow-methods', 'POST,OPTIONS');
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  let body = ''; for await (const chunk of request) body += chunk;
  const payload = JSON.parse(body);
  // 后台自己发的短请求（问题预判 predict.ts、整理记忆 memory.ts）不算提问。
  if (!body.includes('请替这位读者想一个') && !body.includes('维护它对读者的长期记忆')) requests.push(payload);
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  response.end(event({ type: 'response.output_text.delta', delta: '好的。' }) + event({ type: 'response.completed', response: { status: 'completed', output: [] } }));
});
await new Promise(done => model.listen(modelPort(), '127.0.0.1', done));
const modelOrigin = `http://127.0.0.1:${model.address().port}`;
const port = vitePort(1482), origin = `http://127.0.0.1:${port}`;
let PNG, PNG2;
let server, browser;

try {
  await mkdir(artifacts, { recursive: true });
  server = await createViteServer(viteOptions('r12-ui', { server: { host: '127.0.0.1', port, strictPort: true, watch: null } })); await server.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  // 新手教程（0.10 起）启动后会自己弹出来挡住界面：一次性浏览器里先记成「不再自动弹出」。
  await context.addInitScript(() => { try { localStorage.setItem('tour.v2', JSON.stringify({ seen: {}, hidden: true })) } catch {} });
  const page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/^https?:\/\//, route => { const url = route.request().url(); return url.startsWith(origin) || url.startsWith(modelOrigin) ? route.continue() : route.abort(); });
  await page.goto(origin);
  // 两张附图要不一样：同一张图现在只发一次（workspace.ts orderImages「同一张图只发一次」）。
  const png = color => page.evaluate(color => { const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 30; const context = canvas.getContext('2d'); context.fillStyle = color; context.fillRect(0, 0, 40, 30); return canvas.toDataURL('image/png'); }, color).then(url => Buffer.from(url.split(',')[1], 'base64'));
  PNG = await png('#c33'); PNG2 = await png('#36c');

  // Local model：设置面板里已经没有「服务商」下拉，直接写设置。
  await useLocalModel(page, modelOrigin + '/v1', { provider: 'openai', protocol: 'responses', model: 'r12-local-model', key: 'r12-local-key' });
  await showLibrary(page); // 0.9.4 起打开应用时文档库是收着的

  // ---- The card shows up at once; the screenshot is filled in when its encoding finishes ---------------------
  await page.getByRole('button', { name: '打开 PDF 阅读示例.pdf', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.page-slot.page-ready'));
  await page.waitForTimeout(500);
  await page.locator('[data-tip="框选公式或图表，发给阅读助手"]').click();
  const box = await page.locator('.page-slot').first().boundingBox();
  await page.mouse.move(box.x + 80, box.y + 100); await page.mouse.down();
  await page.mouse.move(box.x + 520, box.y + 520, { steps: 8 });
  const quick = page.getByRole('dialog', { name: '框选快捷提问', exact: true });
  const shown = page.evaluate(() => new Promise(done => { const start = performance.now(); const tick = () => document.querySelector('.capture-quick-actions') ? done(performance.now() - start) : requestAnimationFrame(tick); tick(); }));
  await page.mouse.up();
  const delay = await shown;
  await quick.waitFor();
  assert.ok(delay < 400, `The card appears right after release (${Math.round(delay)}ms).`);
  checks.push(`The quick-ask card appears ${Math.round(delay)}ms after release, without waiting for the screenshot encoding.`);

  // ---- Escape closes the card but keeps the screenshot for asking by hand -----------------------------------
  await page.keyboard.press('Escape'); await quick.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '阅读助手', exact: true }).click();
  const pane = page.locator('.ai-pane:visible');
  // 输入框上方的截图预览改成了「随问题发送的图片」一排缩略图：刚截、还没留住的那张 alt 是「刚截的图」（AiPane.vue .composer-shots）。
  const preview = pane.locator('.composer-shots').getByAltText('刚截的图', { exact: true });
  await preview.waitFor();
  assert.match(await preview.getAttribute('src'), /^data:image\/png;base64,/);
  checks.push('Escape closes the quick-ask card but keeps the screenshot above the composer.');

  // ---- Composer images: the button and Ctrl+V paste -----------------------------------------------------------
  // 现在刚截的图是临时的：添加或粘贴图片会把它换掉，要一起发得先单击它留住（加红框）。AiPane.vue freshShot / keepShot / addImages。
  await preview.click();
  await pane.locator('.composer-shots .shot.kept').getByAltText('已保留的图片', { exact: true }).waitFor();
  await pane.locator('.attach-file').setInputFiles({ name: '图一.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => document.querySelectorAll('.ai-pane .composer-shots .shot.kept img').length === 2, null, { timeout: 5000 }).catch(async error => { throw new Error(`No attachment: ${await pane.locator('.ai-error').allTextContents()} ${await pane.locator('.attach-file').count()}`); });
  await pane.getByRole('textbox', { name: '向 AI 提问', exact: true }).evaluate((textarea, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'paste.png', { type: 'image/png' }));
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...PNG2]);
  await page.waitForFunction(() => document.querySelectorAll('.ai-pane .composer-shots .shot.kept img').length === 3);
  await page.waitForTimeout(500); // 第三张缩略图的进场动画走完再截图
  await page.screenshot({ path: resolve(artifacts, 'r12-composer-images.png') });
  await pane.getByRole('switch', { name: '文档上下文', exact: true }).uncheck();
  const prompt = pane.getByRole('textbox', { name: '向 AI 提问', exact: true });
  await prompt.fill('这三张图分别是什么？'); await prompt.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.ai-pane .composer-shots .shot'));
  // 回答气泡在请求发出前就先出现（先显示思考行）：等回答正文出来，请求才一定到了本机假模型。
  await pane.locator('.ai-message.assistant .answer-body').first().waitFor();
  const last = requests.at(-1);
  const images = JSON.stringify(last).match(/"input_image"/g)?.length || 0;
  assert.equal(images, 3, `The question carries the screenshot and both composer images (${images}).`);
  assert.equal(await pane.locator('.sent-context img').count(), 3);
  checks.push('Composer images (button and Ctrl+V) go out with the question next to the screenshot, then the composer clears.');

  // ---- The system prompt is short and conversational -----------------------------------------------------------
  const system = String(last.instructions || '');
  assert.ok(system.includes('说人话') && !system.includes('清楚区分原文'), system);
  checks.push('The system prompt asks for plain, human answers and no longer insists on the original text.');

  assert.deepEqual(errors, []);
  await writeFile(resolve(artifacts, 'r12-ui-check.json'), JSON.stringify({ checks }, null, 2));
  console.log(checks.join('\n'));
} finally { await browser?.close(); await server?.close(); await new Promise(done => model.close(done)); }

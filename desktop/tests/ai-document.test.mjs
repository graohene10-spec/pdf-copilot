import test from 'node:test';
import assert from 'node:assert/strict';
import { mockIPC } from '@tauri-apps/api/mocks';
import { TextIndex, textBlocks } from '../src/document/text-index.mjs';
import { DocumentService } from '../src/document/pdf-service.mjs';
import { validateToolCall, toolsForVision } from '../src/document/tools.mjs';
import { DOCUMENT_LIMITS, normalizeDocumentLimits } from '../src/document/limits.mjs';
import { MarkdownService } from '../src/document/markdown-service.mjs';
import { createDocumentSession } from '../src/document/session.mjs';
import { streamDocumentChat } from '../src/ai/document-chat.mjs';
import { streamTurn } from '../src/ai/providers.mjs';
import { getNativeStatus } from '../src/ai/native.mjs';
import { apiOrigin, loadAiSettings, loadApiKey, saveAiSettings } from '../src/ai/settings.mjs';

const id = 'dabc1234-1234-1234-1234-123412341234';
const request = (query, next = null) => ({ query, start_page: null, end_page: null, next_page: next });
function sse(events) {
  const bytes = new TextEncoder().encode(events.map(event => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\r\n\r\n`).join(''));
  return new Response(new ReadableStream({ start(controller) {
    // Split within UTF-8 and SSE frame boundaries to test the real stream adapter.
    for (let at = 0; at < bytes.length; at += 7) controller.enqueue(bytes.slice(at, at + 7));
    controller.close();
  } }), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('Markdown tools cite original source lines and respect fenced headings', async () => {
  const lines = ['# 文档', '', '```markdown', '# 代码里的标题', '```', ...Array(80).fill(''), '## 原理', '', '量子几何的定义与条件。'];
  const service = new MarkdownService(lines.join('\n'), '研究.md');
  const seed = await service.begin(id, 1, false, null, {});
  assert.equal(seed.info.kind, 'markdown');
  assert.deepEqual(seed.info.outline.map(item => item.title), ['文档', '原理']);
  const result = await service.tool(id, 'pdf_search', request('量子几何'));
  assert.equal(result.complete, true);
  assert.ok(result.evidence[0].line > 80);
  assert.match(result.evidence[0].text, /量子几何/);
  assert.match(result.evidence[0].sourceId, /^S[a-zA-Z0-9]+-\d+$/);
  const read = await service.tool(id, 'pdf_read', { start_page: result.evidence[0].page, end_page: null, block_id: result.evidence[0].blockId });
  assert.ok(read.evidence.some(item => item.sourceId === result.evidence[0].sourceId));
  await assert.rejects(service.tool(id, 'pdf_view', { page: 1, block_id: null }), /手动附件/);
  await assert.rejects(service.tool(id, 'execute', { command: 'anything' }), /不支持/);
  service.close();
  await assert.rejects(service.tool(id, 'pdf_info', { outline_offset: 0 }), /会话已结束/);
});

test('Markdown search reports partial coverage and allows bounded continuation', async () => {
  const lines = Array(81 * 25).fill(''); lines[81 * 24] = 'target 中文目标';
  const service = new MarkdownService(lines.join('\n'), 'large.md');
  await service.begin(id, 1, false, null, { searchPages: 10 });
  const first = await service.tool(id, 'pdf_search', request('目标'));
  assert.equal(first.complete, false); assert.equal(first.next_page, 11); assert.equal(first.evidence.length, 0);
  const second = await service.tool(id, 'pdf_search', request('目标', first.next_page));
  const third = await service.tool(id, 'pdf_search', request('目标', second.next_page));
  assert.equal(third.complete, true); assert.ok(third.evidence.some(item => item.text.includes('目标')));
  service.close();
});

test('document sessions cancel outstanding reads and enforce question budgets', async () => {
  const controller = new AbortController();
  const document = await createDocumentSession({ text: '# 内容\n\n说明' }, { title: 'note.md' }, { calls: 1 }, false, () => {}, controller.signal);
  await document.document.tool('pdf_info', { outline_offset: 0 });
  await assert.rejects(document.document.tool('pdf_info', { outline_offset: 0 }), /上限/);
  controller.abort();
  await assert.rejects(document.document.tool('pdf_info', { outline_offset: 0 }), /会话已结束/);
  document.close();
});

const item = (text, x, y) => ({ str: text, transform: [10, 0, 0, 10, x, y], width: text.length * 5, height: 10 });
const fixture = (count = 10) => ({
  numPages: count,
  getPageLabels: async () => Array.from({ length: count }, (_, i) => i === 0 ? 'i' : String(i)),
  getOutline: async () => [{ title: 'Definitions', dest: [1] }],
  getPage: async page => ({ getViewport: () => ({ width: 500 }), getTextContent: async () => ({ items: page === 5 ? [] : [item(page === 2 ? 'The coupling constant is defined by equation (6.23).' : 'Page ' + page + ' discussion of the approximation.', 40, 600), item('Next paragraph states the assumptions.', 40, 560)] }) }),
});
test('text reconstruction separates columns and preserves equation numbers and geometry', () => {
  const items = [];
  for (let i = 0; i < 6; i++) { items.push(item('Left ' + i, 30, 600 - i * 12)); items.push(item('Right ' + i, 280, 600 - i * 12)); }
  const blocks = textBlocks({ items }, 7, 500);
  assert(blocks[0].text.includes('Left 5')); assert(!blocks[0].text.includes('Right'));
  assert(blocks[1].text.includes('Right')); assert.equal(blocks[0].rect.space, 'pdf-points');
  const index = new TextIndex(); index.add(7, blocks);
  index.add(2, [{ blockId: 'p2-b0', text: '式 (6.23) 定义耦合常数', rect: {} }]);
  assert.equal(index.search('(6.23)')[0].page, 2); assert.equal(index.search('耦合常数')[0].page, 2);
});
test('document service finds earlier definitions, tracks physical pages and limits image reads', async () => {
  const images = [];
  const service = new DocumentService(fixture(), { name: 'Synthetic' }, () => 8, async page => { images.push(page); return 'data:image/jpeg;base64,YQ=='; });
  const seed = await service.begin('session-123', 8, true, undefined, { images: 2 });
  assert.equal(seed.seed.evidence[0].page, 8); assert.equal(seed.seed.evidence[0].pageLabel, '7');
  const search = await service.tool('session-123', 'pdf_search', { query: '(6.23)', start_page: null, end_page: null, next_page: null });
  assert.equal(search.evidence[0].page, 2); assert.equal(search.complete, true);
  const read = await service.tool('session-123', 'pdf_read', { start_page: 2, block_id: search.evidence[0].blockId });
  assert(read.evidence.some(item => item.text.includes('assumptions')));
  assert.equal(read.evidence[0].sourceId, search.evidence[0].sourceId);
  assert.deepEqual((await service.tool('session-123', 'pdf_read', { start_page: 5 })).noTextPages, [5]);
  await service.tool('session-123', 'pdf_view', { page: 2, block_id: null });
  await service.tool('session-123', 'pdf_view', { page: 5, block_id: null });
  await assert.rejects(service.tool('session-123', 'pdf_view', { page: 8 }), /上限/);
  assert.deepEqual(images, [2, 5]); service.close();
  await assert.rejects(service.tool('session-123', 'pdf_info', {}), /结束/);
});
test('cancellation during extraction cannot return data from a closed document', async () => {
  let finish; const pdf = fixture(); pdf.getPage = async () => ({ getViewport: () => ({ width: 500 }), getTextContent: () => new Promise(resolve => { finish = resolve; }) });
  const service = new DocumentService(pdf, {}, () => 1, async () => '');
  const pending = service.begin('session-456', 1, false);
  while (!finish) await new Promise(resolve => setTimeout(resolve, 1));
  service.close(); finish({ items: [item('must not return', 40, 600)] });
  await assert.rejects(pending, /切换|关闭|abort/i); assert.equal(service.index.pages.size, 0);
});
test('screenshot seed follows its nearby paragraphs and lazy text cleanup avoids rendered pages', async () => {
  const pdf = fixture(2), cleaned = [];
  pdf.getPage = async page => ({ getViewport: () => ({ width: 500 }), cleanup: () => cleaned.push(page), getTextContent: async () => ({ items: Array.from({ length: 12 }, (_, i) => item('Paragraph ' + i, 40, 700 - i * 45)) }) });
  const service = new DocumentService(pdf, {}, () => 2, async () => '', page => page === 1);
  const seed = await service.begin('nearby-1234', 1, false, { space: 'pdf-points', x: 40, y: 240, width: 120, height: 20 });
  assert(seed.seed.evidence.some(item => item.text.includes('Paragraph 10')));
  assert(!seed.seed.evidence.some(item => item.text.includes('Paragraph 0')));
  assert.deepEqual(cleaned, [1]);
  await service.tool('nearby-1234', 'pdf_read', { start_page: 2 }); assert.deepEqual(cleaned, [1]); service.close();
});
test('large-document searches report partial coverage and continue without claiming absence', async () => {
  const service = new DocumentService(fixture(300), {}, () => 280, async () => '');
  await service.begin('coverage-1234', 280, false);
  const result = await service.tool('coverage-1234', 'pdf_search', { query: 'nonexistentword', start_page: 1, end_page: 300, next_page: null });
  assert.equal(result.complete, false); assert.equal(result.next_page, 121); assert.deepEqual(result.evidence, []);
  const next = await service.tool('coverage-1234', 'pdf_search', { query: '(6.23)', start_page: 1, end_page: 300, next_page: result.next_page });
  assert.equal(next.complete, false); assert.equal(next.next_page, 241); assert(next.evidence.some(item => item.page === 2)); service.close();
});
test('tool arguments cannot read arbitrary files or unlimited pages', () => {
  assert.throws(() => validateToolCall('pdf_read', { start_page: 1, end_page: 9 }, 20), /最多/);
  assert.throws(() => validateToolCall('pdf_read', { start_page: 1, path: 'secret' }, 20), /未知/);
  assert.throws(() => validateToolCall('pdf_read', { start_page: 1, constructor: 'secret' }, 20), /未知/);
  assert.throws(() => validateToolCall('shell', {}, 20), /不支持/);
  assert.throws(() => validateToolCall('pdf_view', { page: 99 }, 20), /超出/);
  assert(!toolsForVision(false).some(tool => tool.name === 'pdf_view'));
});

test('resource defaults migrate to five images and invalid stored values cannot bypass hard ceilings', () => {
  assert.equal(DOCUMENT_LIMITS.images, 5); assert.equal(normalizeDocumentLimits().images, 5);
  const limits = normalizeDocumentLimits({ images: 10000, pages: -5, characters: Infinity, calls: '999', rounds: NaN, searchPages: 501, searchMilliseconds: 900000, seedCharacters: 999999, path: 'secret' });
  assert.equal(limits.images, 10); assert.equal(limits.pages, 1); assert.equal(limits.characters, 24000); assert.equal(limits.calls, 12);
  assert.equal(limits.rounds, 3); assert.equal(limits.searchPages, 500); assert.equal(limits.searchMilliseconds, 30000); assert.equal(limits.seedCharacters, 8000); assert.equal(limits.path, undefined);
});

test('five default page images succeed; the sixth is rejected without rendering', async () => {
  const rendered = [], service = new DocumentService(fixture(), {}, () => 1, async page => { rendered.push(page); return 'data:image/jpeg;base64,YQ=='; });
  const seed = await service.begin('five-pages-test', 1, true);
  assert.equal(seed.limits.images, 5);
  for (let page = 1; page <= 5; page++) { const result = await service.tool('five-pages-test', 'pdf_view', { page }); assert.equal(result.remaining.images, 5 - page); }
  await assert.rejects(service.tool('five-pages-test', 'pdf_view', { page: 6 }), /上限/);
  assert.deepEqual(rendered, [1, 2, 3, 4, 5]); service.close();
});

test('per-question resource snapshots isolate custom limits, page caps and call caps', async () => {
  const config = { images: 1, calls: 2, pages: 1 }, service = new DocumentService(fixture(), {}, () => 1, async () => 'data:image/jpeg;base64,YQ==');
  const seed = await service.begin('limited-session', 1, true, undefined, config); config.images = 10; config.pages = 40;
  assert.equal(seed.limits.images, 1); assert.equal(seed.limits.pages, 1);
  await assert.rejects(service.tool('limited-session', 'pdf_view', { page: 2 }), /上限/);
  const image = await service.tool('limited-session', 'pdf_view', { page: 1 }); assert.equal(image.remaining.images, 0);
  await assert.rejects(service.tool('limited-session', 'pdf_info', {}), /次数上限/);
  const other = await service.begin('another-session', 1, true); assert.equal(other.limits.images, 5);
  service.close();
});

test('custom text and search limits bound seeds and nearby scanning', async () => {
  const pdf = fixture(50), scanned = [];
  pdf.getPage = async page => { scanned.push(page); return { getViewport: () => ({ width: 500 }), getTextContent: async () => ({ items: [item('definition '.repeat(800), 40, 600)] }) }; };
  const service = new DocumentService(pdf, {}, () => 25, async () => '');
  const seed = await service.begin('bounded-scan', 25, false, undefined, { characters: 1000, searchPages: 10 });
  assert.equal(seed.seed.evidence.reduce((sum, item) => sum + item.text.length, 0), 1000); assert.equal(seed.remaining.characters, 0);
  scanned.length = 0;
  const result = await service.tool('bounded-scan', 'pdf_search', { query: 'definition' });
  assert(scanned.length <= 10); assert(result.indexedPages <= 11); assert.deepEqual(result.evidence, []); service.close();
});

test('expanded searches retain early hits even after the fixed text cache evicts their pages', async () => {
  const service = new DocumentService(fixture(300), {}, () => 300, async () => '');
  await service.begin('expanded-search', 300, false, undefined, { searchPages: 300, searchMilliseconds: 30000 });
  const result = await service.tool('expanded-search', 'pdf_search', { query: '(6.23)', start_page: 1, end_page: 300 });
  assert.equal(result.complete, true); assert.equal(result.searchedPages, 300); assert.equal(result.next_page, null);
  assert(result.evidence.some(item => item.page === 2)); assert(service.index.pages.size <= 256); assert.equal(service.index.get(2), undefined);
  service.close();
});

test('PDF selection anchors seed text to the selected physical page and crop neighborhood', async () => {
  const loadedPages = [];
  const pdf = {
    numPages: 12,
    getPageLabels: async () => null,
    getOutline: async () => null,
    getPage: async number => {
      loadedPages.push(number);
      return {
        getViewport: () => ({ width: 600, height: 900 }),
        getTextContent: async () => ({ items: Array.from({ length: 25 }, (_, at) => ({
          str: at === 18 ? 'Selected crop evidence' : at === 0 ? 'Top-of-page unrelated content' : `Paragraph ${at + 1}`,
          transform: [1, 0, 0, 1, 20, 800 - at * 30], width: 160, height: 10,
        })) }),
      };
    },
  };
  // Page 2 remains the scroll anchor while the user selects a visible area on page 9.
  const session = await createDocumentSession({ pdf, page: 2, selection: { page: 9, rect: { x: 20, y: 258, width: 160, height: 10, space: 'pdf-points' } } },
    { title: 'two-visible-pages.pdf' }, {}, false, () => {});
  try {
    assert.equal(session.seed.info.currentPage, 9);
    assert.deepEqual(loadedPages, [9]);
    assert.ok(session.seed.seed.evidence.every(source => source.page === 9));
    assert.ok(session.seed.seed.evidence.some(source => source.text.includes('Selected crop evidence')));
    assert.ok(!session.seed.seed.evidence.some(source => source.text.includes('Top-of-page unrelated content')),
      'Crop coordinates must reach DocumentService.begin so the seed uses nearby blocks');
  } finally { session.close(); }
});

test('adapted OpenAI document loop preserves tool results, source IDs and stream deltas', async () => {
  const original = globalThis.fetch, payloads = [], sources = [], deltas = [];
  let call = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const payload = JSON.parse(options.body); payloads.push(payload);
    if (++call === 1) return sse([{ type: 'response.completed', response: { status: 'completed', output: [
      { type: 'reasoning', id: 'r1', encrypted_content: 'opaque-reasoning' },
      { type: 'function_call', call_id: 'search1', name: 'pdf_search', arguments: JSON.stringify(request('量子几何')) },
    ] } }]);
    const result = payload.input.find(item => item.type === 'function_call_output');
    const source = JSON.parse(result.output).evidence[0].sourceId;
    return sse([{ type: 'response.output_text.delta', delta: `定义见 [${source}]。` }, { type: 'response.completed', response: { status: 'completed', output: [] } }]);
  };
  const session = await createDocumentSession({ text: '# 定义\n\n量子几何是本测试的文档内容。' }, { title: 'test.md' }, {}, false, list => sources.push(...list));
  try {
    await streamDocumentChat({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'fake-key', model: 'gpt-5.4-mini', effort: 'medium', messages: [{ role: 'user', content: '定义是什么？' }], onDelta: delta => deltas.push(delta) }, session.document, session.seed);
    assert.equal(payloads.length, 2); assert.equal(payloads[0].store, false);
    assert.ok(payloads[0].tools.every(tool => tool.strict));
    assert.ok(!payloads[0].tools.some(tool => tool.name === 'pdf_view'));
    assert.ok(payloads[1].input.some(item => item.encrypted_content === 'opaque-reasoning'));
    assert.match(payloads[0].instructions, /Markdown/);
    assert.ok(sources.some(source => deltas.join('').includes(source.sourceId)));
  } finally { session.close(); globalThis.fetch = original; }
});

test('API credentials cannot be sent to insecure remote endpoint or URL userinfo', () => {
  assert.equal(apiOrigin('https://example.com/v1'), 'https://example.com/*');
  assert.equal(apiOrigin('http://localhost:1234/v1'), 'http://localhost:1234/*');
  assert.throws(() => apiOrigin('http://example.com/v1'), /HTTPS/);
  assert.throws(() => apiOrigin('https://user:password@example.com'), /密码/);
});

test('adapted API transport redacts keys from errors and rejects incomplete streams', async () => {
  const original = globalThis.fetch;
  const options = { provider: 'deepseek', baseUrl: 'https://api.deepseek.com', apiKey: 'secret-key', model: 'deepseek-flash', effort: 'high', messages: [{ role: 'user', content: 'hi' }] };
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'secret-key bad credential' } }), { status: 401 });
    await assert.rejects(streamTurn(options), error => !error.message.includes('secret-key') && error.message.includes('[已隐藏]'));
    globalThis.fetch = async () => sse([{ choices: [{ delta: { content: 'partial' } }] }, '[DONE]']);
    await assert.rejects(streamTurn(options), /未完整|断开/);
  } finally { globalThis.fetch = original; }
});

test('browser preview stores API keys only in memory and clearly rejects local Codex', async () => {
  const map = new Map();
  globalThis.localStorage = { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) };
  const settings = { ...loadAiSettings(), provider: 'openai', rememberKey: true, apiKey: 'should-not-save' };
  await saveAiSettings(settings, 'memory-secret');
  assert.equal(await loadApiKey('openai'), 'memory-secret');
  assert.ok([...map.values()].every(value => !value.includes('memory-secret') && !value.includes('should-not-save')));
  await assert.rejects(getNativeStatus(), /Windows 桌面版/);
  delete globalThis.localStorage;
});

test('legacy AI settings keep saved preferences and credentials while filling and clamping limits', async t => {
  const stored = {
    provider: 'custom', rememberKey: true, apiKey: 'obsolete', model: 'saved-model',
    documentLimits: { pages: 100, characters: 10 }, requestLimits: { concurrent: 0, queued: 99 },
  };
  globalThis.localStorage = { getItem: key => key === 'paperdesk.ai.settings.v1' ? JSON.stringify(stored) : null };
  globalThis.window = globalThis;
  t.after(() => {
    delete globalThis.localStorage;
    delete globalThis.__TAURI_INTERNALS__;
    delete globalThis.__TAURI_EVENT_PLUGIN_INTERNALS__;
    delete globalThis.window;
  });
  mockIPC((command, args) => {
    assert.equal(command, 'get_credential');
    assert.deepEqual(args, { provider: 'custom' });
    return 'saved-secret';
  });

  const settings = loadAiSettings();
  assert.equal(settings.model, 'saved-model');
  assert.equal(settings.rememberKey, true);
  assert.equal(settings.effort, 'high');
  assert.equal('apiKey' in settings, false);
  assert.equal(settings.documentLimits.pages, 40);
  assert.equal(settings.documentLimits.characters, 1000);
  assert.equal(settings.documentLimits.calls, 12);
  assert.deepEqual(settings.requestLimits, { concurrent: 1, codex: 1, queued: 16 });
  assert.equal(await loadApiKey(settings.provider), 'saved-secret');
});

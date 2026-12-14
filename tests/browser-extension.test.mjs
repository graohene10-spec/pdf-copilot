import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setImmediate as flush } from 'node:timers/promises';
import { classify, displayName } from '../browser-extension/detect.mjs';
import { chunks, LIMIT } from '../browser-extension/frames.mjs';
import { ping, sendPdf } from '../browser-extension/transfer.mjs';

const url = 'https://example.test/paper.PdF?token=private';
const request = { url, tabId: 2, frameId: 0, type: 'main_frame', requestId: 'r1', method: 'GET', timeStamp: 10 };
const pdf = { name: 'Content-Type', value: 'Application/Pdf; charset=binary' };
const response = { ...request, statusCode: 200, responseHeaders: [pdf] };
const commit = {
  tabId: 2, frameId: 0, url, documentId: 'd1', documentLifecycle: 'active',
  timeStamp: 15, transitionType: 'link', transitionQualifiers: [],
};
const block = 192 * 1024;
const job = { url, disposition: '', title: 'Paper' };

test('MV3 key fixes the native origin and permissions cover only the PDF workflow', async () => {
  const path = new URL('../browser-extension/manifest.json', import.meta.url);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  const key = Buffer.from(manifest.key, 'base64');
  assert.equal(createPublicKey({ key, format: 'der', type: 'spki' }).asymmetricKeyType, 'rsa');
  const id = createHash('sha256').update(key).digest('hex').slice(0, 32)
    .replace(/./g, digit => String.fromCharCode(97 + parseInt(digit, 16)));
  assert.equal(id, 'djhdniphcpkiofebhplibdbldgmnamdi');
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.incognito, 'not_allowed');
  assert.deepEqual(manifest.permissions.sort(), ['nativeMessaging', 'storage', 'webNavigation', 'webRequest']);
  assert.deepEqual(manifest.host_permissions, ['http://*/*', 'https://*/*']);
});

test('path hints, MIME, status, attachment and main-frame GET eligibility', () => {
  assert.equal(classify(request), 'candidate');
  const endpoint = 'https://example.test/file?name=book.pdf';
  assert.equal(classify({ ...request, url: endpoint }), 'skip');
  assert.equal(classify({ ...response, url: endpoint }), 'pdf');
  assert.equal(classify({ ...response, statusCode: 302 }), 'skip');
  assert.equal(classify({ ...response, responseHeaders: [] }), 'pdf');
  const mime = value => [{ name: 'CONTENT-TYPE', value }];
  assert.equal(classify({ ...response, responseHeaders: mime('application/octet-stream') }), 'pdf');
  assert.equal(classify({ ...response, url: endpoint, responseHeaders: mime('application/octet-stream') }), 'skip');
  for (const change of [
    { method: 'POST' }, { frameId: 1 }, { type: 'sub_frame' }, { type: 'xmlhttprequest' },
    { tabId: -1 }, { incognito: true }, { documentLifecycle: 'prerender' }, { statusCode: 404 },
    { url: 'file:///x.pdf' }, { url: 'blob:https://example.test/x.pdf' }, { url: 'data:,x.pdf' },
    { responseHeaders: mime('text/html; charset=UTF-8') },
    { responseHeaders: [pdf, { name: 'Content-Disposition', value: ' Attachment ; filename=a.pdf' }] },
  ]) assert.equal(classify({ ...response, ...change }), 'skip', JSON.stringify(change));
});

test('display names prefer UTF-8 disposition, omit URL parameters and never use a URL title', () => {
  assert.equal(displayName("inline; filename=a.pdf; filename*=UTF-8''%E4%B9%A6.pdf", url), '书.pdf');
  assert.equal(displayName('inline; filename="one file.pdf"', url), 'one file.pdf');
  assert.equal(displayName('', url), 'paper.PdF');
  assert.equal(displayName('', 'https://example.test/', 'Book'), 'Book');
  assert.equal(displayName('', 'https://example.test/', url), '文档.pdf');
  assert.equal(displayName('', 'https://example.test/?token=private', 'example.test/?token=private'), '文档.pdf');
});

test('arbitrary stream boundaries reconstruct full blocks and a short tail', async () => {
  const bytes = Buffer.from(Array.from({ length: 2 * block + 13 }, (_, i) => i % 251));
  const stream = new ReadableStream({
    start(controller) {
      for (const [a, b] of [[0, 2], [2, block - 1], [block - 1, bytes.length]]) {
        controller.enqueue(bytes.subarray(a, b));
      }
      controller.close();
    },
  });
  const parts = await Array.fromAsync(chunks(stream));
  assert.deepEqual(parts.map(p => p.length), [block, block, 13]);
  assert.deepEqual(Buffer.concat(parts), bytes);
  assert.equal(stream.locked, false);
  await assert.rejects(Array.fromAsync(chunks(new Response('').body)), RangeError);
});

test('decoded byte count accepts exactly 256 MiB and cancels on the next byte', async () => {
  const slice = new Uint8Array(1024 * 1024);
  for (const extra of [0, 1]) {
    let reads = 0, cancelled = false, bytes = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (++reads <= 256) controller.enqueue(slice);
        else if (extra) controller.enqueue(slice.subarray(0, 1));
        else controller.close();
      },
      cancel() { cancelled = true; },
    });
    async function consume() {
      for await (const part of chunks(stream)) bytes += part.length;
    }
    if (extra) await assert.rejects(consume(), RangeError);
    else {
      await consume();
      assert.equal(bytes, LIMIT);
      assert.equal(LIMIT, 256 * 1024 * 1024);
    }
    assert.equal(cancelled, Boolean(extra));
  }
});

function event() {
  const listeners = [];
  return {
    addListener(listener) { listeners.push(listener); },
    emit(...args) { for (const listener of listeners) listener(...args); },
  };
}

function setup(t) {
  const messages = [], actions = [], ports = [];
  const state = { messages, actions, ports, tab: { url, status: 'complete' }, frame: { ...commit } };
  state.fetch = t.mock.method(globalThis, 'fetch', async () => new Response('%PDF-1.7', {
    headers: { 'Content-Type': 'application/pdf' },
  }));
  const runtime = {
    connectNative(name) {
      const port = {
        name, onMessage: event(), onDisconnect: event(),
        disconnect() { port.closed = true; },
        reply({ v, id, seq, type }, overrides) {
          const replies = { ping: 'pong', begin: 'ready', chunk: 'ack', end: 'opened' };
          port.onMessage.emit({ v, id, seq, type: replies[type], ...overrides });
        },
        postMessage(message) {
          messages.push(message);
          if (message.type !== 'cancel' && message.type !== state.pause) {
            queueMicrotask(() => port.reply(message));
          }
        },
      };
      ports.push(port);
      return port;
    },
  };
  const tabs = {
    onCreated: event(), onRemoved: event(), onReplaced: event(),
    async get() { return state.tab; },
    async remove(id) { actions.push(['close', id]); },
    async goBack(id) {
      actions.push(['back', id]);
      if (state.noHistory) throw new Error('no history');
    },
  };
  const webNavigation = {
    onBeforeNavigate: event(), onCommitted: event(), onCreatedNavigationTarget: event(),
    onHistoryStateUpdated: event(), onReferenceFragmentUpdated: event(),
    async getFrame() { return state.frame; },
  };
  const webRequest = {
    onBeforeRequest: event(), onHeadersReceived: event(), onErrorOccurred: event(), onCompleted: event(),
  };
  const session = {};
  const storage = {
    local: { async get(defaults) { return { enabled: state.enabled ?? defaults.enabled }; } },
    session: {
      async get(defaults) { return { ...defaults, ...session }; },
      async set(changes) { Object.assign(session, changes); },
    },
    onChanged: event(),
  };
  globalThis.chrome = { tabs, webNavigation, webRequest, storage, runtime };
  t.after(() => {
    tabs.onRemoved.emit(2);
    delete globalThis.chrome;
  });
  return Object.assign(state, globalThis.chrome);
}

test('standalone probe disconnects and has no fetch or file messages', async t => {
  const s = setup(t);
  assert.equal(await ping(), true);
  assert.deepEqual(s.messages.map(m => m.type), ['ping']);
  assert.equal(s.ports[0].closed, true);
  assert.equal(s.fetch.mock.callCount(), 0);
});

test('popup defaults on, writes a local boolean and probes independently when off', async t => {
  const s = setup(t);
  const message = {};
  const status = { dataset: {}, querySelector(selector) { assert.equal(selector, 'span'); return message; } };
  const toggle = { addEventListener(type, listener) { toggle[type] = listener; } };
  globalThis.document = { querySelector: selector => selector === '#enabled' ? toggle : status };
  t.after(() => { delete globalThis.document; });
  s.storage.local.set = ({ enabled }) => { s.enabled = enabled; };
  await import('../browser-extension/popup.js?first');
  assert.equal(toggle.checked, true);
  assert.equal(message.textContent, '已连接');
  assert.equal(status.dataset.state, 'on');
  toggle.checked = false;
  toggle.change();
  assert.equal(s.enabled, false);
  s.pause = 'ping';
  await import('../browser-extension/popup.js?second');
  assert.equal(toggle.checked, false);
  s.ports[1].onDisconnect.emit();
  await flush();
  assert.equal(message.textContent, '未连接');
  assert.equal(status.dataset.state, 'off');
  assert.equal(toggle.disabled, false);
});

test('one port per transfer, no URL in frames, ack before next read, opened before success', async t => {
  const s = setup(t);
  let reads = 0;
  const bytes = new Uint8Array(block).fill(251);
  s.fetch.mock.mockImplementation(async () => new Response(new ReadableStream({
    pull(controller) {
      if (++reads === 1) controller.enqueue(bytes);
      else { controller.enqueue(new Uint8Array([3])); controller.close(); }
    },
  }, { highWaterMark: 0 })));
  s.pause = 'chunk';
  const result = sendPdf(job, new AbortController().signal);
  await flush();
  const [port] = s.ports;
  const [probe, begin, first] = s.messages;
  assert.equal(port.name, 'com.phydog.reading.pdf');
  assert.equal(reads, 1);
  assert.deepEqual(s.messages.map(m => m.type), ['ping', 'begin', 'chunk']);
  const envelope = { v: 1, id: probe.id };
  assert.match(probe.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(begin, { ...envelope, type: 'begin', name: 'paper.PdF' });
  assert.deepEqual(first, { ...envelope, type: 'chunk', seq: 0, data: Buffer.from(bytes).toString('base64') });
  const [target, options] = s.fetch.mock.calls[0].arguments;
  assert.equal(target, url);
  assert.equal(options.credentials, 'include');
  assert.equal(options.redirect, 'error');
  s.pause = 'end';
  port.reply(first);
  await flush();
  assert.deepEqual(s.messages[3], { ...envelope, type: 'chunk', seq: 1, data: 'Aw==' });
  assert.deepEqual(s.messages[4], { ...envelope, type: 'end', count: 2, bytes: block + 1 });
  assert.equal(port.closed, undefined);
  port.reply(s.messages[4]);
  assert.equal(await result, true);
  assert.equal(port.closed, true);
});

test('reject partial, HTML, attachment and oversize responses before begin', async t => {
  const s = setup(t);
  for (const init of [
    { status: 206 }, { headers: { 'Content-Type': 'text/html' } },
    { headers: { 'Content-Disposition': 'attachment' } }, { headers: { 'Content-Length': LIMIT + 1 } },
  ]) {
    s.fetch.mock.mockImplementation(async () => new Response('body', init));
    assert.equal(await sendPdf(job, new AbortController().signal), false);
  }
  assert.equal(s.messages.some(m => m.type === 'begin'), false);
  assert.ok(s.ports.every(p => p.closed));
});

test('misnumbered or unrelated acknowledgements abort instead of sending end', async t => {
  const s = setup(t);
  s.pause = 'chunk';
  for (const reply of [{ seq: 1 }, { id: 'other' }, { v: 2 }, { type: 'opened' }]) {
    const result = sendPdf(job, new AbortController().signal);
    await flush();
    s.ports.at(-1).reply(s.messages.at(-1), reply);
    assert.equal(await result, false);
    assert.equal(s.messages.at(-1).type, 'cancel');
  }
  assert.equal(s.messages.some(m => m.type === 'end'), false);
});

test('host disconnect cancels a pending stream read', async t => {
  const s = setup(t);
  let cancelled = false;
  s.fetch.mock.mockImplementation(async () => new Response(new ReadableStream({
    cancel() { cancelled = true; },
  })));
  const result = sendPdf(job, new AbortController().signal);
  await flush();
  s.ports[0].onDisconnect.emit();
  assert.equal(await result, false);
  assert.equal(cancelled, true);
  assert.equal(s.fetch.mock.calls[0].arguments[1].signal.aborted, true);
});

let workerId = 0;
async function worker(t) {
  const s = setup(t);
  s.now = 0;
  t.mock.method(Date, 'now', () => s.now);
  let generation = 0;
  await import(`../browser-extension/worker.js?test=${++workerId}`);
  s.link = () => {
    s.tabs.onCreated.emit({ id: 2 });
    s.webNavigation.onCreatedNavigationTarget.emit({ tabId: 2, sourceTabId: 1, url });
  };
  s.navigate = (details = {}) => {
    s.frame.documentId = 'doc-' + ++generation;
    s.webRequest.onBeforeRequest.emit(request);
    s.webRequest.onHeadersReceived.emit(response);
    s.webNavigation.onCommitted.emit({ ...commit, documentId: s.frame.documentId, ...details });
    return flush();
  };
  return s;
}

test('client redirects and rapid repeat visits stay in the browser without host contact', async t => {
  const s = await worker(t);
  s.link();
  await s.navigate({ transitionQualifiers: ['server_redirect', 'client_redirect'] });
  assert.equal(s.ports.length, 0);
  assert.deepEqual(s.actions, []);
  await s.navigate({ transitionQualifiers: ['server_redirect'] });
  s.now = 9_999;
  await s.navigate();
  assert.equal(s.ports.length, 1);
  assert.equal(s.fetch.mock.callCount(), 1);
  assert.deepEqual(s.actions, [['back', 2]]);
  s.now = 10_000;
  await s.navigate();
  assert.equal(s.ports.length, 2);
});

test('redirect follows request ID, pairs commit before headers, opens final URL once', async t => {
  const s = await worker(t);
  const final = 'https://example.test/download?id=1';
  s.webRequest.onBeforeRequest.emit(request);
  s.webRequest.onHeadersReceived.emit({ ...response, statusCode: 302 });
  s.webRequest.onBeforeRequest.emit({ ...request, url: final });
  s.tab.url = s.frame.url = final + '#page=2';
  s.webNavigation.onCommitted.emit(s.frame);
  s.webRequest.onHeadersReceived.emit({ ...response, url: final, requestId: 'other' });
  await flush();
  assert.equal(s.ports.length, 0);
  s.webRequest.onHeadersReceived.emit({ ...response, url: final });
  s.webNavigation.onCommitted.emit(s.frame);
  await flush();
  assert.equal(s.fetch.mock.callCount(), 1);
  assert.equal(s.fetch.mock.calls[0].arguments[0], final);
  assert.deepEqual(s.actions, [['back', 2]]);
});

test('a POST redirected to GET stays excluded for the whole request', async t => {
  const s = await worker(t);
  s.webRequest.onBeforeRequest.emit({ ...request, method: 'POST', url: 'https://example.test/form' });
  s.webRequest.onHeadersReceived.emit({ ...response, method: 'POST', statusCode: 303 });
  await s.navigate();
  assert.equal(s.ports.length, 0);
  s.webRequest.onCompleted.emit(response);
  assert.deepEqual(s.actions, []);
});

test('downloads, stale or mismatched commits, history, inactive and disabled tabs do not transfer', async t => {
  const s = await worker(t);
  s.webRequest.onBeforeRequest.emit(request);
  s.webRequest.onHeadersReceived.emit(response);
  await flush();
  assert.equal(s.ports.length, 0);
  s.webRequest.onErrorOccurred.emit(request);
  for (const change of [
    { timeStamp: 1 }, { url: 'https://example.test/' }, { documentLifecycle: 'prerender' },
    { transitionQualifiers: ['forward_back'] }, { documentId: undefined },
  ]) await s.navigate(change);
  s.tab.incognito = true;
  await s.navigate();
  s.tab.incognito = false;
  s.enabled = false;
  await s.navigate();
  assert.equal(s.ports.length, 0);
});

test('ambiguous same-URL requests are skipped and a document is attempted only once', async t => {
  const s = await worker(t);
  s.webRequest.onBeforeRequest.emit({ ...request, requestId: 'older' });
  await s.navigate();
  assert.equal(s.ports.length, 0);
  await s.navigate();
  s.webRequest.onBeforeRequest.emit({ ...request, requestId: 'newer' });
  s.webRequest.onHeadersReceived.emit({ ...response, requestId: 'newer' });
  s.webNavigation.onCommitted.emit(s.frame);
  await flush();
  assert.equal(s.ports.length, 1);
});

test('only the first PDF in a proven new link target can be closed', async t => {
  const s = await worker(t);
  s.link();
  await s.navigate();
  assert.deepEqual(s.actions, [['close', 2]]);
  s.link();
  s.webNavigation.onCommitted.emit({ ...commit, url: 'https://example.test/other' });
  s.now += 10_000;
  await s.navigate();
  s.tabs.onCreated.emit({ id: 2 });
  s.noHistory = true;
  s.now += 10_000;
  await s.navigate();
  assert.deepEqual(s.actions, [['close', 2], ['back', 2], ['back', 2]]);
});

test('missing native host never fetches or changes the tab', async t => {
  const s = await worker(t);
  s.pause = 'ping';
  await s.navigate();
  s.ports[0].onDisconnect.emit();
  await flush();
  assert.equal(s.fetch.mock.callCount(), 0);
  assert.deepEqual(s.actions, []);
});

test('opened rechecks live document, URL, pinned state, navigation and switch', async t => {
  const s = await worker(t);
  s.pause = 'end';
  for (const change of [
    () => { s.frame.documentId = 'same-url-reload'; },
    () => { s.tab.url = 'https://example.test/elsewhere'; },
    () => { s.tab.pinned = true; },
    () => { s.tab.pendingUrl = url; },
    () => { s.tab.status = 'loading'; },
    () => { s.enabled = false; },
  ]) {
    s.tab = { url, status: 'complete' };
    s.frame = { ...commit };
    s.link();
    s.now += 15_000;
    await s.navigate();
    assert.equal(s.messages.at(-1).type, 'end');
    change();
    s.ports.at(-1).reply(s.messages.at(-1));
    await flush();
  }
  assert.deepEqual(s.actions, []);
});

test('navigation, removal, replacement and disabling cancel transfers and ignore late opened', async t => {
  const s = await worker(t);
  s.pause = 'end';
  for (const interrupt of [
    () => s.webNavigation.onBeforeNavigate.emit(request),
    () => s.webRequest.onBeforeRequest.emit({ ...request, requestId: 'reload' }),
    () => s.tabs.onRemoved.emit(2),
    () => s.tabs.onReplaced.emit(3, 2),
    () => s.storage.onChanged.emit({ enabled: { newValue: false } }, 'local'),
  ]) {
    s.now += 10_000;
    await s.navigate();
    const end = s.messages.at(-1);
    assert.equal(end.type, 'end');
    interrupt();
    s.ports.at(-1).reply(end);
    await flush();
    assert.equal(s.messages.at(-1).type, 'cancel');
    assert.equal(s.ports.at(-1).closed, true);
    s.tabs.onRemoved.emit(2);
  }
  assert.deepEqual(s.actions, []);
});

test('failed and timed-out receipts leave the original tab intact', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await worker(t);
  s.pause = 'end';
  await s.navigate();
  s.ports[0].reply(s.messages.at(-1), { type: 'failed' });
  await flush();
  s.now += 10_000;
  await s.navigate();
  const end = s.messages.at(-1);
  t.mock.timers.tick(30000);
  s.ports[1].reply(end);
  await flush();
  assert.equal(s.ports[1].closed, true);
  assert.deepEqual(s.actions, []);
});

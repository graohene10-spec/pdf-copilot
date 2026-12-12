import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const exe = fileURLToPath(new URL('../native-host/bin/PdfCopilotHost.exe', import.meta.url));
const realExe = process.env.PDF_COPILOT_REAL_HOST_PATH || exe;
const supported = process.platform === 'win32' && existsSync(exe);

function frame(value) {
  const body = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4); header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

function host(mode = 'normal', real = false) {
  const child = spawn(real ? realExe : exe, real ? [] : ['--test-server', mode], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const messages = []; const waiters = []; let bytes = Buffer.alloc(0), diagnostics = '';
  child.stdout.on('data', chunk => {
    bytes = Buffer.concat([bytes, chunk]);
    while (bytes.length >= 4 && bytes.length >= bytes.readUInt32LE(0) + 4) {
      const count = bytes.readUInt32LE(0);
      assert.ok(count > 0 && count < 1024 * 1024, 'native output frame must be below 1 MiB');
      const message = JSON.parse(bytes.subarray(4, count + 4).toString('utf8'));
      bytes = bytes.subarray(count + 4); messages.push(message);
      for (const resolve of waiters.splice(0)) resolve();
    }
  });
  child.stderr.on('data', chunk => { diagnostics += chunk.toString(); });
  return {
    child, messages, diagnostics: () => diagnostics,
    send(value) { child.stdin.write(frame(value)); },
    async until(predicate, timeout = 15000) {
      const deadline = Date.now() + timeout;
      while (!messages.some(predicate)) {
        if (Date.now() >= deadline) throw Error(`native host timed out; received ${JSON.stringify(messages)}; ${diagnostics}`);
        await Promise.race([new Promise(resolve => waiters.push(resolve)), new Promise(resolve => setTimeout(resolve, 25))]);
      }
      return messages.find(predicate);
    },
    async close() {
      child.stdin.end();
      if (child.exitCode !== null) return;
      await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise((_, reject) => setTimeout(() => { child.kill(); reject(Error('native host did not exit after client disconnect')); }, 3000))]);
      assert.equal(bytes.length, 0, 'native stdout contains framed JSON only');
    },
  };
}

test('native host rejects a previously allowed extension origin and exchanges frames without arguments', { skip: !supported }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'kaizhi-host-'));
  try {
    const helper = join(dir, 'PdfCopilotHost.exe');
    const origin = 'chrome-extension://' + 'a'.repeat(32) + '/';
    copyFileSync(exe, helper);
    // Pin a missing executable so startup never probes an installed Codex.
    writeFileSync(join(dir, 'host-config.json'), JSON.stringify({ codexPath: join(dir, 'codex.exe'), allowedOrigins: [origin] }));
    const options = { windowsHide: true, timeout: 5000 };
    const rejected = spawnSync(helper, [origin], options);
    assert.equal(rejected.status, 1);
    assert.equal(rejected.stdout.length, 0);

    const input = frame({ id: '取消', type: 'cancel', targetId: 'idle' });
    const desktop = spawnSync(helper, [], { ...options, input });
    assert.equal(desktop.status, 0, desktop.stderr.toString());
    assert.equal(desktop.stdout.readUInt32LE(0), desktop.stdout.length - 4);
    assert.deepEqual(JSON.parse(desktop.stdout.subarray(4).toString()), { id: '取消', ok: true, result: { cancelled: false } });
  } finally {
    assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
    rmSync(dir, { recursive: true, force: true });
  }
});

async function readStatus(client) {
  client.send({ id: 'status', type: 'status' });
  const status = await client.until(m => m.id === 'status');
  assert.equal(status.ok, true);
  assert.equal(JSON.stringify(status).includes('credential_must_not_be_forwarded'), false);
  assert.deepEqual(Object.keys(status.result).sort(), ['compatible', 'diagnostic', 'loggedIn', 'path', 'version']);
  assert.equal(status.result.path, exe);
  return status.result;
}

test('native host status and model metadata use sanitized responses', { skip: !supported }, async () => {
  const client = host();
  try {
    const status = await readStatus(client);
    assert.equal(status.loggedIn, true); assert.equal(status.compatible, true); assert.equal(status.diagnostic, null);
    assert.equal(status.version, 'codex-cli 0.159.2 (protocol fixture)');
    client.send({ id: 'models', type: 'models' });
    const models = await client.until(m => m.id === 'models');
    assert.equal(models.ok, true); assert.equal(models.result[0].id, 'fixture-model');
    assert.deepEqual(models.result[0].efforts, ['low', 'high']); assert.equal(models.result[0].vision, true);
  } finally { await client.close(); }
});

test('native host reports an old configured version without pretending to know login', { skip: !supported }, async () => {
  const client = host('version-old');
  try {
    const status = await readStatus(client);
    assert.equal(status.compatible, false); assert.equal(status.version, 'codex-cli 0.149.1');
    assert.equal(status.loggedIn, null);
    assert.ok(status.diagnostic.includes(exe)); assert.ok(status.diagnostic.includes('0.149.1')); assert.ok(status.diagnostic.includes('0.159.2'));
    client.send({ id: 'models', type: 'models' });
    const models = await client.until(m => m.id === 'models');
    assert.equal(models.ok, false); assert.ok(models.error.includes(exe)); assert.ok(models.error.includes('0.149.1'));
  } finally { await client.close(); }
});

for (const mode of ['version-alpha', 'version-build']) {
  test(`native host accepts official semver suffix format for ${mode}`, { skip: !supported }, async () => {
    const client = host(mode);
    try {
      const status = await readStatus(client);
      assert.equal(status.compatible, true); assert.equal(status.loggedIn, true); assert.equal(status.diagnostic, null);
      assert.equal(status.version, mode === 'version-alpha' ? 'codex-cli 0.159.2-alpha.1' : 'codex-cli 0.160.0+build.windows.1');
    } finally { await client.close(); }
  });
}

for (const mode of ['version-invalid', 'version-missing', 'version-timeout', 'status-failed']) {
  test(`native host preserves safe diagnostics for ${mode}`, { skip: !supported }, async () => {
    const client = host(mode);
    try {
      const status = await readStatus(client);
      assert.equal(status.loggedIn, null);
      assert.equal(status.compatible, mode === 'status-failed' ? true : null);
      if (mode !== 'status-failed') assert.equal(status.version, null);
      assert.equal(typeof status.diagnostic, 'string');
    } finally { await client.close(); }
  });
}

test('native host streams UTF-8 and inline images in restricted ephemeral threads', { skip: !supported }, async () => {
  const client = host();
  try {
    client.send({ id: 'chat', type: 'chat', model: 'fixture-model', effort: 'high', text: '解释这张图。', history: [{ role: 'user', content: '历史文本' }], images: ['data:image/png;base64,iVBORw=='] });
    await client.until(m => m.id === 'chat' && m.event === 'done');
    assert.equal(client.messages.filter(m => m.event === 'delta').map(m => m.text).join(''), '你好，PDF。');
    assert.equal(client.diagnostics(), '');
  } finally { await client.close(); }
});

for (const mode of ['quick-http', 'quick-custom', 'quick-ordinary']) {
  test(`quick explanation transport and explicit tier: ${mode}`, { skip: !supported }, async () => {
    const client = host(mode);
    const quickExplain = mode !== 'quick-ordinary';
    try {
      client.send({ id: 'warm', type: 'warm', model: 'fixture-model', quickExplain });
      assert.equal((await client.until(m => m.id === 'warm')).ok, true);
      client.send({ id: 'q', type: 'chat', text: 'sample', model: 'fixture-model', effort: 'high', tier: 'ultrafast', quickExplain });
      const result = await client.until(m => m.id === 'q' && ['done', 'error'].includes(m.event));
      assert.equal(result.event, 'done');
      assert.equal(result.timing.prepared, true);
    } finally { await client.close(); }
  });
}

test('native host rejects unsupported actions and remote images before forwarding', { skip: !supported }, async () => {
  const client = host();
  try {
    client.send({ id: 'bad', type: 'shell', command: 'not allowed' });
    assert.equal((await client.until(m => m.id === 'bad')).ok, false);
    client.send({ id: 'remote', type: 'chat', text: 'test', images: ['https://example.com/image.png'] });
    assert.equal((await client.until(m => m.id === 'remote')).ok, false);
    client.send({ id: 'malformed', type: 'chat', text: 'test', images: 'data:image/png;base64,iVBORw==' });
    assert.equal((await client.until(m => m.id === 'malformed')).ok, false);
  } finally { await client.close(); }
});

for (const mode of ['tool', 'tool-event', 'ephemeral-refused', 'sandbox-refused', 'lost-child']) {
  test(`native host fails closed for ${mode}`, { skip: !supported }, async () => {
    const client = host(mode);
    try {
      client.send({ id: 'chat', type: 'chat', text: 'test' });
      assert.equal((await client.until(m => m.id === 'chat' && m.event === 'error')).event, 'error');
      assert.equal(client.messages.some(m => m.event === 'done'), false);
    } finally { await client.close(); }
  });
}

test('native host cancels an active turn and clears it', { skip: !supported }, async () => {
  const client = host('hanging');
  try {
    client.send({ id: 'chat', type: 'chat', text: 'test' });
    await client.until(m => m.id === 'chat' && m.event === 'reasoning');
    client.send({ id: 'cancel', type: 'cancel', targetId: 'chat' });
    assert.equal((await client.until(m => m.id === 'cancel')).result.cancelled, true);
    await client.until(m => m.id === 'chat' && m.event === 'done');
  } finally { await client.close(); }
});

for (const mode of ['document-tool', 'document-image']) {
  test(`native host routes allowlisted PDF requests and accepts bound results: ${mode}`, { skip: !supported }, async () => {
    const client = host(mode);
    try {
      client.send({ id: 'chat', type: 'chat', text: 'Explain', pdfTools: true, pdfVision: mode === 'document-image' });
      const call = await client.until(m => m.event === 'tool');
      assert.equal(call.tool, mode === 'document-image' ? 'pdf_view' : 'pdf_search');
      client.send({ id: 'foreign', type: 'tool-result', targetId: 'other-chat', callId: call.callId, text: '{}' });
      assert.equal((await client.until(m => m.id === 'foreign')).ok, false);
      client.send({ id: 'result', type: 'tool-result', targetId: 'chat', callId: call.callId, text: '{"sourceId":"Sfixture-1","page":2}', images: mode === 'document-image' ? ['data:image/png;base64,iVBORw=='] : [] });
      assert.equal((await client.until(m => m.id === 'result')).ok, true);
      await client.until(m => m.event === 'done'); assert(client.messages.some(m => m.text?.includes('Sfixture-1')));
      client.send({ id: 'stale', type: 'tool-result', targetId: 'chat', callId: call.callId, text: '{}' });
      assert.equal((await client.until(m => m.id === 'stale')).ok, false);
    } finally { await client.close(); }
  });
}
for (const mode of ['document-unknown', 'document-foreign']) {
  test(`native PDF tool mode still rejects invalid actions: ${mode}`, { skip: !supported }, async () => {
    const client = host(mode);
    try { client.send({ id: 'chat', type: 'chat', text: 'Explain', pdfTools: true }); await client.until(m => m.event === 'error'); assert(!client.messages.some(m => m.event === 'tool')); }
    finally { await client.close(); }
  });
}
test('unsupported Codex dynamic tools fail before inference with a compatibility marker', { skip: !supported }, async () => {
  const client = host('document-unsupported');
  try { client.send({ id: 'chat', type: 'chat', text: 'Explain', pdfTools: true }); const failure = await client.until(m => m.event === 'error'); assert(failure.error.startsWith('PDF_TOOLS_UNAVAILABLE:')); }
  finally { await client.close(); }
});

test('native helper delivers five default tool images and honors a smaller configured call budget', { skip: !supported }, async () => {
  for (const calls of [undefined, 2]) {
    const client = host('document-five-images');
    try {
      client.send({ id: 'chat', type: 'chat', text: 'Explain five pages', pdfTools: true, pdfVision: true, ...(calls ? { pdfLimits: { calls, images: 5, characters: 24000 } } : {}) });
      for (let page = 1; page <= (calls || 5); page++) {
        const request = await client.until(m => m.event === 'tool' && m.arguments.page === page);
        client.send({ id: 'result-' + page, type: 'tool-result', targetId: 'chat', callId: request.callId, text: JSON.stringify({ page }), images: ['data:image/jpeg;base64,YQ=='] });
      }
      await client.until(m => m.event === 'done');
      assert.equal(client.messages.filter(m => m.event === 'tool').length, calls || 5);
      assert(!client.messages.some(m => m.event === 'error'));
    } finally { await client.close(); }
  }
});

test('native resource limits reject forged values and excess tool images', { skip: !supported }, async () => {
  for (const pdfLimits of [{ images: 11 }, { calls: 61 }, { characters: 0 }, { images: '5' }, { arbitraryPath: 'secret' }]) {
    const client = host();
    try { client.send({ id: 'invalid', type: 'chat', text: 'Explain', pdfTools: true, pdfLimits }); const result = await client.until(m => m.id === 'invalid'); assert.equal(result.ok, false); assert(!client.messages.some(m => m.event === 'tool')); }
    finally { await client.close(); }
  }
  const client = host('document-five-images');
  try {
    client.send({ id: 'chat', type: 'chat', text: 'Explain', pdfTools: true, pdfVision: true, pdfLimits: { images: 2 } });
    for (let page = 1; page <= 3; page++) {
      const request = await client.until(m => m.event === 'tool' && m.arguments.page === page);
      client.send({ id: 'result-' + page, type: 'tool-result', targetId: 'chat', callId: request.callId, text: '{}', images: ['data:image/jpeg;base64,YQ=='] });
    }
    const failure = await client.until(m => m.id === 'result-3' && m.ok === false);
    assert.match(failure.error, /limit/);
  } finally { await client.close(); }
});
test('native host cancels while the client is fulfilling a PDF tool call', { skip: !supported }, async () => {
  const client = host('document-tool');
  try {
    client.send({ id: 'chat', type: 'chat', text: 'Explain', pdfTools: true });
    const call = await client.until(m => m.event === 'tool');
    client.send({ id: 'cancel', type: 'cancel', targetId: 'chat' });
    assert.equal((await client.until(m => m.id === 'cancel')).result.cancelled, true);
    await client.until(m => m.event === 'done');
    client.send({ id: 'late', type: 'tool-result', targetId: 'chat', callId: call.callId, text: '{}' });
    assert.equal((await client.until(m => m.id === 'late')).ok, false);
  } finally { await client.close(); }
});

test('native host cancels a queued chat before app-server startup', { skip: !supported }, async () => {
  const client = host('hanging');
  try {
    client.child.stdin.write(Buffer.concat([
      frame({ id: 'chat', type: 'chat', text: 'test' }),
      frame({ id: 'cancel', type: 'cancel', targetId: 'chat' }),
    ]));
    assert.equal((await client.until(m => m.id === 'cancel')).result.cancelled, true);
    await client.until(m => m.id === 'chat' && m.event === 'done');
    assert.equal(client.messages.some(m => m.event === 'delta'), false);
  } finally { await client.close(); }
});

test('native host disconnect kills an unfinished app-server process', { skip: !supported }, async () => {
  const client = host('hanging');
  client.send({ id: 'chat', type: 'chat', text: 'test' });
  await client.until(m => m.id === 'chat' && m.event === 'reasoning');
  await client.close();
  assert.equal(client.child.exitCode, 0);
});

test('native host rejects a frame exceeding its size limit without allocation', { skip: !supported }, async () => {
  const client = host();
  const header = Buffer.alloc(4); header.writeUInt32LE(64 * 1024 * 1024);
  client.child.stdin.write(header);
  await new Promise(resolve => client.child.once('exit', resolve));
  assert.equal(client.child.exitCode, 2); assert.equal(client.messages.length, 0);
});

test('installed Codex metadata smoke does not start inference', { skip: !supported || !process.env.PDF_COPILOT_REAL_CODEX_SMOKE }, async () => {
  const client = host('normal', true);
  try {
    client.send({ id: 'status', type: 'status' });
    const status = await client.until(m => m.id === 'status', 30000);
    assert.equal(status.ok, true, status.error); assert.equal(typeof status.result.loggedIn, 'boolean');
    client.send({ id: 'models', type: 'models' });
    const models = await client.until(m => m.id === 'models', 30000);
    assert.equal(models.ok, true, models.error); assert.ok(models.result.length > 0);
    console.log(`Codex metadata: ${status.result.version}; logged in=${status.result.loggedIn}; models=${models.result.length}`);
  } finally { await client.close(); }
});

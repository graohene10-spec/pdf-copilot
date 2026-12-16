import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const native = join(root, 'native-host');
const host = join(native, 'bin', 'KaizhiPdfHost.exe');
const origin = 'chrome-extension://djhdniphcpkiofebhplibdbldgmnamdi/';
const extension = join(root, 'browser-extension', 'manifest.json');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const sha256 = data => createHash('sha256').update(data).digest('hex');
const windows = { skip: process.platform !== 'win32' || !existsSync(host) };
const options = { windowsHide: true, timeout: 6000 };

test('PDF host manifest admits only the fixed extension', () => {
  assert.deepEqual(json(join(native, 'browser', 'com.phydog.reading.pdf.json')), {
    name: 'com.phydog.reading.pdf', description: '开智 PDF', path: 'KaizhiPdfHost.exe',
    type: 'stdio', allowed_origins: [origin],
  });
  // The host and extension can be built in independent worktrees before integration.
  if (existsSync(extension)) {
    const hash = sha256(Buffer.from(json(extension).key, 'base64'));
    const id = hash.slice(0, 32).replace(/./g, n => String.fromCharCode(97 + parseInt(n, 16)));
    assert.equal(origin, 'chrome-extension://' + id + '/');
  }
});

let scratch, fixture;
function compile(output, ...sources) {
  const compiler = join(process.env.WINDIR, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe');
  const build = spawnSync(compiler, [
    '/nologo', '/codepage:65001', '/reference:System.Web.Extensions.dll', '/out:' + output, ...sources,
  ], options);
  assert.equal(build.status, 0, String(build.stdout) + String(build.stderr));
}

before(() => {
  if (windows.skip) return;
  scratch = mkdtempSync(join(tmpdir(), 'kaizhi-pdf-test-'));
  fixture = join(scratch, 'fixture.exe');
  compile(fixture, '/main:BrowserHostFixture', join(native, 'Frames.cs'), join(native, 'browser', 'Program.cs'),
    join(native, 'browser', 'Receiver.cs'), join(root, 'tests', 'fixtures', 'BrowserHostFixture.cs'));
});
after(() => {
  if (!scratch) return;
  assert.equal(dirname(resolve(scratch)), resolve(tmpdir()));
  rmSync(scratch, { recursive: true, force: true });
});

function setupHost() {
  const dir = mkdtempSync(join(scratch, 'reader '));
  const base = join(dir, 'native-host');
  const exe = join(base, 'KaizhiPdfHost.exe');
  const inbox = join(base, 'com.phydog.reading', 'browser-inbox');
  const id = randomUUID();
  mkdirSync(base);
  copyFileSync(fixture, exe);
  return { dir, exe, id, inbox, folder: join(inbox, id) };
}

function setup() {
  const app = setupHost();
  copyFileSync(fixture, join(app.dir, 'OpenIntelligence.exe'));
  return app;
}

function frame(id, type, fields) {
  const data = Buffer.from(JSON.stringify({ v: 1, id, type, ...fields }));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(data.length);
  return Buffer.concat([header, data]);
}

function replies(bytes, id) {
  const messages = [];
  while (bytes.length) {
    const size = bytes.readUInt32LE();
    assert.ok(size > 0 && size < 1024 * 1024 && bytes.length >= 4 + size);
    const { v, id: replyId, ...value } = JSON.parse(bytes.subarray(4, 4 + size));
    assert.equal(v, 1);
    assert.equal(replyId, id);
    messages.push(value);
    bytes = bytes.subarray(4 + size);
  }
  return messages;
}

const ping = id => frame(id, 'ping');
const begin = (id, name = '文档') => frame(id, 'begin', { name });
const chunk = (id, seq, data) => frame(id, 'chunk', { seq, data: Buffer.from(data).toString('base64') });
const end = (id, count, bytes) => frame(id, 'end', { count, bytes });
function send({ exe, id }, ...frames) {
  const run = spawnSync(exe, [origin, '--parent-window=0'], { ...options, input: Buffer.concat(frames) });
  assert.ifError(run.error);
  assert.equal(run.stderr.length, 0);
  return { status: run.status, messages: replies(run.stdout, id) };
}

test('PDF host rejects other origins, extra arguments and nonnumeric parent handles', windows, () => {
  for (const args of [[], [origin.slice(0, -1)], [origin + 'page'], [origin.toUpperCase()],
    [origin, '--parent-window=-2'], [origin, '--parent-window=0', 'x'], [origin, '--self-test'],
    ['--self-test', origin], ['--test-server', 'normal']]) {
    const run = spawnSync(host, args, options);
    assert.equal(run.status, 1, String(args));
    assert.equal(run.stdout.length, 0);
  }
  const app = setup();
  assert.deepEqual(send(app, ping(app.id)), { status: 0, messages: [{ type: 'pong' }] });
  assert.ok(!existsSync(app.inbox));
  renameSync(join(app.dir, 'OpenIntelligence.exe'), join(app.dir, 'absent.exe'));
  assert.deepEqual(send(app, ping(app.id)).messages, [{ type: 'failed' }]);
});

test('PDF host confines writes to a new UUID directory', windows, () => {
  const app = setup();
  const missing = spawnSync(app.exe, [origin], {
    ...options, cwd: app.dir, env: { ...process.env, FIXTURE_NO_LOCAL_DATA: '1' },
    input: Buffer.concat([ping(app.id), begin(app.id)]),
  });
  assert.equal(missing.status, 2);
  assert.ok(!existsSync(join(app.dir, 'com.phydog.reading')));
  for (const id of ['../escape', '..\\' + app.id.slice(3), '{' + app.id + '}', app.id + ' ']) {
    const run = spawnSync(app.exe, [origin], { ...options, input: Buffer.concat([ping(id), begin(id)]) });
    assert.equal(run.status, 2);
    assert.ok(!existsSync(app.inbox));
  }
  mkdirSync(app.folder, { recursive: true });
  const file = join(app.folder, 'body.pdf');
  writeFileSync(file, 'existing');
  assert.equal(send(app, ping(app.id), begin(app.id)).messages.at(-1).type, 'failed');
  assert.equal(readFileSync(file, 'utf8'), 'existing');
});

test('PDF host rejects an inbox junction', windows, t => {
  const app = setup();
  const target = mkdtempSync(join(scratch, 'outside-'));
  mkdirSync(dirname(app.inbox));
  try {
    symlinkSync(target, app.inbox, 'junction');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Windows denied junction creation');
    throw error;
  }
  assert.deepEqual(send(app, ping(app.id), begin(app.id)).messages, [{ type: 'pong' }, { type: 'failed' }]);
  assert.deepEqual(readdirSync(target), []);
});

test('PDF host checks 192 KiB blocks, 256 MiB total, header, order and end counts', windows, () => {
  assert.equal(spawnSync(fixture, ['--limits'], options).status, 0);
  const app = setup();
  const { id } = app;
  const first = chunk(id, 0, '%PDF-');
  for (const frames of [
    [chunk(id, 1, '%PDF-')], [first, first], [chunk(id, 0, '')],
    [chunk(id, 0, '%P'), chunk(id, 1, 'NG-')], [chunk(id, 0, '%PDF'), end(id, 1, 4)],
    [first, chunk(id, 1, Buffer.alloc(192 * 1024 + 1))],
    [frame(id, 'chunk', { seq: 0, data: '!!!!' })], [chunk(randomUUID(), 0, '%PDF-')],
    [end(id, 0, 0)], [first, end(id, 1, 6)], [first, end(id, 2, 5)],
    [frame(id, 'end', { v: 2, count: 0, bytes: 0 })], [frame(id, 'chat')], [begin(id)],
    [Buffer.from([1, 0, 0, 0, 255])], [Buffer.from([0, 0, 0, 1])], [Buffer.from([1, 0])],
  ]) {
    const result = send(app, ping(id), begin(id), ...frames);
    assert.equal(result.status, 2);
    assert.deepEqual(result.messages.at(-1), { type: 'failed' });
    assert.ok(!existsSync(app.folder));
    assert.ok(!existsSync(join(app.dir, 'launch.json')));
  }
});

test('PDF host releases a partial file on cancel or EOF', windows, () => {
  const app = setup();
  const { id } = app;
  for (const tail of [[], [frame(id, 'cancel')]]) {
    const result = send(app, ping(id), begin(id), chunk(id, 0, '%P'), ...tail);
    assert.deepEqual(result, { status: 0, messages: [{ type: 'pong' }, { type: 'ready' }, { type: 'ack', seq: 0 }] });
    assert.ok(!existsSync(app.folder));
  }
});

async function transfer(mode, name, expected, app = setup()) {
  const { dir, exe, folder, id } = app;
  const blocks = [Buffer.from('%'), Buffer.from('PD'), Buffer.alloc(192 * 1024, 0xfe), Buffer.from([0, 255])];
  blocks[2].write('F-1.7');
  const pdf = Buffer.concat(blocks);
  const child = spawn(exe, [origin], options);
  const output = [];
  child.stdout.on('data', bytes => output.push(bytes));
  const closed = once(child, 'close');
  try {
    child.stdin.write(Buffer.concat([ping(id), begin(id, name),
      ...blocks.map((data, seq) => chunk(id, seq, data)), end(id, blocks.length, pdf.length)]));
    const launched = join(dir, 'launch.json');
    while (!existsSync(launched) && child.exitCode === null && !child.signalCode) await delay(10);
    assert.deepEqual(json(launched), ['--browser-pdf', id]);
    assert.deepEqual(readdirSync(folder).sort(), ['body.pdf', 'request.json']);
    assert.deepEqual(json(join(folder, 'request.json')), { v: 1, id, name: expected });
    assert.equal(sha256(readFileSync(join(folder, 'body.pdf'))), sha256(pdf));
    if (mode === 'cancel') child.stdin.write(frame(id, 'cancel'));
    else if (mode === 'disconnect') child.stdin.end();
    else if (mode !== 'timeout') {
      const result = { id: mode === 'foreign' ? randomUUID() : id, ok: mode !== 'reject' };
      writeFileSync(join(folder, 'result.tmp'), JSON.stringify(result));
      renameSync(join(folder, 'result.tmp'), join(folder, 'result.json'));
    }
    const [code] = await closed;
    const ok = mode === 'success';
    assert.equal(code, ok ? 0 : 2);
    assert.deepEqual(replies(Buffer.concat(output), id), [
      { type: 'pong' }, { type: 'ready' }, ...blocks.map((_, seq) => ({ type: 'ack', seq })),
      { type: ok ? 'opened' : 'failed' },
    ]);
    assert.equal(existsSync(folder), ok);
    if (ok) assert.equal(sha256(readFileSync(join(folder, 'body.pdf'))), sha256(pdf));
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
  }
}

test('PDF host pings and launches phydog.exe in the installed layout', windows, async () => {
  const app = setupHost();
  // BrowserHostFixture only acts as a reader when named OpenIntelligence.exe.
  const source = join(scratch, 'InstalledReader.cs');
  writeFileSync(source, `
    using System.IO;
    using System.Web.Script.Serialization;
    class InstalledReader {
      static void Main(string[] args) {
        File.WriteAllText("launch.tmp", new JavaScriptSerializer().Serialize(args));
        File.Move("launch.tmp", "launch.json");
      }
    }`);
  compile(join(app.dir, 'phydog.exe'), source);
  assert.deepEqual(send(app, ping(app.id)), { status: 0, messages: [{ type: 'pong' }] });
  await transfer('success', 'installed.pdf', 'installed.pdf', app);
});

for (const [mode, name, expected] of [
  ['success', '..\\a/b:文\u0000?稿*.PDf .', 'b文稿.pdf'],
  ['reject', 'con.PDF', '文档.pdf'],
  ['foreign', 'lpt2.scan', '文档.pdf'],
  ['cancel', 'aux .txt', '文档.pdf'],
  ['disconnect', 'x'.repeat(119) + '📖', 'x'.repeat(119) + '.pdf'],
  ['timeout', '... ', '文档.pdf'],
]) {
  test('PDF publication and reader receipt: ' + mode, windows, () => transfer(mode, name, expected));
}

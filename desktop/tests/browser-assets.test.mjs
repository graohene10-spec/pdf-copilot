import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { cleanDirectory, copyAssets, runtimeAssets, sourceFiles } from '../scripts/browser-assets.mjs';
import { verifyPortable, verifySource } from '../scripts/release-zip.mjs';

const repository = resolve(import.meta.dirname, '../..');
const assets = await runtimeAssets(repository);

test('Tauri maps both hosts, the native manifest and the full extension tree next to the app', async () => {
  const config = JSON.parse(await readFile(resolve(repository, 'desktop/src-tauri/tauri.conf.json'), 'utf8'));
  const mapping = config.bundle.resources;
  assert.equal(mapping['resources/browser-extension/'], 'browser-extension/');
  for (const name of ['PdfCopilotHost.exe', 'KaizhiPdfHost.exe', 'com.phydog.reading.pdf.json']) {
    assert.equal(mapping['resources/' + name], 'native-host/' + name);
    assert.ok(assets.has('native-host/' + name));
  }
  assert.ok(assets.has('browser-extension/manifest.json'));
  assert.ok(assets.has('browser-extension/worker.js'));
});

test('extension assets include the popup stylesheet and correctly sized toolbar and management icons', async () => {
  const dir = join(repository, 'browser-extension');
  const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  assert.ok(assets.has('browser-extension/popup.css'));
  for (const size of [16, 32, 48, 128]) {
    const file = manifest.icons[size];
    if (size <= 32) assert.equal(manifest.action.default_icon[size], file);
    assert.ok(assets.has('browser-extension/' + file));
    const png = await readFile(join(dir, file));
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});

test('staging keeps nested resources, excludes tests and keys, and rejects stale release files', async t => {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'kaizhi-assets-'));
  t.after(async () => {
    assert.equal(dirname(await realpath(root)), parent);
    await rm(root, { recursive: true });
  });
  async function put(path, text) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  const release = join(root, 'release');
  const portable = join(root, 'portable');
  const files = new Map(assets);
  files.set('browser-extension/icons/nested/example.png', 'browser-extension/icons/nested/example.png');
  for (const [path, source] of files) {
    await put(join(root, source), source);
    await put(join(release, path), source);
  }
  for (const extra of ['test.js', 'worker.test.mjs', 'tests/helper.js', 'private-key.json', 'key.pem']) {
    await put(join(root, 'browser-extension', extra), 'omit');
  }
  await put(join(portable, 'browser-extension/old.js'), 'old');
  await cleanDirectory(root, 'portable');
  const copied = await copyAssets(root, portable, release);
  assert.deepEqual(copied.sort(), [...files.keys()].sort());
  assert.ok(!(await readdir(join(portable, 'browser-extension'))).includes('old.js'));
  for (const [path, source] of files) assert.equal(await readFile(join(portable, path), 'utf8'), source);
  await put(join(release, 'browser-extension/worker.js'), 'outdated');
  await assert.rejects(copyAssets(root, portable, release), /Stale release resource/);
});

test('portable ZIP requires matching size and digest for every resource and no stale extension files', () => {
  const prefix = 'OpenIntelligence-portable/';
  const files = [...assets.keys()].map((name, index) => ({ path: prefix + name, bytes: index + 1, sha256: 'hash' + index }));
  const manifest = { productName: 'OpenIntelligence', files };
  verifyPortable(files, manifest, assets);
  for (const file of files) {
    const rest = files.filter(entry => entry !== file);
    assert.throws(() => verifyPortable(rest, manifest, assets), /mismatched/);
    for (const change of [{ bytes: 12345 }, { sha256: 'bad' }]) {
      assert.throws(() => verifyPortable([...rest, { ...file, ...change }], manifest, assets), /mismatched/);
    }
  }
  assert.throws(() => verifyPortable([...files, { path: prefix + 'browser-extension/old.js' }], manifest, assets), /Unexpected/);
  assert.throws(() => verifyPortable([...files, files[0]], manifest, assets), /Invalid/);
});

test('source ZIP checks the version prefix, host sources, extension, scripts and tests without binaries', async () => {
  const required = await sourceFiles(repository, assets);
  const prefix = 'pdf-copilot-1.2.3/';
  const files = required.map(path => ({ path: prefix + path, bytes: 1 }));
  verifySource(files, prefix, required);
  for (const path of ['native-host/Frames.cs', 'native-host/browser/Receiver.cs', 'native-host/browser/com.phydog.reading.pdf.json',
    'browser-extension/detect.mjs', 'scripts/build-host.ps1', 'tests/browser-host.test.mjs',
    'desktop/src-tauri/permissions/autogenerated/browser_pdf_set.toml']) {
    assert.throws(() => verifySource(files.filter(entry => entry.path !== prefix + path), prefix, required), /Missing/);
  }
  assert.throws(() => verifySource(files, 'pdf-copilot-1.2.2/', required), /Invalid/);
  assert.throws(() => verifySource([...files, { path: prefix + 'native-host/bin/KaizhiPdfHost.exe' }], prefix, required), /Unexpected/);
});

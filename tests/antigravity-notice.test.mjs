import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The helper talks to AgyFixture (--test-server agy-<mode>) in place of agy: no Antigravity account is ever used.
const exe = fileURLToPath(new URL('../native-host/bin/PdfCopilotHost.exe', import.meta.url));
const supported = process.platform === 'win32' && existsSync(exe);
const MARKER = 'ANTIGRAVITY_ACCOUNT_DISABLED: ';

function frame(value) {
  const body = Buffer.from(JSON.stringify(value));
  const header = Buffer.alloc(4); header.writeUInt32LE(body.length);
  return Buffer.concat([header, body]);
}

// Ask one Antigravity question of a helper whose agy is the fixture in `mode`; resolve with every frame for it.
async function ask(mode) {
  // The helper keeps its Antigravity workspace and session records under these folders: use throwaway ones.
  const home = mkdtempSync(join(tmpdir(), 'kaizhi-agy-'));
  const child = spawn(exe, ['--test-server', `agy-${mode}`], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, LOCALAPPDATA: home, USERPROFILE: home } });
  const messages = []; let bytes = Buffer.alloc(0), diagnostics = '';
  child.stderr.on('data', chunk => { diagnostics += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(`no answer: ${JSON.stringify(messages)} ${diagnostics}`)), 15000);
      child.stdout.on('data', chunk => {
        bytes = Buffer.concat([bytes, chunk]);
        while (bytes.length >= 4 && bytes.length >= bytes.readUInt32LE(0) + 4) {
          const count = bytes.readUInt32LE(0);
          const message = JSON.parse(bytes.subarray(4, count + 4).toString('utf8'));
          bytes = bytes.subarray(count + 4); messages.push(message);
          if (message.id === 'chat' && (message.event === 'done' || message.event === 'error')) { clearTimeout(timer); resolve(); }
        }
      });
      child.stdin.write(frame({ id: 'chat', type: 'chat', engine: 'antigravity', model: 'fixture-model', effort: '', text: '问一个问题。', history: [], images: [] }));
    });
  } finally {
    child.stdin.end();
    await new Promise(resolve => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); setTimeout(() => { child.kill(); resolve(); }, 5000); } });
    rmSync(home, { recursive: true, force: true });
  }
  const own = messages.filter(message => message.id === 'chat');
  return { deltas: own.filter(message => message.event === 'delta').map(message => message.text), end: own.at(-1), diagnostics };
}

for (const [mode, appeal] of [['notice', 'https://antigravity.google.com/appeal'], ['notice-split', 'https://antigravity.google.com/appeal/abc'], ['notice-error', 'https://antigravity.google.com/appeal']]) {
  test(`agy's account-disabled notice becomes an error and never streams: ${mode}`, { skip: !supported }, async () => {
    const { deltas, end } = await ask(mode);
    assert.deepEqual(deltas, []);
    assert.equal(end.event, 'error');
    assert.equal(end.error, MARKER + appeal);
  });
}

for (const [mode, answer] of [
  ['plain', '你好，Antigravity。'],
  ['plain-th', 'This answer starts like the notice but is not.'],
  ['lookalike', 'This service has been disabled in this account is a sentence this answer quotes; there is no appeal link.'],
]) {
  test(`an ordinary answer still streams in full: ${mode}`, { skip: !supported }, async () => {
    const { deltas, end, diagnostics } = await ask(mode);
    assert.equal(end.event, 'done', JSON.stringify(end));
    assert.equal(deltas.join(''), answer);
    assert.equal(diagnostics, '');
  });
}

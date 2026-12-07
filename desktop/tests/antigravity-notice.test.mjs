import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mockIPC } from '@tauri-apps/api/mocks';
import { ANTIGRAVITY_DISABLED, DEFAULT_APPEAL, accountDisabledError, appealLink } from '../src/ai/antigravity-notice.mjs';

test('only Google\'s Antigravity appeal page is linked; anything else falls back to it', () => {
  assert.equal(appealLink('https://antigravity.google.com/appeal'), 'https://antigravity.google.com/appeal');
  assert.equal(appealLink('https://antigravity.google.com/appeal/abc'), 'https://antigravity.google.com/appeal/abc');
  for (const other of ['', undefined, 'not a url', 'http://antigravity.google.com/appeal', 'https://antigravity.google.com.evil/appeal', 'https://evil.example/appeal',
    'https://antigravity.google.com/appealx', 'https://antigravity.google.com:8443/appeal', 'https://user@antigravity.google.com/appeal', 'https://antigravity.google.com/appeal?x=1',
    'https://antigravity.google.com/appeal#x', 'https://antigravity.google.com/appeal/%22', 'javascript:alert(1)']) assert.equal(appealLink(other), DEFAULT_APPEAL, String(other));
});

test('the helper\'s account-disabled marker becomes the reader-facing error with its appeal link', () => {
  const error = accountDisabledError('ANTIGRAVITY_ACCOUNT_DISABLED: https://antigravity.google.com/appeal/abc');
  assert.equal(error.message, ANTIGRAVITY_DISABLED);
  assert.equal(error.message, '这个账号的 Antigravity 已被 Google 停用。');
  assert.equal(error.code, 'ANTIGRAVITY_DISABLED');
  assert.equal(error.appeal, 'https://antigravity.google.com/appeal/abc');
  assert.equal(accountDisabledError('ANTIGRAVITY_ACCOUNT_DISABLED: https://evil.example/appeal').appeal, DEFAULT_APPEAL);
  assert.equal(accountDisabledError('ANTIGRAVITY_ACCOUNT_DISABLED:').appeal, DEFAULT_APPEAL);
  for (const other of ['Antigravity is busy.', 'Antigravity rejected session/prompt (code -32603): oops', '', undefined]) assert.equal(accountDisabledError(other), null);
});

test('an Antigravity chat that ends with the marker rejects with that error and streams nothing', async () => {
  globalThis.window = globalThis;
  const channels = new Map();
  let opened = 0;
  mockIPC((command, args) => {
    if (command === 'native_connect') { channels.set(++opened, args.channel); return opened; }
    if (command === 'native_disconnect') return;
    const { message, sessionId } = args;
    const deliver = data => queueMicrotask(() => channels.get(sessionId).onmessage({ id: message.id, ...data }));
    if (message.type === 'status') deliver({ ok: false, error: 'ANTIGRAVITY_ACCOUNT_DISABLED: https://antigravity.google.com/appeal' });
    if (message.type === 'chat') deliver({ event: 'error', error: 'ANTIGRAVITY_ACCOUNT_DISABLED: https://antigravity.google.com/appeal' });
  });
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (...args) => original(...args).unref();
  try {
    const { streamNative, getNativeStatus } = await import('../src/ai/native.mjs');
    const deltas = [];
    await assert.rejects(streamNative({ engine: 'antigravity', model: 'm', messages: [{ role: 'user', content: '问题' }], onDelta: text => deltas.push(text) }),
      error => error.code === 'ANTIGRAVITY_DISABLED' && error.message === ANTIGRAVITY_DISABLED && error.appeal === 'https://antigravity.google.com/appeal');
    assert.deepEqual(deltas, []);
    await assert.rejects(getNativeStatus(undefined, 'antigravity'), error => error.code === 'ANTIGRAVITY_DISABLED' && error.message === ANTIGRAVITY_DISABLED);
  } finally { globalThis.setTimeout = original; }
});

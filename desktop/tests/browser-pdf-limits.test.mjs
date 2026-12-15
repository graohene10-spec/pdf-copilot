import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedTransition, createPdfLimiter } from '../../browser-extension/tab.mjs';

function sessionStore() {
  let data = {};
  return {
    async get(defaults) { return structuredClone({ ...defaults, ...data }); },
    async set(changes) { data = structuredClone(changes); },
  };
}

test('PDF transitions allow redirects but still reject history navigation', () => {
  assert.ok(allowedTransition([]));
  assert.ok(allowedTransition(['server_redirect']));
  assert.ok(allowedTransition(['client_redirect']));
  assert.ok(allowedTransition(['server_redirect', 'client_redirect']));
  assert.ok(!allowedTransition(['client_redirect', 'forward_back']));
  assert.ok(!allowedTransition(['forward_back', 'server_redirect']));
});

test('PDF admission survives worker restart and only successful reservations extend the windows', async () => {
  const session = sessionStore();
  let now = 0;
  const startWorker = () => createPdfLimiter(session, () => now);
  assert.ok(await startWorker()(1));
  const reserve = startWorker();
  now = 1_999;
  assert.equal(await reserve(1), false);
  now = 2_000;
  assert.ok(await reserve(1));
  for (let id = 2; id <= 29; id++) assert.ok(await reserve(id));
  now = 59_999;
  assert.equal(await startWorker()(30), false);
  now = 60_000;
  assert.ok(await reserve(30));
  assert.equal(await reserve(31), false);
  assert.equal((await session.get({})).pdfStarts.length, 30);
});

test('concurrent PDF commits share one session quota across tabs', async () => {
  const reserve = createPdfLimiter(sessionStore(), () => 0);
  const tabs = Array.from({ length: 31 }, (_, i) => i + 1);
  assert.deepEqual(await Promise.all([1, ...tabs].map(reserve)),
    [true, false, ...Array(29).fill(true), false]);
});

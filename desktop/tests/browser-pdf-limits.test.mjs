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

test('PDF transitions reject client redirects and history regardless of qualifier order', () => {
  assert.ok(allowedTransition([]));
  assert.ok(allowedTransition(['server_redirect']));
  assert.ok(!allowedTransition(['client_redirect']));
  assert.ok(!allowedTransition(['server_redirect', 'client_redirect']));
  assert.ok(!allowedTransition(['forward_back', 'server_redirect']));
});

test('PDF admission survives worker restart and only successful reservations extend the windows', async () => {
  const session = sessionStore();
  let now = 0;
  const startWorker = () => createPdfLimiter(session, () => now);
  assert.ok(await startWorker()(1));
  const reserve = startWorker();
  now = 9_999;
  assert.equal(await reserve(1), false);
  now = 10_000;
  assert.ok(await reserve(1));
  for (const id of [2, 3, 4]) assert.ok(await reserve(id));
  now = 59_999;
  assert.equal(await startWorker()(5), false);
  now = 60_000;
  assert.ok(await reserve(5));
  assert.equal(await reserve(6), false);
  assert.equal((await session.get({})).pdfStarts.length, 5);
});

test('concurrent PDF commits share one session quota across tabs', async () => {
  const reserve = createPdfLimiter(sessionStore(), () => 0);
  assert.deepEqual(await Promise.all([1, 1, 2, 3, 4, 5, 6].map(reserve)),
    [true, false, true, true, true, true, false]);
});

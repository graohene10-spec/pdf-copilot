import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RequestQueue, normalizeRequestLimits } from '../src/ai/request-queue.mjs';
import { RequestScheduler } from '../src/ai/request-scheduler.mjs';
const request = (queue, owner, provider = 'openai') => {
  const controller = new AbortController(), states = [];
  const ticket = queue.acquire({ owner, provider, signal: controller.signal, onState: state => states.push(state) });
  return { controller, states, ...ticket };
};
test('one question per file; global queue starts oldest eligible job', async () => {
  const queue = new RequestScheduler({ concurrent: 1, codex: 1, queued: 2 });
  const a = request(queue, 'a'), b = request(queue, 'b'), c = request(queue, 'c');
  await a.started;
  assert.throws(() => request(queue, 'a'), /已有提问/);
  assert.deepEqual(queue.queue.summary(), { running: 1, queued: 2, limits: { concurrent: 1, codex: 1, queued: 2 } });
  assert.equal(b.states.at(-1).position, 1); assert.equal(c.states.at(-1).position, 2);
  a.release(); await b.started; assert.equal(c.states.at(-1).position, 1);
  b.release(); await c.started; c.release(); assert.equal(queue.jobs.size, 0);
});
test('saturated Codex capacity does not block an API job', async () => {
  const queue = new RequestScheduler({ concurrent: 2, codex: 1, queued: 2 });
  const a = request(queue, 'a', 'codex'), b = request(queue, 'b', 'codex'), c = request(queue, 'c');
  await Promise.all([a.started, c.started]);
  assert.equal(b.states.at(-1).status, 'queued');
  a.release(); await b.started; b.release(); c.release();
});
test('queued cancellation removes position immediately; running cancellation retains slot until cleanup', async () => {
  const queue = new RequestScheduler({ concurrent: 1, codex: 1, queued: 2 });
  const a = request(queue, 'a'), b = request(queue, 'b'), c = request(queue, 'c');
  b.controller.abort(); await assert.rejects(b.started, { name: 'AbortError' });
  assert.equal(c.states.at(-1).position, 1);
  a.controller.abort(); assert.equal(c.states.at(-1).status, 'queued');
  a.release(); await c.started; c.release(); b.release(); assert.equal(queue.jobs.size, 0);
});
test('full queue rejection leaves no orphan, and releasing twice cannot free another slot', async () => {
  const queue = new RequestScheduler({ concurrent: 1, codex: 1, queued: 0 });
  const a = request(queue, 'a'); assert.throws(() => request(queue, 'b'), /队列已满/);
  assert.equal(queue.jobs.size, 1); a.release(); a.release();
  const b = request(queue, 'b'); await b.started; assert.equal(queue.queue.summary().running, 1); b.release();
});
test('changing limits drains waiting jobs without canceling active questions or resetting progress callbacks', async () => {
  const queue = new RequestScheduler({ concurrent: 1, codex: 1, queued: 2 });
  const a = request(queue, 'a'), b = request(queue, 'b');
  queue.configure({ concurrent: 2, codex: 1, queued: 2 }); await b.started;
  assert.equal(a.states.length, 1);
  queue.configure({ concurrent: 1, codex: 1, queued: 0 }); assert.equal(queue.queue.summary().running, 2);
  a.release(); b.release();
});

const job = (id, provider = 'deepseek') => ({ id, provider, owner: 'owner-1' });

test('global limits, provider fairness, bounded FIFO and cancellation', () => {
  const queue = new RequestQueue();
  assert.equal(queue.add(job('codex-1', 'codex')).status, 'running');
  assert.equal(queue.add(job('codex-2', 'codex')).position, 1);
  assert.equal(queue.add(job('api-1')).status, 'running');
  assert.equal(queue.add(job('api-2')).position, 2);
  queue.remove(item => item.id === 'api-1');
  assert.equal(queue.state('api-2', 'owner-1').status, 'running');
  assert.equal(queue.state('codex-2', 'owner-1').status, 'queued');
  queue.remove(item => item.id === 'codex-1');
  assert.equal(queue.state('codex-2', 'owner-1').status, 'running');
  for (let n = 0; n < 8; n++) assert.equal(queue.add(job('waiting-' + n)).position, n + 1);
  assert.throws(() => queue.add(job('full')), /队列已满/);
  queue.remove(item => item.id === 'waiting-0');
  queue.add(job('replacement'));
  queue.remove(item => item.id === 'api-2');
  assert.equal(queue.state('waiting-1', 'owner-1').status, 'running');
  assert.equal(queue.state('replacement', 'owner-1').position, 7);
});
test('decreasing a cap waits for live streams; higher caps drain; zero queue rejects', () => {
  const queue = new RequestQueue();
  queue.add(job('one')); queue.add(job('two')); queue.add(job('three'));
  queue.configure({ concurrent: 1, queued: 0 });
  assert.equal(queue.summary().running, 2);
  queue.remove(item => item.id === 'one');
  assert.equal(queue.state('three', 'owner-1').status, 'queued');
  assert.throws(() => queue.add(job('four')), /队列已满/);
  queue.remove(item => item.id === 'two');
  assert.equal(queue.state('three', 'owner-1').status, 'running');
  queue.configure({ concurrent: 4, codex: 2 });
  assert.equal(queue.add(job('codex-a', 'codex')).status, 'running');
  assert.equal(queue.add(job('codex-b', 'codex')).status, 'running');
  assert.equal(queue.add(job('codex-c', 'codex')).status, 'queued');
  assert.deepEqual(normalizeRequestLimits({ concurrent: -10, codex: 100, queued: NaN }), { concurrent: 1, codex: 2, queued: 8 });
});

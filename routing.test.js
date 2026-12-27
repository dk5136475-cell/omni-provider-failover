import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFailover, ProvidersUnavailable, DeadlineExceeded, ProviderHttpError } from './index.js';

const busy = () => { throw new ProviderHttpError(429, '2'); };
const ready = { name: 'ready', run: x => x };
const stuck = () => new Promise(() => {});

test('only limits disclosure and preserves the configured priority', async () => {
  const visited = [];
  const send = createFailover(['red', 'blue', 'green'].map(name => ({
    name, run: data => { visited.push(name); return data; }
  })));
  const result = await send('item', { only: ['green', 'blue', 'blue'] });
  assert.equal(result.provider, 'blue');
  assert.deepEqual(visited, ['blue']);
  assert.equal((await send('item')).provider, 'red');
});

test('invalid or empty restrictions fail before any dispatch', async () => {
  let count = 0;
  const send = createFailover([{ name: 'a', run: () => count++ }]);
  for (const only of [[], null, 'a', ['a', 'misspelled'], [undefined]]) {
    await assert.rejects(send('item', { only }), TypeError);
  }
  assert.equal(count, 0);
});

test('no fallback outside the list, even if every allowed provider is down', async () => {
  const send = createFailover([{ name: 'a', run: busy }, ready], { now: () => 0 });
  for (const reason of [429, 'cooldown']) {
    await assert.rejects(send(null, { only: ['a'] }), err => {
      assert.ok(err instanceof ProvidersUnavailable);
      assert.deepEqual(err.attempts, [{ provider: 'a', reason }]);
      assert.equal(err.retryAfterMs, 2000);
      return true;
    });
  }
});

test('whole-request deadline aborts the active adapter without penalizing it', async () => {
  let active;
  const send = createFailover([
    { name: 'a', run: (input, signal) => { active = signal; return stuck(); } }, ready
  ], { totalTimeoutMs: 20 });
  await assert.rejects(send('x'), e => e instanceof DeadlineExceeded && e.timeoutMs === 20);
  assert.equal(active.aborted, true);
  assert.equal(send.status()[0].cooldownMs, 0);
});

test('deadline also covers fallback, with a shorter per-call override', async () => {
  const send = createFailover([{ name: 'a', run: busy }, { name: 'b', run: stuck }, ready],
    { totalTimeoutMs: 5000, now: () => 0 });
  await assert.rejects(send('x', { totalTimeoutMs: 15 }),
    e => e instanceof DeadlineExceeded && e.timeoutMs === 15);
  assert.deepEqual(send.status().map(p => p.cooldownMs), [2000, 0, 0]);
});

test('external cancellation keeps its original reason with a global timer active', async () => {
  const ctl = new AbortController();
  const reason = new Error('caller cancelled');
  const send = createFailover([
    { name: 'a', run: () => { ctl.abort(reason); return stuck(); } }, ready
  ], { totalTimeoutMs: 500 });
  await assert.rejects(send('x', { signal: ctl.signal }), err => err === reason);
});

test('a single adapter timeout still allows fallback within the total budget', async () => {
  const send = createFailover([{ name: 'a', run: stuck }, ready],
    { timeoutMs: 15, totalTimeoutMs: 5000 });
  const result = await send('value');
  assert.equal(result.value, 'value');
  assert.deepEqual(result.attempts, [{ provider: 'a', reason: 'timeout' }]);
});

test('status is a detached snapshot with remaining milliseconds', async () => {
  let time = 0;
  const send = createFailover([{ name: 'a', run: busy }, ready], { now: () => time });
  await send(42);
  const old = send.status();
  old[0].cooldownMs = 0;
  time = 750;
  assert.deepEqual(send.status(), [
    { provider: 'a', cooldownMs: 1250 }, { provider: 'ready', cooldownMs: 0 }
  ]);
  time = 2500;
  assert.equal(send.status()[0].cooldownMs, 0);
});

test('nested mixed-case retry headers and zero delay work', async () => {
  const send = createFailover([{ name: 'a', run: () => {
    throw { headers: {}, response: { status: 503, headers: { 'rEtRy-AfTeR': '0' } } };
  } }, ready]);
  await send(42);
  assert.equal(send.status()[0].cooldownMs, 0);
  assert.equal((await send(42)).attempts[0].reason, 503);
});

test('invalid deadlines cannot disable timeouts', async () => {
  const send = createFailover([ready]);
  for (const totalTimeoutMs of [0, null, 3.14, -1, Infinity, NaN, 2 ** 31]) {
    assert.throws(() => createFailover([ready], { totalTimeoutMs }), TypeError);
    await assert.rejects(send(0, { totalTimeoutMs }), TypeError);
  }
});

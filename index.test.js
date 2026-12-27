import test from 'node:test';
import assert from 'node:assert/strict';
import { createFailover, ProvidersUnavailable } from './index.js';

const fail = (status, delay) => {
  throw Object.assign(new Error('private diagnostic'), {
    status, headers: { 'retry-after': delay }
  });
};
const backup = { name: 'b', run: x => x };

test('first success returns immediately, including falsy values', async () => {
  const send = createFailover([backup, { name: 'c', run: () => assert.fail() }]);
  assert.deepEqual(await send(false), { provider: 'b', value: false, attempts: [] });
});

test('each retryable status tries the next adapter once', async () => {
  for (const status of [408, 429, 500, 502, 503, 504]) {
    const send = createFailover([{ name: 'a', run: () => fail(status) }, backup]);
    assert.deepEqual(await send('ok'), {
      value: 'ok', provider: 'b', attempts: [{ provider: 'a', reason: status }]
    });
  }
});

test('auth, validation and unknown errors stop immediately', async () => {
  for (const status of [400, 401, 403, 404, 422, undefined]) {
    const original = Object.assign(new Error('stop'), { status });
    const send = createFailover([{ name: 'a', run: () => { throw original; } }, backup]);
    await assert.rejects(send('example'), e => e === original);
  }
});

test('skip during Retry-After and return to primary exactly at expiry', async () => {
  let t = 0, calls = 0;
  const send = createFailover([
    { name: 'a', run: () => ++calls === 1 ? fail(429, '2') : 'ok' }, backup
  ], { now: () => t });
  assert.equal((await send()).attempts[0].reason, 429);
  t = 1999;
  assert.equal((await send()).attempts[0].reason, 'cooldown');
  assert.equal(calls, 1);
  t++;
  assert.equal((await send()).provider, 'a');
});

test('dates from nested HTTP headers and earliest retry after exhaustion', async () => {
  const t = Date.UTC(2026, 0, 1);
  const headers = new Headers({ 'Retry-After': new Date(t + 3000).toUTCString() });
  const send = createFailover([
    { name: 'a', run: () => { throw { response: { status: 503, headers } }; } },
    { name: 'b', run: () => fail(429, '7') }
  ], { now: () => t });
  await assert.rejects(send('private input'), e =>
    e instanceof ProvidersUnavailable && e.retryAfterMs === 3000 &&
    e.attempts.length === 2 && !JSON.stringify(e).includes('private'));
  await assert.rejects(send(), e => e.attempts.every(a => a.reason === 'cooldown'));
});

test('malformed Retry-After uses default delay', async () => {
  const send = createFailover([{ name: 'a', run: () => fail(429, '-1') }],
    { cooldownMs: 350, now: () => 100 });
  await assert.rejects(send(), e => e.retryAfterMs === 350);
});

test('timeout advances even if adapter ignores cancellation', async () => {
  let seen;
  const send = createFailover([
    { name: 'a', run: (_, s) => { seen = s; return new Promise(() => {}); } }, backup
  ], { timeoutMs: 15 });
  const result = await send('ok');
  assert.equal(result.attempts[0].reason, 'timeout');
  assert.equal(result.value, 'ok');
  assert.equal(seen.aborted, true);
});

test('external cancellation never routes to another provider', async () => {
  const ctl = new AbortController();
  let calls = 0;
  const send = createFailover([
    { name: 'a', run: () => { calls++; ctl.abort(); return new Promise(() => {}); } }, backup
  ]);
  await assert.rejects(send('x', { signal: ctl.signal }), { name: 'AbortError' });
  await assert.rejects(send('x', { signal: ctl.signal }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('abort between scheduling and dispatch calls no adapter', async () => {
  const ctl = new AbortController();
  let calls = 0;
  const send = createFailover([{ name: 'a', run: () => calls++ }]);
  const pending = send('x', { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls, 0);
});

test('concurrent failures preserve the longer delay', async () => {
  const send = createFailover([{ name: 'a', run: d => fail(429, d) }], { now: () => 42 });
  await Promise.allSettled([send('20'), send('3')]);
  await assert.rejects(send(), e => e.retryAfterMs === 20000);
});

test('separate clients have isolated cooldowns', async () => {
  const a = { name: 'a', run: flag => flag ? 'ok' : fail(503) };
  await createFailover([a, backup])(false);
  assert.equal((await createFailover([a, backup])(true)).provider, 'a');
});

test('rejects missing adapters, duplicate names and invalid timing', () => {
  assert.throws(() => createFailover([]), TypeError);
  assert.throws(() => createFailover([backup, backup]), TypeError);
  assert.throws(() => createFailover([backup], { timeoutMs: 0 }), TypeError);
  assert.throws(() => createFailover([backup], { cooldownMs: -1 }), TypeError);
});

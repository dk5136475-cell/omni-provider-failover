import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createFailover, fetchJson, ProviderHttpError } from './index.js';

async function fixture(t) {
  const seen = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    seen.push(path);
    if (path === '/bad-json') return res.end('<html>unexpected</html>');
    if (path === '/empty') { res.writeHead(204); return res.end(); }
    if (path === '/ok') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ message: 'नमस्ते' }));
    }
    res.writeHead(Number(path.slice(1)), { 'retry-after': '2', 'x-secret': 'internal' });
    res.end('private text');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = 'http://127.0.0.1:' + server.address().port;
  const adapter = name => ({ name, run: (_, signal) => fetchJson(url + '/' + name, { signal }) });
  return { url, seen, adapter };
}

test('real HTTP 429 skips primary until the exact expiry', async t => {
  const { seen, adapter } = await fixture(t);
  let time = 0;
  const send = createFailover([adapter('429'), adapter('ok')], { now: () => time });
  assert.equal((await send()).value.message, 'नमस्ते');
  time = 1999;
  assert.equal((await send()).attempts[0].reason, 'cooldown');
  time++;
  assert.equal((await send()).attempts[0].reason, 429);
  assert.deepEqual(seen, ['/429', '/ok', '/ok', '/429', '/ok']);
});

test('real HTTP 503 triggers a second endpoint', async t => {
  const { adapter } = await fixture(t);
  const result = await createFailover([adapter('503'), adapter('ok')])();
  assert.deepEqual(result.attempts, [{ provider: '503', reason: 503 }]);
  assert.equal(result.provider, 'ok');
});

test('HTTP error does not carry response body, URL, cookies or unrelated headers', async t => {
  const { url } = await fixture(t);
  await assert.rejects(fetchJson(url + '/403?token=hidden'), e => {
    assert.ok(e instanceof ProviderHttpError);
    assert.equal(e.status, 403);
    assert.deepEqual(e.headers, { 'retry-after': '2' });
    assert.doesNotMatch(String(e) + JSON.stringify(e), /private|hidden|internal|127\.0\.0\.1/);
    return true;
  });
});

test('401 does not disclose the request to a fallback', async t => {
  const { seen, adapter } = await fixture(t);
  await assert.rejects(createFailover([adapter('401'), adapter('ok')])(), { status: 401 });
  assert.deepEqual(seen, ['/401']);
});

test('unparseable successful responses stop the chain', async t => {
  const { adapter, seen } = await fixture(t);
  for (const name of ['bad-json', 'empty']) {
    await assert.rejects(createFailover([adapter(name), adapter('ok')])(), SyntaxError);
  }
  assert.deepEqual(seen, ['/bad-json', '/empty']);
});

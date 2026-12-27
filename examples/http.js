// Run with node examples/http.js. Only a temporary loopback server is used.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createFailover, fetchJson } from 'omni-provider-failover';

let primaryAvailable = false;
const service = createServer((req, res) => {
  if (req.url === '/primary' && !primaryAvailable) {
    res.writeHead(429, { 'Retry-After': '3' });
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ items: 42 }));
});
service.listen(0, '127.0.0.1');
await once(service, 'listening');
try {
  const origin = 'http://127.0.0.1:' + service.address().port;
  const make = name => ({
    name, run: (_, signal) => fetchJson(origin + '/' + name, { signal })
  });
  let clock = 0;
  const request = createFailover([make('primary'), make('backup')], { now: () => clock });
  for (clock of [0, 1000, 3000]) {
    const { value, provider, attempts } = await request();
    console.log(clock + 'ms', provider, value.items, attempts[0]?.reason ?? 'recovered');
    primaryAvailable = true;
  }
} finally {
  service.close();
  service.closeAllConnections();
}

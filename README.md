# OMNI Provider Failover

Route a JavaScript request to a backup when the primary times out, returns HTTP 429 or reports a temporary failure. A shared client remembers each provider’s cooldown. Limit any request to a list of providers you trust.

[![Tests on Node 20, 22, 24 and 26](https://github.com/dk5136475-cell/omni-provider-failover/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/dk5136475-cell/omni-provider-failover/actions/workflows/test.yml)

**Node.js 20+ · ES modules · TypeScript declarations · Zero runtime dependencies · MIT**

[Download the offline demo](https://github.com/dk5136475-cell/omni-provider-failover/releases/download/v0.2.0/omni-provider-failover-demo.html) · [HTTP example](#use-two-json-endpoints) · [API](#api) · [Contributing](CONTRIBUTING.md) · [Releases](https://github.com/dk5136475-cell/omni-provider-failover/releases)

## Install from GitHub

```sh
npm install https://github.com/dk5136475-cell/omni-provider-failover/releases/download/v0.2.0/omni-provider-failover-0.2.0.tgz
```

Save this as `demo.mjs` and run `node demo.mjs`. It simulates a rate limit without calling a service.

```js
import { createFailover, ProviderHttpError } from 'omni-provider-failover';

const ask = createFailover([
  { name: 'primary', run() { throw new ProviderHttpError(429, '30'); } },
  { name: 'backup', run: text => text.toUpperCase() }
]);

const reply = await ask('namaste');
console.log(reply.provider, reply.value); // backup NAMASTE
console.log(reply.attempts);              // [{ provider: 'primary', reason: 429 }]
console.log((await ask('again')).attempts[0].reason); // cooldown
```

## Try it offline

Download the [standalone playground](https://github.com/dk5136475-cell/omni-provider-failover/releases/download/v0.2.0/omni-provider-failover-demo.html) and open it in your browser. You can also build it locally by running the following commands from the repository root with Node.js.

```sh
npm run demo
npm run demo:http
npm run demo:browser
```

The HTTP example starts a temporary local server. The browser command creates a self-contained `playground.html` file. Open it and send a second request while the primary is cooling down. Advance the clock to see the primary recover, or disable the backup to test a restricted route.

[![A primary returning HTTP 429 and a backup succeeding in the playground.](examples/playground.png)](https://github.com/dk5136475-cell/omni-provider-failover/releases/download/v0.2.0/omni-provider-failover-demo.html)

## Use two JSON endpoints

Set `PRIMARY_URL` and `BACKUP_URL` to trusted, interchangeable JSON endpoints. Reuse one client for requests that share the same quota and data access rules.

```js
import { createFailover, fetchJson } from 'omni-provider-failover';

function endpoint(name, baseUrl) {
  return {
    name,
    run(id, signal) {
      const url = new URL(baseUrl);
      url.searchParams.set('id', id);
      return fetchJson(url, { signal, redirect: 'error' });
    }
  };
}

const read = createFailover([
  endpoint('primary', process.env.PRIMARY_URL),
  endpoint('backup', process.env.BACKUP_URL)
], { timeoutMs: 1500, totalTimeoutMs: 2600 });

const result = await read('item-42');
console.log(result.provider, result.value);

// A restricted request must stay on the primary, even when it is down.
const local = await read('item-43', { only: ['primary'] });
```

Native fetch resolves on HTTP error statuses. The optional `fetchJson` helper turns non-2xx responses into `ProviderHttpError` with a status and any Retry-After hint. It discards the error body. A successful response must contain valid JSON. For empty, streaming or non-JSON responses, use a custom adapter.

## Routing behavior

| What happens | What the client does |
| --- | --- |
| Adapter resolves, even with a falsy value | Returns immediately |
| HTTP 408, 429, 500, 502, 503 or 504 | Records the cooldown and tries the next eligible adapter |
| One adapter times out | Aborts its signal, cools it down and continues |
| Provider is already cooling down | Skips it without sending the input |
| HTTP 401, 403, invalid JSON or unclassified errors | Stops and propagates the error |
| Caller cancels or the whole request expires | Stops immediately without starting another adapter |
| No eligible provider remains | Throws `ProvidersUnavailable` with attempts and an estimated retry delay |

Adapters run in order, at most once per call. On a retryable error, a valid Retry-After header overrides the default delay. Whole seconds and GMT HTTP dates are supported. There is no automatic sleep or background retry. With a custom SDK, expose a numeric `error.status` or `error.response.status` to use the HTTP policy.

## API

`createFailover(adapters, options)` returns an async request function. An adapter supplies a unique `name` and a `run(input, signal)` function. Use the signal in the underlying operation.

| Option | Scope | Default | Purpose |
| --- | --- | --- | --- |
| `timeoutMs` | Client | 8000 | Per-adapter wait limit |
| `cooldownMs` | Client | 15000 | Fallback delay when Retry-After is absent or invalid |
| `totalTimeoutMs` | Client or call | Unset | Time budget across all attempts, overridden per call |
| `now` | Client | Date.now | Epoch clock for cooldowns, useful in tests |
| `only` | Call | All adapters | Nonempty list of allowed names, preserving configured order |
| `signal` | Call | Unset | Caller cancellation with the original abort reason |

- `await request(input, options)` gives `{ provider, value, attempts }`. Attempts describe previous failures and skips. An unknown name in `only` rejects the call before any provider runs.
- `request.status()` returns a new array of `{ provider, cooldownMs }` snapshots. It never contacts a provider.
- `ProvidersUnavailable.retryAfterMs` is an estimate for the first allowed provider to become eligible. `DeadlineExceeded.timeoutMs` identifies an exhausted request budget.
- TypeScript users can specify `createFailover<Input, Output>`. A type argument on `fetchJson` describes the expected result. Validate untrusted JSON at runtime.

## Operational limits

Only route data to approved services. Store credentials in individual adapters and use separate clients for separate tenants or quotas. Cooldowns are in memory and are independent across processes. Concurrent requests already in flight may overlap.

An adapter that ignores cancellation may continue running remotely and incur charges. JavaScript timers cannot interrupt synchronous work. Prefer idempotent reads and avoid replaying payments, messages or writes without server-side deduplication.

## Development

See [the contribution guide](CONTRIBUTING.md) for tests and [the changelog](CHANGELOG.md) for version details. File a [reproducible issue](https://github.com/dk5136475-cell/omni-provider-failover/issues/new/choose) with synthetic data.

[MIT license](LICENSE)

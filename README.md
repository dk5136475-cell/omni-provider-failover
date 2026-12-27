# OMNI Provider Failover

Use an ordered list of JavaScript adapters to keep a read-only request working when a provider times out or asks you to slow down. Each client remembers when a provider is ready to receive traffic again. All state stays in memory.

## Try it offline

With Node.js 20 or later, run the demo and test suite from this directory. No packages, API keys or external services are required.

```sh
node example.js
node --test
```

The demo models three requests. The first provider returns HTTP 429 with a two-second delay. The next request skips it. At two seconds the primary becomes eligible again.

| Time | Selected provider | Primary outcome |
| --- | --- | --- |
| 0 ms | backup | 429 |
| 1,000 ms | backup | cooling down |
| 2,000 ms | primary | success |

## Connect a client

Create the request function once and reuse it across calls that share quota. Each adapter receives the same input and its own abort signal. This example reads the same JSON resource from two trusted endpoints you configure.

```js
import { createFailover, ProvidersUnavailable } from './index.js';

function endpoint(name, url) {
  return {
    name,
    async run(id, signal) {
      const target = new URL(url);
      target.searchParams.set('id', id);
      const response = await fetch(target, { signal });
      if (!response.ok) {
        await response.body?.cancel();
        throw Object.assign(new Error('HTTP request failed'), {
          status: response.status,
          headers: response.headers
        });
      }
      return response.json();
    }
  };
}

const read = createFailover([
  endpoint('primary', process.env.PRIMARY_URL),
  endpoint('mirror', process.env.MIRROR_URL)
], { timeoutMs: 3000, cooldownMs: 10000 });

try {
  const result = await read('item-42', { signal: AbortSignal.timeout(5000) });
  console.log(result.provider, result.value);
} catch (error) {
  if (!(error instanceof ProvidersUnavailable)) throw error;
  console.log('Next eligible attempt in milliseconds', error.retryAfterMs);
}
```

## Routing rules

- A resolved value ends the request. With fetch, explicitly throw for a non-success status, as above.
- HTTP 408, 429, 500, 502, 503, 504 and an internal attempt timeout advance to the next adapter. Expose a numeric status on the error or its response object. A cancellation, 401, 403, unknown exception or unclassified network error stops the request.
- The client accepts Retry-After in whole seconds or as an HTTP date ending in GMT. A missing or malformed value uses the configured cooldown. There is no sleep or background retry.
- Each provider is tried at most once per call. Exhaustion raises ProvidersUnavailable. Its attempts list contains provider names and reason codes. The retryAfterMs field estimates the wait until the earliest provider is eligible.
- timeoutMs defaults to 8000 per attempt. cooldownMs defaults to 15000. A caller signal can limit the whole operation. The optional now function returns epoch milliseconds for testing.

## Deployment considerations

Only configure providers approved to receive the input. A timeout may leave remote work running or incur a charge. Use idempotent operations and forward the signal to your HTTP client. Do not replay payments, emails or other side effects without an application-level deduplication strategy.

Each client has its own state. Separate processes do not share cooldowns. Requests already in flight can overlap. Use a separate client for each quota or tenant boundary. Keep credentials in the individual adapters, and never use a credential as a provider name.

## Development

The package includes TypeScript declarations. The private flag in package.json prevents accidental publication to the npm registry. To reproduce a problem, add a minimal adapter to index.test.js, use an injected clock for cooldowns, and run node --test. Use synthetic inputs in examples and reports.

## License

[MIT](./LICENSE)

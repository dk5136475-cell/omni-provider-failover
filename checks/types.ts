import {
  createFailover, fetchJson, ProvidersUnavailable, ProviderHttpError, DeadlineExceeded,
  type Failover, type ProviderStatus, type Result
} from 'omni-provider-failover';

type Item = { id: string };
const get: Failover<string, Item> = createFailover<string, Item>([
  { name: 'a', run: (url, signal) => fetchJson<Item>(url, { signal }) },
  { name: 'b', run: id => ({ id }) }
], { timeoutMs: 500, totalTimeoutMs: 1000 });
const snapshot: ProviderStatus[] = get.status();
const result: Promise<Result<Item>> = get('one', { only: ['a'] as const });
void [snapshot, result, DeadlineExceeded, ProviderHttpError, ProvidersUnavailable];
// @ts-expect-error identifiers must be strings
get(42);
// @ts-expect-error pass a list of allowed providers
get('one', { only: 'a' });
const unknownJson = fetchJson('https://example.invalid/');
// @ts-expect-error a call without a schema defaults to unknown
const untyped: Promise<Item> = unknownJson;

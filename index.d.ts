export type Attempt = {
  provider: string;
  reason: 'cooldown' | 'timeout' | 408 | 429 | 500 | 502 | 503 | 504;
};
export type Adapter<Input, Output> = {
  name: string;
  run: (input: Input, signal: AbortSignal) => Output | Promise<Output>;
};
export type Options = {
  /** Milliseconds per adapter, defaults to 8000. */
  timeoutMs?: number;
  /** Delay in milliseconds without a valid Retry-After header, defaults to 15000. */
  cooldownMs?: number;
  /** Optional default time limit across the whole route. */
  totalTimeoutMs?: number;
  /** Epoch milliseconds for cooldown calculations, defaults to Date.now. */
  now?: () => number;
};
export type RequestOptions = {
  signal?: AbortSignal;
  /** Restrict this call to these adapter names, preserving the configured order. */
  only?: readonly string[];
  /** Override the whole-route limit for this call. */
  totalTimeoutMs?: number;
};
export type Result<Output> = { provider: string; value: Output; attempts: Attempt[] };
export type ProviderStatus = { provider: string; cooldownMs: number };
export interface Failover<Input, Output> {
  (input: Input, options?: RequestOptions): Promise<Result<Output>>;
  status(): ProviderStatus[];
}
export class ProvidersUnavailable extends Error {
  constructor(attempts: Attempt[], retryAfterMs: number);
  attempts: Attempt[];
  retryAfterMs: number;
}
export class DeadlineExceeded extends Error {
  constructor(timeoutMs: number);
  timeoutMs: number;
}
export class ProviderHttpError extends Error {
  constructor(status: number, retryAfter?: string | null);
  status: number;
  headers: { 'retry-after'?: string };
}
export function fetchJson<Output = unknown>(
  input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]
): Promise<Output>;
export function createFailover<Input, Output>(
  providers: readonly Adapter<Input, Output>[], options?: Options
): Failover<Input, Output>;

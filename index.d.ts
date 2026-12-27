export type Attempt = {
  provider: string;
  reason: 'cooldown' | 'timeout' | 408 | 429 | 500 | 502 | 503 | 504;
};
export type Adapter<Input, Output> = {
  name: string;
  run: (input: Input, signal: AbortSignal) => Output | Promise<Output>;
};
export class ProvidersUnavailable extends Error {
  constructor(attempts: Attempt[], retryAfterMs: number);
  attempts: Attempt[];
  retryAfterMs: number;
}
export function createFailover<Input, Output>(
  providers: readonly Adapter<Input, Output>[],
  options?: { timeoutMs?: number; cooldownMs?: number; now?: () => number }
): (input: Input, options?: { signal?: AbortSignal }) => Promise<{
  provider: string;
  value: Output;
  attempts: Attempt[];
}>;

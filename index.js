const transient = new Set([408, 429, 500, 502, 503, 504]);

// For HTTP Retry-After, accept delta seconds or an HTTP date in GMT.
function retryDelay(header, now, fallback) {
  if (typeof header !== 'string') return fallback;
  const raw = header.trim();
  if (/^\d+$/.test(raw)) {
    const ms = Number(raw) * 1000;
    return Number.isSafeInteger(ms) ? ms : fallback;
  }
  const date = / GMT$/i.test(raw) ? Date.parse(raw) : NaN;
  return Number.isFinite(date) ? Math.max(0, date - now) : fallback;
}

export class ProvidersUnavailable extends Error {
  constructor(attempts, retryAfterMs) {
    super('No provider could complete the request');
    this.name = 'ProvidersUnavailable';
    this.attempts = attempts;
    this.retryAfterMs = retryAfterMs;
  }
}

class AttemptTimeout extends Error {}

// The race also covers adapters that fail to observe the abort signal.
async function runOnce(run, input, parent, timeoutMs) {
  const ctl = new AbortController();
  const cancel = () => ctl.abort(parent.reason);
  parent?.throwIfAborted();
  parent?.addEventListener('abort', cancel, { once: true });
  let timer;
  try {
    const aborted = new Promise((_, reject) => {
      ctl.signal.addEventListener('abort', () => reject(ctl.signal.reason), { once: true });
    });
    timer = setTimeout(() => ctl.abort(new AttemptTimeout()), timeoutMs);
    const work = Promise.resolve().then(() => {
      ctl.signal.throwIfAborted();
      return run(input, ctl.signal);
    });
    return await Promise.race([aborted, work]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

/** Create one reusable client per routing policy and quota pool. */
export function createFailover(providers, {
  timeoutMs = 8000, cooldownMs = 15000, now = Date.now
} = {}) {
  if (!Array.isArray(providers) || !providers.length) throw new TypeError('Provide at least one adapter');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647 ||
      !Number.isSafeInteger(cooldownMs) || cooldownMs < 0 || typeof now !== 'function') {
    throw new TypeError('Invalid timing options');
  }
  const names = new Set();
  const pool = providers.map(({ name, run }) => {
    if (typeof name !== 'string' || !name.trim() || names.has(name) || typeof run !== 'function') {
      throw new TypeError('Each adapter needs a unique name and a run function');
    }
    names.add(name);
    return { name, run, readyAt: -Infinity };
  });

  return async function request(input, { signal } = {}) {
    signal?.throwIfAborted();
    const attempts = [];
    for (const p of pool) {
      if (now() < p.readyAt) {
        attempts.push({ provider: p.name, reason: 'cooldown' });
        continue;
      }
      try {
        const value = await runOnce(p.run, input, signal, timeoutMs);
        signal?.throwIfAborted();
        return { provider: p.name, value, attempts };
      } catch (error) {
        signal?.throwIfAborted();
        const timedOut = error instanceof AttemptTimeout;
        const status = error?.status ?? error?.response?.status;
        if (!timedOut && !transient.has(status)) throw error;
        const headers = error?.headers ?? error?.response?.headers;
        const hint = headers?.get?.('retry-after') ?? headers?.['retry-after'] ?? headers?.['Retry-After'];
        const time = now();
        // A concurrent failure must never shorten an existing cooldown.
        p.readyAt = Math.max(p.readyAt, time + retryDelay(hint, time, cooldownMs));
        attempts.push({ provider: p.name, reason: timedOut ? 'timeout' : status });
      }
    }
    const earliest = pool.reduce((t, p) => Math.min(t, p.readyAt), Infinity);
    throw new ProvidersUnavailable(attempts, Math.max(0, earliest - now()));
  };
}

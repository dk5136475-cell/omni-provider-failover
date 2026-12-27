const transient = new Set([408, 429, 500, 502, 503, 504]);
const maxTimer = 2_147_483_647;

function checkTimer(value, field) {
  if (!Number.isInteger(value) || value < 1 || value > maxTimer) {
    throw new TypeError(field + ' must be a positive 32-bit integer in milliseconds');
  }
}

function retryDelay(header, now, fallback) {
  if (typeof header !== 'string') return fallback;
  const raw = header.trim();
  if (/^\d+$/.test(raw)) {
    const ms = Number(raw) * 1000;
    return Number.isSafeInteger(now + ms) ? ms : fallback;
  }
  const date = / GMT$/i.test(raw) ? Date.parse(raw) : NaN;
  return Number.isFinite(date) ? Math.max(0, date - now) : fallback;
}

function retryHeader(headers) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') return headers.get('retry-after');
  const key = Object.keys(headers).find(k => k.toLowerCase() === 'retry-after');
  return key === undefined ? undefined : headers[key];
}

export class ProvidersUnavailable extends Error {
  constructor(attempts, retryAfterMs) {
    super('No provider could complete the request');
    this.name = 'ProvidersUnavailable';
    this.attempts = attempts;
    this.retryAfterMs = retryAfterMs;
  }
}

export class DeadlineExceeded extends Error {
  constructor(timeoutMs) {
    super('Request deadline exceeded after ' + timeoutMs + ' ms');
    this.name = 'DeadlineExceeded';
    this.timeoutMs = timeoutMs;
  }
}

export class ProviderHttpError extends Error {
  constructor(status, retryAfter) {
    super('Provider returned HTTP ' + status);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.headers = retryAfter == null ? {} : { 'retry-after': retryAfter };
  }
}

/** Convert non-2xx responses into status errors without copying the request or error body. */
export async function fetchJson(input, init) {
  const response = await fetch(input, init);
  if (!response.ok) {
    const error = new ProviderHttpError(response.status, response.headers.get('retry-after'));
    // A failure to discard the body must not mask the status.
    if (response.body) void response.body.cancel().catch(() => {});
    throw error;
  }
  return response.json();
}

class AttemptTimeout extends Error {}

// Always bound our wait, including when an adapter ignores AbortSignal.
async function runOnce(run, input, parent, timeoutMs) {
  parent?.throwIfAborted();
  const ctl = new AbortController();
  const cancel = () => ctl.abort(parent.reason);
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(ctl.signal.reason);
  ctl.signal.addEventListener('abort', onAbort, { once: true });
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => ctl.abort(new AttemptTimeout()), timeoutMs);
  try {
    const work = Promise.resolve().then(() => {
      ctl.signal.throwIfAborted();
      return run(input, ctl.signal);
    });
    return await Promise.race([aborted, work]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
    ctl.signal.removeEventListener('abort', onAbort);
  }
}

function candidates(pool, names, only) {
  if (only === undefined) return pool;
  if (!Array.isArray(only) || !only.length) throw new TypeError('only must be a nonempty array');
  const allowed = new Set(only);
  for (const name of allowed) {
    if (!names.has(name)) throw new TypeError('Unknown provider in only');
  }
  return pool.filter(p => allowed.has(p.name));
}

/** Reuse a client for requests sharing the same quota and trust boundary. */
export function createFailover(providers, {
  timeoutMs = 8000, cooldownMs = 15000, totalTimeoutMs: defaultDeadline, now = Date.now
} = {}) {
  if (!Array.isArray(providers) || !providers.length) throw new TypeError('Provide at least one adapter');
  checkTimer(timeoutMs, 'timeoutMs');
  if (defaultDeadline !== undefined) checkTimer(defaultDeadline, 'totalTimeoutMs');
  if (!Number.isSafeInteger(cooldownMs) || cooldownMs < 0 || typeof now !== 'function') {
    throw new TypeError('Invalid timing options');
  }
  const names = new Set();
  const pool = Array.from(providers, ({ name, run }) => {
    if (typeof name !== 'string' || !name.trim() || names.has(name) || typeof run !== 'function') {
      throw new TypeError('Each adapter needs a unique name and a run function');
    }
    names.add(name);
    return { name, run, readyAt: -Infinity };
  });

  async function route(input, selected, signal) {
    const attempts = [];
    for (const p of selected) {
      signal?.throwIfAborted();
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
        const hint = retryHeader(error?.headers) ?? retryHeader(error?.response?.headers);
        const time = now();
        // A concurrent response must never shorten an existing cooldown.
        p.readyAt = Math.max(p.readyAt, time + retryDelay(hint, time, cooldownMs));
        attempts.push({ provider: p.name, reason: timedOut ? 'timeout' : status });
      }
    }
    const earliest = selected.reduce((t, p) => Math.min(t, p.readyAt), Infinity);
    throw new ProvidersUnavailable(attempts, Math.max(0, earliest - now()));
  }

  async function request(input, { signal, only, totalTimeoutMs = defaultDeadline } = {}) {
    signal?.throwIfAborted();
    const selected = candidates(pool, names, only);
    if (totalTimeoutMs === undefined) return route(input, selected, signal);
    checkTimer(totalTimeoutMs, 'totalTimeoutMs');
    const budget = new AbortController();
    const cancel = () => budget.abort(signal.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => budget.abort(new DeadlineExceeded(totalTimeoutMs)), totalTimeoutMs);
    try {
      return await route(input, selected, budget.signal);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  request.status = () => {
    const time = now();
    return pool.map(p => ({ provider: p.name, cooldownMs: Math.max(0, p.readyAt - time) }));
  };
  return request;
}

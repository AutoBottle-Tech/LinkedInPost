/**
 * Small retry/timeout helper shared by callers that talk to flaky HTTP APIs.
 * Exponential backoff with full jitter, Retry-After aware, per-attempt timeout.
 */

export interface RetryableErrorInit {
  status?: number;
  /** Server-requested delay (from Retry-After), in ms. */
  retryAfterMs?: number;
  /** Explicit override of the default retry classification. */
  retryable?: boolean;
}

/** Error carrying HTTP semantics so `withRetry` can decide whether to retry. */
export class HttpStatusError extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly retryable?: boolean;
  constructor(message: string, init: RetryableErrorInit = {}) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = init.status;
    this.retryAfterMs = init.retryAfterMs;
    this.retryable = init.retryable;
  }
}

export interface WithRetryOptions {
  /** Total attempts including the first (default 3). */
  maxAttempts?: number;
  /** Base backoff in ms (default 500). Delay for attempt n is random(0, min(maxDelayMs, base * 2^(n-1))). */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Per-attempt timeout in ms. 0/undefined disables. The attempt's AbortSignal fires on timeout. */
  timeoutMs?: number;
  /** Decide whether an error is worth retrying. Default: {@link isRetryableError}. */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
}

export function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/** Parse a Retry-After header (delta-seconds or HTTP date) into ms. Returns undefined if absent/invalid. */
export function parseRetryAfter(value: string | null | undefined, nowMs: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const v = value.trim();
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.max(0, Math.round(Number(v) * 1000));
  const t = Date.parse(v);
  if (Number.isNaN(t)) return undefined;
  return Math.max(0, t - nowMs);
}

/** Retry on 429/5xx (HttpStatusError), explicit retryable flag, timeouts and network (fetch) failures. */
export function isRetryableError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const e = err as { retryable?: unknown; status?: unknown; name?: unknown };
    if (typeof e.retryable === 'boolean') return e.retryable;
    if (typeof e.status === 'number') return isRetryableStatus(e.status);
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return true;
  }
  // fetch() rejects with TypeError on network failure (DNS, connection reset...).
  return err instanceof TypeError;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function timeoutError(ms: number): Error {
  const e = new Error(`Request timed out after ${ms}ms`);
  e.name = 'TimeoutError';
  return e;
}

export async function withRetry<T>(
  fn: (signal: AbortSignal | undefined, attempt: number) => Promise<T>,
  opts: WithRetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, Math.floor(opts.maxAttempts ?? 3));
  const base = opts.baseDelayMs ?? 500;
  const maxDelay = opts.maxDelayMs ?? 8000;
  const sleep = opts.sleep ?? defaultSleep;
  const random = opts.random ?? Math.random;
  const shouldRetry = opts.shouldRetry ?? isRetryableError;

  for (let attempt = 1; ; attempt++) {
    try {
      return await runAttempt(fn, attempt, opts.timeoutMs);
    } catch (err) {
      if (attempt >= maxAttempts || !shouldRetry(err, attempt)) throw err;
      const backoff = random() * Math.min(maxDelay, base * 2 ** (attempt - 1));
      const retryAfter = (err as { retryAfterMs?: unknown } | null)?.retryAfterMs;
      const delayMs = Math.round(typeof retryAfter === 'number' && retryAfter >= 0 ? Math.max(retryAfter, backoff) : backoff);
      opts.onRetry?.({ attempt, delayMs, error: err });
      await sleep(delayMs);
    }
  }
}

async function runAttempt<T>(
  fn: (signal: AbortSignal | undefined, attempt: number) => Promise<T>,
  attempt: number,
  timeoutMs?: number,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return fn(undefined, attempt);
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(timeoutError(timeoutMs));
    }, timeoutMs);
  });
  try {
    return await Promise.race([fn(ctrl.signal, attempt), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

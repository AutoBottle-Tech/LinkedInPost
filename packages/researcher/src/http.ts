import { HttpStatusError, isRetryableStatus, parseRetryAfter, withRetry } from '../../llm-core/src/retry';

/** Tunables; exported so tests can zero the backoff. */
export const httpTuning = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 6000,
  /** Never wait longer than this for a server-supplied Retry-After. */
  maxRetryAfterMs: 10_000,
};

export const MAX_RSS_BYTES = 2 * 1024 * 1024;

export interface FetchTextOptions {
  label: string;
  headers?: Record<string, string>;
  timeoutMs: number;
  /** Cap on body bytes read (response truncated, not failed). */
  maxBytes?: number;
}

/** Read at most maxBytes of the body, cancelling the rest. */
export async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(buf);
}

/**
 * GET with timeout, retry on 429/5xx/network (honouring Retry-After), body size cap.
 * Non-ok responses throw `${label} ${status}: ${body}` (or `${label} HTTP ${status}` when errorStyle is 'http').
 */
export async function fetchTextWithRetry(url: string, opts: FetchTextOptions & { errorStyle?: 'body' | 'http' }): Promise<string> {
  const maxBytes = opts.maxBytes ?? MAX_RSS_BYTES;
  return withRetry(
    async (signal) => {
      const res = await fetch(url, { headers: opts.headers, signal });
      if (!res.ok) {
        const detail = opts.errorStyle === 'http' ? '' : (await readTextCapped(res, 512).catch(() => '')).slice(0, 120);
        const msg = opts.errorStyle === 'http' ? `${opts.label} HTTP ${res.status}` : `${opts.label} ${res.status}: ${detail}`;
        if (!opts.errorStyle || opts.errorStyle === 'http') void res.body?.cancel().catch(() => {});
        const ra = parseRetryAfter(res.headers.get('retry-after'));
        throw new HttpStatusError(msg, {
          status: res.status,
          retryable: isRetryableStatus(res.status),
          retryAfterMs: ra === undefined ? undefined : Math.min(ra, httpTuning.maxRetryAfterMs),
        });
      }
      return readTextCapped(res, maxBytes);
    },
    {
      timeoutMs: opts.timeoutMs,
      maxAttempts: httpTuning.maxAttempts,
      baseDelayMs: httpTuning.baseDelayMs,
      maxDelayMs: httpTuning.maxDelayMs,
    },
  );
}

export async function fetchJsonWithRetry<T>(url: string, opts: FetchTextOptions): Promise<T> {
  const text = await fetchTextWithRetry(url, { ...opts, maxBytes: opts.maxBytes ?? 4 * 1024 * 1024 });
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`${opts.label} returned invalid JSON`);
  }
}

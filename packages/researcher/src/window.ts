const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Start of the window in epoch ms. A date-only value ("2026-05-01") means 00:00:00.000Z of that day. */
export function windowStartMs(windowStart: string): number {
  return Date.parse(windowStart);
}

/**
 * End of the window in epoch ms. A date-only value ("2026-05-10") is inclusive: it means 23:59:59.999Z of that day,
 * otherwise articles published on the last day of the window would be dropped.
 */
export function windowEndMs(windowEnd: string): number {
  const v = String(windowEnd ?? '').trim();
  return DATE_ONLY_RE.test(v) ? Date.parse(`${v}T23:59:59.999Z`) : Date.parse(v);
}

/** Articles with an unparsable date are kept (we cannot prove they are outside the window). */
export function isInWindow(publishedAt: string, startMs: number, endMs: number): boolean {
  const t = Date.parse(publishedAt);
  if (Number.isNaN(t)) return true;
  if (!Number.isNaN(startMs) && t < startMs) return false;
  if (!Number.isNaN(endMs) && t > endMs) return false;
  return true;
}

/** Epoch ms for sorting; unparsable dates sort last instead of producing NaN comparisons. */
export function sortTimeMs(publishedAt: string): number {
  const t = Date.parse(publishedAt);
  return Number.isNaN(t) ? 0 : t;
}

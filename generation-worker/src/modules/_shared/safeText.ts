/**
 * Defensive helpers for prompt builders: LLM-produced enrichment fields may be
 * missing, strings instead of arrays, or arrays containing non-strings.
 */

/** Coerce an unknown value to a clean list of non-empty strings. */
export function toStringList(v: unknown, max = Infinity): string[] {
  let arr: unknown[];
  if (Array.isArray(v)) arr = v;
  else if (typeof v === 'string') arr = v.split(/[,;\n]/);
  else return [];
  const out: string[] = [];
  for (const item of arr) {
    if (item == null) continue;
    if (typeof item === 'object') continue;
    const s = String(item).trim();
    if (s) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** Join an unvalidated list-like value; never throws. */
export function joinList(v: unknown, sep = ', ', max = Infinity): string {
  return toStringList(v, max).join(sep);
}

/** Coerce to a trimmed string ('' for non-scalar values). */
export function toText(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v.trim() || fallback;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

/** Coerce to a finite number or fallback. */
export function toNum(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

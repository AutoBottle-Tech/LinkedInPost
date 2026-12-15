/**
 * Pure, dependency-free helpers for email / CORS allowlists. Kept free of Workers globals so they can be
 * unit-tested under plain Node (vitest).
 */

/** Split a whitespace/comma separated list into trimmed, lower-cased, non-empty entries. */
export function parseEmailList(value: string | undefined | null): string[] {
  return String(value ?? '')
    .split(/[\s,]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** Normalise an Origin header / allowlist entry: trim, lower-case, strip trailing slashes. */
export function normalizeOriginForCors(value: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/\/+$/, '');
}

/**
 * Case-insensitive allowlist check.
 * - `allowlist` may be a raw env string ("a@x.com, b@y.com") or an already-parsed array.
 * - An empty allowlist means "no restriction" (ALLOWED_EMAILS is optional), so every email passes.
 *   Callers that need fail-closed semantics (admins) must check emptiness themselves.
 */
export function isEmailAllowed(email: string, allowlist: string | string[] | undefined | null): boolean {
  const list = Array.isArray(allowlist)
    ? allowlist.map((e) => String(e ?? '').trim().toLowerCase()).filter(Boolean)
    : parseEmailList(allowlist);
  if (list.length === 0) {
    return true;
  }
  const normalized = String(email ?? '').trim().toLowerCase();
  return Boolean(normalized) && list.includes(normalized);
}

/** Strict membership (no "empty allowlist = open" rule) - used for admins. */
export function isEmailInList(email: string, allowlist: string | string[] | undefined | null): boolean {
  const list = Array.isArray(allowlist)
    ? allowlist.map((e) => String(e ?? '').trim().toLowerCase()).filter(Boolean)
    : parseEmailList(allowlist);
  const normalized = String(email ?? '').trim().toLowerCase();
  return Boolean(normalized) && list.includes(normalized);
}

/**
 * True when `origin` is allowed by a CORS_ALLOWED_ORIGINS value. An empty list or "*" allows everything
 * (matches buildCorsHeaders). Used to validate the frontend origin stored in OAuth state.
 */
export function isOriginAllowed(origin: string, allowedOriginsRaw: string | undefined | null): boolean {
  const allowed = parseEmailList(allowedOriginsRaw).map(normalizeOriginForCors);
  if (allowed.length === 0 || allowed.includes('*')) {
    return true;
  }
  const norm = normalizeOriginForCors(origin);
  return Boolean(norm) && allowed.includes(norm);
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * The dev auth bypass may only be honoured for requests that reach the Worker via a loopback host
 * (wrangler dev) and only when the deployment is not flagged as production.
 */
export function isDevBypassAllowed(requestUrl: string, environment: string | undefined | null): boolean {
  if (String(environment ?? '').trim().toLowerCase() === 'production') {
    return false;
  }
  try {
    return LOCAL_HOSTNAMES.has(new URL(requestUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
}

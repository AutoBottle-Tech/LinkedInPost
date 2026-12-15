/**
 * Request-level security helpers for the generation worker: fail-closed auth, constant-time compare,
 * CORS allowlist, request ids and error sanitising. Pure functions over `Request`/`Env`, unit tested in security.test.ts.
 */
import type { Env } from './types';

// -- Error sanitising -------------------------------------------------------

/** Error message safe to return to clients: message only (no stack), secrets and URLs with keys redacted, truncated. */
export function sanitizeError(e: unknown, max = 300): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/(api[_-]?key|key|token|secret|authorization|x-goog-api-key)(["']?\s*[:=]\s*["']?)(?!Bearer \*\*\*)[^\s"'&,}]+/gi, '$1$2***')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|xai-[A-Za-z0-9_-]{16,})\b/g, '***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// -- Request id -------------------------------------------------------------

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Reuse a well-formed caller `X-Request-Id` (so logs correlate across the main worker), else mint one. */
export function resolveRequestId(request: Request): string {
  const incoming = request.headers.get('X-Request-Id')?.trim() ?? '';
  return SAFE_REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID().slice(0, 8);
}

// -- Constant-time compare --------------------------------------------------

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/**
 * Timing-safe string equality. Both sides are hashed first so the comparison always walks 32 bytes regardless
 * of input length (no length leak) and never short-circuits.
 */
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i]! ^ hb[i]!;
  return diff === 0;
}

// -- Auth (fail closed) -----------------------------------------------------

export type AuthResult =
  | { ok: true; devOpen: boolean }
  | { ok: false; status: 401 | 503; code: 'UNAUTHORIZED' | 'AUTH_NOT_CONFIGURED'; message: string };

/** True only for the exact string `true` (any case/whitespace): the explicit local-dev opt-in. */
export function isDevOpenAllowed(env: Env): boolean {
  return String(env.ALLOW_UNAUTHENTICATED_DEV ?? '').trim().toLowerCase() === 'true';
}

/**
 * Bearer-secret auth. A missing `WORKER_SHARED_SECRET` is a misconfiguration, so every request is refused (503) unless
 * `ALLOW_UNAUTHENTICATED_DEV=true` is set explicitly (local dev only). Accepts `Authorization: Bearer <secret>` or the
 * bare secret (kept for older callers).
 */
export async function authorize(request: Request, env: Env): Promise<AuthResult> {
  const secret = String(env.WORKER_SHARED_SECRET ?? '').trim();
  if (!secret) {
    if (isDevOpenAllowed(env)) return { ok: true, devOpen: true };
    return {
      ok: false,
      status: 503,
      code: 'AUTH_NOT_CONFIGURED',
      message: 'The generation service is not configured: WORKER_SHARED_SECRET is missing.',
    };
  }
  const header = (request.headers.get('Authorization') ?? '').trim();
  const presented = header.replace(/^Bearer\s+/i, '');
  // Always evaluate the comparison (even for an empty header) so timing does not reveal whether a header was sent.
  const match = await timingSafeEqual(presented, secret);
  if (header && match) return { ok: true, devOpen: false };
  return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Unauthorized' };
}

// -- CORS -------------------------------------------------------------------

/** Parse `ALLOWED_ORIGINS` (comma separated). Unset or empty = no browser origin is allowed (service-to-service only). */
export function parseAllowedOrigins(env: Env): string[] {
  return String(env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/** Resolve the Access-Control-Allow-Origin value for a request, or null when the origin is not allowed. */
export function resolveAllowedOrigin(origin: string | null, env: Env): string | null {
  const allowed = parseAllowedOrigins(env);
  if (allowed.length === 0) return null;
  if (allowed.includes('*')) return '*';
  if (!origin) return null;
  const normalized = origin.trim().replace(/\/+$/, '');
  return allowed.includes(normalized) ? normalized : null;
}

export function corsHeaders(request: Request, env: Env): Record<string, string> {
  const allowOrigin = resolveAllowedOrigin(request.headers.get('Origin'), env);
  if (!allowOrigin) return {};
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Request-Id',
    'Access-Control-Expose-Headers': 'X-Request-Id',
    'Access-Control-Max-Age': '600',
    ...(allowOrigin === '*' ? {} : { Vary: 'Origin' }),
  };
}

// -- Body size --------------------------------------------------------------

/** Hard cap on a request body (characters after decoding). The largest legitimate payload (composable assets) is far below this. */
export const MAX_BODY_BYTES = 256 * 1024;

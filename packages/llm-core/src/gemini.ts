/**
 * Gemini REST helpers shared by every caller in the monorepo.
 *
 * The API key travels in the `x-goog-api-key` header, never in the URL query string: URLs end up in access logs,
 * error messages and tracing, headers do not. The base URL stays overridable so local fake upstreams keep working.
 */
export const GEMINI_API_DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Trimmed override (trailing slashes removed) or the production base. */
export function resolveGeminiBaseUrl(override?: string | null): string {
  const trimmed = String(override ?? '').trim().replace(/\/+$/, '');
  return trimmed || GEMINI_API_DEFAULT_BASE;
}

/** `<base>/models/<model>:<action>`; the model id is URL-encoded and the API key is NOT part of the URL. */
export function geminiModelUrl(baseUrlOverride: string | null | undefined, model: string, action = 'generateContent'): string {
  return `${resolveGeminiBaseUrl(baseUrlOverride)}/models/${encodeURIComponent(model)}:${action}`;
}

/** Request headers for a JSON Gemini call, authenticating via `x-goog-api-key`. */
export function geminiHeaders(apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, ...extra };
}

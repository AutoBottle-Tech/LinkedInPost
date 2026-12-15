/**
 * Dev-only fetch shim: rewrites calls to external channel/LLM hosts onto the local
 * mock server (scripts/mock-channels.mjs). NOT imported anywhere by default; see docs/qa/MOCKS.md.
 * Proposed usage, one line at the start of the worker fetch handler:
 *   installMockFetch(env.MOCK_CHANNELS_URL)
 */
const MOCKED_HOSTS = new Set([
  'api.linkedin.com',
  'www.linkedin.com',
  'graph.instagram.com',
  'graph.facebook.com',
  'api.telegram.org',
  'generativelanguage.googleapis.com',
]);

let installed = false;

export function rewriteMockUrl(input: string, base: string): string {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return input;
  }
  if (!MOCKED_HOSTS.has(u.hostname)) return input;
  return `${base.replace(/\/$/, '')}/${u.hostname}${u.pathname}${u.search}`;
}

export function installMockFetch(baseUrl: string | undefined): void {
  const base = String(baseUrl || '').trim();
  if (!base || installed) return;
  installed = true;
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' || input instanceof URL) {
      return realFetch(rewriteMockUrl(String(input), base), init);
    }
    const rewritten = rewriteMockUrl(input.url, base);
    return realFetch(rewritten === input.url ? input : new Request(rewritten, input), init);
  }) as typeof fetch;
}

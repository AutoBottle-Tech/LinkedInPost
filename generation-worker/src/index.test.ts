import { describe, expect, it } from 'vitest';
import worker from './index';
import type { Env } from './types';

const SECRET = 'test-secret-123';
const mkEnv = (over: Record<string, unknown> = {}) => ({ GEN_DB: undefined, ...over }) as unknown as Env;
const call = (path: string, init: RequestInit = {}, e: Env = mkEnv({ WORKER_SHARED_SECRET: SECRET })) =>
  worker.fetch(new Request(`https://gen.test${path}`, init), e);
const authed = (extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${SECRET}`, ...extra });
const post = (path: string, body: unknown, headers: Record<string, string> = authed(), e?: Env) =>
  call(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }, e);

describe('auth is fail closed on every endpoint', () => {
  const endpoints: Array<[string, string]> = [
    ['GET', '/v1/patterns'],
    ['GET', '/v1/patterns/full'],
    ['GET', '/v1/llm/catalog'],
    ['POST', '/v1/generate'],
    ['POST', '/v1/feedback'],
    ['POST', '/v1/suggest-pattern'],
    ['GET', '/nope'],
  ];

  it.each(endpoints)('%s %s -> 503 without WORKER_SHARED_SECRET', async (method, path) => {
    const res = await call(path, { method, body: method === 'POST' ? '{}' : undefined }, mkEnv());
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; code: string; requestId: string };
    expect(body.code).toBe('AUTH_NOT_CONFIGURED');
    expect(body.requestId).toBeTruthy();
    expect(res.headers.get('X-Request-Id')).toBe(body.requestId);
  });

  it.each(endpoints)('%s %s -> 401 with a wrong or missing secret', async (method, path) => {
    for (const headers of [{} as Record<string, string>, { Authorization: 'Bearer nope' }]) {
      const res = await call(path, { method, headers, body: method === 'POST' ? '{}' : undefined });
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: string }).error).toBe('Unauthorized');
    }
  });

  it('serves normally with the right secret (Bearer and bare)', async () => {
    for (const Authorization of [`Bearer ${SECRET}`, SECRET]) {
      const res = await call('/v1/patterns', { headers: { Authorization } });
      expect(res.status).toBe(200);
      expect(Array.isArray(((await res.json()) as { patterns: unknown[] }).patterns)).toBe(true);
    }
  });

  it('opens without a secret only with ALLOW_UNAUTHENTICATED_DEV=true', async () => {
    expect((await call('/v1/patterns', {}, mkEnv({ ALLOW_UNAUTHENTICATED_DEV: 'true' }))).status).toBe(200);
    expect((await call('/v1/patterns', {}, mkEnv({ ALLOW_UNAUTHENTICATED_DEV: 'false' }))).status).toBe(503);
  });
});

describe('request ids', () => {
  it('sets X-Request-Id on success, errors and 404/405, reusing a safe incoming id', async () => {
    const ok = await call('/v1/patterns', { headers: authed({ 'X-Request-Id': 'trace-42' }) });
    expect(ok.headers.get('X-Request-Id')).toBe('trace-42');

    const nf = await call('/v1/missing', { headers: authed() });
    expect(nf.status).toBe(404);
    const nfBody = (await nf.json()) as { requestId: string };
    expect(nfBody.requestId).toBe(nf.headers.get('X-Request-Id'));

    const na = await call('/v1/patterns', { method: 'PUT', headers: authed() });
    expect(na.status).toBe(405);
    expect(((await na.json()) as { requestId?: string }).requestId).toBeTruthy();
  });
});

describe('request validation and limits', () => {
  it('rejects non-JSON bodies with 400 and a request id', async () => {
    const res = await post('/v1/generate', '{not json');
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; requestId: string };
    expect(body.error).toMatch(/valid JSON/);
    expect(body.requestId).toBeTruthy();
  });

  it.each([
    ['empty topic', { topic: '' }, /topic/],
    ['topic over 500', { topic: 'x'.repeat(501) }, /topic/],
    ['too many mustInclude', { topic: 't', mustInclude: Array.from({ length: 21 }, () => 'a') }, /mustInclude/],
    ['oversized brandContext', { topic: 't', composableAssets: { brandContext: 'x'.repeat(8001) } }, /brandContext/],
    ['too many rss feeds', { topic: 't', newsResearchConfig: { rssFeeds: Array.from({ length: 41 }, (_, i) => ({ id: `${i}`, url: 'https://e.com', enabled: true })) } }, /rssFeeds/],
    ['non-object news config', { topic: 't', newsResearchConfig: 'x'.repeat(100000) }, /newsResearchConfig/],
    ['huge imageGen.model', { topic: 't', imageGen: { provider: 'gemini', model: 'm'.repeat(201) } }, /model/],
  ])('generate: %s -> 400', async (_n, body, re) => {
    const res = await post('/v1/generate', body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(re);
  });

  it('feedback and suggest-pattern validate too', async () => {
    expect((await post('/v1/feedback', { runId: '' })).status).toBe(400);
    expect((await post('/v1/feedback', { runId: 'r', finalText: 'x'.repeat(20001) })).status).toBe(400);
    expect((await post('/v1/suggest-pattern', { topic: 't', contentSummary: 'x'.repeat(2001) })).status).toBe(400);
  });

  it('rejects oversized bodies with 413 (declared and actual)', async () => {
    const big = JSON.stringify({ topic: 't', constraints: 'x'.repeat(300 * 1024) });
    const res = await post('/v1/generate', big);
    expect(res.status).toBe(413);
    const declared = await call('/v1/generate', {
      method: 'POST',
      headers: authed({ 'Content-Length': String(10 * 1024 * 1024), 'Content-Type': 'application/json' }),
      body: '{}',
    });
    expect(declared.status).toBe(413);
  });
});

describe('sanitized errors', () => {
  it('feedback lookup failure hides the underlying error and key material', async () => {
    const db = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw new Error('D1 down at https://x.test/?key=AIzaSyA1234567890123456789012345 stack: /srv/secret.ts');
          },
        }),
      }),
    };
    const res = await post('/v1/feedback', { runId: 'abc' }, authed(), mkEnv({ WORKER_SHARED_SECRET: SECRET, GEN_DB: db }));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toMatch(/AIza|secret\.ts|D1 down/);
    expect(text).toMatch(/requestId/);
  });

  it('a failing pipeline returns a sanitized message with a request id', async () => {
    // No LLM provider configured -> the pipeline throws; the key-looking text in env must never be echoed.
    const res = await post('/v1/generate', { topic: 'hello', skipImages: true }, authed(), mkEnv({ WORKER_SHARED_SECRET: SECRET, GEN_DB: {} }));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; requestId: string };
    expect(body.error).toMatch(/^Generation failed:/);
    expect(body.requestId).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain(SECRET);
  });
});

describe('CORS', () => {
  it('sends no CORS headers by default and rejects a browser preflight', async () => {
    const res = await call('/v1/patterns', { headers: authed({ Origin: 'https://evil.example' }) });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const pre = await call('/v1/generate', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    expect(pre.status).toBe(403);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('honours ALLOWED_ORIGINS for preflight and responses (preflight needs no auth)', async () => {
    const e = mkEnv({ WORKER_SHARED_SECRET: SECRET, ALLOWED_ORIGINS: 'https://app.example.com' });
    const pre = await call('/v1/generate', { method: 'OPTIONS', headers: { Origin: 'https://app.example.com' } }, e);
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');
    expect(pre.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
    const res = await call('/v1/patterns', { headers: authed({ Origin: 'https://app.example.com' }) }, e);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');
    const other = await call('/v1/patterns', { headers: authed({ Origin: 'https://evil.example' }) }, e);
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
    // 401s carry the CORS headers too, so a browser can read the failure.
    const unauth = await call('/v1/patterns', { headers: { Origin: 'https://app.example.com' } }, e);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');
  });

  it('a request without an Origin header (service-to-service) works with no CORS config', async () => {
    expect((await call('/v1/patterns', { headers: authed() })).status).toBe(200);
  });
});

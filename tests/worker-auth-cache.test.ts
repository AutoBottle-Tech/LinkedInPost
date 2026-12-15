/** Google tokeninfo verification: fail-closed audience check + the short in-memory success cache. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { clearTokenInfoCache } from '../worker/src/index';
import { createFakeEnv, rpc } from './helpers/fakeWorkerEnv';

const AUD = 'test-client-id.apps.googleusercontent.com';
const EMAIL = 'dev-bypass@local.invalid';
let tokeninfoCalls: string[];
let respond: (token: string) => Response;
const nowSec = () => Math.floor(Date.now() / 1000);

const goodInfo = (over: Record<string, unknown> = {}) => ({
  email: EMAIL,
  email_verified: 'true',
  aud: AUD,
  exp: String(nowSec() + 3600),
  name: 'T',
  ...over,
});

function setup(envOverrides = {}) {
  const fx = createFakeEnv(envOverrides);
  return fx;
}

beforeEach(() => {
  clearTokenInfoCache();
  tokeninfoCalls = [];
  respond = () => Response.json(goodInfo());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.hostname === 'oauth2.googleapis.com') {
        const token = url.searchParams.get('id_token')!;
        tokeninfoCalls.push(token);
        return respond(token);
      }
      return new Response('unexpected', { status: 500 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('tokeninfo cache', () => {
  it('serves repeated requests with the same token from one tokeninfo lookup', async () => {
    const { env } = setup();
    for (let i = 0; i < 4; i += 1) {
      const res = await rpc(worker, env, 'bootstrap', {}, 'google-id-token-A');
      expect(res.ok, JSON.stringify(res)).toBe(true);
    }
    expect(tokeninfoCalls).toEqual(['google-id-token-A']);
  });

  it('different tokens each get their own lookup', async () => {
    const { env } = setup();
    await rpc(worker, env, 'bootstrap', {}, 'token-1');
    await rpc(worker, env, 'bootstrap', {}, 'token-2');
    await rpc(worker, env, 'bootstrap', {}, 'token-1');
    expect(tokeninfoCalls).toEqual(['token-1', 'token-2']);
  });

  it('entries expire after 60 seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T10:00:00Z'));
    respond = () => Response.json(goodInfo({ exp: String(nowSec() + 3600) }));
    const { env } = setup();
    await rpc(worker, env, 'bootstrap', {}, 'tok');
    vi.setSystemTime(new Date('2026-06-15T10:00:59Z'));
    await rpc(worker, env, 'bootstrap', {}, 'tok');
    expect(tokeninfoCalls).toHaveLength(1);
    vi.setSystemTime(new Date('2026-06-15T10:01:01Z'));
    await rpc(worker, env, 'bootstrap', {}, 'tok');
    expect(tokeninfoCalls).toHaveLength(2);
  });

  it('never outlives the token own exp (a token expiring in 10s is not served for 60s)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T10:00:00Z'));
    respond = () => Response.json(goodInfo({ exp: String(nowSec() + 10) }));
    const { env } = setup();
    await rpc(worker, env, 'bootstrap', {}, 'short');
    vi.setSystemTime(new Date('2026-06-15T10:00:11Z'));
    respond = () => new Response('{"error":"invalid_token"}', { status: 400 });
    const res = await rpc(worker, env, 'bootstrap', {}, 'short');
    expect(tokeninfoCalls).toHaveLength(2);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
  });

  it('does not cache responses without a usable exp', async () => {
    respond = () => Response.json(goodInfo({ exp: undefined }));
    const { env } = setup();
    await rpc(worker, env, 'bootstrap', {}, 'noexp');
    await rpc(worker, env, 'bootstrap', {}, 'noexp');
    expect(tokeninfoCalls).toHaveLength(2);
  });

  it('failures are never cached: a rejected token is re-checked every time', async () => {
    respond = () => new Response('{"error":"invalid_token"}', { status: 400 });
    const { env } = setup();
    for (let i = 0; i < 3; i += 1) {
      const res = await rpc(worker, env, 'bootstrap', {}, 'bad');
      expect(res.status).toBe(401);
    }
    expect(tokeninfoCalls).toHaveLength(3);
  });

  it('audience mismatch stays fail-closed and is not cached', async () => {
    respond = () => Response.json(goodInfo({ aud: 'some-other-app.apps.googleusercontent.com' }));
    const { env } = setup();
    for (let i = 0; i < 2; i += 1) {
      const res = await rpc(worker, env, 'bootstrap', {}, 'other-app-token');
      expect(res.ok).toBe(false);
      expect(res.status).toBe(401);
      expect(res.code).toBe('AUDIENCE_MISMATCH');
    }
    expect(tokeninfoCalls).toHaveLength(2);
  });

  it('a cached token is re-checked against the CURRENT audience: another deployment config never reuses it', async () => {
    const a = setup();
    expect((await rpc(worker, a.env, 'bootstrap', {}, 'shared-token')).ok).toBe(true);
    const b = setup({ GOOGLE_CLIENT_ID: 'different-client.apps.googleusercontent.com' });
    const res = await rpc(worker, b.env, 'bootstrap', {}, 'shared-token');
    expect(res.ok).toBe(false);
    expect(res.code).toBe('AUDIENCE_MISMATCH'); // fresh lookup (cache key includes the audience), and aud differs
    expect(tokeninfoCalls).toHaveLength(2);
  });

  it('the allowlist still applies on a cache hit', async () => {
    const allowed = setup();
    expect((await rpc(worker, allowed.env, 'bootstrap', {}, 'tok-x')).ok).toBe(true);
    const restricted = setup({ ALLOWED_EMAILS: 'someone-else@example.com' });
    const res = await rpc(worker, restricted.env, 'bootstrap', {}, 'tok-x');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(403);
  });

  it('unverified email is rejected', async () => {
    respond = () => Response.json(goodInfo({ email_verified: 'false' }));
    const { env } = setup();
    const res = await rpc(worker, env, 'bootstrap', {}, 'unverified');
    expect(res.status).toBe(401);
    expect(res.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('upstream 5xx / 429 stays a retryable 503 and is not cached', async () => {
    respond = () => new Response('boom', { status: 503 });
    const { env } = setup();
    expect((await rpc(worker, env, 'bootstrap', {}, 'flaky')).status).toBe(503);
    respond = () => Response.json(goodInfo());
    expect((await rpc(worker, env, 'bootstrap', {}, 'flaky')).ok).toBe(true);
  });
});

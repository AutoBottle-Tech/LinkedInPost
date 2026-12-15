import { describe, expect, it } from 'vitest';
import {
  authorize,
  corsHeaders,
  isDevOpenAllowed,
  parseAllowedOrigins,
  resolveAllowedOrigin,
  resolveRequestId,
  sanitizeError,
  timingSafeEqual,
} from './security';
import type { Env } from './types';

const env = (over: Record<string, string | undefined> = {}) => over as unknown as Env;
const req = (headers: Record<string, string> = {}) => new Request('https://gen.test/v1/patterns', { headers });

describe('timingSafeEqual', () => {
  it('compares equal and unequal strings of any length', async () => {
    expect(await timingSafeEqual('abc', 'abc')).toBe(true);
    expect(await timingSafeEqual('abc', 'abd')).toBe(false);
    expect(await timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(await timingSafeEqual('', '')).toBe(true);
    expect(await timingSafeEqual('', 'x')).toBe(false);
  });
});

describe('authorize (fail closed)', () => {
  it('refuses with 503 when WORKER_SHARED_SECRET is unset, even with a header', async () => {
    for (const e of [env(), env({ WORKER_SHARED_SECRET: '' }), env({ WORKER_SHARED_SECRET: '   ' })]) {
      const r = await authorize(req({ Authorization: 'Bearer anything' }), e);
      expect(r).toMatchObject({ ok: false, status: 503, code: 'AUTH_NOT_CONFIGURED' });
    }
  });

  it('opens only for the explicit ALLOW_UNAUTHENTICATED_DEV=true opt-in', async () => {
    expect(await authorize(req(), env({ ALLOW_UNAUTHENTICATED_DEV: 'true' }))).toEqual({ ok: true, devOpen: true });
    expect(await authorize(req(), env({ ALLOW_UNAUTHENTICATED_DEV: ' TRUE ' }))).toEqual({ ok: true, devOpen: true });
    for (const v of ['1', 'yes', 'false', '', 'truee']) {
      expect(isDevOpenAllowed(env({ ALLOW_UNAUTHENTICATED_DEV: v }))).toBe(false);
      expect(await authorize(req(), env({ ALLOW_UNAUTHENTICATED_DEV: v }))).toMatchObject({ ok: false, status: 503 });
    }
  });

  it('the dev opt-in does not weaken a configured secret', async () => {
    const e = env({ WORKER_SHARED_SECRET: 's3cret', ALLOW_UNAUTHENTICATED_DEV: 'true' });
    expect(await authorize(req(), e)).toMatchObject({ ok: false, status: 401 });
    expect(await authorize(req({ Authorization: 'Bearer s3cret' }), e)).toEqual({ ok: true, devOpen: false });
  });

  it('accepts Bearer and bare secrets, rejects missing, wrong and prefix/suffix variants', async () => {
    const e = env({ WORKER_SHARED_SECRET: ' s3cret ' });
    expect(await authorize(req({ Authorization: 'Bearer s3cret' }), e)).toMatchObject({ ok: true });
    expect(await authorize(req({ Authorization: 'bearer s3cret' }), e)).toMatchObject({ ok: true });
    expect(await authorize(req({ Authorization: 's3cret' }), e)).toMatchObject({ ok: true });
    for (const h of [undefined, '', 'Bearer', 'Bearer wrong', 'Bearer s3cre', 'Bearer s3crett', 'Basic s3cret']) {
      const r = await authorize(req(h === undefined ? {} : { Authorization: h }), e);
      expect(r).toMatchObject({ ok: false, status: 401, code: 'UNAUTHORIZED' });
    }
  });
});

describe('CORS allowlist', () => {
  it('emits nothing by default (service-to-service only)', () => {
    expect(corsHeaders(req({ Origin: 'https://evil.example' }), env())).toEqual({});
    expect(resolveAllowedOrigin('https://evil.example', env())).toBeNull();
  });

  it('echoes only allowlisted origins (normalising trailing slashes) with Vary', () => {
    const e = env({ ALLOWED_ORIGINS: 'https://app.example.com/, http://localhost:5174' });
    expect(parseAllowedOrigins(e)).toEqual(['https://app.example.com', 'http://localhost:5174']);
    const ok = corsHeaders(req({ Origin: 'https://app.example.com' }), e);
    expect(ok['Access-Control-Allow-Origin']).toBe('https://app.example.com');
    expect(ok.Vary).toBe('Origin');
    expect(ok['Access-Control-Allow-Headers']).toContain('X-Request-Id');
    expect(corsHeaders(req({ Origin: 'https://evil.example' }), e)).toEqual({});
    expect(corsHeaders(req(), e)).toEqual({});
  });

  it('supports an explicit wildcard', () => {
    const h = corsHeaders(req({ Origin: 'https://x.example' }), env({ ALLOWED_ORIGINS: '*' }));
    expect(h['Access-Control-Allow-Origin']).toBe('*');
    expect(h.Vary).toBeUndefined();
  });
});

describe('request id', () => {
  it('reuses a safe incoming id and replaces unsafe ones', () => {
    expect(resolveRequestId(req({ 'X-Request-Id': 'abc-123_x.y' }))).toBe('abc-123_x.y');
    const minted = resolveRequestId(req({ 'X-Request-Id': 'bad id\twith spaces' }));
    expect(minted).toMatch(/^[0-9a-f-]{8}$/);
    expect(resolveRequestId(req({ 'X-Request-Id': 'x'.repeat(65) }))).toHaveLength(8);
    expect(resolveRequestId(req())).toHaveLength(8);
  });
});

describe('sanitizeError', () => {
  it('redacts keys in urls, headers and well-known token shapes', () => {
    const msg = sanitizeError(
      new Error('fetch https://x.test/v1?key=AIzaSyA1234567890123456789012345 failed; x-goog-api-key: AIzaSyA1234567890123456789012345 Authorization: Bearer abc.def-ghi token=zzz sk-abcdefghijklmnopqrstu'),
    );
    expect(msg).not.toMatch(/AIza|abc\.def|zzz|sk-abcdef/);
    expect(msg).toContain('key=***');
  });

  it('keeps only the message (no stack), collapses whitespace and truncates', () => {
    const e = new Error('line1\n   line2');
    e.stack = 'Error: leak\n at /secret/path.ts:1:1';
    expect(sanitizeError(e)).toBe('line1 line2');
    expect(sanitizeError('x'.repeat(1000))).toHaveLength(300);
    expect(sanitizeError('x'.repeat(1000), 20)).toHaveLength(20);
    expect(sanitizeError(42)).toBe('42');
  });
});

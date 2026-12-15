import { describe, expect, it } from 'vitest';
import { tryResolveDevGoogleAuthBypassSession } from './resolve-session';
import { timingSafeEqualString } from './timing-safe-equal';

describe('tryResolveDevGoogleAuthBypassSession', () => {
  it('is disabled when no secret is configured', () => {
    expect(tryResolveDevGoogleAuthBypassSession('anything', {})).toBeNull();
    expect(tryResolveDevGoogleAuthBypassSession('', { DEV_GOOGLE_AUTH_BYPASS_SECRET: '   ' })).toBeNull();
  });

  it('rejects a missing or wrong token', () => {
    const env = { DEV_GOOGLE_AUTH_BYPASS_SECRET: 's3cret' };
    expect(tryResolveDevGoogleAuthBypassSession(undefined, env)).toBeNull();
    expect(tryResolveDevGoogleAuthBypassSession('s3cre', env)).toBeNull();
    expect(tryResolveDevGoogleAuthBypassSession('S3CRET', env)).toBeNull();
  });

  it('returns an admin session with the default email', () => {
    const s = tryResolveDevGoogleAuthBypassSession(' s3cret ', { DEV_GOOGLE_AUTH_BYPASS_SECRET: 's3cret' });
    expect(s).toEqual({ email: 'dev-bypass@local.invalid', isAdmin: true });
  });

  it('lowercases a configured email and falls back when blank', () => {
    expect(
      tryResolveDevGoogleAuthBypassSession('k', { DEV_GOOGLE_AUTH_BYPASS_SECRET: 'k', DEV_GOOGLE_AUTH_BYPASS_EMAIL: ' Dev@Example.COM ' })?.email,
    ).toBe('dev@example.com');
    expect(
      tryResolveDevGoogleAuthBypassSession('k', { DEV_GOOGLE_AUTH_BYPASS_SECRET: 'k', DEV_GOOGLE_AUTH_BYPASS_EMAIL: '  ' })?.email,
    ).toBe('dev-bypass@local.invalid');
  });
});

describe('timingSafeEqualString', () => {
  it('compares equal strings', () => {
    expect(timingSafeEqualString('abc', 'abc')).toBe(true);
    expect(timingSafeEqualString('', '')).toBe(true);
  });

  it('rejects different strings and lengths', () => {
    expect(timingSafeEqualString('abc', 'abd')).toBe(false);
    expect(timingSafeEqualString('abc', 'abcd')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { parseGoogleIdTokenProfile } from './googleIdTokenProfile';

function jwt(payload: unknown): string {
  const b64 = btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `h.${b64}.s`;
}

describe('parseGoogleIdTokenProfile', () => {
  it('reads picture, name, email', () => {
    expect(parseGoogleIdTokenProfile(jwt({ picture: 'p', name: 'N', email: 'e@x.io', sub: '1' }))).toEqual({
      picture: 'p',
      name: 'N',
      email: 'e@x.io',
    });
  });

  it('ignores non-string fields and returns null when nothing usable', () => {
    expect(parseGoogleIdTokenProfile(jwt({ name: 5, sub: '1' }))).toBeNull();
    expect(parseGoogleIdTokenProfile(jwt({ email: 'a@b.c', name: 5 }))).toEqual({ picture: undefined, name: undefined, email: 'a@b.c' });
  });

  it('returns null for missing, malformed or non-JWT tokens', () => {
    expect(parseGoogleIdTokenProfile(null)).toBeNull();
    expect(parseGoogleIdTokenProfile(undefined)).toBeNull();
    expect(parseGoogleIdTokenProfile('')).toBeNull();
    expect(parseGoogleIdTokenProfile('nodots')).toBeNull();
    expect(parseGoogleIdTokenProfile('a.%%%.c')).toBeNull();
    expect(parseGoogleIdTokenProfile(`a.${btoa('not json')}.c`)).toBeNull();
  });
});

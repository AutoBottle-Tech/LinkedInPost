import { describe, expect, it } from 'vitest';
import {
  isDevBypassAllowed,
  isEmailAllowed,
  isEmailInList,
  isOriginAllowed,
  normalizeOriginForCors,
  parseEmailList,
} from './allowlist';

describe('parseEmailList', () => {
  it('splits on commas/whitespace, lowercases, drops blanks', () => {
    expect(parseEmailList('A@x.com, b@y.com\n C@z.com,,')).toEqual(['a@x.com', 'b@y.com', 'c@z.com']);
    expect(parseEmailList(undefined)).toEqual([]);
    expect(parseEmailList(null)).toEqual([]);
  });
});

describe('isEmailAllowed / isEmailInList', () => {
  it('empty allowlist means open for isEmailAllowed but closed for isEmailInList', () => {
    expect(isEmailAllowed('a@x.com', '')).toBe(true);
    expect(isEmailAllowed('a@x.com', [])).toBe(true);
    expect(isEmailInList('a@x.com', '')).toBe(false);
  });

  it('matches case-insensitively against strings or arrays', () => {
    expect(isEmailAllowed(' A@X.com ', 'a@x.com, b@y.com')).toBe(true);
    expect(isEmailAllowed('c@x.com', 'a@x.com, b@y.com')).toBe(false);
    expect(isEmailAllowed('B@Y.COM', ['a@x.com', 'b@y.com'])).toBe(true);
    expect(isEmailInList('b@y.com', ['A@x.com', 'B@y.com'])).toBe(true);
  });

  it('rejects blank emails when a list exists', () => {
    expect(isEmailAllowed('', 'a@x.com')).toBe(false);
    expect(isEmailInList('  ', 'a@x.com')).toBe(false);
  });
});

describe('origins', () => {
  it('normalizes trailing slashes and case', () => {
    expect(normalizeOriginForCors(' HTTPS://Example.com// ')).toBe('https://example.com');
  });

  it('allows everything for empty or wildcard lists, else exact matches', () => {
    expect(isOriginAllowed('https://a.com', '')).toBe(true);
    expect(isOriginAllowed('https://a.com', '*')).toBe(true);
    expect(isOriginAllowed('https://A.com/', 'https://a.com, https://b.com')).toBe(true);
    expect(isOriginAllowed('https://evil.com', 'https://a.com')).toBe(false);
    expect(isOriginAllowed('', 'https://a.com')).toBe(false);
  });
});

describe('isDevBypassAllowed', () => {
  it('only allows loopback hosts', () => {
    expect(isDevBypassAllowed('http://localhost:8787/', undefined)).toBe(true);
    expect(isDevBypassAllowed('http://127.0.0.1:8787/x', 'development')).toBe(true);
    expect(isDevBypassAllowed('http://[::1]:8787/', '')).toBe(true);
    expect(isDevBypassAllowed('https://worker.example.workers.dev/', undefined)).toBe(false);
    expect(isDevBypassAllowed('not a url', undefined)).toBe(false);
  });

  it('is never allowed in production', () => {
    expect(isDevBypassAllowed('http://localhost:8787/', 'production')).toBe(false);
    expect(isDevBypassAllowed('http://localhost:8787/', ' Production ')).toBe(false);
  });
});

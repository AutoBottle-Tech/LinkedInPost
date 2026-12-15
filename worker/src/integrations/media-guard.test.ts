import { afterEach, describe, expect, it } from 'vitest';
import { assertSafeImageUrl, configureImageFetch } from './media';

describe('assertSafeImageUrl', () => {
  afterEach(() => configureImageFetch({}));

  it('rejects http and loopback hosts by default', () => {
    expect(() => assertSafeImageUrl('http://example.com/a.png')).toThrow();
    expect(() => assertSafeImageUrl('https://127.0.0.1/a.png')).toThrow();
    expect(() => assertSafeImageUrl('https://localhost/a.png')).toThrow();
  });

  it('allows local http URLs only after the local-test switch is on, and still rejects credentials', () => {
    configureImageFetch({ allowLocalUrls: true });
    expect(assertSafeImageUrl('http://127.0.0.1:1234/a.png').hostname).toBe('127.0.0.1');
    expect(() => assertSafeImageUrl('http://user:pw@127.0.0.1/a.png')).toThrow();
    expect(() => assertSafeImageUrl('ftp://127.0.0.1/a.png')).toThrow();
  });
});

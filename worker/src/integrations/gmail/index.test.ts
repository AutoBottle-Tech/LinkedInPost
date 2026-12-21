import { describe, expect, it } from 'vitest';
import { constructMimeMessage, encodeMimeHeaderValue, formatAddressList } from './index';

function decode(raw: string): string {
  const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

describe('gmail headers', () => {
  it('RFC 2047 encodes non-ASCII subjects and leaves ASCII alone', () => {
    expect(encodeMimeHeaderValue('Hello')).toBe('Hello');
    const enc = encodeMimeHeaderValue('Café ☕');
    expect(enc).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
  });

  it('strips CR/LF from header values', () => {
    expect(encodeMimeHeaderValue('a\r\nBcc: evil@x.com')).not.toMatch(/[\r\n]/);
    const raw = decode(constructMimeMessage({ accessToken: 't', to: 'a@b.co', subject: 's\nX: y', body: 'hi' }));
    expect(raw.split('\r\n').filter((l) => l.startsWith('X:'))).toHaveLength(0);
    expect(() => formatAddressList('a@b.co\r\nBcc: e@x.co', 'To', true)).toThrow();
  });

  it('requires a valid recipient', () => {
    expect(() => formatAddressList('', 'To', true)).toThrow('Add at least one valid recipient in the Email tab');
    expect(() => formatAddressList('not-an-email', 'To', true)).toThrow('Add at least one valid recipient in the Email tab');
    expect(formatAddressList('a@b.co, c@d.org', 'To', true)).toBe('a@b.co, c@d.org');
  });

  it('encodes non-ASCII display names', () => {
    expect(formatAddressList('Zoë <z@b.co>', 'To', true)).toMatch(/^=\?UTF-8\?B\?.+\?= <z@b\.co>$/);
  });
});

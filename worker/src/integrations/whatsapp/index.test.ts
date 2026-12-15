import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatWhatsAppError, markdownToWhatsApp, sendWhatsAppMessage } from './index';

afterEach(() => vi.unstubAllGlobals());

describe('whatsapp', () => {
  it('converts bold', () => {
    expect(markdownToWhatsApp('**Hi** there')).toBe('*Hi* there');
  });
  it('maps known errors', () => {
    expect(formatWhatsAppError({ code: 131047, message: 'x' }, 400)).toContain('24h window');
    expect(formatWhatsAppError({ code: 190 }, 400)).toContain('expired');
  });
  it('sends image then text when caption is too long', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init!.body)));
        return new Response(JSON.stringify({ messages: [{ id: `m${bodies.length}` }] }), { status: 200 });
      }),
    );
    const res = await sendWhatsAppMessage({ accessToken: 't', phoneNumberId: 'p', to: '1', text: 'a'.repeat(1500), imageUrl: 'https://x.test/a.jpg' });
    expect(bodies.map((b) => b.type)).toEqual(['image', 'text']);
    expect((bodies[0]!.image as Record<string, unknown>).caption).toBeUndefined();
    expect(res.messageId).toBe('m2');
  });
});

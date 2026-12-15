import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureIntegrationBases } from '../config';
import {
  buildWhatsAppTemplateBody,
  formatWhatsAppError,
  markdownToWhatsApp,
  sendWhatsAppMessage,
  sendWhatsAppTestMessage,
} from './index';

afterEach(() => {
  vi.unstubAllGlobals();
  configureIntegrationBases({});
});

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

describe('whatsapp template fallback', () => {
  const closedWindow = () =>
    vi.fn(async (_u: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      if (body.type !== 'template') {
        return new Response(JSON.stringify({ error: { code: 131047, message: 'Re-engagement' } }), { status: 400 });
      }
      return new Response(JSON.stringify({ messages: [{ id: 'tpl1' }] }), { status: 200 });
    });

  it('builds a template body with sanitized params', () => {
    const b = buildWhatsAppTemplateBody('1', { name: 'post_alert', bodyParams: ['line1\nline2'] }) as any;
    expect(b.template.language.code).toBe('en_US');
    expect(b.template.components[0].parameters[0].text).toBe('line1 line2');
  });

  it('sends the template when free-form fails with 131047', async () => {
    const f = closedWindow();
    vi.stubGlobal('fetch', f);
    const res = await sendWhatsAppMessage({
      accessToken: 't', phoneNumberId: 'p', to: '1', text: 'hi',
      template: { name: 'post_alert', languageCode: 'de', bodyParams: ['hi'] },
    });
    expect(res.messageId).toBe('tpl1');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('surfaces the 24h error when no template is configured', async () => {
    vi.stubGlobal('fetch', closedWindow());
    await expect(sendWhatsAppMessage({ accessToken: 't', phoneNumberId: 'p', to: '1', text: 'hi' })).rejects.toThrow('24h window');
  });

  it('does not use the template for other errors and honours WHATSAPP_GRAPH_BASE', async () => {
    configureIntegrationBases({ WHATSAPP_GRAPH_BASE: 'http://mock/graph.facebook.com' });
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: 190 } }), { status: 401 }));
    vi.stubGlobal('fetch', f);
    await expect(
      sendWhatsAppMessage({ accessToken: 't', phoneNumberId: 'p', to: '1', text: 'hi', template: { name: 'x' } }),
    ).rejects.toThrow('expired');
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('http://mock/graph.facebook.com/v22.0/p/messages');
  });

  it('test message is labelled and text-only', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init?: RequestInit) => { bodies.push(JSON.parse(String(init!.body))); return new Response(JSON.stringify({ messages: [{ id: 'm' }] })); }));
    await sendWhatsAppTestMessage({ accessToken: 't', phoneNumberId: 'p', to: '1', imageUrl: 'https://x/a.jpg' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0].type).toBe('text');
    expect(bodies[0].text.body).toMatch(/^Test message from LinkedInPost/);
  });
});

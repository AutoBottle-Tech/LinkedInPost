import { afterEach, describe, expect, it, vi } from 'vitest';
import { chunkText, markdownToTelegramHtml, redactTelegramSecrets, sendTelegramMessage } from './index';

afterEach(() => vi.unstubAllGlobals());

describe('telegram helpers', () => {
  it('converts bold and escapes html', () => {
    expect(markdownToTelegramHtml('**Hi** <b> & x')).toBe('<b>Hi</b> &lt;b&gt; &amp; x');
  });
  it('redacts bot tokens', () => {
    expect(redactTelegramSecrets('fail https://api.telegram.org/bot123:ABC-def/sendMessage')).not.toContain('123:ABC');
  });
  it('chunks at the limit', () => {
    const chunks = chunkText('word '.repeat(2000), 4096);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 4096)).toBe(true);
  });
});

describe('sendTelegramMessage', () => {
  it('maps Unauthorized to a settings hint', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 })));
    await expect(sendTelegramMessage({ botToken: '1:x', chatId: '5', text: 'hi' })).rejects.toThrow('Bot token is invalid. Replace it in Settings');
  });

  it('sends bare media then full text when caption exceeds 1024', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('api.telegram.org')) {
          calls.push(url.split('/').pop()!);
          if (init?.body instanceof FormData) expect(init.body.get('caption')).toBeNull();
          return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length } }), { status: 200 });
        }
        // minimal 1x1 PNG
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
        return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
      }),
    );
    const res = await sendTelegramMessage({ botToken: '1:x', chatId: '5', text: 'a'.repeat(1500), imageUrl: 'https://x.test/a.png' });
    expect(calls).toEqual(['sendPhoto', 'sendMessage']);
    expect(res.messageId).toBe('1');
  });
});

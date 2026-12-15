import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  saveImageAltTexts,
  sendTestMessage,
  uploadDraftDocument,
  withAltTextsPreserved,
  type Env,
} from './index';

afterEach(() => vi.unstubAllGlobals());

const baseRow = {
  topicId: 't1', topic: 'T', date: '2026-12-15', status: 'Drafted',
  selectedImageId: 'a', selectedImageUrlsJson: '["a","b"]',
};

function fakePipeline(row: Record<string, unknown> | null) {
  const saved: Array<{ row: Record<string, unknown>; json: string }> = [];
  return {
    saved,
    getRowByTopicId: async () => row,
    getRowsByUserId: async () => (row ? [row] : []),
    saveImageAltTexts: async (_sid: string, r: Record<string, unknown>, json: string) => {
      saved.push({ row: r, json });
      return { ...r, imageAltTextsJson: json };
    },
  } as never;
}

describe('saveImageAltTexts action', () => {
  it('aligns alt texts to the row image urls and persists them', async () => {
    const p = fakePipeline(baseRow);
    const out = await saveImageAltTexts(p, {} as never, 'sid', { topicId: 't1', altTexts: ['  one ', 'two', 'extra'] });
    expect(out.imageAltTextsJson).toBe('["one","two"]');
  });
  it('clears with all-blank alt texts and rejects bad payloads', async () => {
    const p = fakePipeline(baseRow);
    expect((await saveImageAltTexts(p, {} as never, 'sid', { topicId: 't1', altTexts: ['', ''] })).imageAltTextsJson).toBe('');
    await expect(saveImageAltTexts(p, {} as never, 'sid', { topicId: 't1', altTexts: 'x' })).rejects.toThrow(/array/);
    await expect(saveImageAltTexts(p, {} as never, 'sid', { altTexts: [] })).rejects.toThrow(/topicId/);
    await expect(saveImageAltTexts(fakePipeline(null), {} as never, 'sid', { topicId: 'zz', altTexts: [] })).rejects.toThrow(/not found/);
  });
});

describe('withAltTextsPreserved', () => {
  it('keeps stored alt texts when the client row omits them', async () => {
    const p = fakePipeline({ ...baseRow, imageAltTextsJson: '["x","y"]' });
    const r = await withAltTextsPreserved(p, {} as never, 'sid', baseRow as never, {});
    expect(r.imageAltTextsJson).toBe('["x","y"]');
  });
  it('uses explicit payload alt texts and does not hit the store', async () => {
    const p = fakePipeline(null);
    const r = await withAltTextsPreserved(p, {} as never, 'sid', baseRow as never, { altTexts: ['A'], selectedImageUrlsJson: '["a","b"]' });
    expect(r.imageAltTextsJson).toBe('["A",""]');
  });
  it('keeps the client row value when present', async () => {
    const r = await withAltTextsPreserved(fakePipeline(null), {} as never, 'sid', { ...baseRow, imageAltTextsJson: '["k"]' } as never, {});
    expect(r.imageAltTextsJson).toBe('["k"]');
  });
});

describe('sendTestMessage', () => {
  const session = { email: 'admin@example.com', userId: 'admin@example.com', isAdmin: true };
  const env = { PIPELINE_DB: {} } as unknown as Env;

  it('rejects an unknown channel', async () => {
    await expect(sendTestMessage(env, session, {} as never, { channel: 'sms' })).rejects.toThrow(/channel/);
  });
  it('reports CHANNEL_NOT_CONNECTED when no telegram chat is configured', async () => {
    await expect(
      sendTestMessage(env, session, { telegramRecipients: [], whatsappRecipients: [] } as never, { channel: 'telegram' }),
    ).rejects.toMatchObject({ code: 'CHANNEL_NOT_CONNECTED' });
  });
  it('sends a labelled Telegram test message to the first recipient', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await sendTestMessage(
      env, session,
      { telegramBotToken: '123:abc', telegramRecipients: [{ label: 'Me', chatId: '42' }], whatsappRecipients: [] } as never,
      { channel: 'telegram' },
    );
    expect(out).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toContain('/sendMessage');
    expect(init.body).toContain('Test message from LinkedInPost');
  });
  it('reports CHANNEL_NOT_CONNECTED for whatsapp without credentials', async () => {
    await expect(
      sendTestMessage(env, session, { whatsappRecipients: [{ label: 'x', phoneNumber: '+15551234567' }], telegramRecipients: [] } as never, { channel: 'whatsapp' }),
    ).rejects.toMatchObject({ code: 'CHANNEL_NOT_CONNECTED' });
  });
});

describe('uploadDraftDocument', () => {
  it('rejects non-PDF payloads and missing fields', async () => {
    const env = {} as Env;
    await expect(uploadDraftDocument(env, { dataUrl: 'data:application/pdf;base64,AAAA' })).rejects.toThrow(/topicId/);
    await expect(uploadDraftDocument(env, { topicId: 't' })).rejects.toThrow(/Missing/);
    await expect(uploadDraftDocument(env, { topicId: 't', dataUrl: 'data:image/png;base64,AAAA' })).rejects.toThrow(/PDF/);
  });
});

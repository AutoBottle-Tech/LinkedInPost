import { describe, expect, it, vi } from 'vitest';
import { sendTestMessage, supportsTestMessage } from './testMessage';

const json = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('sendTestMessage', () => {
  it('posts the action and channel and reports success', async () => {
    const fetchImpl = vi.fn(() => json(200, { ok: true, data: { ok: true } })) as unknown as typeof fetch;
    const r = await sendTestMessage('tok', 'telegram', { endpointUrl: 'http://localhost:8787', fetchImpl });
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/Telegram/);
    const call = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(call[1].body))).toEqual({ action: 'sendTestMessage', idToken: 'tok', payload: { channel: 'telegram' } });
  });

  it('surfaces worker error text and code', async () => {
    const fetchImpl = vi.fn(() => json(400, { ok: false, error: 'Add a Telegram chat ID first.', code: 'CHANNEL_NOT_CONNECTED' })) as unknown as typeof fetch;
    const r = await sendTestMessage('tok', 'telegram', { endpointUrl: 'http://localhost:8787', fetchImpl });
    expect(r).toMatchObject({ ok: false, code: 'CHANNEL_NOT_CONNECTED', message: 'Add a Telegram chat ID first.' });
  });

  it('handles network failure and missing endpoint without throwing', async () => {
    const failing = vi.fn(() => Promise.reject(new Error('boom'))) as unknown as typeof fetch;
    expect((await sendTestMessage('t', 'gmail', { endpointUrl: 'http://localhost:8787', fetchImpl: failing })).ok).toBe(false);
    expect((await sendTestMessage('t', 'whatsapp', { endpointUrl: 'nonsense' })).ok).toBe(false);
  });

  it('knows which channels support test messages', () => {
    expect(supportsTestMessage('gmail')).toBe(true);
    expect(supportsTestMessage('linkedin')).toBe(false);
  });
});

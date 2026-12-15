import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendApi } from './backendApi';
import { armPublishKey, disarmPublishKey, takePublishOutcome } from './publishKeyBridge';
import type { SheetRow } from './sheets';

const row = { topicId: 't1', topic: 'T' } as SheetRow;
const ok = { success: true, channel: 'linkedin', recipientId: null, messageId: 'm', deliveryMode: 'sent', mediaMode: 'text' };

afterEach(() => { vi.unstubAllGlobals(); disarmPublishKey('t1', 'linkedin'); });

function stubFetch(response: { ok: boolean; body: unknown; status?: number }) {
  const fn = vi.fn(async () => ({ ok: response.ok, status: response.status ?? (response.ok ? 200 : 500), json: async () => (response.ok ? { ok: true, data: response.body } : { ok: false, error: 'boom' }) }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('publishContent idempotency bridge', () => {
  it('sends the armed key and records the outcome', async () => {
    const fetchFn = stubFetch({ ok: true, body: ok });
    armPublishKey('t1', 'linkedin', 'pub-abc');
    const result = await new BackendApi('http://localhost:8787').publishContent('tok', { row, channel: 'linkedin', message: 'hi' });
    expect(result.messageId).toBe('m');
    const call = fetchFn.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(call[1].body).payload.idempotencyKey).toBe('pub-abc');
    expect(takePublishOutcome('t1', 'linkedin')?.ok).toBe(true);
    expect(takePublishOutcome('t1', 'linkedin')).toBeUndefined();
  });

  it('an explicit request key wins and failures are recorded then rethrown', async () => {
    const fetchFn = stubFetch({ ok: false, status: 500, body: { error: 'boom' } });
    armPublishKey('t1', 'linkedin', 'armed');
    await expect(new BackendApi('http://localhost:8787').publishContent('tok', { row, channel: 'linkedin', message: 'hi', idempotencyKey: 'explicit' })).rejects.toBeTruthy();
    const call = fetchFn.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(call[1].body).payload.idempotencyKey).toBe('explicit');
    expect(takePublishOutcome('t1', 'linkedin')?.ok).toBe(false);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { failedChannels, PublishSkippedError, publishToChannels, summarizeResults } from './publishChannels';
import { PublishAttemptKeys } from './publishIdempotency';

describe('publishToChannels', () => {
  it('loops per channel with its own key and records per-channel results', async () => {
    const keys = new PublishAttemptKeys();
    const seen: Array<[string, string]> = [];
    const results = await publishToChannels({
      channels: ['linkedin', 'telegram', 'gmail'],
      keys,
      publishOne: async (channel, key) => {
        seen.push([channel, key]);
        if (channel === 'telegram') throw new Error('Chat not found');
        return { deliveryMode: 'sent' };
      },
    });
    expect(new Set(seen.map(([, k]) => k)).size).toBe(3);
    expect(results.map((r) => [r.channel, r.status])).toEqual([
      ['linkedin', 'success'], ['telegram', 'failed'], ['gmail', 'success'],
    ]);
    expect(results[1].error).toBe('Chat not found');
    expect(failedChannels(results)).toEqual(['telegram']);
    expect(summarizeResults(results)).toEqual({ ok: 2, failed: 1 });
  });

  it('retries only failed channels, reusing the failed key and keeping prior successes', async () => {
    const keys = new PublishAttemptKeys();
    const calls: Array<[string, string]> = [];
    let fail = true;
    const publishOne = vi.fn(async (channel: string, key: string) => {
      calls.push([channel, key]);
      if (channel === 'telegram' && fail) throw new Error('boom');
    });
    const first = await publishToChannels({ channels: ['linkedin', 'telegram'], keys, publishOne });
    fail = false;
    const second = await publishToChannels({ channels: failedChannels(first), keys, publishOne, previous: first });
    expect(calls.filter(([c]) => c === 'linkedin')).toHaveLength(1);
    const tg = calls.filter(([c]) => c === 'telegram');
    expect(tg).toHaveLength(2);
    expect(tg[0][1]).toBe(tg[1][1]);
    expect(second.every((r) => r.status === 'success')).toBe(true);
  });

  it('marks a channel failed without calling when the precheck blocks it', async () => {
    const publishOne = vi.fn();
    const results = await publishToChannels({
      channels: ['instagram'], keys: new PublishAttemptKeys(), publishOne,
      precheck: () => 'Instagram posts need at least one image.',
    });
    expect(publishOne).not.toHaveBeenCalled();
    expect(results[0]).toMatchObject({ status: 'failed', error: 'Instagram posts need at least one image.' });
  });

  it('records skipped channels (no call happened) and does not retry them as failed', async () => {
    const results = await publishToChannels({
      channels: ['linkedin'], keys: new PublishAttemptKeys(),
      publishOne: async () => { throw new PublishSkippedError('Not connected'); },
    });
    expect(results[0].status).toBe('skipped');
    expect(failedChannels(results)).toEqual([]);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { callGenerationWorker } from './generationWorkerClient';

const env = { GENERATION_WORKER_URL: 'https://gen.example', GENERATION_WORKER_SECRET: 's' } as never;
const plan = {
  channel: 'instagram',
  caption: 'c',
  source: 'fallback',
  slides: [{ index: 0, role: 'cover', headline: 'h', body: 'b', altText: '' }],
};
const base = { runId: 'r', variants: [], imageCandidates: [], perVariantImageCandidates: [], trace: {} };

afterEach(() => vi.unstubAllGlobals());

describe('callGenerationWorker carousel', () => {
  it('forwards format and returns valid carouselPlans, dropping invalid ones', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ...base, carouselPlans: [{ variantIndex: 0, plan }, { variantIndex: 1, plan: {} }] }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const res = await callGenerationWorker(env, { spreadsheetId: '', topic: 't', channel: 'instagram', format: 'carousel' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://gen.example/v1/generate');
    expect(JSON.parse(String(init.body)).format).toBe('carousel');
    expect(res.carouselPlans).toHaveLength(1);
    expect(res.carouselPlans![0]!.variantIndex).toBe(0);
  });
  it('omits carouselPlans when absent or all invalid', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...base, carouselPlans: [{ bad: 1 }] }), { status: 200 })));
    const res = await callGenerationWorker(env, { spreadsheetId: '', topic: 't' });
    expect(res.carouselPlans).toBeUndefined();
  });
});

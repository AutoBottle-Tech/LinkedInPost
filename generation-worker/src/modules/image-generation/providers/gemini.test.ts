import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateWithGemini } from './gemini';

afterEach(() => vi.unstubAllGlobals());

const okBody = { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }] };

describe('generateWithGemini', () => {
  it('sends the key in x-goog-api-key and never in the url, honouring the base-url override', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(okBody), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await generateWithGemini('KEY-123', { prompt: 'p', baseUrl: 'http://127.0.0.1:9100/gemini/v1beta/', model: 'gemini-x' });
    expect(out).toBe('data:image/png;base64,AAAA');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:9100/gemini/v1beta/models/gemini-x:generateContent');
    expect(url).not.toContain('KEY-123');
    expect(url).not.toMatch(/key=/i);
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY-123');
  });

  it('defaults to the production host and surfaces failures without the key', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 403, statusText: 'Forbidden' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(generateWithGemini('KEY-123', { prompt: 'p' })).rejects.toThrow(/403/);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.0-flash-preview-image-generation:generateContent$/);
  });
});

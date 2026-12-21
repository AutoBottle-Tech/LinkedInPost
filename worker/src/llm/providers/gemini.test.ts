import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateGeminiJson, listGeminiModels } from './gemini';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('gemini provider: API key placement', () => {
  it('sends the key in x-goog-api-key and never in the URL (generate)', async () => {
    const f = vi.fn(async () => Response.json({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }));
    vi.stubGlobal('fetch', f);
    await generateGeminiJson({ GEMINI_API_KEY: 'KEY-123', GEMINI_API_BASE_URL: 'http://fake.test/v1beta/' }, 'gemini-2.0-flash', 'hi');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fake.test/v1beta/models/gemini-2.0-flash:generateContent');
    expect(url).not.toContain('KEY-123');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY-123');
  });

  it('sends the key in x-goog-api-key and never in the URL (model discovery)', async () => {
    const f = vi.fn(async () => Response.json({ models: [] }));
    vi.stubGlobal('fetch', f);
    await listGeminiModels({ GEMINI_API_KEY: 'KEY-456' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY-456');
  });
});

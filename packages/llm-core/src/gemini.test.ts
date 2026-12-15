import { describe, expect, it } from 'vitest';
import { GEMINI_API_DEFAULT_BASE, geminiHeaders, geminiModelUrl, resolveGeminiBaseUrl } from './gemini';

describe('gemini helpers', () => {
  it('defaults to the production base and honours a trimmed override for fakes', () => {
    expect(resolveGeminiBaseUrl()).toBe(GEMINI_API_DEFAULT_BASE);
    expect(resolveGeminiBaseUrl('  ')).toBe(GEMINI_API_DEFAULT_BASE);
    expect(resolveGeminiBaseUrl(' http://127.0.0.1:9100/gemini/v1beta// ')).toBe('http://127.0.0.1:9100/gemini/v1beta');
  });

  it('builds model urls without the api key and encodes the model id', () => {
    const url = geminiModelUrl('http://127.0.0.1:9100/gemini/v1beta/', 'gemini-2.5-flash');
    expect(url).toBe('http://127.0.0.1:9100/gemini/v1beta/models/gemini-2.5-flash:generateContent');
    expect(geminiModelUrl(undefined, 'a/b?c', 'streamGenerateContent')).toBe(`${GEMINI_API_DEFAULT_BASE}/models/a%2Fb%3Fc:streamGenerateContent`);
    expect(url).not.toMatch(/key=/i);
  });

  it('puts the key in x-goog-api-key', () => {
    expect(geminiHeaders('k1')).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'k1' });
    expect(geminiHeaders('k1', { 'X-Extra': '1' })['X-Extra']).toBe('1');
  });
});

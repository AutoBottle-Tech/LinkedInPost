import { describe, expect, it, vi } from 'vitest';

const gem = vi.fn();
vi.mock('./providers/gemini', () => ({ generateGeminiJson: (...a: unknown[]) => gem(...a), generateGeminiMultimodalJson: vi.fn() }));
vi.mock('./providers/grok', () => ({ generateGrokJson: vi.fn() }));
vi.mock('./providers/openrouter', () => ({ generateOpenrouterJson: vi.fn() }));

import { generateTextJsonWithFallback } from './gateway';

const ref = { provider: 'gemini', model: 'm' } as const;

describe('generateTextJsonWithFallback retry', () => {
  it('retries the primary once on a 429 before succeeding', async () => {
    gem.mockReset();
    gem.mockRejectedValueOnce(new Error('Gemini generation failed with status 429.')).mockResolvedValueOnce('{"ok":true}');
    const out = await generateTextJsonWithFallback({} as never, ref, undefined, 'p');
    expect(out.text).toBe('{"ok":true}');
    expect(gem).toHaveBeenCalledTimes(2);
  });
  it('does not retry auth errors', async () => {
    gem.mockReset();
    gem.mockRejectedValue(new Error('Gemini generation failed with status 401.'));
    await expect(generateTextJsonWithFallback({} as never, ref, undefined, 'p')).rejects.toThrow(/401/);
    expect(gem).toHaveBeenCalledTimes(1);
  });
});

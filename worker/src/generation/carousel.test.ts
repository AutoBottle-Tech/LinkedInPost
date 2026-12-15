import { describe, expect, it } from 'vitest';
import { parseCarouselPlansJson, parseGenerationFormat, sanitizeCarouselPlans, serializeCarouselPlans } from './carousel';

const plan = {
  channel: 'instagram',
  caption: 'cap',
  source: 'llm' as const,
  slides: [
    { index: 0, role: 'cover' as const, headline: 'H', body: 'B', altText: 'A' },
    { index: 1, role: 'cta' as const, headline: 'H2', body: 'B2', altText: 'A2' },
  ],
};

describe('carousel schemas', () => {
  it('round-trips through JSON', () => {
    const json = serializeCarouselPlans([{ variantIndex: 1, plan }]);
    expect(parseCarouselPlansJson(json)).toEqual([{ variantIndex: 1, plan }]);
  });
  it('drops malformed entries and tolerates garbage', () => {
    expect(sanitizeCarouselPlans([{ variantIndex: 0, plan }, { variantIndex: 'x' }, null])).toHaveLength(1);
    expect(parseCarouselPlansJson('{not json')).toEqual([]);
    expect(parseCarouselPlansJson('')).toEqual([]);
    expect(serializeCarouselPlans(undefined)).toBe('');
  });
  it('keeps optional style (aspect/theme) and rejects bad aspect', () => {
    const style = { aspect: '4:5' as const, theme: 'ocean' };
    expect(parseCarouselPlansJson(serializeCarouselPlans([{ variantIndex: 0, plan, style }]))).toEqual([{ variantIndex: 0, plan, style }]);
    expect(sanitizeCarouselPlans([{ variantIndex: 0, plan, style: { aspect: '16:9', theme: 'x' } }])).toHaveLength(0);
    expect(sanitizeCarouselPlans([{ variantIndex: 0, plan, style: { aspect: '1:1', theme: 'x'.repeat(33) } }])).toHaveLength(0);
  });
  it('parses format', () => {
    expect(parseGenerationFormat('carousel')).toBe('carousel');
    expect(parseGenerationFormat('single')).toBe('single');
    expect(parseGenerationFormat('bogus')).toBeUndefined();
  });
});

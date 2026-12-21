import { describe, expect, it } from 'vitest';
import { parseRowAltTexts, resolvePublishImages, serializeAltTexts } from './publishImages';

const row = { selectedImageId: '', selectedImageUrlsJson: '' };

describe('resolvePublishImages', () => {
  it('keeps altTexts aligned after dropping duplicate/blank urls', () => {
    const r = resolvePublishImages({ imageUrls: ['a', '', 'a', 'b'], altTexts: ['A', 'x', 'y', 'B'] }, row);
    expect(r).toEqual({ urls: ['a', 'b'], altTexts: ['A', 'B'] });
  });
  it('pads missing alt texts with empty strings', () => {
    const r = resolvePublishImages({ imageUrls: ['a', 'b', 'c'], altTexts: ['A'] }, row);
    expect(r.altTexts).toEqual(['A', '', '']);
  });
  it('falls back to row urls without alt texts', () => {
    const r = resolvePublishImages({}, { selectedImageId: 'z', selectedImageUrlsJson: '["z","y"]' });
    expect(r).toEqual({ urls: ['z', 'y'], altTexts: ['', ''] });
  });
  it('trims and truncates alt text', () => {
    const r = resolvePublishImages({ imageUrls: ['a'], altTexts: ['  hi   there ' ] }, row);
    expect(r.altTexts[0]).toBe('hi there');
    const long = resolvePublishImages({ imageUrls: ['a'], altTexts: ['x'.repeat(500)] }, row);
    expect(long.altTexts[0]!.length).toBe(400);
  });

  it('uses alt texts saved on the row when the payload has none (scheduled publish)', () => {
    const saved = { selectedImageId: 'z', selectedImageUrlsJson: '["z","y"]', imageAltTextsJson: '["Zed","Why"]' };
    expect(resolvePublishImages({}, saved)).toEqual({ urls: ['z', 'y'], altTexts: ['Zed', 'Why'] });
  });
  it('maps row alt texts by URL when the payload reorders or omits urls and alt texts', () => {
    const saved = { selectedImageId: 'z', selectedImageUrlsJson: '["z","y"]', imageAltTextsJson: '["Zed","Why"]' };
    expect(resolvePublishImages({ imageUrls: ['y'] }, saved).altTexts).toEqual(['Why']);
    expect(resolvePublishImages({ imageUrl: 'z' }, saved).altTexts).toEqual(['Zed']);
  });
  it('payload alt texts win over saved row alt texts', () => {
    const saved = { selectedImageId: 'z', selectedImageUrlsJson: '["z"]', imageAltTextsJson: '["old"]' };
    expect(resolvePublishImages({ imageUrls: ['z'], altTexts: ['new'] }, saved).altTexts).toEqual(['new']);
  });
});

describe('alt text (de)serialization', () => {
  it('parseRowAltTexts tolerates bad input', () => {
    expect(parseRowAltTexts('')).toEqual([]);
    expect(parseRowAltTexts('nope')).toEqual([]);
    expect(parseRowAltTexts('{"a":1}')).toEqual([]);
    expect(parseRowAltTexts('[" a ",3]')).toEqual(['a', '3']);
  });
  it('serializeAltTexts aligns to url count and clears when all blank', () => {
    expect(serializeAltTexts(['A'], 3)).toBe('["A","",""]');
    expect(serializeAltTexts(['A', 'B', 'C'], 2)).toBe('["A","B"]');
    expect(serializeAltTexts(['', '  '], 2)).toBe('');
    expect(serializeAltTexts('x', 2)).toBe('');
  });
});

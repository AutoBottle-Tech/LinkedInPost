import { describe, expect, it } from 'vitest';
import { resolvePublishImages } from './publishImages';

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
});

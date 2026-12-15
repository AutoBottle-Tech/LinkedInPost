import { describe, expect, it } from 'vitest';
import { getMaxImagesForChannel, moveSelectedUrl } from './selectedImageUrls';

describe('moveSelectedUrl', () => {
  it('moves right and left', () => {
    expect(moveSelectedUrl(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveSelectedUrl(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });
  it('ignores out-of-range and does not mutate', () => {
    const src = ['a', 'b'];
    expect(moveSelectedUrl(src, 1, 2)).toEqual(['a', 'b']);
    expect(moveSelectedUrl(src, -1, 0)).toEqual(['a', 'b']);
    expect(moveSelectedUrl(src, 0, 1)).not.toBe(src);
    expect(src).toEqual(['a', 'b']);
  });
});

describe('getMaxImagesForChannel', () => {
  it('is channel aware', () => {
    expect(getMaxImagesForChannel('instagram')).toBe(10);
    expect(getMaxImagesForChannel('linkedin')).toBe(20);
    expect(getMaxImagesForChannel(undefined)).toBe(20);
  });
});

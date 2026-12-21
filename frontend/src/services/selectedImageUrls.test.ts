import { describe, expect, it } from 'vitest';
import { altByUrlFromRow, parseAltTextsJson, alignAltTexts, getMaxImagesForChannel, moveSelectedUrl, pruneAltByUrl } from './selectedImageUrls';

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

describe('alignAltTexts / pruneAltByUrl', () => {
  it('aligns alt texts by url index and returns undefined when none set', () => {
    expect(alignAltTexts(['a', 'b', 'c'], { a: 'Alpha', c: '  Gamma  ' })).toEqual(['Alpha', '', 'Gamma']);
    expect(alignAltTexts(['a'], {})).toBeUndefined();
    expect(alignAltTexts(['a'], undefined)).toBeUndefined();
  });
  it('prunes entries for urls no longer selected', () => {
    expect(pruneAltByUrl({ a: '1', b: '2' }, ['b'])).toEqual({ b: '2' });
  });
});

describe('row alt texts', () => {
  it('parses tolerant JSON', () => {
    expect(parseAltTextsJson('["a",1,"b"]')).toEqual(['a', '', 'b']);
    expect(parseAltTextsJson('nope')).toEqual([]);
    expect(parseAltTextsJson(undefined)).toEqual([]);
  });
  it('maps stored alt texts onto the row image urls by index', () => {
    const row = { selectedImageId: 'u1', selectedImageUrlsJson: '["u1","u2","u3"]', imageAltTextsJson: '["One","","Three"]' };
    expect(altByUrlFromRow(row)).toEqual({ u1: 'One', u3: 'Three' });
  });
});

import { describe, expect, it } from 'vitest';
import { buildGeneratedImages, buildSheetVariants, getInitialEditorText, mergeUniqueImageOptions } from './utils';
import type { SheetRow } from '../../../services/sheets';

function row(over: Partial<SheetRow> = {}): SheetRow {
  return {
    rowIndex: 2,
    sourceSheet: 'Draft',
    topicId: 't',
    topic: 'T',
    date: '2026-06-15',
    status: 'Draft',
    variant1: '',
    variant2: '',
    variant3: '',
    variant4: '',
    imageLink1: '',
    imageLink2: '',
    imageLink3: '',
    imageLink4: '',
    selectedText: '',
    selectedImageId: '',
    postTime: '',
    ...over,
  } as SheetRow;
}

describe('getInitialEditorText', () => {
  it('prefers selectedText, then the first non-blank variant', () => {
    expect(getInitialEditorText(row({ selectedText: 'sel', variant1: 'v1' }))).toBe('sel');
    expect(getInitialEditorText(row({ selectedText: '  ', variant1: ' ', variant2: 'v2' }))).toBe('v2');
    expect(getInitialEditorText(row())).toBe('');
  });
});

describe('buildSheetVariants', () => {
  it('skips blank variants and keeps original indexes + column images', () => {
    const out = buildSheetVariants(row({ variant1: 'a', variant3: 'c', imageLink1: ' i1 ', imageLink3: 'i3' }));
    expect(out).toEqual([
      { text: 'a', imageUrl: 'i1', originalIndex: 0 },
      { text: 'c', imageUrl: 'i3', originalIndex: 2 },
    ]);
  });

  it('uses saved selection media for the variant matching selectedText', () => {
    const out = buildSheetVariants(
      row({
        variant1: 'a',
        variant2: 'b',
        imageLink1: 'old',
        selectedText: 'b',
        selectedImageUrlsJson: JSON.stringify(['x', 'y']),
      }),
    );
    expect(out[0]).toEqual({ text: 'a', imageUrl: 'old', originalIndex: 0 });
    expect(out[1]).toEqual({ text: 'b', imageUrl: 'x', originalIndex: 1, imageUrls: ['x', 'y'] });
  });

  it('single saved image does not set imageUrls', () => {
    const out = buildSheetVariants(row({ variant1: 'a', selectedText: 'a', selectedImageId: 'only' }));
    expect(out[0]).toEqual({ text: 'a', imageUrl: 'only', originalIndex: 0 });
  });
});

describe('image options', () => {
  it('buildGeneratedImages keeps only non-empty links with stable ids', () => {
    const out = buildGeneratedImages(row({ imageLink2: 'u2', imageLink4: 'u4' }));
    expect(out.map((o) => [o.id, o.label, o.originalIndex])).toEqual([
      ['generated-1', 'Generated 2', 1],
      ['generated-3', 'Generated 4', 3],
    ]);
  });

  it('mergeUniqueImageOptions dedupes by trimmed url and drops blanks', () => {
    const mk = (imageUrl: string, id: string) => ({ id, imageUrl, originalIndex: 0, label: id, kind: 'generated' as const });
    const out = mergeUniqueImageOptions([mk('a', '1'), mk(' a ', '2'), mk('', '3'), mk('b', '4')]);
    expect(out.map((o) => o.id)).toEqual(['1', '4']);
  });
});

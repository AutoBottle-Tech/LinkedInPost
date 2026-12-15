import { describe, expect, it } from 'vitest';
import { ApiError, normalizeVariantsPreview } from './backendApi';

describe('normalizeVariantsPreview', () => {
  it('drops malformed variants and keeps the valid ones with safe ids/labels', () => {
    const out = normalizeVariantsPreview({
      scope: 'whole-post',
      model: 'm',
      variants: [null, { id: 3 }, 'text', { replacementText: { a: 1 } }, { replacementText: 'A', fullText: 'A full' }, { id: 'x', label: 'Bold', replacementText: 'B', fullText: 'B full' }],
    });
    expect(out.variants).toEqual([
      { id: 'variant-1', label: 'Option 1', replacementText: 'A', fullText: 'A full' },
      { id: 'x', label: 'Bold', replacementText: 'B', fullText: 'B full' },
    ]);
    expect(out.selection).toBeNull();
  });

  it('reports an unusable AI response when nothing valid is left', () => {
    for (const raw of [undefined, null, {}, { variants: [null, { id: 3 }] }, { variants: 'nope' }]) {
      expect(() => normalizeVariantsPreview(raw)).toThrow(ApiError);
    }
  });
});

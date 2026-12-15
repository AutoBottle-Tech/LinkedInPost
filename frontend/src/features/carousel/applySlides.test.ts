import { describe, expect, it, vi } from 'vitest';
import { applySlidesToPost, needsAutoAttach } from './applySlides';
import { carouselSignature } from './carouselContext';
import type { Slide } from './slideModel';

const slide = (n: number): Slide => ({ id: `s${n}`, role: 'content', headline: `H${n}`, body: `B${n}`, altText: n === 1 ? 'custom alt' : '' });
const slides = [slide(1), slide(2)];

describe('needsAutoAttach', () => {
  const base = { format: 'carousel' as const, channel: 'instagram', slides, aspect: '1:1', themeId: 'violet', appliedSig: '' };
  it('is true for unapplied or stale carousel slides', () => {
    expect(needsAutoAttach(base)).toBe(true);
    expect(needsAutoAttach({ ...base, appliedSig: carouselSignature(slides, '4:5', 'violet') })).toBe(true);
  });
  it('is false when already applied, single format, no slides or unsupported channel', () => {
    expect(needsAutoAttach({ ...base, appliedSig: carouselSignature(slides, '1:1', 'violet') })).toBe(false);
    expect(needsAutoAttach({ ...base, format: 'single' })).toBe(false);
    expect(needsAutoAttach({ ...base, slides: [] })).toBe(false);
    expect(needsAutoAttach({ ...base, channel: 'telegram' })).toBe(false);
  });
});

describe('applySlidesToPost', () => {
  it('renders, uploads in order, selects urls and saves alt texts', async () => {
    const setSel = vi.fn();
    const saveAlt = vi.fn(async () => {});
    const progress: number[] = [];
    let n = 0;
    const res = await applySlidesToPost({
      slides, previousUrls: ['old.jpg'],
      deps: {
        render: async () => new Blob(['x']),
        upload: async () => `https://cdn/s${++n}.jpg`,
        setSelectedImageUrls: setSel, saveAltTexts: saveAlt,
        onProgress: (d) => progress.push(d),
      },
    });
    expect(res.urls).toEqual(['https://cdn/s1.jpg', 'https://cdn/s2.jpg']);
    expect(res.altByUrl['https://cdn/s1.jpg']).toBe('custom alt');
    expect(res.altByUrl['https://cdn/s2.jpg']).toBeTruthy();
    expect(setSel).toHaveBeenLastCalledWith(res.urls);
    expect(saveAlt).toHaveBeenCalledWith([res.altByUrl['https://cdn/s1.jpg'], res.altByUrl['https://cdn/s2.jpg']]);
    expect(progress).toEqual([1, 2]);
  });

  it('rolls back to the previous images when an upload fails', async () => {
    const setSel = vi.fn();
    let n = 0;
    await expect(applySlidesToPost({
      slides, previousUrls: ['old.jpg'],
      deps: {
        render: async () => new Blob(['x']),
        upload: async () => { if (++n === 2) throw new Error('GCS down'); return 'u1'; },
        setSelectedImageUrls: setSel,
      },
    })).rejects.toThrow('GCS down');
    expect(setSel).toHaveBeenLastCalledWith(['old.jpg']);
  });

  it('keeps going when saving alt text fails (warning only)', async () => {
    const res = await applySlidesToPost({
      slides, previousUrls: [],
      deps: {
        render: async () => new Blob(['x']), upload: async () => 'u', setSelectedImageUrls: () => {},
        saveAltTexts: async () => { throw new Error('nope'); },
      },
    });
    expect(res.altSaveFailed).toBe(true);
  });
});

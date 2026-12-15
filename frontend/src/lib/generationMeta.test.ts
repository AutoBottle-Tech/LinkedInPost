import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GenWorkerGenerateResponse } from '../services/backendApi';
import { buildGenerationMeta, normalizeReview, readGenerationMeta, variantMetaForSlot } from './generationMeta';

function stubStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('normalizeReview', () => {
  it('drops unknown statuses and non-objects', () => {
    expect(normalizeReview(undefined)).toBeUndefined();
    expect(normalizeReview('pass')).toBeUndefined();
    expect(normalizeReview({ status: 'maybe', issues: [] })).toBeUndefined();
  });

  it('tolerates a missing or partly-empty issues list', () => {
    expect(normalizeReview({ status: 'flag' })).toEqual({ status: 'flag', issues: [] });
    expect(normalizeReview({ status: 'block', issues: [null, {}, { message: 'Too salesy' }] })).toEqual({
      status: 'block',
      issues: [{ message: 'Too salesy' }],
    });
  });
});

describe('buildGenerationMeta with partial API shapes', () => {
  it('survives null variants, missing review, and image candidates without a url', () => {
    const response = {
      variants: [null, { index: 1, text: ' Second ' }, { index: 2, text: 'Third', review: { status: 'pass' } }],
      imageCandidates: [{ id: 'a', visualBrief: 'no url yet', score: 1 }, { id: 'b', url: 'https://img/b.png', visualBrief: 'ok', score: 2 }],
      perVariantImageCandidates: [null, { variantIndex: 2, candidates: [{ id: 'c', url: 'https://img/c.png', visualBrief: '', score: 3 }] }],
      warnings: ['No image provider configured', 7, '  '],
    } as unknown as GenWorkerGenerateResponse;

    const meta = buildGenerationMeta('t1', response, 'Story');
    expect(meta.warnings).toEqual(['No image provider configured']);
    expect(meta.variants).toHaveLength(3);
    expect(meta.variants[0]).toMatchObject({ slot: 0, text: '', review: undefined });
    expect(meta.variants[1].text).toBe('Second');
    expect(meta.variants[2].review).toEqual({ status: 'pass', issues: [] });
    expect(meta.variants[2].images.map((i) => i.id)).toEqual(['c', 'b']);
    expect(meta.variants.every((v) => v.images.every((i) => i.url))).toBe(true);
  });
});

describe('readGenerationMeta with stored legacy/partial JSON', () => {
  it('fills in missing images/warnings so the cards never read undefined.length', () => {
    stubStorage({
      'lip.generationMeta.v1.t2': JSON.stringify({
        topicId: 't2',
        variants: [{ slot: 0, text: 'Hello' }, null, { slot: 1, text: 'World', images: [{ id: 'x' }, { id: 'y', url: 'https://img/y.png' }], review: { status: 'weird' } }],
      }),
    });
    const meta = readGenerationMeta('t2');
    expect(meta?.warnings).toEqual([]);
    expect(meta?.variants).toHaveLength(2);
    expect(meta?.variants[0].images).toEqual([]);
    expect(meta?.variants[1].images.map((i) => i.id)).toEqual(['y']);
    expect(meta?.variants[1].review).toBeUndefined();
    expect(variantMetaForSlot(meta, 0, ' Hello ')?.text).toBe('Hello');
  });

  it('returns null for corrupt JSON', () => {
    stubStorage({ 'lip.generationMeta.v1.t3': '{nope' });
    expect(readGenerationMeta('t3')).toBeNull();
  });
});

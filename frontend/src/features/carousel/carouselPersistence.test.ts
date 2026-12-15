import { describe, expect, it } from 'vitest';
import { parsePlansJson, pickWorkingEntry, plansSignature, plansWithSlides, slidesFromEntry, styleFromEntry } from './carouselPersistence';
import type { Slide } from './slideModel';

const entry = (variantIndex: number, headline: string) => ({
  variantIndex,
  plan: {
    channel: 'instagram',
    slides: [{ index: 0, role: 'cover', headline, body: '', altText: 'alt' }],
    caption: 'cap',
    source: 'llm' as const,
  },
});

describe('carouselPersistence', () => {
  it('parses stored JSON tolerantly', () => {
    expect(parsePlansJson('')).toEqual([]);
    expect(parsePlansJson('not json')).toEqual([]);
    expect(parsePlansJson('{"a":1}')).toEqual([]);
    expect(parsePlansJson(JSON.stringify([entry(1, 'x'), { nope: true }]))).toHaveLength(1);
  });

  it('prefers variant 0 as the working entry, else the first', () => {
    expect(pickWorkingEntry([entry(2, 'b'), entry(0, 'a')])?.variantIndex).toBe(0);
    expect(pickWorkingEntry([entry(2, 'b'), entry(3, 'c')])?.variantIndex).toBe(2);
    expect(pickWorkingEntry([])).toBeNull();
  });

  it('hydrates slides including blank ones and unknown roles', () => {
    const e = entry(0, 'Hello');
    e.plan.slides.push({ index: 1, role: 'weird', headline: '', body: '', altText: '' });
    const slides = slidesFromEntry(e);
    expect(slides.map((s) => [s.role, s.headline, s.altText])).toEqual([['cover', 'Hello', 'alt'], ['content', '', '']]);
    expect(new Set(slides.map((s) => s.id)).size).toBe(2);
  });

  it('writes edited slides into the working entry and keeps other variants', () => {
    const existing = [entry(0, 'old'), entry(1, 'other')];
    const slides: Slide[] = [{ id: 'a', role: 'cover', headline: 'new', body: 'b', altText: 'A' }];
    const next = plansWithSlides(existing, slides, 'instagram');
    expect(next.map((e) => e.variantIndex)).toEqual([0, 1]);
    expect(next[0]!.plan.slides[0]).toMatchObject({ index: 0, headline: 'new', altText: 'A' });
    expect(next[0]!.plan.caption).toBe('cap');
    expect(next[1]).toEqual(existing[1]);
  });

  it('creates variant 0 when nothing is stored and round-trips', () => {
    const slides: Slide[] = [{ id: 'a', role: 'cta', headline: 'h', body: '', altText: '' }];
    const plans = plansWithSlides([], slides, 'linkedin');
    expect(plans[0]!.plan).toMatchObject({ channel: 'linkedin', source: 'fallback' });
    const back = slidesFromEntry(pickWorkingEntry(parsePlansJson(plansSignature(plans))));
    expect(back[0]).toMatchObject({ role: 'cta', headline: 'h' });
    expect(plansSignature([])).toBe('');
  });

  it('round-trips the carousel style (aspect + theme)', () => {
    const slides: Slide[] = [{ id: 'a', role: 'cover', headline: 'H', body: '', altText: '' }];
    const plans = plansWithSlides([], slides, 'instagram', 0, { aspect: '4:5', theme: 'ocean' });
    expect(styleFromEntry(pickWorkingEntry(plans))).toEqual({ aspect: '4:5', themeId: 'ocean' });
    // a later save without style keeps the stored one
    expect(styleFromEntry(pickWorkingEntry(plansWithSlides(plans, slides, 'instagram')))).toEqual({ aspect: '4:5', themeId: 'ocean' });
    expect(styleFromEntry({ variantIndex: 0, style: { aspect: '9:16' as never, theme: 'x' }, plan: plans[0].plan })).toBeUndefined();
  });
});

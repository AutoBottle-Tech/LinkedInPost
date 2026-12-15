import { describe, expect, it } from 'vitest';
import {
  addSlideAfter, blankSlide, moveSlide, planFromText, removeSlideAt, slidesFromPlan, validateCarousel, wrapLines, isRtlText, clampLines, checklistBlocks,
} from './slideModel';

describe('slide operations', () => {
  const three = [blankSlide(), blankSlide(), blankSlide()];
  it('moves slides and ignores out-of-range', () => {
    const moved = moveSlide(three, 0, 2);
    expect(moved[2].id).toBe(three[0].id);
    expect(moveSlide(three, 0, 5)).toBe(three);
  });
  it('enforces the channel max when adding', () => {
    expect(addSlideAfter(three, 0, 3)).toBe(three);
    expect(addSlideAfter(three, 0, 10)).toHaveLength(4);
  });
  it('removes a slide', () => expect(removeSlideAt(three, 1)).toHaveLength(2));
});

describe('planFromText', () => {
  const text = 'Small teams ship faster. They skip meetings. Ownership beats process. Feedback loops stay short. Ship small and learn fast. #teams';
  it('builds cover first, CTA last, within limits', () => {
    for (const ch of ['instagram', 'linkedin']) {
      const s = planFromText(text, ch);
      expect(s[0].role).toBe('cover');
      expect(s[s.length - 1].role).toBe('cta');
      expect(s.length).toBeGreaterThanOrEqual(ch === 'instagram' ? 3 : 4);
      expect(s.length).toBeLessThanOrEqual(ch === 'instagram' ? 10 : 12);
      expect(s.every((x) => x.altText)).toBe(true);
    }
  });
  it('handles empty text with the topic', () => expect(planFromText('', 'instagram', 'My topic')[0].headline).toBe('My topic'));
});

describe('slidesFromPlan', () => {
  it('clamps to the channel max and drops empty slides', () => {
    const raw = { slides: Array.from({ length: 14 }, (_, i) => ({ headline: `h${i}`, body: '', altText: '' })).concat([{ headline: '', body: '', altText: '' }]) };
    expect(slidesFromPlan(raw, 'instagram')).toHaveLength(10);
    expect(slidesFromPlan(raw, 'linkedin')).toHaveLength(12);
    expect(slidesFromPlan(null, 'instagram')).toEqual([]);
  });
});

describe('validateCarousel', () => {
  const mk = (n: number, alt = 'a') => Array.from({ length: n }, (_, i) => ({ ...blankSlide(), headline: `H${i}`, altText: alt }));
  it('passes a valid deck', () => expect(checklistBlocks(validateCarousel(mk(5), 'caption', 'instagram'))).toBe(false));
  it('fails on too few slides, long/empty caption; warns on alt', () => {
    expect(validateCarousel(mk(2), 'c', 'instagram').find((i) => i.id === 'count')?.status).toBe('fail');
    expect(validateCarousel(mk(5), '', 'instagram').find((i) => i.id === 'caption')?.status).toBe('fail');
    expect(validateCarousel(mk(5), 'x'.repeat(2201), 'instagram').find((i) => i.id === 'caption')?.status).toBe('fail');
    const noAlt = validateCarousel(mk(5, ''), 'c', 'instagram');
    expect(noAlt.find((i) => i.id === 'alt')?.status).toBe('warn');
    expect(checklistBlocks(noAlt)).toBe(false);
  });
});

describe('wrapLines', () => {
  it('wraps by measured width', () => expect(wrapLines('aa bb cc dd', 5, (s) => s.length)).toEqual(['aa bb', 'cc dd']));
});

describe('wrapLines edge cases', () => {
  it('breaks a single overlong token', () => {
    const lines = wrapLines('x'.repeat(23), 5, (s) => s.length);
    expect(lines.every((l) => l.length <= 5)).toBe(true);
    expect(lines.join('')).toBe('x'.repeat(23));
  });
  it('does not split emoji surrogate pairs', () => {
    const lines = wrapLines('😀'.repeat(6), 2, (s) => Array.from(s).length);
    expect(lines).toEqual(['😀😀', '😀😀', '😀😀']);
  });
});

describe('rtl + clamp', () => {
  it('detects RTL by first letter', () => {
    expect(isRtlText('مرحبا بالعالم')).toBe(true);
    expect(isRtlText('שלום')).toBe(true);
    expect(isRtlText('123 hello')).toBe(false);
    expect(isRtlText('')).toBe(false);
  });
  it('marks truncation with an ellipsis', () => {
    expect(clampLines(['a', 'b', 'c.'], 2)).toEqual(['a', 'b\u2026']);
    expect(clampLines(['a'], 2)).toEqual(['a']);
  });
});

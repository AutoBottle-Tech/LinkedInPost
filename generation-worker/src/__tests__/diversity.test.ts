import { describe, it, expect } from 'vitest';
import { pickDiverse, selectTopVariants } from '../modules/_shared/selector';
import { joinList, toStringList } from '../modules/_shared/safeText';
import { buildGroupPrompt, GROUPS } from '../modules/_shared/creator';
import { normalizeCarousel, fallbackCarousel, ACCENT_TOKENS } from '../players/carousel';
import type { Env, RequirementReport } from '../types';
import type { EnrichedTextVariant } from '../modules/_shared/types';

const v = (i: number, emphasisGroup: string, hookType: string): EnrichedTextVariant => ({
  index: i, label: `V${i}`, text: `A decent hook line here ${i}\n\nBody ${i}`,
  emphasisGroup, hookType, signalWeights: {}, persuasionFramework: 'AIDA', emotionalArc: 'x',
});

describe('pickDiverse', () => {
  it('prefers distinct emphasis groups and hook types over raw rank', () => {
    const ranked = [v(0, 'emotion', 'question'), v(1, 'emotion', 'question'), v(2, 'emotion', 'stat'), v(3, 'logic', 'story'), v(4, 'trend', 'bold')];
    expect(pickDiverse(ranked, 3).map((x) => x.index)).toEqual([0, 3, 4]);
  });
  it('relaxes when not enough diversity, keeps rank order', () => {
    const ranked = [v(0, 'a', 'h'), v(1, 'a', 'h'), v(2, 'a', 'h')];
    expect(pickDiverse(ranked, 2).map((x) => x.index)).toEqual([0, 1]);
  });
  it('handles empty/short input', () => {
    expect(pickDiverse([], 4)).toEqual([]);
    expect(pickDiverse([v(0, 'a', 'b')], 4)).toHaveLength(1);
  });
});

describe('selectTopVariants diversity (no LLM)', () => {
  it('returns top-N spanning groups', async () => {
    const variants = [v(0, 'g1', 'q'), v(1, 'g1', 'q'), v(2, 'g2', 'q'), v(3, 'g3', 's'), v(4, 'g1', 's')];
    const report = { channel: 'linkedin', topic: 't' } as unknown as RequirementReport;
    const out = await selectTopVariants(variants, {} as never, report, {} as Env, {} as never, 3);
    expect(new Set(out.map((x) => x.emphasisGroup)).size).toBe(3);
  });
});

describe('safeText', () => {
  it('tolerates non-array fields', () => {
    expect(joinList(undefined)).toBe('');
    expect(joinList(null)).toBe('');
    expect(joinList('a, b;c')).toBe('a, b, c');
    expect(joinList(42)).toBe('');
    expect(joinList(['a', 3, null, { x: 1 }, '  ', 'b'])).toBe('a, 3, b');
    expect(joinList(['a', 'b', 'c'], ' | ', 2)).toBe('a | b');
    expect(toStringList({})).toEqual([]);
  });
});

describe('group prompt builder with malformed enrichment', () => {
  it('does not throw when LLM fields are strings/undefined/objects', () => {
    const bundle = {
      persona: { name: 'P', concerns: 'cost, risk', language: 'plain', decisionDrivers: undefined },
      emotion: { primaryEmotion: 'hope', intensity: 5, arc: 'a', emotionalHook: 'h' },
      psychology: { maslowLevel: 'x', primaryBias: 'y', behavioralTrigger: 'z', psychologicalFrame: 'f' },
      persuasion: { framework: 'AIDA', frameworkSteps: null, principles: { a: 1 }, proofType: 'stat' },
      copy: { hookType: 'q', hookExample: 'e', powerWords: 'now, free', ctaStyle: 's', ctaPhrase: 'go', sentenceRhythm: 'r' },
      story: { structure: 's', protagonist: 'p', devices: 7, tensionPoint: 't' },
      typography: { lineBreakStrategy: 'l', whitespaceRatio: 'w', emojiUsage: 'none' },
      vocabulary: { industryTerms: undefined, powerPhrases: ['x', 2], avoidWords: 'a;b', registerLevel: 'r', jargonBudget: 3 },
      trending: { trendingTopics: 'ai', buzzwords: undefined, genZSlang: null, timelySuggestion: '', trendConfidence: 4 },
    } as never;
    const report = { channel: 'linkedin', topic: 't', mustInclude: 'oops', mustAvoid: undefined } as unknown as RequirementReport;
    const pattern = { name: 'p', outline: 'o', writerSnippet: 'w' } as never;
    const prompt = buildGroupPrompt(GROUPS[0], bundle, pattern, report, [], {} as never, 1000);
    expect(prompt).toContain('Concerns: cost, risk');
    expect(prompt).toContain('Power words: now, free');
    expect(prompt).toContain('Trending topics: ai');
    expect(prompt).not.toContain('[object Object]');
  });
});

describe('carousel slide hints', () => {
  const raw = {
    slides: [
      { role: 'cover', headline: 'Hook', visualHint: 'Big bold number on dark', accentColor: 'Purple' },
      { role: 'content', headline: 'One', body: 'b', accentColor: 'hotpink' },
      { role: 'content', headline: 'Two', body: 'b' },
      { role: 'cta', headline: 'Follow' },
    ],
    caption: 'c',
  };
  it('keeps valid hints, defaults missing/invalid ones from role', () => {
    const plan = normalizeCarousel(raw, 'linkedin', 'Follow me')!;
    expect(plan.slides[0].visualHint).toBe('Big bold number on dark');
    expect(plan.slides[0].accentColor).toBe('purple');
    expect(plan.slides[1].accentColor).toBe('teal');
    for (const s of plan.slides) {
      expect(s.visualHint!.length).toBeGreaterThan(0);
      expect(ACCENT_TOKENS).toContain(s.accentColor);
    }
  });
  it('truncates long hints and ignores non-string hint values', () => {
    const plan = normalizeCarousel({ slides: raw.slides.map((s) => ({ ...s, visualHint: 'x'.repeat(500), accentColor: 5 })) }, 'linkedin', 'c')!;
    expect(plan.slides[1].visualHint!.length).toBeLessThanOrEqual(100);
    expect(plan.slides[1].accentColor).toBe('teal');
  });
  it('fallback carousel also carries hints', () => {
    const plan = fallbackCarousel('Hook line\n\nPoint one\n\nPoint two\n\nPoint three', 'linkedin', 'Follow');
    expect(plan.slides.every((s) => s.visualHint && s.accentColor)).toBe(true);
  });
});

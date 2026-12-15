import { describe, expect, it } from 'vitest';
import { MAX_HASHTAGS, reviewContent, reviewVariant, reviewVariants } from './review';
import type { RequirementReport, TextVariant } from '../types';

const report = (over: Partial<RequirementReport> = {}): RequirementReport => ({
  channel: 'linkedin',
  audience: '',
  tone: '',
  jtbd: '',
  factual: false,
  mustInclude: [],
  mustAvoid: [],
  cta: '',
  topic: 'T',
  contentSummary: '',
  constraints: '',
  ...over,
});

const tv = (index: number, text: string): TextVariant => ({ index, label: `V${index + 1}`, text });
const GOOD = 'A hook that works\n\nBody copy goes here.';

describe('reviewVariant', () => {
  it('passes a clean post', () => {
    expect(reviewVariant(GOOD, report())).toEqual({ status: 'pass', issues: [] });
  });

  it('blocks empty, over-length and banned terms', () => {
    expect(reviewVariant('   ', report()).issues[0]!.code).toBe('empty_text');
    expect(reviewVariant('x'.repeat(3001), report()).issues.map((i) => i.code)).toContain('over_length');
    const banned = reviewVariant(`${GOOD} synergy`, report({ mustAvoid: ['Synergy'] }));
    expect(banned.status).toBe('block');
    expect(banned.issues.map((i) => i.code)).toContain('banned_term');
  });

  it('flags missing must-include, weak hooks, too many hashtags and external urls', () => {
    expect(reviewVariant(GOOD, report({ mustInclude: ['kubernetes'] })).issues.map((i) => i.code)).toEqual(['missing_must_include']);
    expect(reviewVariant('Hi\n\nbody', report()).issues.map((i) => i.code)).toContain('hook_missing');
    const tags = Array.from({ length: MAX_HASHTAGS + 1 }, (_, i) => `#t${i}`).join(' ');
    expect(reviewVariant(`${GOOD}\n\n${tags}`, report()).issues.map((i) => i.code)).toContain('too_many_hashtags');
    const url = reviewVariant(`${GOOD}\nRead https://other.com/x`, report({ optionalUrl: 'https://mine.com' }));
    expect(url.issues.map((i) => i.code)).toContain('external_url');
    expect(url.status).toBe('flag');
  });

  it('allows the optional url regardless of scheme, www and trailing slash', () => {
    const r = reviewVariant(`${GOOD}\nSee www.mine.com/.`, report({ optionalUrl: 'https://mine.com/' }));
    expect(r.issues.map((i) => i.code)).not.toContain('external_url');
  });

  it('treats a long hook as info only', () => {
    const r = reviewVariant(`${'word '.repeat(15)}\n\nbody`, report());
    expect(r.status).toBe('pass');
    expect(r.issues[0]!.code).toBe('hook_too_long');
  });
});

describe('reviewVariants / reviewContent', () => {
  it('summarises an all-pass batch', () => {
    const r = reviewContent([tv(0, GOOD), tv(1, `${GOOD} two`)], report());
    expect(r).toMatchObject({ passed: true, verdict: 'pass', summary: 'All checks passed', counts: { pass: 2, flag: 0, block: 0 } });
  });

  it('one blocked variant is a flag, not a block', () => {
    const r = reviewContent([tv(0, GOOD), tv(1, '')], report());
    expect(r.verdict).toBe('flag');
    expect(r.passed).toBe(false);
    expect(r.issues[0]).toMatch(/^\[V2\]/);
  });

  it('blocks only when every variant is blocked (or none exist)', () => {
    expect(reviewContent([tv(0, ''), tv(1, '')], report()).verdict).toBe('block');
    expect(reviewContent([], report())).toMatchObject({ verdict: 'block', summary: 'No variants to review' });
  });

  it('returns per-variant reviews in order', () => {
    const { perVariant } = reviewVariants([tv(0, GOOD), tv(1, '')], report());
    expect(perVariant.map((p) => p.status)).toEqual(['pass', 'block']);
  });
});

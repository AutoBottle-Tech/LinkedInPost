import { describe, expect, it } from 'vitest';
import { hardViolations, ruleFilter, selectTopVariants } from './selector';
import type { EnrichedTextVariant, EnrichmentBundle } from './types';
import type { Env, RequirementReport } from '../../types';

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

const variant = (index: number, text: string): EnrichedTextVariant => ({
  index,
  label: `V${index + 1}`,
  text,
  emphasisGroup: '',
  signalWeights: {},
  hookType: '',
  persuasionFramework: '',
  emotionalArc: '',
});

const good = (n: number) => variant(n, `Hook number ${n} grabs attention fast\n\nBody paragraph ${n}.`);

describe('hardViolations', () => {
  it('flags empty, over-length and banned terms', () => {
    expect(hardViolations('  ', report())).toEqual(['empty']);
    expect(hardViolations('x'.repeat(3001), report())).toEqual(['over-length']);
    expect(hardViolations('This is SPAM text', report({ mustAvoid: ['spam'] }))).toEqual(['must-avoid']);
    expect(hardViolations('fine post text here', report({ mustAvoid: ['  '] }))).toEqual([]);
  });
});

describe('ruleFilter', () => {
  it('drops hard violations, hookless text, missing must-include and duplicate openings', () => {
    const variants = [
      good(0),
      variant(1, 'Short'),
      variant(2, ''),
      variant(3, `${good(0).text}`),
      variant(4, 'Another strong hook line that is longer than fifty characters\n\nmentions Kubernetes'),
      variant(5, 'Another strong hook line that is longer than fifty characters, too'),
    ];
    const out = ruleFilter(variants, report({ mustInclude: [] }));
    expect(out.map((v) => v.index)).toEqual([0, 4]);
    const strict = ruleFilter([variants[4]!, variants[5]!], report({ mustInclude: ['kubernetes'] }));
    expect(strict.map((v) => v.index)).toEqual([4]);
  });
});

describe('selectTopVariants (no LLM configured)', () => {
  const env = {} as Env;
  const bundle = {} as EnrichmentBundle;
  const llmRef = { provider: 'gemini', model: 'x' } as never;

  it('returns four passing variants renumbered 0..3', async () => {
    const res = await selectTopVariants([good(5), good(6), good(7), good(8), good(9)], bundle, report(), env, llmRef);
    expect(res.variants).toHaveLength(4);
    expect(res.variants.map((v) => v.index)).toEqual([0, 1, 2, 3]);
    expect(res.warnings).toEqual([]);
  });

  it('tops up from soft-violating candidates but never from hard violations', async () => {
    const soft = variant(1, 'Hi');
    const hard = variant(2, 'x'.repeat(3500));
    const res = await selectTopVariants([good(0), soft, hard], bundle, report(), env, llmRef);
    expect(res.variants.map((v) => v.text)).toEqual([good(0).text, 'Hi']);
    expect(res.warnings.join(' ')).toMatch(/did not satisfy/);
    expect(res.warnings.join(' ')).toMatch(/Only 2 of 4/);
  });

  it('falls back to closest candidates when nothing passes strict rules', async () => {
    const res = await selectTopVariants([variant(0, 'Hi'), variant(1, 'Yo')], bundle, report(), env, llmRef);
    expect(res.variants).toHaveLength(2);
    expect(res.variants[0]!.scores.rationale).toMatch(/closest candidates/);
  });
});

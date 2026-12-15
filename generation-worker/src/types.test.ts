import { describe, expect, it } from 'vitest';
import defaultPack from '../patterns/default.json';
import { GenerateRequestSchema, PatternPackSchema, RequirementReportSchema } from './types';
import { findPattern, scorePatterns } from './players/patternFinder';
import type { Env } from './types';
import { loadBundledRepository } from './players/patternRepository';

describe('bundled pattern pack', () => {
  it('parses against PatternPackSchema with unique ids', () => {
    const pack = PatternPackSchema.parse(defaultPack);
    expect(pack.patterns.length).toBeGreaterThanOrEqual(5);
    const ids = pack.patterns.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('can rank patterns deterministically without an LLM', async () => {
    const pack = PatternPackSchema.parse(defaultPack);
    const report = RequirementReportSchema.parse({ channel: 'linkedin', topic: 'Lessons from a failed launch', tone: 'reflective', jtbd: 'teach' });
    const scores = scorePatterns(pack.patterns, report);
    expect(scores).toHaveLength(pack.patterns.length);
    expect(scores[0]!.score).toBeGreaterThanOrEqual(scores[scores.length - 1]!.score);
    const repo = loadBundledRepository();
    const found = await findPattern(repo, report, {} as Env, { provider: 'gemini', model: 'x' } as never);
    expect(pack.patterns.map((p) => p.id)).toContain(found.primaryId);
  });
});

describe('request schemas', () => {
  it('applies defaults to GenerateRequest', () => {
    const r = GenerateRequestSchema.parse({ topic: 'Hello' });
    expect(r.channel).toBe('linkedin');
    expect(r.spreadsheetId).toBe('');
  });

  it('rejects empty and over-long topics', () => {
    expect(GenerateRequestSchema.safeParse({ topic: '' }).success).toBe(false);
    expect(GenerateRequestSchema.safeParse({ topic: 'x'.repeat(501) }).success).toBe(false);
  });
});

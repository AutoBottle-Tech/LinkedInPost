import { describe, expect, it } from 'vitest';
import {
  buildWeekPlanPrompt,
  coerceWeekPlanRequest,
  fallbackWeekPlan,
  generateWeekPlan,
  normalizeLlmWeekPlan,
  WEEK_PLAN_ANGLES,
} from './weekPlan';

const env = {} as never;
const cfg = {} as never;

describe('coerceWeekPlanRequest', () => {
  it('validates theme, days and channels', () => {
    expect(coerceWeekPlanRequest({ theme: ' AI ', days: 5, channels: ['LinkedIn', 'linkedin', 'gmail'] })).toEqual({
      theme: 'AI', days: 5, channels: ['linkedin', 'gmail'],
    });
    expect(() => coerceWeekPlanRequest({ theme: '', days: 5, channels: ['linkedin'] })).toThrow(/theme/);
    expect(() => coerceWeekPlanRequest({ theme: 'x', days: 0, channels: ['linkedin'] })).toThrow(/days/);
    expect(() => coerceWeekPlanRequest({ theme: 'x', days: 15, channels: ['linkedin'] })).toThrow(/days/);
    expect(() => coerceWeekPlanRequest({ theme: 'x', days: 2.5, channels: ['linkedin'] })).toThrow(/days/);
    expect(() => coerceWeekPlanRequest({ theme: 'x', days: 3, channels: [] })).toThrow(/channels/);
    expect(() => coerceWeekPlanRequest({ theme: 'x', days: 3, channels: ['myspace'] })).toThrow(/Unknown channel/);
  });
});

describe('fallbackWeekPlan', () => {
  it('rotates angles and channels, one item per day', () => {
    const items = fallbackWeekPlan({ theme: 'Remote work', days: 8, channels: ['linkedin', 'instagram'] });
    expect(items).toHaveLength(8);
    expect(items.map((i) => i.angle)).toEqual([...WEEK_PLAN_ANGLES, WEEK_PLAN_ANGLES[0]]);
    expect(items.map((i) => i.dayOffset)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(items.map((i) => i.channel).slice(0, 3)).toEqual(['linkedin', 'instagram', 'linkedin']);
    expect(items[0]!.title).toContain('Remote work');
  });
});

describe('normalizeLlmWeekPlan', () => {
  const req = { theme: 'T', days: 3, channels: ['linkedin', 'telegram'] };
  it('keeps valid items, fixes bad channels, fills missing days, drops out-of-range/duplicate days', () => {
    const items = normalizeLlmWeekPlan(
      { items: [
        { title: 'A', angle: 'story', channel: 'linkedin', dayOffset: 0 },
        { title: 'B', angle: 'lesson', channel: 'whatsapp', dayOffset: 2 },
        { title: 'dup', angle: 'x', channel: 'linkedin', dayOffset: 2 },
        { title: 'far', angle: 'x', channel: 'linkedin', dayOffset: 9 },
      ] },
      req,
    )!;
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ title: 'A', channel: 'linkedin' });
    expect(items[1]).toMatchObject({ angle: WEEK_PLAN_ANGLES[1], dayOffset: 1 }); // missing day filled from fallback
    expect(items[2]).toMatchObject({ title: 'B', channel: 'linkedin' }); // invalid channel replaced by rotation (day 2 -> linkedin)
  });
  it('returns null for schema violations', () => {
    expect(normalizeLlmWeekPlan({ items: [{ title: '', angle: 'a', dayOffset: 0 }] }, req)).toBeNull();
    expect(normalizeLlmWeekPlan('nope', req)).toBeNull();
    expect(normalizeLlmWeekPlan({ items: [] }, req)).toBeNull();
  });
});

describe('generateWeekPlan', () => {
  const payload = { theme: 'Hiring', days: 2, channels: ['linkedin'] };
  it('uses the LLM when it returns valid JSON (incl. fenced)', async () => {
    const llm = async () => '```json\n{"items":[{"title":"X","angle":"story","channel":"linkedin","dayOffset":0},{"title":"Y","angle":"recap","channel":"linkedin","dayOffset":1}]}\n```';
    const r = await generateWeekPlan(env, cfg, payload, llm);
    expect(r.source).toBe('llm');
    expect(r.items.map((i) => i.title)).toEqual(['X', 'Y']);
  });
  it('falls back deterministically when the LLM throws or returns garbage', async () => {
    const a = await generateWeekPlan(env, cfg, payload, async () => { throw new Error('status 503'); });
    const b = await generateWeekPlan(env, cfg, payload, async () => 'not json at all');
    expect(a.source).toBe('fallback');
    expect(b).toEqual(a);
    expect(a.items).toEqual(fallbackWeekPlan({ theme: 'Hiring', days: 2, channels: ['linkedin'] }));
  });
  it('prompt mentions theme, days and channels', () => {
    const p = buildWeekPlanPrompt({ theme: 'Hiring', days: 2, channels: ['linkedin'] });
    expect(p).toMatch(/Hiring/);
    expect(p).toMatch(/linkedin/);
  });
});

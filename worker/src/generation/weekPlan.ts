import { z } from 'zod';
import type { Env, StoredConfig } from '../index';
import { FEATURE_MULTI_PROVIDER_LLM } from '../generated/features';
import { generateTextJsonWithFallback, resolveFallbackForGeneration, resolveGenerationRef, workspaceConfigFromStored } from '../llm';
import { CAMPAIGN_CHANNELS } from '../persistence/drafts';
import { tryParseJson } from './normalize';

export const WEEK_PLAN_ANGLES = ['story', 'lesson', 'myth-bust', 'how-to', 'behind-the-scenes', 'question', 'recap'] as const;
const ANGLE_TITLES: Record<(typeof WEEK_PLAN_ANGLES)[number], (theme: string) => string> = {
  story: (t) => `A story about ${t}`,
  lesson: (t) => `One lesson I learned about ${t}`,
  'myth-bust': (t) => `The biggest myth about ${t}`,
  'how-to': (t) => `How to get started with ${t}`,
  'behind-the-scenes': (t) => `Behind the scenes of ${t}`,
  question: (t) => `A question about ${t} for you`,
  recap: (t) => `Recap: what ${t} taught me`,
};

export interface WeekPlanItem {
  title: string;
  angle: string;
  channel: string;
  dayOffset: number;
}
export interface WeekPlanRequest {
  theme: string;
  days: number;
  channels: string[];
}

const LlmItemSchema = z.object({
  title: z.string().trim().min(1).max(200),
  angle: z.string().trim().min(1).max(60),
  channel: z.string().trim().max(20).optional(),
  dayOffset: z.number().int().min(0).max(13),
});
const LlmPlanSchema = z.object({ items: z.array(LlmItemSchema).min(1).max(40) });

export function coerceWeekPlanRequest(payload: Record<string, unknown>): WeekPlanRequest {
  const theme = String(payload.theme ?? '').trim().slice(0, 300);
  if (!theme) throw new Error('theme is required.');
  const days = Number(payload.days);
  if (!Number.isInteger(days) || days < 1 || days > 14) throw new Error('days must be an integer from 1 to 14.');
  if (!Array.isArray(payload.channels) || payload.channels.length === 0) throw new Error('channels must be a non-empty array.');
  const channels: string[] = [];
  for (const c of payload.channels) {
    const id = String(c ?? '').trim().toLowerCase();
    if (!(CAMPAIGN_CHANNELS as readonly string[]).includes(id)) {
      throw new Error(`Unknown channel "${id}". Use one of ${CAMPAIGN_CHANNELS.join(', ')}.`);
    }
    if (!channels.includes(id)) channels.push(id);
  }
  return { theme, days, channels };
}

/** Deterministic plan: one post per day, angles and channels rotate. */
export function fallbackWeekPlan(req: WeekPlanRequest): WeekPlanItem[] {
  return Array.from({ length: req.days }, (_, i) => {
    const angle = WEEK_PLAN_ANGLES[i % WEEK_PLAN_ANGLES.length]!;
    return {
      title: ANGLE_TITLES[angle](req.theme).slice(0, 200),
      angle,
      channel: req.channels[i % req.channels.length]!,
      dayOffset: i,
    };
  });
}

export function buildWeekPlanPrompt(req: WeekPlanRequest): string {
  return [
    'You plan a short social media content calendar. Reply with JSON only.',
    `Theme: ${req.theme}`,
    `Days: ${req.days} (exactly one post per day, dayOffset 0..${req.days - 1})`,
    `Allowed channels: ${req.channels.join(', ')} (spread them across the days)`,
    `Prefer these angles, varied and not repeated back to back: ${WEEK_PLAN_ANGLES.join(', ')}.`,
    'Each title is a concrete post topic of at most 100 characters, not a generic label.',
    'Format: {"items":[{"title":"...","angle":"story","channel":"linkedin","dayOffset":0}]}',
  ].join('\n');
}

/**
 * Validates LLM output against the schema and the request: one item per day, channels limited to the request,
 * missing/invalid days filled from the deterministic fallback. Returns null when nothing usable came back.
 */
export function normalizeLlmWeekPlan(raw: unknown, req: WeekPlanRequest): WeekPlanItem[] | null {
  const candidate = Array.isArray(raw) ? { items: raw } : raw;
  const parsed = LlmPlanSchema.safeParse(candidate);
  if (!parsed.success) return null;
  const fallback = fallbackWeekPlan(req);
  const byDay = new Map<number, WeekPlanItem>();
  for (const it of parsed.data.items) {
    if (it.dayOffset >= req.days || byDay.has(it.dayOffset)) continue;
    const ch = String(it.channel ?? '').toLowerCase();
    byDay.set(it.dayOffset, {
      title: it.title,
      angle: it.angle,
      channel: req.channels.includes(ch) ? ch : fallback[it.dayOffset]!.channel,
      dayOffset: it.dayOffset,
    });
  }
  if (byDay.size === 0) return null;
  return fallback.map((fb) => byDay.get(fb.dayOffset) ?? fb);
}

type LlmCall = (prompt: string) => Promise<string>;

export async function generateWeekPlan(
  env: Env,
  storedConfig: StoredConfig,
  payload: Record<string, unknown>,
  llm?: LlmCall,
): Promise<{ items: WeekPlanItem[]; source: 'llm' | 'fallback' }> {
  const req = coerceWeekPlanRequest(payload);
  const call: LlmCall =
    llm ??
    (async (prompt) => {
      const ws = workspaceConfigFromStored(storedConfig.googleModel, storedConfig.allowedGoogleModels, storedConfig.llm);
      const primary = resolveGenerationRef(ws, {}, FEATURE_MULTI_PROVIDER_LLM);
      const fallback = resolveFallbackForGeneration(ws, primary, FEATURE_MULTI_PROVIDER_LLM);
      return (await generateTextJsonWithFallback(env, primary, fallback, prompt)).text;
    });
  try {
    const text = await Promise.race([
      call(buildWeekPlanPrompt(req)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Week plan LLM timed out.')), 25_000)),
    ]);
    const items = normalizeLlmWeekPlan(tryParseJson(text), req);
    if (items) return { items, source: 'llm' };
  } catch (e) {
    console.warn('[generateWeekPlan] LLM unavailable, using fallback:', e instanceof Error ? e.message : e);
  }
  return { items: fallbackWeekPlan(req), source: 'fallback' };
}

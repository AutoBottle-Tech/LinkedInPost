import { z } from 'zod';

/** Mirrors generation-worker/src/players/carousel.ts (CarouselPlan). Keep in sync. */
export const CarouselSlideSchema = z.object({
  index: z.number().int().min(0),
  role: z.enum(['cover', 'context', 'content', 'recap', 'cta']),
  headline: z.string().max(500),
  body: z.string().max(2000),
  altText: z.string().max(1000).default(''),
});

export const CarouselPlanSchema = z.object({
  channel: z.string().max(40),
  slides: z.array(CarouselSlideSchema).min(1).max(20),
  caption: z.string().max(5000),
  source: z.enum(['llm', 'fallback']),
});

/** Frontend slide styling, persisted with the plan so it survives reloads and devices. */
export const CarouselStyleSchema = z.object({
  aspect: z.enum(['1:1', '4:5']),
  theme: z.string().max(32),
});

export const CarouselPlanEntrySchema = z.object({
  variantIndex: z.number().int().min(0).max(3),
  plan: CarouselPlanSchema,
  style: CarouselStyleSchema.optional(),
});

export const CarouselPlansSchema = z.array(CarouselPlanEntrySchema).max(4);

export type CarouselSlide = z.infer<typeof CarouselSlideSchema>;
export type CarouselPlan = z.infer<typeof CarouselPlanSchema>;
export type CarouselPlanEntry = z.infer<typeof CarouselPlanEntrySchema>;

export const GENERATION_FORMATS = ['single', 'carousel'] as const;
export type GenerationFormat = (typeof GENERATION_FORMATS)[number];

export function parseGenerationFormat(value: unknown): GenerationFormat | undefined {
  return value === 'single' || value === 'carousel' ? value : undefined;
}

/** Drops malformed entries instead of failing the whole generation response. */
export function sanitizeCarouselPlans(value: unknown): CarouselPlanEntry[] {
  if (!Array.isArray(value)) return [];
  const out: CarouselPlanEntry[] = [];
  for (const item of value) {
    const r = CarouselPlanEntrySchema.safeParse(item);
    if (r.success) out.push(r.data);
  }
  return out;
}

export function serializeCarouselPlans(value: unknown): string {
  const plans = sanitizeCarouselPlans(value);
  return plans.length ? JSON.stringify(plans) : '';
}

export function parseCarouselPlansJson(json: string | undefined | null): CarouselPlanEntry[] {
  const raw = String(json ?? '').trim();
  if (!raw) return [];
  try {
    return sanitizeCarouselPlans(JSON.parse(raw));
  } catch {
    return [];
  }
}

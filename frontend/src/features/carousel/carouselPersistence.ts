import type { CarouselPlanResult } from '@/services/backendApi';
import { newSlideId, type Slide, type SlideRole } from './slideModel';

const ROLES: SlideRole[] = ['cover', 'context', 'content', 'recap', 'cta'];
/** Worker schema limits (worker/src/generation/carousel.ts). */
const MAX_PLAN_SLIDES = 20;

/** Tolerant parse of `row.carouselPlansJson`; drops malformed entries. */
export function parsePlansJson(json: string | null | undefined): CarouselPlanResult[] {
  const raw = String(json ?? '').trim();
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is CarouselPlanResult =>
        !!e &&
        typeof e === 'object' &&
        Number.isInteger((e as CarouselPlanResult).variantIndex) &&
        Array.isArray((e as CarouselPlanResult).plan?.slides),
    );
  } catch {
    return [];
  }
}

/** The plan entry the builder edits: variant 0 when present, otherwise the first entry. */
export function pickWorkingEntry(entries: CarouselPlanResult[]): CarouselPlanResult | null {
  return entries.find((e) => e.variantIndex === 0) ?? entries[0] ?? null;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Editable slides from a stored plan. Unlike `slidesFromPlan`, keeps blank slides so a reload restores the exact deck. */
export function slidesFromEntry(entry: CarouselPlanResult | null): Slide[] {
  if (!entry) return [];
  return entry.plan.slides.slice(0, MAX_PLAN_SLIDES).map((s) => ({
    id: newSlideId(),
    role: (ROLES.includes(str(s.role) as SlideRole) ? str(s.role) : 'content') as SlideRole,
    headline: str(s.headline),
    body: str(s.body),
    altText: str(s.altText),
  }));
}

/**
 * Serialises the builder deck back into the stored plan list: replaces (or adds) the working entry and
 * keeps the other variants' plans untouched. Returns the new list.
 */
export function plansWithSlides(
  existing: CarouselPlanResult[],
  slides: Slide[],
  channel: string,
  variantIndex = pickWorkingEntry(existing)?.variantIndex ?? 0,
): CarouselPlanResult[] {
  const prev = existing.find((e) => e.variantIndex === variantIndex);
  const entry: CarouselPlanResult = {
    variantIndex,
    plan: {
      channel: prev?.plan.channel || channel,
      slides: slides.slice(0, MAX_PLAN_SLIDES).map((s, index) => ({
        index,
        role: s.role,
        headline: s.headline.slice(0, 500),
        body: s.body.slice(0, 2000),
        altText: s.altText.slice(0, 1000),
      })),
      caption: prev?.plan.caption ?? '',
      source: prev?.plan.source ?? 'fallback',
    },
  };
  return [...existing.filter((e) => e.variantIndex !== variantIndex), entry].sort((a, b) => a.variantIndex - b.variantIndex);
}

/** Stable string used to detect changes (compares what would be persisted). */
export function plansSignature(plans: CarouselPlanResult[]): string {
  return plans.length ? JSON.stringify(plans) : '';
}

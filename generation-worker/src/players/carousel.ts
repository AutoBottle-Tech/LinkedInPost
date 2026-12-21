import { joinList } from '../modules/_shared/safeText';
import type { LlmRef } from '../llmFromWorker';
import { generateLlmParsedJson, hasAnyLlmProvider } from '../llmFromWorker';
import type { Env, RequirementReport, TextVariant } from '../types';
import instagramCarouselRules from '../modules/channel-adapter/knowledge/instagram-carousel-rules.md';
import linkedinCarouselRules from '../modules/channel-adapter/knowledge/linkedin-carousel-rules.md';
import { truncateAtBoundary } from '../modules/_shared/channelLimits';

export interface CarouselSlide {
  index: number;
  role: 'cover' | 'context' | 'content' | 'recap' | 'cta';
  headline: string;
  body: string;
  altText: string;
  /** Short visual direction for the slide image/background (<= 100 chars). */
  visualHint?: string;
  /** Suggested accent color token (one of ACCENT_TOKENS). */
  accentColor?: AccentToken;
}

export const ACCENT_TOKENS = ['primary', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'purple', 'neutral'] as const;
export type AccentToken = (typeof ACCENT_TOKENS)[number];
const ACCENT_SET = new Set<string>(ACCENT_TOKENS);
const VISUAL_HINT_MAX = 100;

export function normalizeAccent(v: unknown): AccentToken | undefined {
  const t = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return ACCENT_SET.has(t) ? (t as AccentToken) : undefined;
}

const ROLE_ACCENT: Record<CarouselSlide['role'], AccentToken> = {
  cover: 'primary',
  context: 'blue',
  content: 'teal',
  recap: 'amber',
  cta: 'orange',
};

const ROLE_VISUAL_HINT: Record<CarouselSlide['role'], string> = {
  cover: 'Bold title slide, strong contrast, one focal shape or icon',
  context: 'Simple scene-setting visual, calm background',
  content: 'Clean diagram or single icon supporting the point',
  recap: 'Checklist or numbered summary layout',
  cta: 'Clear call-to-action, arrow or button shape, high contrast',
};

/** Fill missing visual direction with deterministic role-based defaults. */
export function withSlideHints<T extends { role: CarouselSlide['role']; visualHint?: string; accentColor?: AccentToken }>(s: T): T & { visualHint: string; accentColor: AccentToken } {
  return {
    ...s,
    visualHint: s.visualHint || ROLE_VISUAL_HINT[s.role],
    accentColor: s.accentColor || ROLE_ACCENT[s.role],
  };
}

export interface CarouselPlan {
  channel: string;
  slides: CarouselSlide[];
  /** Caption/commentary to publish with the carousel. */
  caption: string;
  source: 'llm' | 'fallback';
}

export const CAROUSEL_LIMITS: Record<string, { minSlides: number; maxSlides: number; headlineMax: number; bodyMax: number; captionMax: number }> = {
  instagram: { minSlides: 3, maxSlides: 10, headlineMax: 70, bodyMax: 220, captionMax: 2200 },
  linkedin: { minSlides: 4, maxSlides: 12, headlineMax: 80, bodyMax: 260, captionMax: 3000 },
};

export function supportsCarousel(channel: string): boolean {
  return channel.trim().toLowerCase() in CAROUSEL_LIMITS;
}

interface LlmCarouselResponse {
  slides?: Array<{ role?: string; headline?: unknown; body?: unknown; altText?: unknown; visualHint?: unknown; accentColor?: unknown }>;
  caption?: unknown;
}

const ROLES = new Set(['cover', 'context', 'content', 'recap', 'cta']);

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** Validate + normalise raw slides: clamp counts/lengths, force cover first and CTA last. */
export function normalizeCarousel(
  raw: LlmCarouselResponse | null | undefined,
  channel: string,
  ctaText: string,
): Omit<CarouselPlan, 'source'> | null {
  const lim = CAROUSEL_LIMITS[channel.toLowerCase()];
  if (!lim || !raw || !Array.isArray(raw.slides)) return null;

  let slides = raw.slides
    .map((s) => ({
      role: (ROLES.has(str(s?.role)) ? str(s?.role) : 'content') as CarouselSlide['role'],
      headline: truncateAtBoundary(str(s?.headline), lim.headlineMax),
      body: truncateAtBoundary(str(s?.body), lim.bodyMax),
      altText: truncateAtBoundary(str(s?.altText), 120),
      visualHint: truncateAtBoundary(str(s?.visualHint), VISUAL_HINT_MAX),
      accentColor: normalizeAccent(s?.accentColor),
    }))
    .filter((s) => s.headline || s.body);
  if (slides.length < lim.minSlides) return null;

  if (slides.length > lim.maxSlides) {
    // Keep cover + first content slides, always keep the last (CTA) slide.
    const last = slides[slides.length - 1];
    slides = [...slides.slice(0, lim.maxSlides - 1), last];
  }
  slides[0].role = 'cover';
  slides[0].body = ''; // cover is headline-only
  if (!slides[0].headline) return null;
  const lastIdx = slides.length - 1;
  slides[lastIdx].role = 'cta';
  if (!slides[lastIdx].headline) slides[lastIdx].headline = ctaText;
  for (let i = 1; i < lastIdx; i++) if (slides[i].role === 'cover' || slides[i].role === 'cta') slides[i].role = 'content';

  const out: CarouselSlide[] = slides.map((s, i) => withSlideHints({
    index: i,
    ...s,
    altText: s.altText || [s.headline, s.body].filter(Boolean).join('. ').slice(0, 120),
  }));
  const caption = truncateAtBoundary(str(raw.caption), lim.captionMax);
  return { channel: channel.toLowerCase(), slides: out, caption };
}

/** Deterministic fallback: split the post into paragraphs/sentences -> slides. */
export function fallbackCarousel(text: string, channel: string, cta: string): Omit<CarouselPlan, 'source'> {
  const lim = CAROUSEL_LIMITS[channel.toLowerCase()] ?? CAROUSEL_LIMITS.linkedin;
  const clean = text.replace(/#[\p{L}_][\p{L}\p{N}_]*/gu, '').trim();
  const paras = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const units = (paras.length >= 3 ? paras : clean.split(/(?<=[.!?])\s+/)).map((p) => p.trim()).filter(Boolean);
  const [hook = clean.slice(0, lim.headlineMax), ...rest] = units;
  const middleMax = lim.maxSlides - 2;
  const middle = rest.slice(0, middleMax);
  const slides: CarouselSlide[] = [
    withSlideHints({ index: 0, role: 'cover' as const, headline: truncateAtBoundary(hook.split('\n')[0], lim.headlineMax), body: '', altText: hook.slice(0, 120) }),
    ...middle.map((m, i): CarouselSlide => {
      const [first, ...more] = m.split('\n');
      const body = more.join(' ').trim();
      return withSlideHints({
        index: i + 1,
        role: 'content' as const,
        headline: truncateAtBoundary(first, lim.headlineMax),
        body: truncateAtBoundary(body, lim.bodyMax),
        altText: m.slice(0, 120),
      });
    }),
    withSlideHints({ index: middle.length + 1, role: 'cta' as const, headline: cta, body: '', altText: cta }),
  ];
  return { channel: channel.toLowerCase(), slides, caption: truncateAtBoundary(clean, 600) };
}

export async function planCarousel(
  variant: TextVariant,
  report: RequirementReport,
  env: Env,
  llmRef: LlmRef,
): Promise<CarouselPlan | null> {
  const channel = report.channel.toLowerCase();
  const lim = CAROUSEL_LIMITS[channel];
  if (!lim) return null;
  const cta = report.cta || (channel === 'instagram' ? 'Save this for later and follow for more' : 'Follow for more insights like this');

  if (hasAnyLlmProvider(env)) {
    const rules = channel === 'instagram' ? instagramCarouselRules : linkedinCarouselRules;
    const prompt = `You are an expert ${channel} carousel designer. Turn the post below into a swipeable carousel.

${rules}

POST (source of truth - do not add facts that are not in it):
${variant.text.slice(0, 3000)}

BRIEF:
- Topic: ${report.topic}
- Audience: ${report.audience || 'general professionals'}
- Tone: ${report.tone || 'professional'}
- CTA: ${cta}
${joinList(report.mustAvoid) ? `- Must avoid: ${joinList(report.mustAvoid)}` : ''}

Pick a visualHint and an accentColor per slide (consistent palette, vary sparingly).
Produce ${lim.minSlides + 2}-${lim.maxSlides - 1} slides. Headline <= ${lim.headlineMax} chars, body <= ${lim.bodyMax} chars (cover has no body). First slide role "cover", last slide role "cta".

Return ONLY JSON:
{
  "slides": [ { "role": "cover|context|content|recap|cta", "headline": "...", "body": "...", "altText": "...", "visualHint": "<=100 chars: what the slide image should show", "accentColor": "${ACCENT_TOKENS.join('|')}" } ],
  "caption": "<${channel === 'instagram' ? 'caption: hook line, 1-2 lines of context, CTA; no hashtags' : 'short commentary teasing the document, ends with a question; no links'}>"
}`;
    try {
      const raw = await generateLlmParsedJson<LlmCarouselResponse>(env, llmRef, prompt, {
        temperature: 0.6,
        maxOutputTokens: 4096,
      });
      const plan = normalizeCarousel(raw, channel, cta);
      if (plan) {
        if (!plan.caption) plan.caption = truncateAtBoundary(variant.text.split(/\n{2,}/)[0] ?? '', 600);
        return { ...plan, source: 'llm' };
      }
    } catch (e) {
      console.warn(`[carousel] LLM planning failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { ...fallbackCarousel(variant.text, channel, cta), source: 'fallback' };
}

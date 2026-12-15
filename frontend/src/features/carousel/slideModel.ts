/** Pure slide model for the in-app carousel builder (no React, easy to unit test). */

export type CarouselChannel = 'instagram' | 'linkedin';
export type SlideRole = 'cover' | 'context' | 'content' | 'recap' | 'cta';
export type CarouselAspect = '1:1' | '4:5';

export interface Slide {
  id: string;
  role: SlideRole;
  headline: string;
  body: string;
  altText: string;
}

export interface CarouselLimits {
  minSlides: number;
  maxSlides: number;
  headlineMax: number;
  bodyMax: number;
  captionMax: number;
}

/** Mirrors generation-worker CAROUSEL_LIMITS (IG 10 slides, LinkedIn 12). */
export const CAROUSEL_LIMITS: Record<CarouselChannel, CarouselLimits> = {
  instagram: { minSlides: 3, maxSlides: 10, headlineMax: 70, bodyMax: 220, captionMax: 2200 },
  linkedin: { minSlides: 4, maxSlides: 12, headlineMax: 80, bodyMax: 260, captionMax: 3000 },
};

export function isCarouselChannel(channel: string | null | undefined): channel is CarouselChannel {
  const c = (channel ?? '').toLowerCase();
  return c === 'instagram' || c === 'linkedin';
}

export function getCarouselLimits(channel: string | null | undefined): CarouselLimits {
  return isCarouselChannel(channel) ? CAROUSEL_LIMITS[channel.toLowerCase() as CarouselChannel] : CAROUSEL_LIMITS.instagram;
}

let idCounter = 0;
export function newSlideId(): string {
  idCounter += 1;
  return `slide-${Date.now().toString(36)}-${idCounter}`;
}

export function blankSlide(role: SlideRole = 'content'): Slide {
  return { id: newSlideId(), role, headline: '', body: '', altText: '' };
}

export function moveSlide(slides: Slide[], from: number, to: number): Slide[] {
  if (from === to || from < 0 || to < 0 || from >= slides.length || to >= slides.length) return slides;
  const next = slides.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function addSlideAfter(slides: Slide[], index: number, max: number): Slide[] {
  if (slides.length >= max) return slides;
  const next = slides.slice();
  next.splice(index + 1, 0, blankSlide());
  return next;
}

export function removeSlideAt(slides: Slide[], index: number): Slide[] {
  if (index < 0 || index >= slides.length) return slides;
  return slides.filter((_, i) => i !== index);
}

export function updateSlide(slides: Slide[], id: string, patch: Partial<Omit<Slide, 'id'>>): Slide[] {
  return slides.map((s) => (s.id === id ? { ...s, ...patch } : s));
}

/** Default alt text when the author has not written one. */
export function defaultAltText(slide: Pick<Slide, 'headline' | 'body'>): string {
  return [slide.headline, slide.body].filter(Boolean).join('. ').slice(0, 120);
}

export interface RawPlanSlide {
  role?: string;
  headline?: unknown;
  body?: unknown;
  altText?: unknown;
}

export interface RawCarouselPlan {
  channel?: string;
  slides?: RawPlanSlide[];
  caption?: string;
  source?: 'llm' | 'fallback';
}

const ROLES: SlideRole[] = ['cover', 'context', 'content', 'recap', 'cta'];
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Convert a backend plan into editable slides, clamped to the channel limit. */
export function slidesFromPlan(plan: RawCarouselPlan | null | undefined, channel: string): Slide[] {
  if (!plan || !Array.isArray(plan.slides)) return [];
  const { maxSlides } = getCarouselLimits(channel);
  return plan.slides
    .map((s): Slide => {
      const role = ROLES.includes(str(s?.role) as SlideRole) ? (str(s?.role) as SlideRole) : 'content';
      return { id: newSlideId(), role, headline: str(s?.headline), body: str(s?.body), altText: str(s?.altText) };
    })
    .filter((s) => s.headline || s.body)
    .slice(0, maxSlides);
}

function truncate(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .split(/\n+/)
    .flatMap((line) => line.match(/[^.!?]+[.!?]*/g) ?? [])
    .map((s) => s.replace(/^[\s•\-*\d.)]+/, '').trim())
    .filter((s) => s.length > 2);
}

/**
 * Offline fallback: build a slide deck from the post text when the backend does not return a plan.
 * Cover = first line, content slides = following sentences (grouped in pairs), CTA last.
 */
export function planFromText(text: string, channel: string, topic = ''): Slide[] {
  const lim = getCarouselLimits(channel);
  const sentences = splitSentences(text);
  const cover = truncate(sentences[0] || topic || 'Your headline here', lim.headlineMax);
  const rest = sentences.slice(1);
  const slides: Slide[] = [{ id: newSlideId(), role: 'cover', headline: cover, body: '', altText: '' }];
  const bodySlots = lim.maxSlides - 2;
  const perSlide = Math.max(1, Math.ceil(rest.length / bodySlots));
  for (let i = 0; i < rest.length && slides.length - 1 < bodySlots; i += perSlide) {
    const chunk = rest.slice(i, i + perSlide);
    const [head, ...tail] = chunk;
    slides.push({
      id: newSlideId(),
      role: 'content',
      headline: truncate(head, lim.headlineMax),
      body: truncate(tail.join(' '), lim.bodyMax),
      altText: '',
    });
  }
  while (slides.length < lim.minSlides - 1) slides.push(blankSlide());
  slides.push({
    id: newSlideId(),
    role: 'cta',
    headline: channel === 'linkedin' ? 'What would you add? Share in the comments.' : 'Save this and share it with a friend.',
    body: '',
    altText: '',
  });
  return slides.map((s) => ({ ...s, altText: defaultAltText(s) }));
}

export type CheckStatus = 'pass' | 'fail' | 'warn';
export interface ChecklistItem {
  id: string;
  status: CheckStatus;
  label: string;
  /** Plain-language fix when not passing. */
  hint?: string;
}

export function validateCarousel(slides: Slide[], caption: string, channel: string): ChecklistItem[] {
  const lim = getCarouselLimits(channel);
  const out: ChecklistItem[] = [];
  const list = (a: number[]) => (a.length > 4 ? `${a.slice(0, 4).join(', ')} and ${a.length - 4} more` : a.join(', '));
  const n = slides.length;
  if (n < lim.minSlides) {
    out.push({ id: 'count', status: 'fail', label: `${n} slide${n === 1 ? '' : 's'} (need at least ${lim.minSlides})`, hint: `Add ${lim.minSlides - n} more slide${lim.minSlides - n === 1 ? '' : 's'}.` });
  } else if (n > lim.maxSlides) {
    out.push({ id: 'count', status: 'fail', label: `${n} slides (maximum ${lim.maxSlides})`, hint: `Remove ${n - lim.maxSlides} slide${n - lim.maxSlides === 1 ? '' : 's'}.` });
  } else {
    out.push({ id: 'count', status: 'pass', label: `${n} slides (allowed ${lim.minSlides} to ${lim.maxSlides})` });
  }
  const empty = slides.map((s, i) => (!s.headline.trim() && !s.body.trim() ? i + 1 : 0)).filter(Boolean);
  out.push(empty.length
    ? { id: 'empty', status: 'fail', label: `Slide ${list(empty)} ${empty.length === 1 ? 'has' : 'have'} no text`, hint: 'Give each slide a headline or remove it.' }
    : { id: 'empty', status: 'pass', label: 'Every slide has text' });
  const noAlt = slides.map((s, i) => (!s.altText.trim() ? i + 1 : 0)).filter(Boolean);
  out.push(noAlt.length
    ? { id: 'alt', status: 'warn', label: `Alt text missing on slide ${list(noAlt)}`, hint: 'Describe each slide in a short sentence for screen readers.' }
    : { id: 'alt', status: 'pass', label: 'Alt text on every slide' });
  const len = caption.trim().length;
  if (len === 0) out.push({ id: 'caption', status: 'fail', label: 'Caption is empty', hint: 'Write a caption in the post editor.' });
  else if (len > lim.captionMax) out.push({ id: 'caption', status: 'fail', label: `Caption is ${len} characters (limit ${lim.captionMax})`, hint: `Shorten the post text by ${len - lim.captionMax} characters.` });
  else out.push({ id: 'caption', status: 'pass', label: `Caption ${len} / ${lim.captionMax} characters` });
  return out;
}

export function checklistBlocks(items: ChecklistItem[]): boolean {
  return items.some((i) => i.status === 'fail');
}

/** Wrap text to a max pixel width using a measure callback (testable without canvas). */
export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  // Break a single overlong token (URL, no-space scripts) into chunks that fit.
  const breakWord = (w: string): string[] => {
    if (measure(w) <= maxWidth) return [w];
    const chunks: string[] = [];
    let cur = '';
    for (const ch of Array.from(w)) {
      if (cur && measure(cur + ch) > maxWidth) { chunks.push(cur); cur = ch; } else cur += ch;
    }
    if (cur) chunks.push(cur);
    return chunks;
  };
  for (const para of text.split(/\n/)) {
    const words = para.split(/\s+/).filter(Boolean).flatMap(breakWord);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (line && measure(test) > maxWidth) { lines.push(line); line = w; } else line = test;
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** True when the text's first strong character is right-to-left (Arabic, Hebrew, ...). */
export function isRtlText(text: string): boolean {
  const m = /[\p{L}]/u.exec(text);
  return !!m && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(m[0]);
}

/** Clamp to `max` lines; marks the cut with an ellipsis so truncation is visible. */
export function clampLines(lines: string[], max: number): string[] {
  if (lines.length <= max) return lines;
  const out = lines.slice(0, max);
  out[max - 1] = `${out[max - 1].replace(/[\s.,;:!?-]+$/, '')}\u2026`;
  return out;
}

import { MAX_IMAGES_PER_POST, parseRowImageUrls } from './selectedImageUrls';

export const MAX_ALT_TEXT_CHARS = 400;

export interface PublishImages {
  urls: string[];
  /** Same length as `urls`; empty string = no explicit alt text for that image (use derived fallback). */
  altTexts: string[];
}

function cleanAlt(value: unknown): string {
  const t = String(value ?? '').replace(/\s+/g, ' ').trim();
  return t.length > MAX_ALT_TEXT_CHARS ? `${t.slice(0, MAX_ALT_TEXT_CHARS - 3)}...` : t;
}

/**
 * Resolves the images to publish plus optional per-image alt texts.
 * `payload.altTexts[i]` belongs to `payload.imageUrls[i]` (before de-duplication), so alignment survives
 * duplicate / blank URL removal.
 */
export function resolvePublishImages(
  payload: Record<string, unknown>,
  row: { selectedImageId?: string; selectedImageUrlsJson?: string; imageAltTextsJson?: string },
): PublishImages {
  const raw = payload.imageUrls;
  const hasPayloadAlts = Array.isArray(payload.altTexts);
  const rawAlts: unknown[] = hasPayloadAlts ? (payload.altTexts as unknown[]) : [];
  const rowUrls = parseRowImageUrls(row);
  const rowAlts = parseRowAltTexts(row.imageAltTextsJson);
  // When the caller sends image URLs but no alt texts, fall back to the alt text saved on the row for the same URL.
  const rowAltFor = (url: string): string => {
    const idx = rowUrls.indexOf(url);
    return idx >= 0 ? cleanAlt(rowAlts[idx]) : '';
  };
  if (Array.isArray(raw) && raw.length > 0) {
    const urls: string[] = [];
    const altTexts: string[] = [];
    const seen = new Set<string>();
    raw.forEach((x, i) => {
      const u = String(x || '').trim();
      if (u && !seen.has(u)) {
        seen.add(u);
        urls.push(u);
        altTexts.push(hasPayloadAlts ? cleanAlt(rawAlts[i]) : rowAltFor(u));
      }
    });
    if (urls.length > 0) {
      return { urls: urls.slice(0, MAX_IMAGES_PER_POST), altTexts: altTexts.slice(0, MAX_IMAGES_PER_POST) };
    }
  }
  const one = String(payload.imageUrl || '').trim();
  if (one) return { urls: [one], altTexts: [hasPayloadAlts ? cleanAlt(rawAlts[0]) : rowAltFor(one)] };
  return { urls: rowUrls, altTexts: rowUrls.map((_, i) => cleanAlt(rowAlts[i])) };
}

/** Parses the row's `imageAltTextsJson` (JSON string array); malformed or empty input yields []. */
export function parseRowAltTexts(json: string | undefined): string[] {
  const raw = String(json || '').trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map((x) => cleanAlt(x)) : [];
  } catch {
    return [];
  }
}

/** Serializes alt texts aligned to `urlCount` images; '' when none are set. */
export function serializeAltTexts(altTexts: unknown, urlCount?: number): string {
  const list = Array.isArray(altTexts) ? altTexts.map((x) => cleanAlt(x)) : [];
  const aligned = urlCount === undefined ? list : list.slice(0, urlCount);
  while (urlCount !== undefined && aligned.length < urlCount) aligned.push('');
  return aligned.some((a) => a) ? JSON.stringify(aligned) : '';
}

/** True when at least one alt text is set. */
export function hasAnyAltText(altTexts: string[] | undefined): boolean {
  return !!altTexts && altTexts.some((a) => a.trim().length > 0);
}

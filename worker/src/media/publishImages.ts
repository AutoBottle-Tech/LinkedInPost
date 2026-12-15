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
  row: { selectedImageId?: string; selectedImageUrlsJson?: string },
): PublishImages {
  const raw = payload.imageUrls;
  const rawAlts = Array.isArray(payload.altTexts) ? payload.altTexts : [];
  if (Array.isArray(raw) && raw.length > 0) {
    const urls: string[] = [];
    const altTexts: string[] = [];
    const seen = new Set<string>();
    raw.forEach((x, i) => {
      const u = String(x || '').trim();
      if (u && !seen.has(u)) {
        seen.add(u);
        urls.push(u);
        altTexts.push(cleanAlt(rawAlts[i]));
      }
    });
    if (urls.length > 0) {
      return { urls: urls.slice(0, MAX_IMAGES_PER_POST), altTexts: altTexts.slice(0, MAX_IMAGES_PER_POST) };
    }
  }
  const one = String(payload.imageUrl || '').trim();
  if (one) return { urls: [one], altTexts: [cleanAlt(rawAlts[0])] };
  const urls = parseRowImageUrls(row);
  return { urls, altTexts: urls.map(() => '') };
}

/** True when at least one alt text is set. */
export function hasAnyAltText(altTexts: string[] | undefined): boolean {
  return !!altTexts && altTexts.some((a) => a.trim().length > 0);
}

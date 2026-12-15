import type { Env, ImageCandidate } from '../../types';

interface SerpApiImageResult {
  original?: string;
  thumbnail?: string;
  title?: string;
}

interface SerpApiImageResponse {
  images_results?: SerpApiImageResult[];
  error?: string;
}

export interface ImageSearchResult {
  candidates: ImageCandidate[];
  warnings: string[];
}

export function isUsableImageUrl(url: unknown): url is string {
  return typeof url === 'string' && /^(https?:\/\/|data:image\/)/i.test(url.trim());
}

function describeSerpError(status: number, message?: string): string {
  const m = (message ?? '').toLowerCase();
  if (status === 429 || m.includes('run out of searches') || m.includes('quota') || m.includes('limit')) {
    return 'Image search quota exhausted (SerpAPI). Upgrade the plan or upload an image.';
  }
  if (status === 401 || status === 403 || m.includes('invalid api key')) {
    return 'Image search rejected the API key (SerpAPI). Check SERPAPI_API_KEY.';
  }
  return `Image search failed (SerpAPI${status ? ` ${status}` : ''}${message ? `: ${message.slice(0, 120)}` : ''}).`;
}

/**
 * Search for images using SerpAPI Google Images engine.
 * Never throws: provider problems come back as `warnings`.
 * Fetches top 2 keywords in parallel, returning up to 3 images per keyword.
 */
export async function searchImagesForVariant(
  keywords: string[],
  visualBrief: string,
  variantIndex: number,
  env: Env,
): Promise<ImageSearchResult> {
  if (!env.SERPAPI_API_KEY) return { candidates: [], warnings: [] };
  const topKeywords = keywords.map((k) => k.trim()).filter(Boolean).slice(0, 2);
  if (topKeywords.length === 0) return { candidates: [], warnings: [] };

  const warnings: string[] = [];

  const settled = await Promise.allSettled(
    topKeywords.map(async (kw) => {
      const url = new URL(`${(env.SERPAPI_BASE_URL || '').trim().replace(/\/+$/, '') || 'https://serpapi.com'}/search.json`);
      url.searchParams.set('engine', 'google_images');
      url.searchParams.set('q', kw);
      url.searchParams.set('num', '5');
      url.searchParams.set('safe', 'active');
      url.searchParams.set('api_key', env.SERPAPI_API_KEY!);
      const r = await fetch(url.toString());
      let data: SerpApiImageResponse = {};
      try {
        data = (await r.json()) as SerpApiImageResponse;
      } catch {
        /* non-JSON body: handled via status below */
      }
      if (!r.ok || data.error) {
        throw new Error(describeSerpError(r.status, data.error));
      }
      return { keyword: kw, images: data.images_results ?? [] };
    }),
  );

  const candidates: ImageCandidate[] = [];
  let idx = 0;

  for (const result of settled) {
    if (result.status !== 'fulfilled') {
      const msg = result.reason instanceof Error ? result.reason.message : 'Image search failed.';
      if (!warnings.includes(msg)) warnings.push(msg);
      continue;
    }
    const { keyword, images } = result.value;
    for (const img of images) {
      const url = [img.original, img.thumbnail].find(isUsableImageUrl);
      if (!url) continue;
      candidates.push({
        id: `search-${variantIndex}-${idx}`,
        url,
        searchQuery: keyword,
        visualBrief,
        score: 0.85 - idx * 0.03,
        variantIndex,
      });
      idx += 1;
      if (candidates.filter((c) => c.searchQuery === keyword).length >= 3) break;
    }
  }

  if (candidates.length === 0 && warnings.length === 0) {
    warnings.push(`Image search found no usable results for "${topKeywords.join('", "')}".`);
  }

  return { candidates, warnings };
}

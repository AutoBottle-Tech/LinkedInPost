import type { Env, ImageCandidate } from '../types';
import type { ImageRelatorOutput } from './imageRelator';
import type { ImageGenProvider } from '../modules/image-generation/index';
import { generateImagesForVariant } from '../modules/image-generation/index';
import { isUsableImageUrl, searchImagesForVariant } from '../modules/image-search/index';

export interface ImageGenConfig {
  provider?: ImageGenProvider;
  model?: string;
}

export interface ImageCandidatesResult {
  candidates: ImageCandidate[];
  warnings: string[];
}

export const NO_IMAGE_PROVIDER_WARNING =
  'No image provider configured. Set SERPAPI_API_KEY (stock search) or PIXAZO_API_KEY / GEMINI_API_KEY / SEEDANCE_API_KEY (AI generation), or upload your own image.';

/**
 * Real image candidates only: every candidate has a usable URL. No placeholder/stub candidates are ever returned;
 * when nothing can be produced the reason is returned in `warnings`.
 */
export async function buildCandidatesFromRelator(
  relator: ImageRelatorOutput,
  variantIndex: number,
  env: Env,
  imageGenConfig?: ImageGenConfig,
): Promise<ImageCandidatesResult> {
  const vIdx = variantIndex ?? 0;

  const [generated, searched] = await Promise.all([
    generateImagesForVariant(relator.genPrompts, relator.visualBrief, vIdx, env, imageGenConfig ?? {}),
    searchImagesForVariant(relator.searchKeywords, relator.visualBrief, vIdx, env),
  ]);

  const warnings = [...generated.warnings, ...searched.warnings];
  const searchConfigured = Boolean(env.SERPAPI_API_KEY);

  const candidates = rankCandidates(
    [...generated.candidates, ...searched.candidates].filter((c) => isUsableImageUrl(c.url)),
  );

  if (candidates.length === 0 && warnings.length === 0) {
    warnings.push(
      !generated.configured && !searchConfigured
        ? NO_IMAGE_PROVIDER_WARNING
        : 'No image candidates were found for this post.',
    );
  }

  return { candidates, warnings };
}

export function rankCandidates(candidates: ImageCandidate[]): ImageCandidate[] {
  return [...candidates].sort((a, b) => b.score - a.score);
}

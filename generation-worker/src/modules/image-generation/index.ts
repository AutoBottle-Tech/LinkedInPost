import type { Env, ImageCandidate } from '../../types';
import { generateWithPixazo } from './providers/pixazo';
import { generateWithGemini } from './providers/gemini';
import { generateWithSeedance } from './providers/seedance';

const NEGATIVE_PROMPT =
  'blurry, low quality, distorted text, watermark, logo, signature, grainy, overexposed';

export type ImageGenProvider = 'pixazo' | 'gemini' | 'seedance';

interface ImageGenConfig {
  provider?: ImageGenProvider;
  model?: string;
}

async function generateUrl(prompt: string, env: Env, config: ImageGenConfig): Promise<string> {
  const provider = config.provider ?? 'pixazo';

  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not configured');
    return generateWithGemini(env.GEMINI_API_KEY, { prompt, model: config.model, baseUrl: env.GEMINI_API_BASE_URL });
  }

  if (provider === 'seedance') {
    if (!env.SEEDANCE_API_KEY) throw new Error('SEEDANCE_API_KEY not configured');
    return generateWithSeedance(env.SEEDANCE_API_KEY, { prompt, model: config.model, baseUrl: env.SEEDANCE_BASE_URL });
  }

  // Default: pixazo
  if (!env.PIXAZO_API_KEY) throw new Error('PIXAZO_API_KEY not configured');
  return generateWithPixazo(env.PIXAZO_API_KEY, {
    prompt,
    negative_prompt: NEGATIVE_PROMPT,
    height: 1024,
    width: 1024,
    num_steps: 30,
    guidance_scale: 7.5,
    baseUrl: env.PIXAZO_BASE_URL,
  }).then((r) => r.imageUrl);
}

export function hasProviderKey(provider: ImageGenProvider, env: Env): boolean {
  if (provider === 'gemini') return Boolean(env.GEMINI_API_KEY);
  if (provider === 'seedance') return Boolean(env.SEEDANCE_API_KEY);
  return Boolean(env.PIXAZO_API_KEY);
}

export interface ImageGenerationResult {
  candidates: ImageCandidate[];
  warnings: string[];
  /** True when the selected provider has an API key (so an empty result is a failure, not "not set up"). */
  configured: boolean;
}

function describeGenError(provider: ImageGenProvider, e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const lower = raw.toLowerCase();
  if (/\b429\b|quota|rate.?limit|too many requests|resource.?exhausted/.test(lower)) {
    return `Image generation quota or rate limit reached (${provider}).`;
  }
  if (/\b(401|403)\b|api key|unauthor|forbidden/.test(lower)) {
    return `Image generation was rejected (${provider}); check the API key.`;
  }
  return `Image generation failed (${provider}): ${raw.replace(/key=[^&\s]+/gi, 'key=***').slice(0, 140)}`;
}

/**
 * Generate images for a single variant.
 * Respects the provider/model selection from workspace config. Never throws: failures are returned as `warnings`.
 */
export async function generateImagesForVariant(
  genPrompts: string[],
  visualBrief: string,
  variantIndex: number,
  env: Env,
  config: ImageGenConfig = {},
): Promise<ImageGenerationResult> {
  const provider = config.provider ?? 'pixazo';
  const configured = hasProviderKey(provider, env);
  const prompts = genPrompts.map((p) => p.trim()).filter(Boolean).slice(0, 2);

  if (!configured || prompts.length === 0) {
    return { candidates: [], warnings: [], configured };
  }

  const settled = await Promise.allSettled(
    prompts.map(async (prompt, i): Promise<ImageCandidate> => {
      const url = await generateUrl(prompt, env, config);
      if (typeof url !== 'string' || !/^(https?:\/\/|data:image\/)/i.test(url.trim())) {
        throw new Error('provider returned no image URL');
      }
      return {
        id: `${provider}-${variantIndex}-${i}`,
        url,
        generationPrompt: prompt,
        visualBrief,
        score: 0.95 - i * 0.05,
        variantIndex,
      };
    }),
  );

  const candidates: ImageCandidate[] = [];
  const warnings: string[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') candidates.push(r.value);
    else {
      const msg = describeGenError(provider, r.reason);
      if (!warnings.includes(msg)) warnings.push(msg);
    }
  }
  return { candidates, warnings, configured };
}

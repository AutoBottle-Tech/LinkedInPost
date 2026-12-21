import type { Env } from '../index';
import { sanitizeCarouselPlans, type CarouselPlanEntry } from './carousel';
import { ConfigError, NotConfiguredError, ServiceUnavailableError, UpstreamError, classifyLlmFailure } from '../errors';

export interface GenWorkerGenerateRequest {
  spreadsheetId: string;
  topicId?: string;
  topic: string;
  channel?: string;
  audience?: string;
  tone?: string;
  jtbd?: string;
  factual?: boolean;
  mustInclude?: string[];
  mustAvoid?: string[];
  cta?: string;
  constraints?: string;
  newsWindowStart?: string;
  newsWindowEnd?: string;
  composableAssets?: {
    brandContext?: string;
    globalRules?: string;
    fewShotExamples?: string;
    authorProfile?: string;
    reviewChecklist?: string[];
  };
  /** Matches generation worker catalog (`GET /v1/llm/catalog`); omit to use default model for first configured provider. */
  llm?: { provider: 'gemini' | 'grok' | 'openrouter'; model: string };
  /**
   * Optional per-module model choices from the D1 `enrichment_*` settings, keyed by the module name
   * without the prefix (persona, emotion, psychology, persuasion, copywriting, storytelling,
   * image_strategy, vocabulary, trending). Modules not listed use the generation worker's default `llm`.
   */
  llmByModule?: Record<string, { provider: 'gemini' | 'grok' | 'openrouter'; model: string }>;
  newsResearchConfig?: unknown;
  skipImages?: boolean;
  imageGen?: { provider: string; model?: string };
  selectedImageId?: string;
  selectedImageUrlsJson?: string;
  /** 'carousel' asks the generation worker to also plan slides (Instagram carousel / LinkedIn document). Default 'single'. */
  format?: 'single' | 'carousel';
}

export interface TextVariant {
  index: number;
  label: string;
  text: string;
  /** Per-variant review emitted by the generation worker (passed through untouched). */
  review?: unknown;
  [extra: string]: unknown;
}

export interface ImageCandidate {
  id: string;
  url?: string;
  searchQuery?: string;
  generationPrompt?: string;
  visualBrief: string;
  score: number;
  variantIndex?: number;
}

export interface PerVariantImageCandidates {
  variantIndex: number;
  candidates: ImageCandidate[];
}

export interface GenWorkerGenerateResponse {
  runId: string;
  primaryPatternId: string;
  runnerUpPatternId: string;
  patternRationale: string;
  variants: TextVariant[];
  imageCandidates: ImageCandidate[];
  perVariantImageCandidates: PerVariantImageCandidates[];
  review: { passed: boolean; verdict: string; summary: string };
  /** Present only when request.format === 'carousel' and the channel supports it. */
  carouselPlans?: CarouselPlanEntry[];
  /** Non-fatal problems reported by the generation worker (passed through untouched). */
  warnings?: string[];
  trace: Record<string, unknown>;
  [extra: string]: unknown;
}

export async function callGenerationWorker(
  env: Env,
  req: GenWorkerGenerateRequest,
): Promise<GenWorkerGenerateResponse> {
  const baseUrl = String(env.GENERATION_WORKER_URL || '').trim().replace(/\/$/, '');
  if (!baseUrl && !env.GENERATION_WORKER) {
    throw new NotConfiguredError('GENERATION_WORKER_URL or GENERATION_WORKER service binding is not configured. Set it in Worker environment.');
  }
  const secret = String(env.GENERATION_WORKER_SECRET || '').trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) headers['Authorization'] = `Bearer ${secret}`;

  const endpoint = env.GENERATION_WORKER ? 'https://generation-worker/v1/generate' : `${baseUrl}/v1/generate`;
  console.log(`[callGenerationWorker] Calling ${endpoint} with topic="${req.topic}" channel="${req.channel}" using ${env.GENERATION_WORKER ? 'Service Binding' : 'HTTP fetch'}`);
  console.log(`[callGenerationWorker] Auth header set: ${headers['Authorization'] ? 'YES' : 'NO'}`);

  let response: Response;
  try {
    const fetcher = env.GENERATION_WORKER || globalThis;
    response = await fetcher.fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(req),
      signal: AbortSignal.timeout(120_000), // increased from 60s to 120s
    });
    console.log(`[callGenerationWorker] Response status: ${response.status}`);
  } catch (e) {
    console.log(`[callGenerationWorker] Fetch error: ${String(e)}`);
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      throw new UpstreamError('Draft generation took too long. Try again, or generate fewer things at once.', 'GENERATION_TIMEOUT', 504);
    }
    throw new ServiceUnavailableError('Could not reach the generation service. Try again in a moment.', 'GENERATION_WORKER_UNREACHABLE');
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    console.log(`[callGenerationWorker] Error response: ${text.slice(0, 300)}`);
    // The generation worker answers `{ error, requestId }`; show only its message, never the raw envelope.
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) detail = parsed.error.trim();
    } catch { /* not JSON: keep the raw text */ }
    if (response.status === 401 || response.status === 403) {
      // Shared-secret mismatch is a deployment problem, not the user's session (never surface as 401).
      throw new ConfigError('The generation service rejected the Worker\'s shared secret. Check GENERATION_WORKER_SECRET / WORKER_SHARED_SECRET.', 'GENERATION_WORKER_AUTH');
    }
    if (response.status === 400) {
      throw new UpstreamError(`The generation service rejected the request: ${detail.slice(0, 200)}`, 'GENERATION_BAD_REQUEST');
    }
    throw classifyLlmFailure(new Error(detail));
  }

  let result: GenWorkerGenerateResponse;
  try {
    result = await response.json() as GenWorkerGenerateResponse;
  } catch {
    throw new UpstreamError('The generation service returned an unreadable response. Try again.', 'GENERATION_BAD_RESPONSE');
  }
  if (!result || typeof result !== 'object' || !Array.isArray(result.variants)) {
    throw new UpstreamError('The generation service returned no variants. Try again.', 'GENERATION_BAD_RESPONSE');
  }
  if (result.carouselPlans !== undefined) {
    const plans = sanitizeCarouselPlans(result.carouselPlans);
    if (plans.length) result.carouselPlans = plans;
    else delete result.carouselPlans;
  }
  console.log(`[callGenerationWorker] Success - got variants count: ${result.variants.length}`);
  return result;
}

export function isGenerationWorkerConfigured(env: Env): boolean {
  return Boolean(env.GENERATION_WORKER) || Boolean(String(env.GENERATION_WORKER_URL || '').trim());
}

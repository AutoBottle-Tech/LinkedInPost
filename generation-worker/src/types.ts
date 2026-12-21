import { z } from 'zod';

// -- Env --------------------------------------------------------------------
export interface Env {
  GEN_DB: D1Database;
  GEMINI_API_KEY?: string;
  XAI_API_KEY?: string;
  /** Bearer secret every request must present. Required: when unset the worker refuses all requests (fail closed). */
  WORKER_SHARED_SECRET?: string;
  /** Local dev only: the exact string `true` lets requests through when WORKER_SHARED_SECRET is unset. Never set in production. */
  ALLOW_UNAUTHENTICATED_DEV?: string;
  /** Comma-separated browser origins allowed by CORS (`*` allows all). Unset = no CORS headers (service-to-service only). */
  ALLOWED_ORIGINS?: string;
  NEWSAPI_KEY?: string;
  GNEWS_API_KEY?: string;
  NEWSDATA_API_KEY?: string;
  SERPAPI_API_KEY?: string;
  PIXAZO_API_KEY?: string;
  SEEDANCE_API_KEY?: string;
  RESEARCHER_RSS_FEEDS?: string;
  OPENROUTER_API_KEY?: string;
  /** Optional upstream base-URL overrides (local fake upstreams). Unset = the real provider hosts. */
  GEMINI_API_BASE_URL?: string;
  XAI_API_BASE_URL?: string;
  OPENROUTER_API_BASE_URL?: string;
  SERPAPI_BASE_URL?: string;
  NEWSAPI_BASE_URL?: string;
  GNEWS_BASE_URL?: string;
  NEWSDATA_BASE_URL?: string;
  LLM_REQUEST_TIMEOUT_MS?: string;
  PIXAZO_BASE_URL?: string;
  SEEDANCE_BASE_URL?: string;
}

// -- Pattern pack -----------------------------------------------------------
export const PatternTagsSchema = z.object({
  channels: z.array(z.string()).default([]),
  audience: z.array(z.string()).default([]),
  tone: z.array(z.string()).default([]),
  jtbd: z.array(z.string()).default([]),
  factual: z.boolean().default(false),
});

export const PatternSchema = z.object({
  id: z.string().min(1),
  version: z.string().default('1.0.0'),
  name: z.string().min(1),
  tags: PatternTagsSchema,
  whenToUse: z.string().min(10, 'whenToUse must be descriptive (>=10 chars)'),
  outline: z.string().min(10),
  writerSnippet: z.string().min(5),
  fewShotLines: z.array(z.string()).default([]),
  maxPostChars: z.number().int().positive().optional(),
  imageHints: z.object({
    mood: z.string().default(''),
    searchKeywords: z.array(z.string()).default([]),
  }).optional(),
});

export const PatternPackSchema = z.object({
  packId: z.string().min(1),
  version: z.string().default('1.0.0'),
  description: z.string().default(''),
  patterns: z.array(PatternSchema).min(1),
});

export type PatternTags = z.infer<typeof PatternTagsSchema>;
export type Pattern = z.infer<typeof PatternSchema>;
export type PatternPack = z.infer<typeof PatternPackSchema>;

// -- RequirementReport ------------------------------------------------------
export const RequirementReportSchema = z.object({
  channel: z.string().min(1),
  audience: z.string().default(''),
  tone: z.string().default(''),
  jtbd: z.string().default(''),
  factual: z.boolean().default(false),
  mustInclude: z.array(z.string()).default([]),
  mustAvoid: z.array(z.string()).default([]),
  cta: z.string().default(''),
  topic: z.string().default(''),
  contentSummary: z.string().default(''),
  /** The only URL the review step lets a variant link to (see players/review.ts). */
  optionalUrl: z.string().optional(),
  /** Built-in persona id (e.g. `startup-founder`); wins over fuzzy matching on `audience` (see modules/persona). */
  personaId: z.string().optional(),
  constraints: z.string().default(''),
});

export type RequirementReport = z.infer<typeof RequirementReportSchema>;

// -- ComposableAssets -------------------------------------------------------
export const ComposableAssetsSchema = z.object({
  brandContext: z.string().max(8000).default(''),
  globalRules: z.string().max(8000).default(''),
  fewShotExamples: z.string().max(16000).default(''),
  reviewChecklist: z.array(z.string().max(500)).max(50).default([]),
  authorProfile: z.string().max(8000).default(''),
});

export type ComposableAssets = z.infer<typeof ComposableAssetsSchema>;

// -- Generation request/response --------------------------------------------
/**
 * News research config as sent by the main worker. Lenient (the researcher normalises it) but bounded so a
 * request cannot smuggle an arbitrarily large or deeply nested blob through.
 */
export const NewsResearchConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    apis: z.record(z.string().max(40), z.boolean()).optional(),
    rssFeeds: z
      .array(
        z
          .object({
            id: z.string().max(200),
            url: z.string().max(2048),
            label: z.string().max(200).optional(),
            enabled: z.boolean(),
          })
          .passthrough(),
      )
      .max(40)
      .optional(),
  })
  .passthrough();

const LlmOverrideSchema = z.object({
  provider: z.enum(['gemini', 'grok', 'openrouter']),
  model: z.string().min(1).max(200),
});

export const GenerateRequestSchema = z.object({
  spreadsheetId: z.string().max(200).default(''),
  topic: z.string().min(1).max(500),
  channel: z.string().max(40).default('linkedin'),
  audience: z.string().max(300).default(''),
  tone: z.string().max(200).default(''),
  jtbd: z.string().max(300).default(''),
  factual: z.boolean().default(false),
  mustInclude: z.array(z.string().max(200)).max(20).default([]),
  mustAvoid: z.array(z.string().max(200)).max(20).default([]),
  cta: z.string().max(500).default(''),
  optionalUrl: z.string().max(2000).optional(),
  constraints: z.string().max(2000).default(''),
  newsWindowStart: z.string().max(40).optional(),
  newsWindowEnd: z.string().max(40).optional(),
  newsResearchConfig: NewsResearchConfigSchema.optional(),
  composableAssets: ComposableAssetsSchema.optional(),
  preferPatternId: z.string().max(100).optional(),
  /** Optional override; otherwise first model from provider catalog (same as dashboard listLlmModels). */
  llm: LlmOverrideSchema.optional(),
  /**
   * Optional per-module model overrides, keyed by module name. Accepted and bounded for wire compatibility with the
   * main worker; the pipeline currently routes every module through `llm` / the catalog default.
   */
  llmByModule: z.record(z.string().max(60), LlmOverrideSchema).refine((r) => Object.keys(r).length <= 20, 'at most 20 module overrides').optional(),
  skipImages: z.boolean().optional(),
  /** 'carousel' additionally plans slide structure (Instagram carousel / LinkedIn document). */
  format: z.enum(['single', 'carousel']).default('single'),
  /** Built-in persona id (e.g. `startup-founder`). Wired into the persona enrichment module via RequirementReport. */
  personaId: z.string().max(100).optional(),
  imageGen: z.object({
    provider: z.enum(['pixazo', 'gemini', 'seedance']).default('pixazo'),
    model: z.string().max(200).optional(),
  }).optional(),
});

export type GenerateRequest = z.infer<typeof GenerateRequestSchema>;

export type ImageGenProvider = 'pixazo' | 'gemini' | 'seedance';

export interface TextVariant {
  index: number;
  label: string;
  text: string;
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

export interface ReviewResult {
  passed: boolean;
  verdict: 'pass' | 'flag' | 'block';
  issues: string[];
  summary: string;
}

export interface GenerateResponse {
  runId: string;
  requirementReport: RequirementReport;
  primaryPatternId: string;
  runnerUpPatternId: string;
  patternRationale: string;
  variants: TextVariant[];
  imageCandidates: ImageCandidate[];
  perVariantImageCandidates: PerVariantImageCandidates[];
  review: ReviewResult;
  /** Present only when request.format === 'carousel' and the channel supports it. */
  carouselPlans?: Array<{ variantIndex: number; plan: import('./players/carousel').CarouselPlan }>;
  /** Non-fatal issues (e.g. research returned nothing). Additive; absent when empty. */
  warnings?: string[];
  trace: Record<string, unknown>;
}

// -- Feedback ---------------------------------------------------------------
export const FeedbackRequestSchema = z.object({
  runId: z.string().min(1).max(100),
  selectedVariantIndex: z.number().int().min(0).max(1000).optional(),
  finalText: z.string().max(20000).default(''),
  selectedImageId: z.string().max(200).default(''),
  notes: z.string().max(5000).default(''),
});

export type FeedbackRequest = z.infer<typeof FeedbackRequestSchema>;

// -- SuggestPattern ---------------------------------------------------------
export const SuggestPatternRequestSchema = z.object({
  topic: z.string().min(1).max(500),
  channel: z.string().max(40).default('linkedin'),
  audience: z.string().max(300).default(''),
  tone: z.string().max(200).default(''),
  jtbd: z.string().max(300).default(''),
  factual: z.boolean().default(false),
  contentSummary: z.string().max(2000).default(''),
});

export type SuggestPatternRequest = z.infer<typeof SuggestPatternRequestSchema>;

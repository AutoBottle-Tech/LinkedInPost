import type { BotConfig, BotConfigUpdate, GoogleModelOption, LlmProviderId, LlmSettingKey } from './configService';
import { normalizeBotConfig } from './configService';
import type { ChannelId } from '../integrations/channels';
import type { DraftPreviewSelection, SheetRow } from './sheets';
import type { ContentReviewReport } from '../features/content-review/types';

export interface SocialIntegration {
  provider: string;
  internalId: string;
  displayName: string;
  profilePicture: string;
  needsReauth: boolean;
  connectedAt: string;
}

export interface SpreadsheetStatus {
  accessible: boolean;
  title: string;
}

export interface AppSession {
  email: string;
  isAdmin: boolean;
  config: BotConfig;
  onboardingCompleted: boolean;
  integrations: SocialIntegration[];
}

export interface PublishContentRequest {
  row: SheetRow;
  channel: ChannelId;
  recipientId?: string;
  message: string;
  imageUrl?: string;
  /** When set, takes precedence over single `imageUrl` / row columns for publishing. */
  imageUrls?: string[];
  /** Optional per-image alt text aligned by index with `imageUrls`; blank entries use the derived fallback. */
  altTexts?: string[];
  /** LinkedIn only: public URL of a PDF to publish as a native document carousel (takes precedence over images). */
  documentUrl?: string;
  documentTitle?: string;
}

export interface PublishContentResult {
  success: true;
  channel: ChannelId;
  recipientId: string | null;
  messageId: string | null;
  deliveryMode: 'queued' | 'sent';
  mediaMode: 'image' | 'text';
  /** Present when `deliveryMode === 'queued'` (future `postTime` armed on the worker). */
  scheduledTime?: string;
}

export interface CancelScheduledPublishRequest {
  topicId: string;
  scheduledTime: string;
  channel?: ChannelId;
}

export interface CancelScheduledPublishResult {
  success: true;
  cancelled: boolean;
}

/** Payload item for campaign bulk import (worker coerces to sheet rows). */
export interface BulkImportCampaignPostPayload {
  topicId: string;
  topic: string;
  date: string;
  status?: string;
  variant1?: string;
  variant2?: string;
  variant3?: string;
  variant4?: string;
  body?: string;
  variants?: string[];
  postTime?: string;
  topicGenerationRules?: string;
  generationTemplateId?: string;
  selectedText?: string;
  selectedImageId?: string;
  selectedImageUrlsJson?: string;
}

export interface BulkImportCampaignResult {
  success: true;
  imported: number;
}

export interface OAuthStartResult {
  authorizationUrl: string;
  callbackOrigin: string;
}

export type OAuthProvider = 'instagram' | 'linkedin' | 'whatsapp' | 'gmail';

export interface WhatsAppPhoneOption {
  businessAccountId: string;
  businessAccountName: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
}

export interface TelegramChatVerificationResult {
  chatId: string;
  title: string;
  username: string;
  type: string;
}

export interface DraftImageListResult {
  imageUrls: string[];
}

export interface DraftImageUploadResult {
  imageUrl: string;
}

export interface DraftDocumentUploadResult {
  documentUrl: string;
}

export interface DraftImagePromoteResult {
  imageUrl: string;
}

export type GenerationScope = 'selection' | 'whole-post';

export interface TextSelectionRange {
  start: number;
  end: number;
  text: string;
}

export interface ResearchArticleRef {
  title: string;
  url: string;
  source: string;
  publishedAt?: string;
  snippet: string;
}

export interface NewsResearchSearchPayload {
  topicId: string;
  topic: string;
  date: string;
  windowStart: string;
  windowEnd: string;
  customQuery?: string;
}

export type NewsApiProviderId = 'rss' | 'newsapi' | 'gnews' | 'newsdata' | 'serpapi_news';

export interface ResearchArticleHit {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  snippet: string;
  provider: NewsApiProviderId;
}

export interface NewsResearchSearchResult {
  articles: ResearchArticleHit[];
  dedupedCount: number;
  providersUsed: NewsApiProviderId[];
  warnings: string[];
}

export interface NewsResearchHistoryItem {
  id: string;
  topicId: string;
  fetchedAt: string;
  windowStart: string;
  windowEnd: string;
  customQuery: string;
  providersSummary: string;
  articleCount: number;
  dedupeRemoved: string;
}

export interface NewsResearchSnapshotDetail {
  id: string;
  topicId: string;
  fetchedAt: string;
  windowStart: string;
  windowEnd: string;
  customQuery: string;
  providersSummary: string;
  dedupeRemoved: string;
  articles: unknown[];
}

export interface GenerationRequest {
  row: SheetRow;
  editorText: string;
  scope: GenerationScope;
  selection: TextSelectionRange | null;
  instruction?: string;
  googleModel?: string;
  llm?: { provider: LlmProviderId; model: string };
  researchArticles?: ResearchArticleRef[];
  /** 'carousel' asks the backend to also plan slides (response field `carouselPlans`). */
  format?: 'single' | 'carousel';
}

export interface RunContentReviewRequest {
  row: SheetRow;
  editorText: string;
  selectedImageUrls: string[];
  /** Effective delivery channel for prompt context (e.g. linkedin). */
  deliveryChannel?: string;
}

export type { ContentReviewReport };

export interface GenWorkerGenerateRequest {
  topicId: string;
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
  /** Matches generation worker catalog; forwarded by the API worker. */
  llm?: { provider: LlmProviderId; model: string };
  newsResearchConfig?: unknown;
  composableAssets?: {
    brandContext?: string;
    globalRules?: string;
    fewShotExamples?: string;
    reviewChecklist?: string[];
    authorProfile?: string;
  };
  skipImages?: boolean;
  /** Optional pattern to prefer over the automatic selection. */
  preferPatternId?: string;
  /** Optional image generation provider override (used by the dedicated "Generate images" action). */
  imageGen?: { provider: 'pixazo' | 'gemini' | 'seedance'; model?: string };
  selectedImageId?: string;
  selectedImageUrlsJson?: string;
}

export type ReviewVerdict = 'pass' | 'flag' | 'block';

export interface ReviewIssue {
  code?: string;
  severity?: 'info' | 'warn' | 'block';
  message: string;
}

/** Per-variant review attached by the generation worker (optional: older workers omit it). */
export interface VariantReview {
  status: ReviewVerdict;
  issues: ReviewIssue[];
}

export interface TextVariant {
  index: number;
  label: string;
  text: string;
  review?: VariantReview;
}

export interface ImageCandidate {
  id: string;
  /** Only candidates with a url are usable; the UI ignores candidates without one. */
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
  imageCandidates?: ImageCandidate[];
  perVariantImageCandidates?: PerVariantImageCandidates[];
  review: {
    passed: boolean;
    verdict: string;
    summary: string;
    issues?: string[];
    counts?: { pass: number; flag: number; block: number };
  };
  /** Non-fatal notices (e.g. "No image provider configured"). Optional: older workers omit it. */
  warnings?: string[];
}

/** Stable `GenerateResponse` alias (review, warnings, imageCandidates are typed above). */
export type GenerateResponse = GenWorkerGenerateResponse;

export interface QuickChangePreviewResult {
  scope: GenerationScope;
  model: string;
  llmProvider?: LlmProviderId;
  selection: TextSelectionRange | null;
  replacementText: string;
  fullText: string;
}

export interface VariantPreviewResult {
  id: string;
  label: string;
  replacementText: string;
  fullText: string;
}

export interface VariantsPreviewResponse {
  scope: GenerationScope;
  model: string;
  llmProvider?: LlmProviderId;
  selection: TextSelectionRange | null;
  variants: VariantPreviewResult[];
  /** Present only when the request asked for `format: 'carousel'` and the backend supports it. */
  carouselPlans?: CarouselPlanResult[];
}

export interface CarouselPlanResult {
  variantIndex: number;
  plan: {
    channel: string;
    slides: Array<{ index?: number; role?: string; headline: string; body: string; altText: string }>;
    caption: string;
    source?: 'llm' | 'fallback';
  };
}

export interface PostTemplate {
  id: string;
  name: string;
  rules: string;
}

/**
 * ContentPattern extends PostTemplate with channel and usage metadata.
 * The worker may return these fields if stored; otherwise they are optional.
 */
export interface ContentPattern extends PostTemplate {
  /** Optional delivery channel this pattern is optimised for (e.g. 'linkedin'). */
  deliveryChannel?: string;
  /** Tags for categorisation (e.g. ['thought-leadership', 'short-form']). */
  tags?: string[];
  /** Human-readable guidance on when to use this pattern. */
  whenToUse?: string;
}

export interface GenerationRulesVersion {
  savedAt: string;
  savedBy: string;
  text: string;
}

export interface UsageSummaryRow {
  date: string;
  provider: string;
  model: string;
  user_id: string;
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_cost_usd: number;
}

export interface GenerationRulesHistoryResult {
  versions: GenerationRulesVersion[];
  current: string;
}

export interface TenantSettingsRow {
  id: string;
  display_name: string;
  avatar_url: string;
  user_rules: string;
  user_who_am_i: string;
}

export interface AdminTenantSettingsResult {
  tenants: TenantSettingsRow[];
}

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
  /** Stable machine-readable code from the worker (e.g. UNAUTHORIZED, REAUTH_REQUIRED). */
  code?: string;
}

/** Error thrown for non-2xx / `ok:false` worker responses. Carries HTTP status and worker error code. */
const UNUSABLE_AI_RESPONSE_MESSAGE = 'The AI returned a response that could not be used. Try again.';

/**
 * Validates a variants-preview payload at the API boundary: variants that are not objects, or whose texts are not
 * strings, are dropped (never rendered); a payload with no usable variant is reported as an unusable AI response.
 */
export function normalizeVariantsPreview(raw: unknown): VariantsPreviewResponse {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<VariantsPreviewResponse>;
  const variants: VariantPreviewResult[] = (Array.isArray(r.variants) ? r.variants : [])
    .filter(
      (v): v is VariantPreviewResult =>
        Boolean(v) && typeof v === 'object' && typeof v.replacementText === 'string' && typeof v.fullText === 'string',
    )
    .map((v, i) => ({
      id: typeof v.id === 'string' && v.id ? v.id : `variant-${i + 1}`,
      label: typeof v.label === 'string' && v.label ? v.label : `Option ${i + 1}`,
      replacementText: v.replacementText,
      fullText: v.fullText,
    }));
  if (variants.length === 0) {
    throw new ApiError(UNUSABLE_AI_RESPONSE_MESSAGE, { code: 'LLM_BAD_OUTPUT' });
  }
  return {
    scope: r.scope ?? 'whole-post',
    model: typeof r.model === 'string' ? r.model : '',
    llmProvider: r.llmProvider,
    selection: r.selection ?? null,
    variants,
  };
}

export class ApiError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, options: { status?: number; code?: string } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
  }
}

const AUTH_ERROR_PATTERN = /unauthorized|invalid token|expired|sign in again|not allowed/i;

function formatBackendConnectionError(endpointUrl: string): string {
  let host = endpointUrl || 'the configured backend URL';
  if (endpointUrl) {
    try {
      host = new URL(endpointUrl).host;
    } catch {
      host = endpointUrl;
    }
  }
  return `Failed to reach the backend at ${host}. The URL may point to a static site instead of the Cloudflare Worker, or the Worker CORS allowlist may not include this site.`;
}

/** Explains fetch() rejection (network, mixed content, extensions) — CORS is only one possibility. */
function formatFetchNetworkFailure(endpointUrl: string, reason: unknown): string {
  const base = formatBackendConnectionError(endpointUrl);
  const bits: string[] = [base];
  if (reason instanceof Error && reason.message) {
    bits.push(`Browser reported: ${reason.message}`);
  }
  try {
    const pageHttps =
      typeof globalThis !== 'undefined' &&
      'location' in globalThis &&
      globalThis.location?.protocol === 'https:';
    const u = new URL(endpointUrl);
    const local = /^(localhost|127\.0\.0\.1)$/i.test(u.hostname);
    if (pageHttps && u.protocol === 'http:' && !local) {
      bits.push(
        'This page is HTTPS but the worker URL uses http:// — mixed content is blocked. Set VITE_WORKER_URL to https://… and rebuild.',
      );
    }
    if (
      typeof globalThis !== 'undefined' &&
      'location' in globalThis &&
      globalThis.location?.hostname &&
      globalThis.location?.origin
    ) {
      const loc = globalThis.location;
      const pageIsLocalDev = /^(localhost|127\.0\.0\.1)$/i.test(loc.hostname);
      const workerIsRemote = !/^(localhost|127\.0\.0\.1)$/i.test(u.hostname);
      if (pageIsLocalDev && workerIsRemote) {
        bits.push(
          `If this is CORS, add ${loc.origin} to the Worker environment variable CORS_ALLOWED_ORIGINS (exact scheme, host, and port), redeploy, and include http://127.0.0.1:5174 if you open the app via 127.0.0.1 instead of localhost.`,
        );
      }
    }
  } catch {
    /* ignore */
  }
  bits.push('If the worker URL is correct, check ad blockers, privacy extensions, and VPN/firewall rules for *.workers.dev.');
  return bits.join(' ');
}

export function isAuthErrorMessage(message: string): boolean {
  return AUTH_ERROR_PATTERN.test(message);
}

/**
 * True when the error means the Google session is no longer valid (re-login required).
 * Prefers the HTTP status / worker code; falls back to the legacy message pattern only
 * for errors that carry no status (e.g. thrown outside `BackendApi.post`).
 */
export function isUnauthorizedError(error: unknown): boolean {
  if (error instanceof ApiError && (error.status !== undefined || error.code !== undefined)) {
    return error.status === 401 || error.code === 'UNAUTHORIZED';
  }
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return Boolean(message) && isAuthErrorMessage(message);
}

/** True when a provider token (LinkedIn, Instagram, Gmail, ...) expired and the channel must be reconnected. */
export function isReauthRequiredError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'REAUTH_REQUIRED';
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asFiniteNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Defensive shape normalizers: partial/legacy API responses must never crash pages. */
export function normalizeUsageSummaryRows(raw: unknown): UsageSummaryRow[] {
  return asArray<Record<string, unknown>>(raw)
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      date: asString(r.date),
      provider: asString(r.provider),
      model: asString(r.model),
      user_id: asString(r.user_id),
      calls: asFiniteNumber(r.calls),
      prompt_tokens: asFiniteNumber(r.prompt_tokens),
      completion_tokens: asFiniteNumber(r.completion_tokens),
      estimated_cost_usd: asFiniteNumber(r.estimated_cost_usd),
    }));
}

export function normalizeGenerationRulesHistory(raw: unknown): GenerationRulesHistoryResult {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const versions = asArray<Record<string, unknown>>(obj.versions)
    .filter((v) => Boolean(v) && typeof v === 'object')
    .map((v) => ({ savedAt: asString(v.savedAt), savedBy: asString(v.savedBy), text: asString(v.text) }));
  return { versions, current: asString(obj.current) };
}

export function normalizeModelOptions(raw: unknown): GoogleModelOption[] {
  return asArray<GoogleModelOption>(raw).filter(
    (m) => Boolean(m) && typeof m === 'object' && typeof (m as { id?: unknown }).id === 'string',
  );
}

const SHEET_ROW_STRING_KEYS = [
  'topic', 'date', 'status', 'variant1', 'variant2', 'variant3', 'variant4',
  'imageLink1', 'imageLink2', 'imageLink3', 'imageLink4', 'selectedText', 'selectedImageId', 'postTime',
] as const;

export function normalizeSheetRows(raw: unknown): SheetRow[] {
  return asArray<Record<string, unknown>>(raw)
    .filter((r) => Boolean(r) && typeof r === 'object')
    .map((r) => {
      const row = { ...r } as Record<string, unknown>;
      for (const key of SHEET_ROW_STRING_KEYS) {
        if (typeof row[key] !== 'string') row[key] = row[key] == null ? '' : String(row[key]);
      }
      row.topicId = row.topicId == null ? '' : String(row.topicId);
      if (typeof row.rowIndex !== 'number') row.rowIndex = Number(row.rowIndex) || 0;
      return row as unknown as SheetRow;
    });
}

/**
 * API is always POST JSON at the worker origin; strip accidental paths (e.g. `/topics`) from env.
 * Relative values (e.g. `/topics`) are rejected — they would POST to the frontend host and 404.
 */
export function normalizeWorkerApiUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/$/, '');
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return '';
    }
    return u.origin;
  } catch {
    return '';
  }
}

export type RenderJobStatus = 'queued' | 'rendering' | 'qa_failed' | 'ready' | 'approved' | 'published' | 'failed';
export type VideoChannel = 'instagram' | 'linkedin' | 'telegram' | 'whatsapp';

export interface RenderJobOutput {
  file: string;
  bytes: number;
  sha256: string;
  signed_url?: string;
}

export interface RenderJob {
  jobId: string;
  scriptId: string;
  status: RenderJobStatus;
  attempts: number;
  ghaRunId: string;
  outputs: Record<string, RenderJobOutput> | null;
  qa: { passed: boolean; failed: string[]; checks: Array<{ name: string; passed: boolean; detail: string; severity: string }> } | null;
  publish: Partial<Record<VideoChannel, { status: 'published' | 'failed'; id?: string | null; error?: string }>> | null;
  error: string;
  createdAt: string;
  updatedAt: string;
}

export interface RenderPublishChannel {
  channel: VideoChannel;
  caption: string;
  recipientId?: string;
}

export class BackendApi {
  private endpointUrl: string;

  constructor(endpointUrl: string = import.meta.env.VITE_WORKER_URL || '') {
    this.endpointUrl = normalizeWorkerApiUrl(endpointUrl);
  }

  isConfigured(): boolean {
    return Boolean(this.endpointUrl);
  }

  private async post<T>(action: string, idToken: string, payload: Record<string, unknown> = {}): Promise<T> {
    if (!this.endpointUrl) {
      throw new Error('Missing VITE_WORKER_URL. Add your deployed Cloudflare Worker URL to the frontend environment.');
    }

    let response: Response;
    try {
      response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action,
          idToken,
          payload,
        }),
      });
    } catch (reason) {
      throw new Error(formatFetchNetworkFailure(this.endpointUrl, reason));
    }

    let parsed: ApiEnvelope<T>;
    try {
      parsed = (await response.json()) as ApiEnvelope<T>;
    } catch {
      if (response.status === 401) {
        throw new ApiError('Unauthorized: your session expired. Please sign in again.', {
          status: response.status,
          code: 'UNAUTHORIZED',
        });
      }
      if (response.status >= 500) {
        throw new ApiError(
          `The backend is temporarily unavailable (status ${response.status}). Please try again in a moment.`,
          { status: response.status },
        );
      }
      throw new ApiError(
        'The backend returned HTML or another non-JSON response. The configured URL is likely serving a static site instead of the Cloudflare Worker API.',
        { status: response.status },
      );
    }

    if (!response.ok || !parsed.ok || parsed.data === undefined) {
      throw new ApiError(
        parsed.error ||
          (response.status === 401
            ? 'Unauthorized: your session expired. Please sign in again.'
            : `Request failed with status ${response.status}.`),
        {
          status: response.status,
          code: parsed.code ?? (response.status === 401 ? 'UNAUTHORIZED' : undefined),
        },
      );
    }

    return parsed.data;
  }

  private async postForBlob(action: string, idToken: string, payload: Record<string, unknown> = {}): Promise<Blob> {
    if (!this.endpointUrl) {
      throw new Error('Missing VITE_WORKER_URL. Add your deployed Cloudflare Worker URL to the frontend environment.');
    }

    let response: Response;
    try {
      response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action,
          idToken,
          payload,
        }),
      });
    } catch (reason) {
      throw new Error(formatFetchNetworkFailure(this.endpointUrl, reason));
    }

    if (!response.ok) {
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const parsed = (await response.json()) as ApiEnvelope<never>;
        throw new ApiError(parsed.error || `Request failed with status ${response.status}.`, {
          status: response.status,
          code: parsed.code,
        });
      }

      throw new ApiError((await response.text()) || `Request failed with status ${response.status}.`, {
        status: response.status,
      });
    }

    return response.blob();
  }

  async bootstrap(idToken: string): Promise<AppSession> {
    const session = await this.post<AppSession>('bootstrap', idToken);
    return {
      ...session,
      config: normalizeBotConfig(session.config),
    };
  }

  async getRows(idToken: string): Promise<SheetRow[]> {
    return normalizeSheetRows(await this.post<unknown>('getRows', idToken));
  }

  async generateQuickChange(idToken: string, request: GenerationRequest): Promise<QuickChangePreviewResult> {
    const raw = await this.post<QuickChangePreviewResult>('generateQuickChange', idToken, { ...request });
    if (!raw || typeof raw !== 'object' || typeof raw.replacementText !== 'string' || typeof raw.fullText !== 'string') {
      throw new ApiError(UNUSABLE_AI_RESPONSE_MESSAGE, { code: 'LLM_BAD_OUTPUT' });
    }
    return raw;
  }

  async generateVariantsPreview(idToken: string, request: GenerationRequest): Promise<VariantsPreviewResponse> {
    const raw = await this.post<VariantsPreviewResponse>('generateVariantsPreview', idToken, { ...request });
    return normalizeVariantsPreview(raw);
  }

  /** Asks for slide plans; resolves to [] when the backend does not return `carouselPlans`. */
  async generateCarouselPlans(idToken: string, request: GenerationRequest): Promise<CarouselPlanResult[]> {
    const res = await this.post<VariantsPreviewResponse>('generateVariantsPreview', idToken, { ...request, format: 'carousel' });
    return Array.isArray(res.carouselPlans) ? res.carouselPlans : [];
  }

  /** Persists carousel plans on the topic row so slides survive reloads and other devices. */
  async saveCarouselPlans(idToken: string, topicId: string, carouselPlans: CarouselPlanResult[]): Promise<SheetRow> {
    return this.post<SheetRow>('saveCarouselPlans', idToken, { topicId, carouselPlans });
  }

  async runContentReview(idToken: string, body: RunContentReviewRequest): Promise<ContentReviewReport> {
    return this.post<ContentReviewReport>('runContentReview', idToken, {
      row: body.row,
      editorText: body.editorText,
      selectedImageUrls: body.selectedImageUrls,
      deliveryChannel: body.deliveryChannel,
    });
  }

  async searchNewsResearch(idToken: string, payload: NewsResearchSearchPayload): Promise<NewsResearchSearchResult> {
    return this.post<NewsResearchSearchResult>('searchNewsResearch', idToken, { ...payload });
  }

  async listNewsResearchHistory(idToken: string, topicId: string, limit = 20): Promise<NewsResearchHistoryItem[]> {
    return this.post<NewsResearchHistoryItem[]>('listNewsResearchHistory', idToken, { topicId, limit });
  }

  async getNewsResearchSnapshot(idToken: string, id: string): Promise<NewsResearchSnapshotDetail> {
    return this.post<NewsResearchSnapshotDetail>('getNewsResearchSnapshot', idToken, { id });
  }

  async saveDraftVariants(
    idToken: string,
    row: SheetRow,
    variants: string[],
    previewSelection?: DraftPreviewSelection,
  ): Promise<SheetRow> {
    return this.post<SheetRow>('saveDraftVariants', idToken, {
      row,
      variants,
      ...(previewSelection ? { previewSelection } : {}),
    });
  }

  async saveTopicGenerationRules(idToken: string, row: SheetRow, topicRules: string): Promise<SheetRow> {
    return this.post<SheetRow>('saveTopicGenerationRules', idToken, {
      row,
      topicRules,
    });
  }

  async listPostTemplates(idToken: string): Promise<PostTemplate[]> {
    return this.post<PostTemplate[]>('listPostTemplates', idToken);
  }

  async createPostTemplate(idToken: string, name: string, rules: string): Promise<PostTemplate> {
    return this.post<PostTemplate>('createPostTemplate', idToken, { name, rules });
  }

  async updatePostTemplate(idToken: string, templateId: string, name: string, rules: string): Promise<PostTemplate> {
    return this.post<PostTemplate>('updatePostTemplate', idToken, { templateId, name, rules });
  }

  async deletePostTemplate(idToken: string, templateId: string): Promise<void> {
    await this.post<{ success: true }>('deletePostTemplate', idToken, { templateId });
  }

  async saveGenerationTemplateId(idToken: string, row: SheetRow, generationTemplateId: string): Promise<SheetRow> {
    return this.post<SheetRow>('saveGenerationTemplateId', idToken, {
      row,
      generationTemplateId,
    });
  }

  /** List content patterns (enriched PostTemplates with channel/tag/whenToUse metadata). */
  async listPatterns(idToken: string): Promise<ContentPattern[]> {
    return this.post<ContentPattern[]>('listPatterns', idToken);
  }

  /**
   * Assign a pattern to a row (persists generationTemplateId).
   * Falls back to saveGenerationTemplateId action when listPatterns is not yet wired on the worker.
   */
  async assignPattern(idToken: string, row: SheetRow, patternId: string): Promise<SheetRow> {
    return this.post<SheetRow>('assignPattern', idToken, { row, patternId });
  }

  async saveTopicDeliveryPreferences(
    idToken: string,
    row: SheetRow,
    prefs: { topicDeliveryChannel?: string; topicGenerationModel?: string },
  ): Promise<SheetRow> {
    return this.post<SheetRow>('saveTopicDeliveryPreferences', idToken, {
      row,
      ...prefs,
    });
  }

  async getGenerationRulesHistory(idToken: string): Promise<GenerationRulesHistoryResult> {
    return normalizeGenerationRulesHistory(await this.post<unknown>('getGenerationRulesHistory', idToken));
  }

  async saveUserSettings(idToken: string, settings: { userRules?: string; userWhoAmI?: string }): Promise<{ ok: true }> {
    return this.post<{ ok: true }>('saveUserSettings', idToken, settings as Record<string, unknown>);
  }

  async adminListTenantSettings(idToken: string): Promise<AdminTenantSettingsResult> {
    return this.post<AdminTenantSettingsResult>('adminListTenantSettings', idToken);
  }

  async getGoogleModels(idToken: string): Promise<GoogleModelOption[]> {
    return normalizeModelOptions(await this.post<unknown>('getGoogleModels', idToken));
  }

  async listLlmModels(idToken: string, provider: LlmProviderId): Promise<GoogleModelOption[]> {
    return normalizeModelOptions(await this.post<unknown>('listLlmModels', idToken, { provider }));
  }

  /**
   * Fetches the full LLM provider catalog from the worker, including available providers,
   * their models, and static fallbacks. Throws on RPC failure; callers should handle with
   * try/catch and fall back to static defaults if needed.
   */
  async getLlmProviderCatalog(idToken: string): Promise<{
    providers: Array<{ id: LlmProviderId; name: string; models: GoogleModelOption[] }>;
    staticFallbacks: Record<LlmProviderId, GoogleModelOption[]>;
  }> {
    return this.post<{
      providers: Array<{ id: LlmProviderId; name: string; models: GoogleModelOption[] }>;
      staticFallbacks: Record<LlmProviderId, GoogleModelOption[]>;
    }>('getLlmProviderCatalog', idToken);
  }

  async addTopic(idToken: string, topic: string): Promise<void> {
    await this.post<{ success: true }>('addTopic', idToken, { topic });
  }

  /** One field per post; optional fields omitted when empty. Sent to `bulkImportCampaign`. */
  async bulkImportCampaign(
    idToken: string,
    posts: BulkImportCampaignPostPayload[],
  ): Promise<BulkImportCampaignResult> {
    return this.post<BulkImportCampaignResult>('bulkImportCampaign', idToken, { posts });
  }

  async updateRowStatus(
    idToken: string,
    row: SheetRow,
    status: string,
    selectedText = '',
    selectedImageId = '',
    postTime = '',
    emailTo = '',
    emailCc = '',
    emailBcc = '',
    emailSubject = '',
    selectedImageUrlsJson = '',
  ): Promise<void> {
    await this.post<{ success: true }>('updateRowStatus', idToken, {
      row,
      status,
      selectedText,
      selectedImageId,
      postTime,
      emailTo,
      emailCc,
      emailBcc,
      emailSubject,
      selectedImageUrlsJson,
    });
  }

  async saveEmailFields(
    idToken: string,
    row: SheetRow,
    emailTo: string,
    emailCc: string,
    emailBcc: string,
    emailSubject: string,
  ): Promise<void> {
    await this.post<{ success: true }>('saveEmailFields', idToken, {
      row,
      emailTo,
      emailCc,
      emailBcc,
      emailSubject,
    });
  }

  async createDraftFromPublished(
    idToken: string,
    row: SheetRow,
    selectedText: string,
    selectedImageId: string,
    postTime: string,
    emailTo: string,
    emailCc: string,
    emailBcc: string,
    emailSubject: string,
    selectedImageUrlsJson = '',
  ): Promise<{ success: true; topicId: string }> {
    return this.post<{ success: true; topicId: string }>('createDraftFromPublished', idToken, {
      row,
      selectedText,
      selectedImageId,
      postTime,
      emailTo,
      emailCc,
      emailBcc,
      emailSubject,
      selectedImageUrlsJson,
    });
  }

  async updatePostSchedule(
    idToken: string,
    row: SheetRow,
    postTime: string,
  ): Promise<void> {
    await this.post<{ success: true }>('updatePostSchedule', idToken, {
      row,
      postTime,
    });
  }

  async deleteRow(idToken: string, row: SheetRow): Promise<void> {
    await this.post<{ success: true }>('deleteRow', idToken, { row });
  }

  async saveConfig(idToken: string, config: BotConfigUpdate): Promise<BotConfig> {
    const saved = await this.post<BotConfig>('saveConfig', idToken, { ...config });
    return normalizeBotConfig(saved);
  }

  /** `returnUrl` (same origin) is where the worker sends the browser when the popup was blocked. */
  async startInstagramAuth(idToken: string, returnUrl?: string): Promise<OAuthStartResult> {
    return this.post<OAuthStartResult>('startInstagramAuth', idToken, returnUrl ? { returnUrl } : {});
  }

  /** `returnUrl` (same origin) is where the worker sends the browser when the popup was blocked. */
  async startLinkedInAuth(idToken: string, returnUrl?: string): Promise<OAuthStartResult> {
    return this.post<OAuthStartResult>('startLinkedInAuth', idToken, returnUrl ? { returnUrl } : {});
  }

  async startWhatsAppAuth(idToken: string, returnUrl?: string): Promise<OAuthStartResult> {
    return this.post<OAuthStartResult>('startWhatsAppAuth', idToken, returnUrl ? { returnUrl } : {});
  }

  /** `returnUrl` (same origin) is where the worker sends the browser when the popup was blocked. */
  async startGmailAuth(idToken: string, returnUrl?: string): Promise<OAuthStartResult> {
    return this.post<OAuthStartResult>('startGmailAuth', idToken, returnUrl ? { returnUrl } : {});
  }

  async disconnectChannelAuth(idToken: string, provider: OAuthProvider): Promise<BotConfig> {
    const saved = await this.post<BotConfig>('disconnectChannelAuth', idToken, { provider });
    return normalizeBotConfig(saved);
  }

  async completeWhatsAppConnection(idToken: string, connectionId: string, phoneNumberId: string): Promise<BotConfig> {
    const saved = await this.post<BotConfig>('completeWhatsAppConnection', idToken, {
      connectionId,
      phoneNumberId,
    });
    return normalizeBotConfig(saved);
  }

  async verifyTelegramChat(idToken: string, chatId: string, botToken?: string): Promise<TelegramChatVerificationResult> {
    return this.post<TelegramChatVerificationResult>('verifyTelegramChat', idToken, {
      chatId,
      botToken,
    });
  }

  async fetchDraftImages(
    idToken: string,
    topic: string,
    count = 8,
    searchQuery?: string,
  ): Promise<DraftImageListResult> {
    return this.post<DraftImageListResult>('fetchDraftImages', idToken, {
      topic,
      count,
      ...(searchQuery?.trim() ? { searchQuery: searchQuery.trim() } : {}),
    });
  }

  async promoteDraftImageUrl(idToken: string, sourceUrl: string, topicId: string): Promise<DraftImagePromoteResult> {
    return this.post<DraftImagePromoteResult>('promoteDraftImageUrl', idToken, {
      sourceUrl: sourceUrl.trim(),
      topicId,
    });
  }

  async uploadDraftImage(idToken: string, file: File, topicId: string): Promise<DraftImageUploadResult> {
    const dataUrl = await readFileAsDataUrl(file);
    return this.post<DraftImageUploadResult>('uploadDraftImage', idToken, {
      fileName: file.name,
      contentType: file.type,
      dataUrl,
      topicId,
    });
  }

  /** Persists per-image alt text (aligned to the row's selected image URLs). */
  async saveImageAltTexts(idToken: string, topicId: string, altTexts: string[]): Promise<SheetRow> {
    return this.post<SheetRow>('saveImageAltTexts', idToken, { topicId, altTexts });
  }

  /** Uploads a generated PDF (LinkedIn document carousel) and returns its public URL. */
  async uploadDraftDocument(idToken: string, file: Blob, fileName: string, topicId: string): Promise<DraftDocumentUploadResult> {
    const dataUrl = await readFileAsDataUrl(file);
    return this.post<DraftDocumentUploadResult>('uploadDraftDocument', idToken, {
      fileName,
      contentType: 'application/pdf',
      dataUrl,
      topicId,
    });
  }

  async downloadDraftImage(idToken: string, imageUrl: string, fileName: string): Promise<Blob> {
    return this.postForBlob('downloadDraftImage', idToken, {
      url: imageUrl,
      fileName,
    });
  }

  async triggerGithubAction(
    idToken: string,
    action: 'draft' | 'publish',
    eventType: 'trigger-draft' | 'trigger-publish',
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.post<{ success: true }>('triggerGithubAction', idToken, {
      action,
      eventType,
      payload,
    });
  }

  async publishContent(idToken: string, request: PublishContentRequest): Promise<PublishContentResult> {
    return this.post<PublishContentResult>('publishContent', idToken, { ...request });
  }

  async cancelScheduledPublish(
    idToken: string,
    request: CancelScheduledPublishRequest,
  ): Promise<CancelScheduledPublishResult> {
    return this.post<CancelScheduledPublishResult>('cancelScheduledPublish', idToken, { ...request });
  }

  async callGenerationWorker(
    idToken: string,
    spreadsheetId: string,
    request: GenWorkerGenerateRequest,
  ): Promise<GenWorkerGenerateResponse> {
    return this.post<GenWorkerGenerateResponse>('callGenerationWorker', idToken, {
      spreadsheetId,
      ...request,
    });
  }

  async getLlmSettings(idToken: string): Promise<Record<string, { provider: string; model: string }>> {
    return this.post<Record<string, { provider: string; model: string }>>('getLlmSettings', idToken);
  }

  async saveLlmSetting(idToken: string, key: LlmSettingKey, ref: { provider: string; model: string }): Promise<void> {
    await this.post<{ ok: boolean }>('saveLlmSetting', idToken, { key, ref });
  }

  async getIntegrations(idToken: string): Promise<SocialIntegration[]> {
    const data = await this.post<SocialIntegration[]>('getIntegrations', idToken, {});
    return data ?? [];
  }

  async deleteIntegration(idToken: string, provider: string): Promise<void> {
    await this.post<{ ok: true }>('deleteIntegration', idToken, { provider });
  }

  async connectSpreadsheet(
    idToken: string,
    spreadsheetId: string,
    driveAccessToken: string,
  ): Promise<{ ok: true; title: string }> {
    return this.post<{ ok: true; title: string }>('connectSpreadsheet', idToken, {
      spreadsheetId,
      driveAccessToken,
    });
  }

  async disconnectSpreadsheet(idToken: string): Promise<void> {
    await this.post<{ ok: true }>('disconnectSpreadsheet', idToken, {});
  }

  async syncFromSheets(idToken: string): Promise<{ ok: boolean; count: number }> {
    return this.post<{ ok: boolean; count: number }>('syncFromSheets', idToken, {});
  }

  async getSpreadsheetStatus(idToken: string): Promise<SpreadsheetStatus> {
    const data = await this.post<SpreadsheetStatus>('getSpreadsheetStatus', idToken, {});
    return data ?? { accessible: false, title: '' };
  }

  async getServiceAccountEmail(idToken: string): Promise<string> {
    const data = await this.post<{ email: string }>('getServiceAccountEmail', idToken, {});
    return data?.email ?? '';
  }

  async completeOnboarding(idToken: string, spreadsheetId?: string): Promise<void> {
    await this.post<{ ok: true }>('completeOnboarding', idToken, { spreadsheetId: spreadsheetId ?? '' });
  }

  async getUsageSummary(idToken: string, days = 30): Promise<UsageSummaryRow[]> {
    return this.getUsageSummaryByRange(idToken, days);
  }

  async getUsageSummaryByRange(idToken: string, days = 30): Promise<UsageSummaryRow[]> {
    return normalizeUsageSummaryRows(await this.post<unknown>('getUsageSummaryByRange', idToken, { days }));
  }

  async listRenderJobs(idToken: string): Promise<RenderJob[]> {
    return this.post<RenderJob[]>('listRenderJobs', idToken);
  }

  async createRenderJob(
    idToken: string,
    input: { script?: unknown; topic?: string; profile?: 'reel_short' | 'linkedin_b2b' },
    force = false,
  ): Promise<RenderJob & { reused: boolean }> {
    return this.post<RenderJob & { reused: boolean }>('createRenderJob', idToken, { ...input, force });
  }

  async publishRenderJob(
    idToken: string,
    jobId: string,
    channels: RenderPublishChannel[],
    approve: boolean,
  ): Promise<RenderJob> {
    return this.post<RenderJob>('publishRenderJob', idToken, { jobId, channels, approve });
  }
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${(file as File).name || 'the selected file'}.`));
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error(`Failed to read ${(file as File).name || 'the selected file'}.`));
        return;
      }

      resolve(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
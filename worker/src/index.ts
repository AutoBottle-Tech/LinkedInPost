import { publishInstagramPost } from './integrations/instagram';
import { publishLinkedInPost, publishLinkedInDocument } from './integrations/linkedin';
import { configureIntegrationBases } from './integrations/config';
import { configureImageFetch, fetchImageAsset, normalizeDeliveryImageUrl } from './integrations/media';
import { sendTelegramTestMessage, verifyTelegramChat as verifyTelegramChatRequest } from './integrations/telegram';
import { sendTelegramMessage } from './integrations/telegram';
import { sendWhatsAppMessage, sendWhatsAppTestMessage } from './integrations/whatsapp';
import { sendGmailMessage, sendGmailTestMessage, GmailAuthError } from './integrations/gmail';
import {
  createRenderJobCore,
  handleCreateRenderJob,
  handleRenderCallback,
  handleRenderJobStatus,
  publicJob,
  type RenderDeps,
} from './render/handlers';
import { listJobsForUser, pruneCallbackNonces, staleJobSecondsFromEnv, sweepStaleJobs } from './render/jobs';
import { handleRenderPublish, publishRenderJobCore, type PublishDeps, type PublishInput } from './render/publish';
import { publishInstagramReel } from './integrations/instagram/video';
import { publishLinkedInVideo } from './integrations/linkedin/video';
import { sendTelegramVideo } from './integrations/telegram/video';
import { sendWhatsAppVideo } from './integrations/whatsapp/video';
import { base64ToBytes, bytesToBase64, decryptSecret, encryptSecret, SecretDecryptError } from './auth/crypto';
import { isDevBypassAllowed, isEmailAllowed, isEmailInList, isOriginAllowed, normalizeOriginForCors, parseEmailList } from './auth/allowlist';
import { timingSafeEqualString } from './plugins/dev-google-auth-bypass/timing-safe-equal';
import {
  AuthError,
  ConfigError,
  describeError,
  ForbiddenError,
  HttpError,
  NotConfiguredError,
  NotFoundError,
  ProviderAuthError,
  ReauthRequiredError,
  ServiceUnavailableError,
  UpstreamError,
  ValidationError,
  withLlmErrors,
} from './errors';
import { loadUserCredential, requireEncryptionKey } from './integrations/credentials';
import {
  ALLOWED_GITHUB_EVENT_TYPES,
  assertGithubRepo,
  normalizeRowStatus,
  validatePostTime,
} from './validation';
import {
  armScheduledPublish,
  handleCancelScheduledPublishDispatch,
  parseScheduledTimeToTimestamp,
  resolveTimeZoneInput,
  resolveTaskInstantMs,
  type ScheduledPublishTask,
} from './scheduled-publish';

import { generateQuickChangePreview, generateVariantsPreview } from './generation/service';
import { parseGenerationFormat, serializeCarouselPlans, CarouselPlansSchema } from './generation/carousel';
import { callGenerationWorker, isGenerationWorkerConfigured } from './generation/generationWorkerClient';
import { coerceVariantList } from './generation/normalize';
import { SheetsGateway, coerceBulkCampaignPostsFromPayload } from './persistence/drafts';
import {
  PipelineStore,
  deleteNewsSnapshotsByTopicId,
  getNewsResearchSnapshotById,
  listNewsResearchHistory,
  pruneOldNewsSnapshots,
} from './persistence/pipeline-db';
import { AppError, classifyError, redactSecrets } from './db/apiErrors';
import { buildServices } from './services';
import { readSharedConfig, updateSharedConfig } from './config-store';
import { requireTopicId } from './persistence/pipeline-db/mappers';
import { searchNewsResearch } from './researcher/search';
import { getNewsProviderKeyStatus, normalizeNewsResearchStored } from './researcher/config';
import type { NewsResearchStored } from './researcher/types';
import type { SheetRow } from './generation/types';
import { upsertUser, completeUserOnboarding, setUserSpreadsheetId, setUserTenantSettings, listAllUserTenantSettings } from './db/users';
import { listSocialIntegrations, deleteSocialIntegration, upsertSocialIntegration, getSocialIntegration, markSocialIntegrationNeedsReauth, listExpiringIntegrations, updateIntegrationToken, PublicIntegration } from './db/socialIntegrations';
import { getUsageSummary } from './db/llm-usage';
import { parseRowImageUrls, serializeRowImageUrls } from './media/selectedImageUrls';
import { deleteTopicRow } from './persistence/deleteTopicRow';
import { resolvePublishImages, serializeAltTexts } from './media/publishImages';
import { tryResolveDevGoogleAuthBypassSession } from './plugins/dev-google-auth-bypass';
import { GOOGLE_MODEL_DEFAULT, resolveAllowedGoogleModelIds, resolveEffectiveGoogleModel } from './google-model-policy';
import { shareFileWithUser } from './google/drivePermissions';
import { getProviderLabel } from '@repo/llm-core';
import {
  getConfiguredLlmProviderIds,
  getLlmProviderCatalog,
  isLlmProviderConfigured,
  resolveAllowedGrokModelIds,
  resolveAllowedOpenrouterModelIds,
  resolveGithubAutomationGeminiModel,
  resolveStoredFallback,
  resolveStoredPrimary,
  workspaceConfigFromStored,
  setLlmSettingInD1,
  seedLlmSettingsIfEmpty,
  LLM_SETTING_KEYS,
  type LlmRef,
  type LlmSettingKey,
  type LlmSettingsMap,
} from './llm';
import { runGithubAutomationGenerateVariants } from './internal/githubAutomationGenerateVariants';
import { listGeminiModels, STATIC_GEMINI_MODELS } from './llm/providers/gemini';
import { listGrokModels, STATIC_GROK_MODELS } from './llm/providers/grok';
import { listOpenrouterModels, STATIC_OPENROUTER_MODELS } from './llm/providers/openrouter';

import { FEATURE_CAMPAIGN, FEATURE_CONTENT_FLOW, FEATURE_CONTENT_REVIEW, FEATURE_MULTI_PROVIDER_LLM, FEATURE_NEWS_RESEARCH } from './generated/features';
import { normalizeContentReviewStored, runContentReview } from './features/content-review';
import {
  handleGetPatternAssignment,
  handleListPatternAssignments,
  handleSavePatternMetadata,
  handleGetTestGroup,
} from './routes/patterns';


export { ScheduledPublishAlarm } from './scheduled-publish';



type ChannelId = 'instagram' | 'linkedin' | 'telegram' | 'whatsapp' | 'gmail';
type AuthProvider = 'instagram' | 'linkedin' | 'whatsapp' | 'gmail';

export interface Env {
  CONFIG_KV: KVNamespace;
  PIPELINE_DB: D1Database;
  SCHEDULED_LINKEDIN_PUBLISH: DurableObjectNamespace;
  ALLOWED_EMAILS: string;
  ADMIN_EMAILS?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_SERVICE_ACCOUNT_JSON: string;
  GOOGLE_CLOUD_STORAGE_BUCKET?: string;
  DELETE_UNUSED_GENERATED_IMAGES?: string;
  GEMINI_API_KEY?: string;
  /** xAI Grok API key (optional; multi-provider LLM). */
  XAI_API_KEY?: string;
  SERPAPI_API_KEY?: string;
  NEWSAPI_KEY?: string;
  GNEWS_API_KEY?: string;
  NEWSDATA_API_KEY?: string;
  /** Alias of NEWSDATA_API_KEY (kept in sync with packages/researcher). */
  NEWSDATA_IO_KEY?: string;
  /** Comma/newline-separated RSS URLs or JSON array string; merged with Settings feeds. */
  RESEARCHER_RSS_FEEDS?: string;
  GITHUB_TOKEN_ENCRYPTION_KEY?: string;
  CORS_ALLOWED_ORIGINS?: string;
  INSTAGRAM_APP_ID?: string;
  INSTAGRAM_APP_SECRET?: string;
  INSTAGRAM_USER_ID?: string;
  INSTAGRAM_USERNAME?: string;
  INSTAGRAM_ACCESS_TOKEN?: string;
  LINKEDIN_CLIENT_ID?: string;
  LINKEDIN_CLIENT_SECRET?: string;
  LINKEDIN_PERSON_URN?: string;
  LINKEDIN_ACCESS_TOKEN?: string;
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  WORKER_SCHEDULER_SECRET?: string;
  /** HMAC secret shared with the video render workflow (GitHub Actions) for /internal/render-callback. */
  RENDER_CALLBACK_SECRET?: string;
  /** Minutes without progress before a queued/rendering job is failed (default 45). */
  RENDER_STALE_MINUTES?: string;
  /** URL of the generation-worker service (e.g. https://linkedin-generation-worker.YOUR.workers.dev). */
  GENERATION_WORKER_URL?: string;
  /** Shared secret for generation-worker Bearer auth. */
  GENERATION_WORKER_SECRET?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  /** Optional API base URL overrides (default to the real hosts) so scripts/mock-channels.mjs can stand in locally. */
  INSTAGRAM_GRAPH_BASE?: string;
  LINKEDIN_API_BASE?: string;
  TELEGRAM_API_BASE?: string;
  WHATSAPP_GRAPH_BASE?: string;
  WHATSAPP_TEMPLATE_NAME?: string;
  GEMINI_BASE?: string;
  /** Local only (.dev.vars): overrides CONFIG_KV spreadsheetId when preview KV has no config */
  DEV_SPREADSHEET_ID?: string;
  /** Optional: override the base URL used for OAuth redirect URIs (e.g. https://my-worker.example.com). Must match the registered redirect URI in each provider's developer console. */
  OAUTH_REDIRECT_BASE_URL?: string;
  /** Local only: shared secret; client sends as idToken to skip Google Sign-In (see dev-google-auth-bypass plugin) */
  DEV_GOOGLE_AUTH_BYPASS_SECRET?: string;
  /** Optional synthetic email for bypass session (default dev-bypass@local.invalid) */
  DEV_GOOGLE_AUTH_BYPASS_EMAIL?: string;
  /** Max stored news research runs per topic+spreadsheet (D1); default 10 */
  NEWS_SNAPSHOT_MAX_PER_TOPIC?: string;
  /** Optional: delete news_snapshots older than this many days (cron + insert prune) */
  NEWS_SNAPSHOT_MAX_AGE_DAYS?: string;
  /** Service binding for generation worker */
  GENERATION_WORKER?: Fetcher;
  /** Set to "production" to hard-disable the dev auth bypass even if its secret is present. */
  ENVIRONMENT?: string;
  /** Optional upstream base-URL overrides for local fakes / proxies. Unset = the real provider hosts. */
  GEMINI_API_BASE_URL?: string;
  XAI_API_BASE_URL?: string;
  OPENROUTER_API_BASE_URL?: string;
  OPENROUTER_API_KEY?: string;
  LLM_REQUEST_TIMEOUT_MS?: string;
  LINKEDIN_API_BASE_URL?: string;
  /** Local fakes only: allow http / loopback image URLs for image fetches. Never set in production. */
  ALLOW_LOCAL_IMAGE_URLS?: string;
  LINKEDIN_OAUTH_BASE_URL?: string;
  GITHUB_API_BASE_URL?: string;
  SERPAPI_BASE_URL?: string;
  NEWSAPI_BASE_URL?: string;
  GNEWS_BASE_URL?: string;
  NEWSDATA_BASE_URL?: string;
  GOOGLE_TOKENINFO_URL?: string;
}

/** Trimmed override (no trailing slash) or the default host. */
function upstreamBase(override: string | undefined, fallback: string): string {
  return String(override || '').trim().replace(/\/+$/, '') || fallback;
}

interface BotConfig {
  spreadsheetId: string;
  githubRepo: string;
  googleModel: string;
  /** Model IDs users may pick from; only admins can change this list. */
  allowedGoogleModels: string[];
  /** When FEATURE_MULTI_PROVIDER_LLM is true. */
  llm?: {
    primary: LlmRef;
    fallback?: LlmRef;
    allowedGrokModels: string[];
    allowedOpenrouterModels: string[];
  };
  llmProviderKeys?: {
    gemini: boolean;
    grok: boolean;
    openrouter: boolean;
  };
  generationRules: string;
  /** Workspace author context for LLM; always included when non-empty (not overridden by topic rules). */
  authorProfile: string;
  /** Per-user generation rules (empty = fall back to global generationRules). */
  userRules: string;
  /** Per-user "who am I" author profile (empty = fall back to global authorProfile). */
  userWhoAmI: string;
  hasGitHubToken: boolean;
  hasGenerationWorker: boolean;
  defaultChannel: ChannelId;
  instagramAuthAvailable: boolean;
  instagramUserId: string;
  instagramUsername: string;
  hasInstagramAccessToken: boolean;
  linkedinAuthAvailable: boolean;
  linkedinPersonUrn: string;
  hasLinkedInAccessToken: boolean;
  gmailAuthAvailable: boolean;
  gmailEmailAddress: string;
  hasGmailAccessToken: boolean;
  gmailDefaultTo: string;
  gmailDefaultCc: string;
  gmailDefaultBcc: string;
  gmailDefaultSubject: string;
  hasTelegramBotToken: boolean;
  telegramRecipients: TelegramRecipient[];
  whatsappAuthAvailable: boolean;
  whatsappPhoneNumberId: string;
  hasWhatsAppAccessToken: boolean;
  whatsappRecipients: WhatsAppRecipient[];
  /** News researcher settings (admin-editable); API keys are Worker secrets only. Omitted when FEATURE_NEWS_RESEARCH is false. */
  newsResearch?: NewsResearchStored;
  newsProviderKeys?: {
    newsapi: boolean;
    gnews: boolean;
    newsdata: boolean;
    serpapi: boolean;
  };
  /** Present when FEATURE_CONTENT_REVIEW is enabled. */
  contentReview?: {
    textRef: LlmRef;
    visionRef: LlmRef;
    newsMode: 'existing' | 'fresh';
  };
  /** Per-feature chosen LlmRef, loaded from D1, seeded from KV on first bootstrap. */
  llmSettings?: LlmSettingsMap;
  imageGen?: {
    provider: string;
    model?: string;
  };
}

interface GenerationRulesVersion {
  savedAt: string;
  savedBy: string;
  text: string;
}

export interface StoredConfig {
  spreadsheetId: string;
  githubRepo: string;
  googleModel: string;
  /** When absent, the worker defaults to Gemini 2.5 Flash only. */
  allowedGoogleModels?: string[];
  generationRules: string;
  /** Author “who am I” context for generations; separate from style rules. */
  authorProfile?: string;
  /** Per-user generation rules loaded from D1 (not KV-persisted). Overrides generationRules in generation when non-empty. */
  userRules?: string;
  /** Per-user “who am I” loaded from D1 (not KV-persisted). Overrides authorProfile in generation when non-empty. */
  userWhoAmI?: string;
  /** Prior snapshots when global rules change (newest first). */
  generationRulesHistory?: GenerationRulesVersion[];
  disconnectedAuthProviders?: AuthProvider[];
  githubTokenCiphertext?: string;
  defaultChannel: ChannelId;
  instagramUserId: string;
  instagramUsername: string;
  instagramAccessTokenCiphertext?: string;
  instagramAccessToken?: string;
  linkedinPersonUrn: string;
  linkedinAccessTokenCiphertext?: string;
  linkedinAccessToken?: string;
  gmailEmailAddress: string;
  gmailDefaultTo: string;
  gmailDefaultCc: string;
  gmailDefaultBcc: string;
  gmailDefaultSubject: string;
  gmailAccessTokenCiphertext?: string;
  gmailAccessToken?: string;
  gmailRefreshTokenCiphertext?: string;
  gmailRefreshToken?: string;
  telegramBotTokenCiphertext?: string;
  telegramBotToken?: string;
  telegramRecipients: TelegramRecipient[];
  whatsappPhoneNumberId: string;
  whatsappAccessTokenCiphertext?: string;
  whatsappAccessToken?: string;
  whatsappRecipients: WhatsAppRecipient[];
  newsResearch?: NewsResearchStored;
  llm?: {
    primary?: LlmRef;
    fallback?: LlmRef;
    allowedGrokModels?: string[];
    allowedOpenrouterModels?: string[];
  };
  contentReview?: {
    textRef?: LlmRef;
    visionRef?: LlmRef;
    newsMode?: 'existing' | 'fresh';
  };
  imageGen?: {
    provider?: string;
    model?: string;
  };
}

interface BotConfigUpdate {
  spreadsheetId?: string;
  githubRepo?: string;
  googleModel?: string;
  allowedGoogleModels?: string[];
  generationRules?: string;
  authorProfile?: string;
  githubToken?: string;
  defaultChannel?: ChannelId;
  instagramUserId?: string;
  instagramUsername?: string;
  instagramAccessToken?: string;
  linkedinPersonUrn?: string;
  linkedinAccessToken?: string;
  gmailEmailAddress?: string;
  gmailDefaultTo?: string;
  gmailDefaultCc?: string;
  gmailDefaultBcc?: string;
  gmailDefaultSubject?: string;
  gmailAccessToken?: string;
  gmailRefreshToken?: string;
  telegramBotToken?: string;
  telegramRecipients?: TelegramRecipient[];
  whatsappPhoneNumberId?: string;
  whatsappAccessToken?: string;
  whatsappRecipients?: WhatsAppRecipient[];
  newsResearch?: NewsResearchStored;
  llm?: {
    primary?: LlmRef;
    fallback?: LlmRef | null;
    allowedGrokModels?: string[];
    allowedOpenrouterModels?: string[];
  };
  contentReview?: {
    textRef?: LlmRef;
    visionRef?: LlmRef;
    newsMode?: 'existing' | 'fresh';
  };
  imageGen?: {
    provider?: string;
    model?: string;
  };
}

function normalizeDisconnectedAuthProviders(value: unknown): AuthProvider[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(new Set(
    value.filter((provider): provider is AuthProvider => provider === 'instagram' || provider === 'linkedin' || provider === 'whatsapp' || provider === 'gmail'),
  ));
}

function withoutDisconnectedAuthProvider(providers: AuthProvider[], provider: AuthProvider): AuthProvider[] {
  return providers.filter((entry) => entry !== provider);
}

function withDisconnectedAuthProvider(providers: AuthProvider[], provider: AuthProvider): AuthProvider[] {
  return providers.includes(provider) ? providers : [...providers, provider];
}

interface TelegramRecipient {
  label: string;
  chatId: string;
}

interface WhatsAppRecipient {
  label: string;
  phoneNumber: string;
}

interface AppSession {
  email: string;
  isAdmin: boolean;
  config: BotConfig;
  onboardingCompleted: boolean;
  integrations: PublicIntegration[];
}

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
  /** Stable machine-readable error code (e.g. UNAUTHORIZED, REAUTH_REQUIRED, TOKEN_EXPIRED). */
  code?: string;
  /** Plain-language message (same text as `error`). */
  message?: string;
}

interface RequestPayload {
  action?: string;
  idToken?: string;
  payload?: Record<string, unknown>;
}















interface VerifiedSession {
  email: string;
  userId: string;   // same as email — Google email is the stable user identifier
  isAdmin: boolean;
}

interface OAuthStateRecord {
  provider: AuthProvider;
  email: string;
  origin: string;
  redirectUri: string;
  /** Where to send the browser after the callback when there is no popup opener (non-popup fallback). */
  returnUrl?: string;
}

interface WhatsAppPhoneOption {
  businessAccountId: string;
  businessAccountName: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
}

interface PendingWhatsAppConnectionRecord {
  email: string;
  origin: string;
  accessTokenCiphertext: string;
  options: WhatsAppPhoneOption[];
}

interface TelegramChatVerificationResult {
  chatId: string;
  title: string;
  username: string;
  type: string;
}

interface LinkedInTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface MetaTokenResponse {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  error?: {
    message?: string;
  };
}

interface InstagramOAuthTokenResponse {
  access_token?: string;
  user_id?: string | number;
  permissions?: string[] | string;
  error_type?: string;
  error_message?: string;
}

interface InstagramMeResponse {
  user_id?: string | number;
  username?: string;
  data?: Array<{
    user_id?: string | number;
    username?: string;
  }>;
}

interface LinkedInMeResponse {
  id?: string;
}

interface LinkedInUserInfoResponse {
  sub?: string;
}

interface GraphDataResponse<T> {
  data?: T[];
  error?: {
    message?: string;
  };
}

interface MetaPhoneNumberNode {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
}

interface MetaPhoneNumberEdge {
  data?: MetaPhoneNumberNode[];
}

interface MetaWhatsAppBusinessAccountNode {
  id?: string;
  name?: string;
  phone_numbers?: MetaPhoneNumberEdge;
}

interface MetaBusinessNode {
  owned_whatsapp_business_accounts?: {
    data?: MetaWhatsAppBusinessAccountNode[];
  };
}

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface GoogleTokenInfo {
  email?: string;
  email_verified?: string | boolean;
  aud?: string;
  /** Expiry as epoch seconds (Google returns it as a string). */
  exp?: string | number;
  name?: string;
  picture?: string;
}

/**
 * Short-lived in-memory cache of SUCCESSFUL Google tokeninfo lookups, so a burst of RPCs from one browser tab does
 * not make one outbound tokeninfo call each. Safety properties:
 *  - keyed by SHA-256(audience | tokeninfo URL | token): the raw token is never a map key, and a different
 *    configured audience never shares entries;
 *  - only responses that already passed the audience + verified-email checks are stored (failures are never cached);
 *  - the TTL is at most 60s and never outlives the token's own `exp`;
 *  - the audience / email / allowlist checks still run on every hit (fail-closed does not depend on the cache).
 */
const TOKENINFO_CACHE_MAX_TTL_MS = 60_000;
const TOKENINFO_CACHE_MAX_ENTRIES = 500;
const tokenInfoCache = new Map<string, { info: GoogleTokenInfo; expiresAt: number }>();

export function clearTokenInfoCache(): void {
  tokenInfoCache.clear();
}

async function tokenInfoCacheKey(parts: string[]): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\n')));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function readTokenInfoCache(key: string, now: number): GoogleTokenInfo | null {
  const hit = tokenInfoCache.get(key);
  if (!hit) {
    return null;
  }
  if (hit.expiresAt <= now) {
    tokenInfoCache.delete(key);
    return null;
  }
  return hit.info;
}

function writeTokenInfoCache(key: string, info: GoogleTokenInfo, now: number): void {
  const expMs = Number(info.exp) * 1000;
  if (!Number.isFinite(expMs)) {
    return; // no usable expiry: do not cache
  }
  const ttl = Math.min(TOKENINFO_CACHE_MAX_TTL_MS, expMs - now);
  if (ttl <= 0) {
    return;
  }
  if (tokenInfoCache.size >= TOKENINFO_CACHE_MAX_ENTRIES) {
    for (const [k, v] of tokenInfoCache) {
      if (v.expiresAt <= now) {
        tokenInfoCache.delete(k);
      }
    }
    while (tokenInfoCache.size >= TOKENINFO_CACHE_MAX_ENTRIES) {
      const oldest = tokenInfoCache.keys().next().value;
      if (oldest === undefined) break;
      tokenInfoCache.delete(oldest);
    }
  }
  tokenInfoCache.set(key, { info, expiresAt: now + ttl });
}

interface GmailTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}



interface DraftImageListResult {
  imageUrls: string[];
}

interface DraftImageUploadResult {
  imageUrl: string;
}

interface DraftDocumentUploadResult {
  documentUrl: string;
}

interface DraftImagePromoteResult {
  imageUrl: string;
}

interface SerpApiImageResult {
  original?: string;
  thumbnail?: string;
  link?: string;
}

interface SerpApiSearchResponse {
  images_results?: SerpApiImageResult[];
  error?: string;
}

const GITHUB_TOKEN_REAUTH_MESSAGE = 'The stored GitHub token can no longer be decrypted. This usually means GITHUB_TOKEN_ENCRYPTION_KEY changed after the token was saved. Ask an admin to open Settings and save the GitHub token again.';
const INSTAGRAM_TOKEN_REAUTH_MESSAGE = 'The stored Instagram access token can no longer be decrypted. Ask an admin to open Settings and save the token again.';
const LINKEDIN_TOKEN_REAUTH_MESSAGE = 'The stored LinkedIn access token can no longer be decrypted. Ask an admin to open Settings and save the token again.';
const TELEGRAM_TOKEN_REAUTH_MESSAGE = 'The stored Telegram bot token can no longer be decrypted. Ask an admin to open Settings and save the token again.';
const WHATSAPP_TOKEN_REAUTH_MESSAGE = 'The stored WhatsApp access token can no longer be decrypted. Ask an admin to open Settings and save the token again.';
const GMAIL_TOKEN_REAUTH_MESSAGE = 'The stored Gmail access token can no longer be decrypted. Ask an admin to open Settings and save the token again.';
const GOOGLE_API_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/devstorage.read_write',
].join(' ');
const OAUTH_STATE_PREFIX = 'oauth-state:';
const WHATSAPP_PENDING_PREFIX = 'whatsapp-pending:';
const OAUTH_STATE_TTL_SECONDS = 60 * 10;
const WHATSAPP_PENDING_TTL_SECONDS = 60 * 10;
const INSTAGRAM_OAUTH_SCOPE = [
  'instagram_business_basic',
  'instagram_business_content_publish',
].join(',');
const LINKEDIN_OAUTH_SCOPE = [
  'openid',
  'profile',
  'w_member_social',
].join(' ');
const META_GRAPH_VERSION = 'v25.0';
const META_OAUTH_SCOPES = [
  'business_management',
  'whatsapp_business_management',
  'whatsapp_business_messaging',
].join(',');
const GMAIL_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'email',
].join(' ');

function newsSnapshotMaxPerTopicFromEnv(env: Env): number {
  const raw = String(env.NEWS_SNAPSHOT_MAX_PER_TOPIC ?? '').trim();
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 1) {
    return Math.min(500, Math.floor(n));
  }
  return 10;
}

function newsSnapshotMaxAgeDaysFromEnv(env: Env): number | undefined {
  const raw = String(env.NEWS_SNAPSHOT_MAX_AGE_DAYS ?? '').trim();
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    return Math.floor(n);
  }
  return undefined;
}

export default {
  async fetch(request, env): Promise<Response> {
    configureIntegrationBases(env);
    configureImageFetch({ allowLocalUrls: env.ALLOW_LOCAL_IMAGE_URLS === 'true' });
    const corsHeaders = buildCorsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method === 'GET') {
      if (url.pathname === '/health') {
        return jsonResponse({ ok: true }, 200, corsHeaders);
      }

      if (url.pathname === '/') {
        return jsonResponse({ ok: true, data: { status: 'ok', backend: 'cloudflare-worker' } }, 200, corsHeaders);
      }

      if (url.pathname === '/auth/linkedin/callback') {
        return handleLinkedInCallback(request, env);
      }

      if (url.pathname === '/auth/instagram/callback') {
        return handleInstagramCallback(request, env);
      }

      if (url.pathname === '/auth/whatsapp/callback') {
        return handleWhatsAppCallback(request, env);
      }

      if (url.pathname === '/auth/gmail/callback') {
        return handleGmailCallback(request, env);
      }

      return jsonResponse({ ok: false, error: 'Not found.', code: 'NOT_FOUND' }, 404, corsHeaders);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, corsHeaders);
    }

    if (url.pathname.startsWith('/internal/')) {
      return handleInternalRequest(url.pathname, request, env);
    }

    try {
      const { action, idToken, payload } = await parseRequest(request);
      if (!action) {
        throw new ValidationError('Missing action.');
      }

      const session = await verifySession(idToken, env, request);
      if (action === 'downloadDraftImage') {
        const response = await downloadDraftImage(payload ?? {});
        return withCorsHeaders(response, corsHeaders);
      }

      const storedConfig = await loadStoredConfig(env, session.userId, { isAdmin: session.isAdmin });
      const { sheets, pipeline } = buildServices(env, session.userId);
      const data = await dispatchAction(action, payload ?? {}, session, storedConfig, env, sheets, pipeline, request);
      return jsonResponse({ ok: true, data }, 200, corsHeaders);
    } catch (error) {
      return errorResponse(error, corsHeaders);
    }
  },
  scheduled(_event, env, ctx) {
    configureIntegrationBases(env);
    ctx.waitUntil(
      sweepStaleJobs(env.PIPELINE_DB, Math.floor(Date.now() / 1000), staleJobSecondsFromEnv(env.RENDER_STALE_MINUTES))
        .then(async (n) => {
          await pruneCallbackNonces(env.PIPELINE_DB, Math.floor(Date.now() / 1000));
          return n;
        })
        .then((n) => (n ? console.log(`[cron] marked ${n} stale render job(s) failed`) : undefined))
        .catch((e) => console.error('[cron] render sweep failed:', e)),
    );
    ctx.waitUntil(refreshExpiringInstagramTokens(env).catch((e) => console.error('[cron] instagram refresh failed:', e)));
    ctx.waitUntil(
      pruneOldNewsSnapshots(
        env.PIPELINE_DB,
        newsSnapshotMaxPerTopicFromEnv(env),
        newsSnapshotMaxAgeDaysFromEnv(env),
      ).catch((error) => {
        console.error('[scheduled] pruneOldNewsSnapshots failed', error instanceof Error ? error.message : String(error));
      }),
    );
  },
} satisfies ExportedHandler<Env>;

/** Wires render-job handlers to this Worker: reuses the existing GitHub dispatch (token handling included). */
function renderDeps(env: Env): RenderDeps {
  return {
    db: env.PIPELINE_DB,
    schedulerSecret: String(env.WORKER_SCHEDULER_SECRET || '').trim(),
    callbackSecret: String(env.RENDER_CALLBACK_SECRET || '').trim(),
    dispatch: async (eventType, clientPayload) => {
      const config = await loadStoredConfig(env);
      return triggerGithubAction(env, config, { eventType, payload: clientPayload });
    },
    newJobId: () => crypto.randomUUID().replace(/-/g, '').slice(0, 20),
    nowSeconds: () => Math.floor(Date.now() / 1000),
  };
}

/**
 * Video publishers use the shared (workspace) channel credentials. Per-user tokens stored in D1 are not
 * used for video yet; the existing image/text publish path is unchanged.
 */
async function renderPublishDeps(env: Env): Promise<PublishDeps> {
  const config = await loadStoredConfig(env);
  const token = async (ciphertext: string | undefined, plain: string | undefined, reauth: string) =>
    ciphertext ? decryptSecret(ciphertext, requireSecretEncryptionKey(env), reauth) : String(plain || '').trim();

  return {
    ...renderDeps(env),
    publishers: {
      telegram: async ({ videoUrl, caption, recipientId }) => {
        if (!recipientId) throw new Error('A valid Telegram chat ID is required.');
        const botToken = await resolveTelegramBotToken(env, config);
        const r = await sendTelegramVideo({ botToken, chatId: recipientId, videoUrl, caption });
        return { id: r.messageId };
      },
      whatsapp: async ({ videoUrl, caption, recipientId }) => {
        if (!recipientId) throw new Error('A valid WhatsApp recipient phone number is required.');
        if (!config.whatsappPhoneNumberId) throw new Error('WhatsApp delivery is not configured.');
        const accessToken = await token(config.whatsappAccessTokenCiphertext, config.whatsappAccessToken, WHATSAPP_TOKEN_REAUTH_MESSAGE);
        const r = await sendWhatsAppVideo({ accessToken, phoneNumberId: config.whatsappPhoneNumberId, to: recipientId, videoUrl, caption });
        return { id: r.messageId };
      },
      instagram: async ({ videoUrl, caption }) => {
        if (!config.instagramUserId) throw new Error('Instagram publishing is not configured.');
        const accessToken = await token(config.instagramAccessTokenCiphertext, config.instagramAccessToken, INSTAGRAM_TOKEN_REAUTH_MESSAGE);
        const r = await publishInstagramReel({ accessToken, instagramUserId: config.instagramUserId, caption, videoUrl });
        return { id: r.postId };
      },
      linkedin: async ({ videoUrl, caption }) => {
        if (!config.linkedinPersonUrn) throw new Error('LinkedIn publishing is not configured.');
        const accessToken = await token(config.linkedinAccessTokenCiphertext, config.linkedinAccessToken, LINKEDIN_TOKEN_REAUTH_MESSAGE);
        const r = await publishLinkedInVideo({ accessToken, personUrn: config.linkedinPersonUrn, text: caption, videoUrl });
        return { id: r.postId };
      },
    },
  };
}

/** Refresh Instagram long-lived tokens that expire within 10 days; flag needs_reauth on failure. */
async function refreshExpiringInstagramTokens(env: Env): Promise<void> {
  const horizon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
  const rows = await listExpiringIntegrations(env.PIPELINE_DB, 'instagram', horizon);
  if (rows.length === 0) return;
  const key = requireSecretEncryptionKey(env);
  for (const row of rows) {
    try {
      const token = await decryptSecret(row.access_token_enc, key, 'Instagram token could not be decrypted.');
      const res = await fetch(
        `https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token }).toString()}`,
      );
      const body = (await res.json().catch(() => null)) as MetaTokenResponse | null;
      const next = String(body?.access_token || '').trim();
      if (!res.ok || !next) throw new Error(`Instagram token refresh failed with status ${res.status}.`);
      const expiresIn = body?.expires_in && body.expires_in > 0 ? body.expires_in : 60 * 24 * 60 * 60;
      await updateIntegrationToken(env.PIPELINE_DB, row.user_id, 'instagram', await encryptSecret(next, key), new Date(Date.now() + expiresIn * 1000).toISOString());
    } catch (error) {
      console.error('[cron] instagram token refresh failed for a user:', error instanceof Error ? error.message : 'unknown');
      await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, row.user_id, 'instagram').catch(() => undefined);
    }
  }
}

/** Map any thrown value to the JSON error envelope with the right HTTP status. */
function errorResponse(error: unknown, corsHeaders: Headers): Response {
  const { status, code, message } = describeAnyError(error);
  if (status >= 500) {
    console.error('[worker] request failed', { code, message, stack: error instanceof Error ? error.stack : undefined });
  }
  return jsonResponse({ ok: false, error: message, code, message }, status, corsHeaders);
}

/**
 * Like {@link describeError} (typed HttpError / ProviderAuthError -> status + code) but also understands main's
 * `AppError` / `classifyError` codes (SHEETS_NOT_CONFIGURED, TOKEN_EXPIRED, LINKEDIN_REAUTH, ...), which are plain
 * 4xx so the frontend keeps its existing friendly handling. Anything else is a redacted 500 INTERNAL_ERROR.
 */
function describeAnyError(error: unknown): { status: number; code: string; message: string } {
  if (error instanceof HttpError || error instanceof ProviderAuthError) {
    return describeError(error);
  }
  if (error instanceof AppError) {
    return { status: 400, code: error.code, message: error.message };
  }
  const classified = classifyError(error);
  if (classified.code) {
    return { status: 400, code: classified.code, message: classified.message };
  }
  const fallback = describeError(error);
  // Unclassified failures keep our 500 INTERNAL_ERROR, but never echo anything that looks like a credential.
  return { ...fallback, message: redactSecrets(fallback.message) };
}

/** All /internal/* routes: scheduler-secret auth, JSON in/out, never an unhandled exception. */
async function handleInternalRequest(pathname: string, request: Request, env: Env): Promise<Response> {
  try {
    // Render routes authenticate themselves: /internal/render-callback is HMAC-signed by the GitHub Actions
    // renderer (it has no scheduler secret); the other render routes check X-Scheduler-Secret in their handler.
    switch (pathname) {
      case '/internal/render-jobs':
        return await handleCreateRenderJob(request, renderDeps(env));
      case '/internal/render-callback':
        return await handleRenderCallback(request, renderDeps(env));
      case '/internal/render-publish':
        return await handleRenderPublish(request, await renderPublishDeps(env));
      case '/internal/render-job-status':
        return await handleRenderJobStatus(request, renderDeps(env));
      default:
        break;
    }

    const authError = verifySchedulerSecret(request, env);
    if (authError) {
      return authError;
    }

    switch (pathname) {
      case '/internal/schedule-linkedin-publish':
        return await handleScheduledLinkedInPublishRequest(request, env);
      case '/internal/merged-rows':
        return await handleInternalMergedRowsRequest(request, env);
      case '/internal/pipeline-upsert':
        return await handleInternalPipelineUpsertRequest(request, env);
      case '/internal/github-automation-gemini-model':
        return await handleInternalGithubAutomationGeminiModelRequest(request, env);
      case '/internal/github-automation-generate-variants':
        return await handleInternalGithubAutomationGenerateVariantsRequest(request, env);
      default:
        return Response.json({ ok: false, error: 'Not found.', code: 'NOT_FOUND' }, { status: 404 });
    }
  } catch (error) {
    const { status, code, message } = describeAnyError(error);
    if (status >= 500) {
      console.error('[internal] request failed', { pathname, code, message });
    }
    return Response.json({ ok: false, error: message, code }, { status });
  }
}

/** Constant-time check of X-Scheduler-Secret. Returns an error Response, or null when authorised. */
function verifySchedulerSecret(request: Request, env: Env): Response | null {
  const providedSecret = String(request.headers.get('X-Scheduler-Secret') || '').trim();
  const expectedSecret = String(env.WORKER_SCHEDULER_SECRET || '').trim();
  if (!expectedSecret || !timingSafeEqualString(providedSecret, expectedSecret)) {
    return Response.json(
      { ok: false, error: 'Unauthorized scheduler request.', code: 'UNAUTHORIZED' },
      { status: 401 },
    );
  }
  return null;
}

/**
 * Which user an /internal/* call acts for. Order: explicit `X-User-Id` header / `userId` in the body,
 * else the user who owns the legacy shared spreadsheet, else the first admin email. Never empty when an
 * admin exists, so D1 rows (keyed by user_id) are reachable from the scheduler / GitHub automation.
 */
async function resolveInternalUserId(request: Request, env: Env, bodyUserId?: unknown): Promise<string> {
  const explicit = String(request.headers.get('X-User-Id') || bodyUserId || '').trim().toLowerCase();
  if (explicit) {
    return explicit;
  }
  try {
    const kv = (await readSharedConfig<StoredConfig>(env)).config;
    const sid = String(kv?.spreadsheetId || '').trim();
    if (sid) {
      const owner = await env.PIPELINE_DB
        .prepare('SELECT id FROM users WHERE spreadsheet_id = ?1 ORDER BY created_at ASC LIMIT 1')
        .bind(sid)
        .first<{ id: string }>();
      if (owner?.id) {
        return owner.id;
      }
    }
  } catch (error) {
    console.error('[internal] could not resolve spreadsheet owner', error instanceof Error ? error.message : String(error));
  }
  return resolveAdminEmailAllowlist(env)[0] ?? '';
}

async function readJsonBody<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new ValidationError('Invalid JSON body.');
  }
}

async function handleScheduledLinkedInPublishRequest(request: Request, env: Env): Promise<Response> {
  const payload = await readJsonBody<ScheduledPublishTask & { topic?: string; date?: string }>(request);
  const userId = await resolveInternalUserId(request, env, payload.userId);
  if (!userId) {
    throw new ValidationError('Missing userId and no admin/owner could be resolved for this scheduled publish.');
  }
  const config = await loadStoredConfig(env, userId);
  let topicId = String(payload.topicId || '').trim();
  const scheduledTime = String(payload.scheduledTime || '').trim();
  const topic = String(payload.topic || '').trim();
  const date = String(payload.date || '').trim();
  const channel = String(payload.channel || 'linkedin').trim() || 'linkedin';
  // Optional IANA zone: when present scheduledTime is LOCAL wall time in it; an unknown zone is a 400.
  const timeZone = resolveTimeZoneInput(payload.timeZone);

  if (!scheduledTime) {
    throw new ValidationError('Missing scheduledTime in scheduling payload.');
  }
  if (parseScheduledTimeToTimestamp(scheduledTime, timeZone) === null) {
    throw new ValidationError('scheduledTime must look like "YYYY-MM-DD HH:mm".');
  }

  // Fail now (HTTP 4xx) rather than at alarm time when the owner cannot publish on this channel anyway.
  if (channel === 'linkedin') {
    await resolveLinkedInCredential(env, userId, isAdminEmail(env, userId), config);
  } else if (channel === 'instagram') {
    await resolveInstagramCredential(env, userId, isAdminEmail(env, userId), config);
  }

  if (!topicId && topic && date) {
    const { sheets, pipeline } = buildServices(env, userId);
    const rows = await pipeline.listRows(sheets, config.spreadsheetId);
    const match = rows.find((r) => r.topic.trim() === topic && r.date.trim() === date);
    topicId = String(match?.topicId || '').trim();
  }

  if (!topicId) {
    throw new ValidationError('Missing topicId (or topic + date so the Worker can resolve it).');
  }

  const response = await armScheduledPublish(env, {
    topicId,
    topic,
    date,
    scheduledTime,
    ...(timeZone ? { timeZone } : {}),
    intent: payload.intent || 'publish',
    channel: payload.channel,
    recipientId: payload.recipientId,
    userId,
  });
  const body = await response.text();
  return new Response(body, {
    status: response.status,
    headers: {
      'Content-Type': response.headers.get('Content-Type') || 'application/json',
    },
  });
}

async function handleInternalMergedRowsRequest(request: Request, env: Env): Promise<Response> {
  const userId = await resolveInternalUserId(request, env);
  const config = await loadStoredConfig(env, userId);
  const { sheets, pipeline } = buildServices(env, userId);
  const rows = await pipeline.listRows(sheets, config.spreadsheetId);
  return Response.json({ ok: true, data: rows });
}

async function handleInternalPipelineUpsertRequest(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody<{ row?: unknown; userId?: unknown }>(request);
  const userId = await resolveInternalUserId(request, env, body.userId);
  const config = await loadStoredConfig(env, userId);
  const row = coerceSheetRow(body.row);
  const { pipeline } = buildServices(env, userId);
  await pipeline.upsertFull(config.spreadsheetId, row);
  return Response.json({ ok: true });
}

/** Same Gemini model id the Worker injects into GitHub `repository_dispatch` for draft automation. */
async function handleInternalGithubAutomationGeminiModelRequest(request: Request, env: Env): Promise<Response> {
  const userId = await resolveInternalUserId(request, env);
  const config = await loadStoredConfig(env, userId);
  const llmSettings = await seedLlmSettingsIfEmpty(
    env.PIPELINE_DB,
    config.spreadsheetId,
    config,
    GOOGLE_MODEL_DEFAULT,
    userId,
  );
  const auto = llmSettings.github_automation;
  if (auto.provider === 'gemini') {
    return Response.json({ ok: true, data: { googleModel: auto.model } });
  }
  const ws = workspaceConfigFromStored(config.googleModel, config.allowedGoogleModels, config.llm);
  const googleModel = resolveGithubAutomationGeminiModel(ws, FEATURE_MULTI_PROVIDER_LLM);
  return Response.json({ ok: true, data: { googleModel } });
}

async function handleInternalGithubAutomationGenerateVariantsRequest(request: Request, env: Env): Promise<Response> {
  const body = await readJsonBody<unknown>(request);
  const bodyUserId = body && typeof body === 'object' ? (body as Record<string, unknown>).userId : undefined;
  const userId = await resolveInternalUserId(request, env, bodyUserId);
  const config = await loadStoredConfig(env, userId);

  const data = await runGithubAutomationGenerateVariants(
    env,
    config.spreadsheetId,
    config,
    body,
    GOOGLE_MODEL_DEFAULT,
    userId,
  );
  return Response.json({ ok: true, data });
}

async function dispatchAction(
  action: string,
  payload: Record<string, unknown>,
  session: VerifiedSession,
  storedConfig: StoredConfig,
  env: Env,
  sheets: SheetsGateway,
  pipeline: PipelineStore,
  request: Request,
): Promise<unknown> {
  switch (action) {
    case 'bootstrap': {
      // LLM settings are per-workspace (sheet tenants) or per-user (D1-only tenants). Seeding is a
      // convenience: a failure here must not lock the user out of the app.
      let llmSettings: LlmSettingsMap | undefined;
      try {
        llmSettings = await seedLlmSettingsIfEmpty(
          env.PIPELINE_DB,
          storedConfig.spreadsheetId,
          storedConfig,
          GOOGLE_MODEL_DEFAULT,
          session.userId,
        );
      } catch (error) {
        console.error('[bootstrap] LLM settings seed failed', error instanceof Error ? error.message : String(error));
      }
      const [integrations, userRow] = await Promise.all([
        listSocialIntegrations(env.PIPELINE_DB, session.userId),
        env.PIPELINE_DB.prepare('SELECT onboarding_completed FROM users WHERE id = ?1')
          .bind(session.userId).first<{ onboarding_completed: number }>(),
      ]);
      const publicConfig = overlayUserIntegrations(toPublicConfig(storedConfig, env), integrations);
      return {
        email: session.email,
        isAdmin: session.isAdmin,
        config: llmSettings ? { ...publicConfig, llmSettings } : publicConfig,
        onboardingCompleted: (userRow?.onboarding_completed ?? 0) === 1,
        integrations,
      } satisfies AppSession;
    }
    case 'listRenderJobs': {
      const rows = await listJobsForUser(env.PIPELINE_DB, session.userId);
      return rows.map(publicJob);
    }
    case 'createRenderJob': {
      const result = await createRenderJobCore(renderDeps(env), {
        script: payload.script,
        topic: payload.topic,
        profile: payload.profile,
        userId: session.userId,
        force: payload.force === true,
      });
      if (!result.body.ok) throw new Error(result.body.error || 'Could not create the render job.');
      return result.body.data;
    }
    case 'publishRenderJob': {
      const result = await publishRenderJobCore(
        await renderPublishDeps(env),
        {
          job_id: payload.jobId,
          approve: payload.approve === true,
          channels: Array.isArray(payload.channels) ? (payload.channels as PublishInput['channels']) : [],
        },
        session.userId,
      );
      // 207 (some channels failed) is returned as data so the UI can show per-channel results.
      if (result.status >= 400 && result.status !== 207) throw new Error(result.body.error || 'Publish failed.');
      return result.body.data;
    }
    case 'getGoogleModels': {
      const full = await listGeminiModels(env);
      if (session.isAdmin) {
        return full;
      }
      const allow = new Set(resolveAllowedGoogleModelIds(storedConfig));
      const filtered = full.filter((m) => allow.has(m.value));
      if (filtered.length > 0) {
        return filtered;
      }
      return STATIC_GEMINI_MODELS.filter((m) => allow.has(m.value));
    }
    case 'listLlmModels': {
      if (!FEATURE_MULTI_PROVIDER_LLM) {
        throw new NotConfiguredError('Multi-provider LLM is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      const provider = String(payload.provider || '').trim();
      if (provider === 'gemini') {
        const full = await listGeminiModels(env);
        if (session.isAdmin) {
          return full;
        }
        const allow = new Set(resolveAllowedGoogleModelIds(storedConfig));
        const filtered = full.filter((m) => allow.has(m.value));
        return filtered.length > 0 ? filtered : STATIC_GEMINI_MODELS.filter((m) => allow.has(m.value));
      }
      if (provider === 'grok') {
        const full = await listGrokModels(env);
        if (session.isAdmin) {
          return full;
        }
        const ws = workspaceConfigFromStored(storedConfig.googleModel, storedConfig.allowedGoogleModels, storedConfig.llm);
        const allow = new Set(resolveAllowedGrokModelIds(ws));
        const filtered = full.filter((m) => allow.has(m.value));
        return filtered.length > 0 ? filtered : full.filter((m) => allow.has(m.value));
      }
      if (provider === 'openrouter') {
        const full = await listOpenrouterModels(env);
        if (session.isAdmin) {
          return full;
        }
        const ws = workspaceConfigFromStored(storedConfig.googleModel, storedConfig.allowedGoogleModels, storedConfig.llm);
        const allow = new Set(resolveAllowedOpenrouterModelIds(ws));
        const filtered = full.filter((m) => allow.has(m.value));
        return filtered.length > 0 ? filtered : STATIC_OPENROUTER_MODELS.filter((m) => allow.has(m.value));
      }
      throw new ValidationError('Unknown LLM provider.');
    }
    case 'getLlmProviderCatalog': {
      if (!FEATURE_MULTI_PROVIDER_LLM) {
        throw new NotConfiguredError('Multi-provider LLM is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      const catalog = await getLlmProviderCatalog(env);
      const ws = workspaceConfigFromStored(storedConfig.googleModel, storedConfig.allowedGoogleModels, storedConfig.llm);
      return {
        providers: catalog.map((entry) => {
          let models = entry.models;
          if (!session.isAdmin) {
            if (entry.provider === 'gemini') {
              const allow = new Set(resolveAllowedGoogleModelIds(storedConfig));
              models = models.filter((m) => allow.has(m.value));
              if (models.length === 0) models = STATIC_GEMINI_MODELS.filter((m) => allow.has(m.value));
            } else if (entry.provider === 'grok') {
              const allow = new Set(resolveAllowedGrokModelIds(ws));
              models = models.filter((m) => allow.has(m.value));
              if (models.length === 0) models = STATIC_GROK_MODELS.filter((m) => allow.has(m.value));
            } else if (entry.provider === 'openrouter') {
              const allow = new Set(resolveAllowedOpenrouterModelIds(ws));
              models = models.filter((m) => allow.has(m.value));
              if (models.length === 0) models = STATIC_OPENROUTER_MODELS.filter((m) => allow.has(m.value));
            }
          }
          return {
            id: entry.provider,
            name: getProviderLabel(entry.provider),
            models,
          };
        }),
        staticFallbacks: {
          gemini: STATIC_GEMINI_MODELS,
          grok: STATIC_GROK_MODELS,
          openrouter: STATIC_OPENROUTER_MODELS,
        },
      };
    }
    case 'getLlmSettings': {
      return seedLlmSettingsIfEmpty(
        env.PIPELINE_DB,
        storedConfig.spreadsheetId,
        storedConfig,
        GOOGLE_MODEL_DEFAULT,
        session.userId,
      );
    }
    case 'getUsageSummary': {
      const isAdminReq = session.isAdmin;
      const rows = isAdminReq
        ? await getUsageSummary(env.PIPELINE_DB, { days: 30 })
        : await getUsageSummary(env.PIPELINE_DB, { spreadsheetId: storedConfig.spreadsheetId, userId: session.email, days: 30 });
      return rows;
    }
    case 'getUsageSummaryByRange': {
      const { days } = (payload as { days?: number });
      const daysNum = Math.min(Math.max(Number(days) || 30, 1), 90);
      const isAdminReq = session.isAdmin;
      const rows = isAdminReq
        ? await getUsageSummary(env.PIPELINE_DB, { days: daysNum })
        : await getUsageSummary(env.PIPELINE_DB, { spreadsheetId: storedConfig.spreadsheetId, userId: session.email, days: daysNum });
      return rows;
    }
    case 'saveLlmSetting': {
      ensureAdmin(session);
      const key = String(payload.key || '').trim() as LlmSettingKey;
      if (!(LLM_SETTING_KEYS as readonly string[]).includes(key)) {
        throw new ValidationError(`Unknown LLM setting key: ${key}`);
      }
      const ref = payload.ref as { provider?: string; model?: string } | undefined;
      if (!ref?.provider || !ref?.model) {
        throw new ValidationError('saveLlmSetting requires payload.ref with provider and model.');
      }
      const provider = String(ref.provider).trim();
      const model = String(ref.model).trim();
      if (provider !== 'gemini' && provider !== 'grok' && provider !== 'openrouter') {
        throw new ValidationError(`Unknown provider: ${provider}`);
      }
      if (!isLlmProviderConfigured(env, provider as import('./llm/types').LlmProviderId)) {
        throw new NotConfiguredError(`Provider "${provider}" is not configured in this Worker environment.`);
      }
      await setLlmSettingInD1(
        env.PIPELINE_DB,
        storedConfig.spreadsheetId,
        key,
        { provider: provider as import('./llm/types').LlmProviderId, model },
        session.userId,
      );
      return { ok: true, key, provider, model };
    }
    case 'getRows':
      // D1-only tenants read D1; sheet tenants merge Sheets + D1 and fall back to D1 on Google errors.
      return pipeline.listRows(sheets, storedConfig.spreadsheetId);
    case 'generateQuickChange':
      return withLlmErrors(action, () => generateQuickChangePreview(env, storedConfig, payload, templateRulesResolver(storedConfig, sheets, pipeline)));
    case 'generateVariantsPreview':
      return withLlmErrors(action, () => generateVariantsPreview(env, storedConfig, payload, templateRulesResolver(storedConfig, sheets, pipeline)));
    case 'saveDraftVariants':
      return pipeline.saveDraftVariants(
        storedConfig.spreadsheetId,
        coerceSheetRow(payload.row),
        coerceVariantList(payload.variants),
        payload.previewSelection &&
        typeof payload.previewSelection === 'object' &&
        payload.previewSelection !== null
          ? {
              selectedText: String((payload.previewSelection as { selectedText?: unknown }).selectedText ?? ''),
              selectedImageId: String((payload.previewSelection as { selectedImageId?: unknown }).selectedImageId ?? ''),
              selectedImageUrlsJson: String(
                (payload.previewSelection as { selectedImageUrlsJson?: unknown }).selectedImageUrlsJson ?? '',
              ),
            }
          : undefined,
      );
    case 'addTopic': {
      const topicText = String(payload.topic || '').trim();
      if (!topicText) throw new ValidationError('topic is required.');
      if (topicText.length > 2000) throw new ValidationError('topic is too long (max 2000 characters).');
      const topicId = crypto.randomUUID();
      const date = String(payload.date || new Date().toISOString().slice(0, 10)).trim();
      const sid = String(storedConfig.spreadsheetId || '').trim();
      // Always write to D1 first (optional Sheets: never fail the request if Google rejects sync)
      const newRow = await pipeline.addTopicToD1(topicText, date, topicId, sid);
      if (sid) {
        try {
          await sheets.addTopic(sid, topicText);
        } catch (e) {
          console.error('[addTopic] Sheets sync failed (D1 row already saved):', e);
        }
      }
      return newRow;
    }
    case 'updateRowStatus':
      return pipeline.updateRowStatus(
        storedConfig.spreadsheetId,
        await withAltTextsPreserved(pipeline, sheets, storedConfig.spreadsheetId, coerceSheetRow(payload.row), payload),
        normalizeRowStatus(payload.status),
        String(payload.selectedText || ''),
        String(payload.selectedImageId || ''),
        validatePostTime(payload.postTime),
        String(payload.emailTo || ''),
        String(payload.emailCc || ''),
        String(payload.emailBcc || ''),
        String(payload.emailSubject || ''),
        String(payload.selectedImageUrlsJson ?? ''),
      );
    case 'saveEmailFields':
      return pipeline.saveEmailFields(
        storedConfig.spreadsheetId,
        coerceSheetRow(payload.row),
        String(payload.emailTo || ''),
        String(payload.emailCc || ''),
        String(payload.emailBcc || ''),
        String(payload.emailSubject || ''),
      );
    case 'createDraftFromPublished':
      return pipeline.createDraftFromPublished(
        sheets,
        storedConfig.spreadsheetId,
        coerceSheetRow(payload.row),
        String(payload.selectedText || ''),
        String(payload.selectedImageId || ''),
        validatePostTime(payload.postTime),
        String(payload.emailTo || ''),
        String(payload.emailCc || ''),
        String(payload.emailBcc || ''),
        String(payload.emailSubject || ''),
        String(payload.selectedImageUrlsJson ?? ''),
      );
    case 'updatePostSchedule':
      return pipeline.updatePostSchedule(
        storedConfig.spreadsheetId,
        coerceSheetRow(payload.row),
        validatePostTime(payload.postTime),
      );
    case 'deleteRow': {
      const sid = String(storedConfig.spreadsheetId || '').trim();
      const rowToDelete = coerceSheetRow(payload.row);
      const topicIdToDelete = requireTopicId(rowToDelete);
      // Image cleanup uses the row as stored in D1 for THIS user, never URLs supplied by the client.
      const storedRow = await pipeline.getRowByTopicIdFromD1(topicIdToDelete);
      if (storedRow) {
        await deleteGcsObjectsForTopicRow(env, storedRow);
      }
      // D1 is the source of truth; Sheets is an optional mirror (only touched when this tenant connected one).
      return deleteTopicRow({
        deleteLocal: () =>
          Promise.all([
            pipeline.deletePipelineRow(sid, topicIdToDelete),
            deleteNewsSnapshotsByTopicId(env.PIPELINE_DB, sid, topicIdToDelete, session.userId),
          ]),
        deleteSheet: sid ? () => sheets.deleteRow(sid, rowToDelete) : undefined,
      });
    }
    case 'saveConfig':
      ensureAdmin(session);
      return saveConfig(env, storedConfig, payload as BotConfigUpdate, session);
    case 'saveUserSettings': {
      const p = payload as { userRules?: unknown; userWhoAmI?: unknown };
      await setUserTenantSettings(env.PIPELINE_DB, session.userId, {
        userRules: typeof p.userRules === 'string' ? p.userRules : undefined,
        userWhoAmI: typeof p.userWhoAmI === 'string' ? p.userWhoAmI : undefined,
      });
      return { ok: true };
    }
    case 'adminListTenantSettings': {
      ensureAdmin(session);
      const tenants = await listAllUserTenantSettings(env.PIPELINE_DB);
      return { tenants };
    }
    case 'getGenerationRulesHistory':
      ensureAdmin(session);
      return {
        versions: storedConfig.generationRulesHistory || [],
        current: storedConfig.generationRules || '',
      };
    case 'saveTopicGenerationRules':
      return pipeline.saveTopicGenerationRules(
        storedConfig.spreadsheetId,
        coerceSheetRow(payload.row),
        String(payload.topicRules ?? ''),
      );
    case 'listPostTemplates': {
      const sid = String(storedConfig.spreadsheetId || '').trim();
      if (!sid) {
        return pipeline.listPostTemplatesD1();
      }
      try {
        return await sheets.listPostTemplates(sid);
      } catch (e) {
        console.error('[listPostTemplates] Sheets read failed:', e);
        return [];
      }
    }
    case 'createPostTemplate': {
      const name = String(payload.name || '').trim();
      if (!name) throw new ValidationError('Template name is required.');
      return storedConfig.spreadsheetId
        ? sheets.createPostTemplate(storedConfig.spreadsheetId, name, String(payload.rules ?? ''))
        : pipeline.createPostTemplateD1(name, String(payload.rules ?? ''));
    }
    case 'updatePostTemplate': {
      const templateId = String(payload.templateId || '').trim();
      if (!templateId) throw new ValidationError('Template id is required.');
      const name = String(payload.name || '').trim();
      if (!name) throw new ValidationError('Template name is required.');
      return storedConfig.spreadsheetId
        ? sheets.updatePostTemplate(storedConfig.spreadsheetId, templateId, name, String(payload.rules ?? ''))
        : pipeline.updatePostTemplateD1(templateId, name, String(payload.rules ?? ''));
    }
    case 'deletePostTemplate': {
      const templateId = String(payload.templateId || '').trim();
      if (!templateId) throw new ValidationError('Template id is required.');
      return storedConfig.spreadsheetId
        ? sheets.deletePostTemplate(storedConfig.spreadsheetId, templateId)
        : pipeline.deletePostTemplateD1(templateId);
    }
    case 'saveGenerationTemplateId':
      return pipeline.saveGenerationTemplateId(
        storedConfig.spreadsheetId,
        coerceSheetRow(payload.row),
        String(payload.generationTemplateId ?? ''),
      );
    case 'saveTopicDeliveryPreferences':
      return pipeline.saveTopicDeliveryPreferences(storedConfig.spreadsheetId, coerceSheetRow(payload.row), {
        topicDeliveryChannel:
          payload.topicDeliveryChannel !== undefined ? String(payload.topicDeliveryChannel ?? '') : undefined,
        topicGenerationModel:
          payload.topicGenerationModel !== undefined ? String(payload.topicGenerationModel ?? '') : undefined,
      });
    case 'startLinkedInAuth':
      return startLinkedInAuth(request, env, session, payload);
    case 'startInstagramAuth':
      return startInstagramAuth(request, env, session, payload);
    case 'startWhatsAppAuth':
      ensureAdmin(session);
      return startWhatsAppAuth(request, env, session, payload);
    case 'startGmailAuth':
      return startGmailAuth(request, env, session, payload);
    case 'disconnectChannelAuth':
      return disconnectChannelAuth(env, session, storedConfig, String(payload.provider || '').trim());
    case 'completeWhatsAppConnection':
      ensureAdmin(session);
      return completeWhatsAppConnection(env, session, payload);
    case 'verifyTelegramChat':
      ensureAdmin(session);
      return verifyTelegramChat(env, storedConfig, payload);
    case 'fetchDraftImages':
      return fetchDraftImages(env, payload);
    case 'promoteDraftImageUrl':
      return promoteDraftImageUrl(env, payload);
    case 'uploadDraftImage':
      return uploadDraftImage(env, payload);
    case 'uploadDraftDocument':
      return uploadDraftDocument(env, payload);
    case 'saveImageAltTexts':
      return saveImageAltTexts(pipeline, sheets, storedConfig.spreadsheetId, payload);
    case 'sendTestMessage':
      return sendTestMessage(env, session, storedConfig, payload);
    case 'triggerGithubAction':
      ensureAdmin(session);
      return triggerGithubAction(env, storedConfig, payload, session.userId);
    case 'publishContent':
      return publishContent(env, session.userId, storedConfig, payload, sheets, pipeline);
    case 'cancelScheduledPublish': {
      const topicIdToCancel = String(payload.topicId || '').trim();
      if (!topicIdToCancel) throw new ValidationError('Missing topicId to cancel scheduled publish.');
      // A user may only cancel schedules for rows they own (the DO is addressed by topicId alone).
      if (!(await pipeline.rowExistsForUser(topicIdToCancel))) {
        throw new NotFoundError('Row not found for this account.');
      }
      return handleCancelScheduledPublishDispatch(env, { ...payload, userId: session.userId });
    }
    case 'searchNewsResearch':
      if (!FEATURE_NEWS_RESEARCH) {
        throw new NotConfiguredError('News research is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      return searchNewsResearch(
        env,
        normalizeNewsResearchStored(storedConfig.newsResearch),
        payload,
        storedConfig.spreadsheetId,
        session.userId,
      );
    case 'bulkImportCampaign':
      if (!FEATURE_CAMPAIGN) {
        throw new NotConfiguredError('Campaign import is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      return pipeline.bulkImportCampaign(
        sheets,
        storedConfig.spreadsheetId,
        coerceBulkCampaignPostsFromPayload(payload),
      );
    case 'listNewsResearchHistory':
      if (!FEATURE_NEWS_RESEARCH) {
        throw new NotConfiguredError('News research is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      {
        const topicId = String(payload.topicId || '').trim();
        const limitRaw = Number(payload.limit);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(50, Math.floor(limitRaw)) : 20;
        return listNewsResearchHistory(env.PIPELINE_DB, storedConfig.spreadsheetId, {
          topicId: topicId || undefined,
          limit,
          userId: session.userId,
        });
      }
    case 'getNewsResearchSnapshot':
      if (!FEATURE_NEWS_RESEARCH) {
        throw new NotConfiguredError('News research is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      {
        const id = String(payload.id || '').trim();
        if (!id) {
          throw new ValidationError('Snapshot id is required.');
        }
        const snap = await getNewsResearchSnapshotById(env.PIPELINE_DB, storedConfig.spreadsheetId, id, session.userId);
        if (!snap) {
          throw new NotFoundError('Snapshot not found.');
        }
        let articles: unknown[] = [];
        try {
          const parsed = JSON.parse(snap.articles) as unknown;
          articles = Array.isArray(parsed) ? parsed : [];
        } catch {
          articles = [];
        }
        return {
          id: snap.id,
          topicId: snap.topic_id,
          fetchedAt: snap.fetched_at,
          windowStart: snap.window_start,
          windowEnd: snap.window_end,
          customQuery: snap.custom_query,
          providersSummary: snap.providers_summary,
          dedupeRemoved: snap.dedupe_removed,
          articles,
        };
      }
    case 'runContentReview': {
      if (!FEATURE_CONTENT_REVIEW) {
        throw new NotConfiguredError('Content review is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      const baseRow = coerceSheetRow(payload.row);
      const editorText = String(payload.editorText ?? '');
      const urlsRaw = payload.selectedImageUrls;
      const selectedImageUrls = Array.isArray(urlsRaw)
        ? urlsRaw.map((u) => String(u || '').trim()).filter(Boolean)
        : [];
      const { selectedImageId, selectedImageUrlsJson } = serializeRowImageUrls(selectedImageUrls);
      const deliveryCh = String(payload.deliveryChannel || baseRow.topicDeliveryChannel || 'linkedin').trim() || 'linkedin';
      const syntheticRow: SheetRow = {
        ...baseRow,
        selectedText: editorText,
        selectedImageId,
        selectedImageUrlsJson,
        topicDeliveryChannel: deliveryCh,
      };
      const cr = storedConfig.contentReview;
      const report = await runContentReview(
        env,
        storedConfig.spreadsheetId,
        syntheticRow,
        {
          textRef: cr?.textRef,
          visionRef: cr?.visionRef,
          newsMode: cr?.newsMode,
        },
        session.userId,
      );
      await pipeline.updateContentReview(
        storedConfig.spreadsheetId,
        baseRow.topicId,
        report.fingerprint,
        report.reviewedAt,
        JSON.stringify(report),
      );
      return report;
    }
    case 'callGenerationWorker': {
      if (!FEATURE_CONTENT_FLOW) {
        throw new NotConfiguredError('Generation worker integration is disabled for this deployment.', 'FEATURE_DISABLED');
      }
      if (!isGenerationWorkerConfigured(env)) {
        throw new NotConfiguredError('GENERATION_WORKER_URL is not configured. Set it in Worker environment.');
      }
      // D1-only workspaces (no Google Sheet) look the row up directly in D1.
      const findRowForCarousel = (topicId: string) =>
        findRowForCarouselImpl(pipeline, sheets, storedConfig.spreadsheetId, topicId);
      const { format: rawFormat, ...genPayload } = payload as Record<string, unknown>;
      const genFormat = parseGenerationFormat(rawFormat);
      // Per-module model choices (enrichment_* settings) travel with the request; the generation worker
      // treats `llmByModule` as an optional field and falls back to its own defaults per module.
      const { llmByModule, generationLlm } = await loadGenerationLlmSettings(env, storedConfig, session.userId);
      const genResult = await withLlmErrors(action, () => callGenerationWorker(env, {
        spreadsheetId: storedConfig.spreadsheetId,
        ...genPayload,
        ...(genFormat ? { format: genFormat } : {}),
        ...(genPayload.llm === undefined && generationLlm ? { llm: generationLlm } : {}),
        ...(Object.keys(llmByModule).length > 0 ? { llmByModule } : {}),
        ...(storedConfig.imageGen ? { imageGen: storedConfig.imageGen } : {}),
      } as Parameters<typeof callGenerationWorker>[1]));

      // C4: Auto-save generation results to D1
      const topicIdForSave = String(genPayload.topicId || '').trim();
      if (topicIdForSave && genResult.primaryPatternId) {
        try {
          const rowForSave = await pipeline.getRowByTopicId(sheets, storedConfig.spreadsheetId, topicIdForSave);
          if (rowForSave) {
            await pipeline.savePatternMetadata(storedConfig.spreadsheetId, rowForSave, {
              generationRunId: genResult.runId || '',
              patternId: genResult.primaryPatternId || '',
              patternName: rowForSave.patternName || '', // prevent empty overwrite
              patternRationale: genResult.patternRationale || '',
            });
          }
        } catch (e) {
          console.error('[auto-save patternMetadata]', e);
        }
      }

      // Persist (or clear, for single-format runs) carousel plans so they survive reload.
      if (topicIdForSave) {
        try {
          const rowForPlans = await findRowForCarousel(topicIdForSave);
          if (rowForPlans) {
            await pipeline.saveCarouselPlans(
              storedConfig.spreadsheetId,
              rowForPlans,
              genFormat === 'carousel' ? serializeCarouselPlans(genResult.carouselPlans) : '',
            );
          }
        } catch (e) {
          console.error('[auto-save carouselPlans]', e);
        }
      }

      // Returned unchanged: variants[].review, warnings, imageCandidates, trace, carouselPlans, ...
      return genResult;
    }
    case 'saveCarouselPlans': {
      const findRowForCarousel = (id: string) =>
        findRowForCarouselImpl(pipeline, sheets, storedConfig.spreadsheetId, id);
      const topicId = String(payload.topicId || '').trim();
      if (!topicId) throw new Error('topicId is required.');
      const parsed = CarouselPlansSchema.safeParse(payload.carouselPlans ?? []);
      if (!parsed.success) throw new Error('Invalid carouselPlans payload.');
      const row = await findRowForCarousel(topicId);
      if (!row) throw new Error(`Row not found for topicId: ${topicId}`);
      return pipeline.saveCarouselPlans(storedConfig.spreadsheetId, row, serializeCarouselPlans(parsed.data));
    }
    case 'getPatternAssignment': {
      return handleGetPatternAssignment(pipeline, storedConfig.spreadsheetId, payload);
    }
    case 'listPatternAssignments': {
      return handleListPatternAssignments(pipeline, storedConfig.spreadsheetId);
    }
    case 'savePatternMetadata': {
      return handleSavePatternMetadata(pipeline, storedConfig.spreadsheetId, payload, async () => {
        const topicId = String(payload.topicId || '').trim();
        if (!topicId) throw new ValidationError('topicId is required.');
        const row = await pipeline.getRowByTopicId(sheets, storedConfig.spreadsheetId, topicId);
        if (!row) throw new NotFoundError(`Row not found for topicId: ${topicId}`);
        return row;
      });
    }
    case 'getTestGroup': {
      return handleGetTestGroup(payload);
    }
    case 'listPatterns': {
      const baseUrl = String(env.GENERATION_WORKER_URL || '').trim().replace(/\/$/, '');
      if (!baseUrl) {
        throw new NotConfiguredError('GENERATION_WORKER_URL is not configured. Set it in Worker environment.');
      }
      const secret = String(env.GENERATION_WORKER_SECRET || '').trim();
      const response = await fetch(`${baseUrl}/v1/patterns/full`, {
        headers: { Authorization: `Bearer ${secret}` },
      });
      if (!response.ok) {
        throw new Error(`Generation worker returned ${response.status}: ${await response.text()}`);
      }
      return (await response.json() as { patterns: unknown[] }).patterns;
    }
    case 'assignPattern': {
      const { row, patternId, patternName, patternRationale, generationRunId } = payload as {
        row: SheetRow;
        patternId: string;
        patternName?: string;
        patternRationale?: string;
        generationRunId?: string;
      };
      const cleanPatternId = String(patternId || '').trim();
      if (!cleanPatternId) throw new ValidationError('patternId is required.');
      if (cleanPatternId.length > 200) throw new ValidationError('patternId is too long.');
      return pipeline.savePatternMetadata(storedConfig.spreadsheetId, coerceSheetRow(row), {
        generationRunId: String(generationRunId || '').slice(0, 200),
        patternId: cleanPatternId,
        patternName: String(patternName || '').slice(0, 300),
        patternRationale: String(patternRationale || '').slice(0, 4000),
      });
    }
    case 'getIntegrations':
      return listSocialIntegrations(env.PIPELINE_DB, session.userId);

    case 'deleteIntegration': {
      const provider = String(payload.provider || '').trim();
      if (!provider) throw new ValidationError('Missing provider.');
      await deleteSocialIntegration(env.PIPELINE_DB, session.userId, provider);
      return { ok: true };
    }

    case 'connectSpreadsheet': {
      const { spreadsheetId, driveAccessToken } = payload as {
        spreadsheetId: string;
        driveAccessToken: string;
      };
      if (!String(spreadsheetId || '').trim()) throw new ValidationError('spreadsheetId is required.');
      if (!String(driveAccessToken || '').trim()) throw new ValidationError('driveAccessToken is required.');
      const sid = String(spreadsheetId).trim();
      const token = String(driveAccessToken).trim();

      // Parse service account email from env
      let saEmail = '';
      try {
        const saJson = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON || '{}') as { client_email?: string };
        saEmail = String(saJson.client_email || '').trim();
      } catch {
        throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON.');
      }
      if (!saEmail) throw new Error('Service account email not configured on this Worker.');

      // Share sheet with service account using user's Drive token
      await shareFileWithUser(sid, token, saEmail);

      // Verify service account can now access it
      const saToken = await mintGoogleAccessToken(env.GOOGLE_SERVICE_ACCOUNT_JSON);
      const verifyRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sid)}?fields=properties.title`,
        { headers: { Authorization: `Bearer ${saToken}` } },
      );
      if (!verifyRes.ok) {
        throw new Error(
          `Sheet shared but service account still cannot access it (${verifyRes.status}). ` +
          `Please verify the URL is correct and try again.`,
        );
      }
      const meta = await verifyRes.json() as { properties?: { title?: string } };
      const title = String(meta.properties?.title ?? '');

      // Persist spreadsheet ID for this user
      await setUserSpreadsheetId(env.PIPELINE_DB, session.userId, sid);
      return { ok: true, title };
    }

    case 'disconnectSpreadsheet': {
      await setUserSpreadsheetId(env.PIPELINE_DB, session.userId, '');
      return { ok: true };
    }

    case 'syncFromSheets': {
      const sid = String(storedConfig.spreadsheetId || '').trim();
      if (!sid) throw new NotConfiguredError('No Google Sheet is connected. Connect one from the Connections page first.', 'SHEET_NOT_CONNECTED');
      const rows = await pipeline.getMergedRows(sheets, sid);
      return { ok: true, count: rows.length };
    }

    case 'getSpreadsheetStatus': {
      const sid = String(storedConfig.spreadsheetId || '').trim();
      if (!sid) return { accessible: false, title: '' };
      try {
        const saToken = await mintGoogleAccessToken(env.GOOGLE_SERVICE_ACCOUNT_JSON);
        const res = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sid)}?fields=properties.title`,
          { headers: { Authorization: `Bearer ${saToken}` } },
        );
        if (!res.ok) return { accessible: false, title: '' };
        const meta = await res.json() as { properties?: { title?: string } };
        return { accessible: true, title: String(meta.properties?.title ?? '') };
      } catch {
        return { accessible: false, title: '' };
      }
    }

    case 'getServiceAccountEmail': {
      try {
        const saJson = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON || '{}') as { client_email?: string };
        return { email: String(saJson.client_email || '').trim() };
      } catch {
        return { email: '' };
      }
    }

    case 'completeOnboarding': {
      await completeUserOnboarding(env.PIPELINE_DB, session.userId);
      const spreadsheetId = String(payload.spreadsheetId || '').trim();
      if (spreadsheetId) {
        await setUserSpreadsheetId(env.PIPELINE_DB, session.userId, spreadsheetId);
      }
      return { ok: true };
    }

    default:
      throw new ValidationError(`Unknown action: ${action}`, 'UNKNOWN_ACTION');
  }
}

/** Typed errors come from integrations (package A); match by name so this compiles either way. */
function isAuthRejection(error: unknown, name: string): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === name) return true;
  return name === 'InstagramAuthError' && /\b(190|OAuthException)\b/.test(error.message);
}

/** Alt text from the first sentence of the caption (fallback: topic). */
function deriveAltText(caption: string, topic: string): string {
  const clean = caption.replace(/#\w+/g, '').replace(/\s+/g, ' ').trim();
  const first = clean.split(/(?<=[.!?])\s/)[0] || '';
  const text = (first || topic || '').trim();
  return text.length > 400 ? `${text.slice(0, 397)}...` : text;
}

function ensureAdmin(session: VerifiedSession): void {
  if (!session.isAdmin) {
    throw new ForbiddenError('Only admin users can change shared configuration.');
  }
}

/** Resolve post-template rules for generation: connected Sheet first (if any), then D1, else no template. */
function templateRulesResolver(
  config: StoredConfig,
  sheets: SheetsGateway,
  pipeline: PipelineStore,
): (templateId: string) => Promise<string | null> {
  return async (templateId: string) => {
    const sid = String(config.spreadsheetId || '').trim();
    if (sid) {
      try {
        const fromSheet = await sheets.getPostTemplateRulesById(sid, templateId);
        if (fromSheet !== null) return fromSheet;
      } catch (e) {
        console.error('[templateRules] Sheets lookup failed, falling back to D1:', e instanceof Error ? e.message : String(e));
      }
    }
    try {
      return await pipeline.getPostTemplateRulesByIdD1(templateId);
    } catch (e) {
      console.error('[templateRules] D1 lookup failed:', e instanceof Error ? e.message : String(e));
      return null;
    }
  };
}

/** `enrichment_*` D1 settings -> `{ persona: {provider, model}, ... }` plus the generation_worker default. */
async function loadGenerationLlmSettings(
  env: Env,
  config: StoredConfig,
  userId: string,
): Promise<{
  llmByModule: Record<string, { provider: LlmRef['provider']; model: string }>;
  generationLlm?: { provider: LlmRef['provider']; model: string };
}> {
  try {
    const settings = await seedLlmSettingsIfEmpty(env.PIPELINE_DB, config.spreadsheetId, config, GOOGLE_MODEL_DEFAULT, userId);
    const llmByModule: Record<string, { provider: LlmRef['provider']; model: string }> = {};
    for (const key of LLM_SETTING_KEYS) {
      if (!key.startsWith('enrichment_')) continue;
      const ref = settings[key];
      if (ref?.provider && ref.model) {
        llmByModule[key.slice('enrichment_'.length)] = { provider: ref.provider, model: ref.model };
      }
    }
    const gw = settings.generation_worker;
    return {
      llmByModule,
      generationLlm: gw?.provider && gw.model ? { provider: gw.provider, model: gw.model } : undefined,
    };
  } catch (error) {
    console.error('[callGenerationWorker] could not load LLM settings; using generation-worker defaults', error instanceof Error ? error.message : String(error));
    return { llmByModule: {} };
  }
}

/** Sheet-backed lookup with D1 fallback (mirrors getRows) so D1-only/dev workspaces work. */
export async function findRowForCarouselImpl(
  pipeline: PipelineStore,
  sheets: SheetsGateway,
  spreadsheetId: string,
  topicId: string,
): Promise<SheetRow | null> {
  if (String(spreadsheetId || '').trim()) {
    try {
      return await pipeline.getRowByTopicId(sheets, spreadsheetId, topicId);
    } catch (e) {
      console.error('[carousel] Sheets lookup failed, falling back to D1:', e);
    }
  }
  return (await pipeline.getRowsByUserId()).find((r) => r.topicId === topicId) ?? null;
}

/**
 * Alt texts live on the row but older clients do not send them back. Apply `payload.imageAltTextsJson`/`altTexts`
 * when given; otherwise keep what is stored so a status change never wipes saved alt text.
 */
export async function withAltTextsPreserved(
  pipeline: PipelineStore,
  sheets: SheetsGateway,
  spreadsheetId: string,
  row: SheetRow,
  payload: Record<string, unknown>,
): Promise<SheetRow> {
  if (Array.isArray(payload.altTexts)) {
    const n = parseRowImageUrls({
      selectedImageId: String(payload.selectedImageId || ''),
      selectedImageUrlsJson: String(payload.selectedImageUrlsJson ?? ''),
    }).length;
    return { ...row, imageAltTextsJson: serializeAltTexts(payload.altTexts, n > 0 ? n : payload.altTexts.length) };
  }
  if (typeof payload.imageAltTextsJson === 'string') return { ...row, imageAltTextsJson: payload.imageAltTextsJson };
  if (typeof row.imageAltTextsJson === 'string') return row;
  try {
    const stored = await findRowForCarouselImpl(pipeline, sheets, spreadsheetId, String(row.topicId || ''));
    return { ...row, imageAltTextsJson: stored?.imageAltTextsJson ?? '' };
  } catch {
    return row;
  }
}

export function coerceSheetRow(value: unknown): SheetRow {
  if (!value || typeof value !== 'object') {
    throw new ValidationError('Missing row payload.');
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj['topic'] !== 'string') {
    throw new ValidationError('Row payload is missing required field: topic');
  }
  if (typeof obj['date'] !== 'string') {
    throw new ValidationError('Row payload is missing required field: date');
  }
  if (typeof obj['topicId'] !== 'string') {
    throw new ValidationError('Row payload is missing required field: topicId');
  }
  return value as SheetRow;
}

async function parseRequest(request: Request): Promise<RequestPayload> {
  const contentType = request.headers.get('content-type') || '';

  try {
    if (contentType.includes('application/json')) {
      return await request.json<RequestPayload>();
    }

    const formData = await request.formData();
    const rawPayload = formData.get('payload');
    return {
      action: String(formData.get('action') || ''),
      idToken: String(formData.get('idToken') || ''),
      payload: rawPayload ? (JSON.parse(String(rawPayload)) as Record<string, unknown>) : {},
    };
  } catch {
    throw new ValidationError('Request body is not valid JSON / form data.', 'INVALID_BODY');
  }
}

/**
 * Admin allowlist from ADMIN_EMAILS. Fails CLOSED: when the variable is missing or empty nobody is an
 * admin (there is no built-in default admin address any more).
 */
function resolveAdminEmailAllowlist(env: Env): string[] {
  return parseEmailList(env.ADMIN_EMAILS);
}

function isAdminEmail(env: Env, email: string): boolean {
  return isEmailInList(email, resolveAdminEmailAllowlist(env));
}

async function verifySession(idToken: string | undefined, env: Env, request?: Request): Promise<VerifiedSession> {
  if (!idToken) {
    throw new AuthError('Unauthorized: missing Google ID token.');
  }

  // Dev bypass: only for loopback requests on non-production deployments.
  const bypassAllowed = request ? isDevBypassAllowed(request.url, env.ENVIRONMENT) : false;
  const bypassSession = bypassAllowed ? tryResolveDevGoogleAuthBypassSession(idToken, env) : null;
  if (bypassSession) {
    // Dev bypass: upsert a synthetic user row so the rest of the code works.
    await upsertUser(env.PIPELINE_DB, bypassSession.email, 'Dev User', '').catch((error) => {
      console.error('[verifySession] dev user upsert failed', error instanceof Error ? error.message : String(error));
    });
    return { ...bypassSession, userId: bypassSession.email };
  }

  const expectedAudience = String(env.GOOGLE_CLIENT_ID || '').trim();
  if (!expectedAudience) {
    // Without an audience we cannot tell tokens minted for other apps from ours: refuse everything.
    throw new ConfigError('Server auth is not configured: GOOGLE_CLIENT_ID is missing.', 'AUTH_NOT_CONFIGURED');
  }

  const tokenInfoUrl = upstreamBase(env.GOOGLE_TOKENINFO_URL, 'https://oauth2.googleapis.com/tokeninfo');
  const cacheKey = await tokenInfoCacheKey([expectedAudience, tokenInfoUrl, idToken]);
  let tokenInfo: GoogleTokenInfo | null = readTokenInfoCache(cacheKey, Date.now());
  const fromCache = tokenInfo !== null;

  if (!tokenInfo) {
    let response: Response;
    try {
      response = await fetch(`${tokenInfoUrl}?id_token=${encodeURIComponent(idToken)}`, {
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      console.error('[verifySession] tokeninfo request failed', error instanceof Error ? error.message : String(error));
      throw new ServiceUnavailableError('Could not reach Google to verify your sign-in. Try again in a moment.', 'AUTH_UPSTREAM_UNAVAILABLE');
    }
    if (response.status >= 500 || response.status === 429) {
      throw new ServiceUnavailableError('Google sign-in verification is temporarily unavailable. Try again in a moment.', 'AUTH_UPSTREAM_UNAVAILABLE');
    }
    if (!response.ok) {
      throw new AuthError('Unauthorized: invalid or expired Google token.', 'INVALID_TOKEN');
    }

    try {
      tokenInfo = (await response.json()) as GoogleTokenInfo;
    } catch {
      throw new ServiceUnavailableError('Google returned an unreadable sign-in verification response.', 'AUTH_UPSTREAM_UNAVAILABLE');
    }
  }
  const email = String(tokenInfo.email || '').toLowerCase();
  const emailVerified = String(tokenInfo.email_verified || '').toLowerCase() === 'true';

  if (!email || !emailVerified) {
    throw new AuthError('Unauthorized: Google account email is not verified.', 'EMAIL_NOT_VERIFIED');
  }

  if (tokenInfo.aud !== expectedAudience) {
    throw new AuthError('Unauthorized: Google token audience does not match this app.', 'AUDIENCE_MISMATCH');
  }
  if (!fromCache) {
    // Only a response that passed the audience + verified-email checks is ever cached.
    writeTokenInfoCache(cacheKey, tokenInfo, Date.now());
  }

  // ALLOWED_EMAILS is optional: if set, acts as an allowlist; if empty, any Google account can log in.
  if (!isEmailAllowed(email, env.ALLOWED_EMAILS)) {
    throw new ForbiddenError('Unauthorized: this Google account is not on the allowed users list.', 'EMAIL_NOT_ALLOWED');
  }

  // Upsert user into D1 on every login (updates name/avatar if they changed).
  const displayName = String(tokenInfo.name || '').trim();
  const avatarUrl = String(tokenInfo.picture || '').trim();
  await upsertUser(env.PIPELINE_DB, email, displayName, avatarUrl).catch((error) => {
    console.error('[verifySession] user upsert failed', error instanceof Error ? error.message : String(error));
  });

  return {
    email,
    userId: email,
    isAdmin: isAdminEmail(env, email),
  };
}

/** Merged (shared document + env + per-user D1) view the request handlers work with. Never write it back. */
async function loadStoredConfig(
  env: Env,
  userId?: string,
  ctx?: { isAdmin?: boolean },
): Promise<StoredConfig> {
  const { config } = await readSharedConfig<StoredConfig>(env);
  return mergeStoredConfig(env, config, userId, ctx);
}

/**
 * Fields of the merged view that come from env vars (secrets) or per-user D1 rows. They must never be copied
 * into the shared document, so every write goes through {@link updateConfig}, which strips them.
 */
const NON_PERSISTED_CONFIG_FIELDS = [
  'instagramAccessToken',
  'linkedinAccessToken',
  'telegramBotToken',
  'whatsappAccessToken',
  'userRules',
  'userWhoAmI',
] as const satisfies ReadonlyArray<keyof StoredConfig>;

/**
 * Compare-and-set update of the shared config document (D1 row, retried on conflict). `mutate` gets the RAW stored
 * document (not the merged view) so env-provided secrets are never persisted, and may run more than once.
 * Returns null from `mutate` to skip the write.
 */
async function updateConfig(
  env: Env,
  mutate: (raw: Partial<StoredConfig>) => Promise<Partial<StoredConfig> | null | undefined> | Partial<StoredConfig> | null | undefined,
): Promise<Partial<StoredConfig>> {
  return updateSharedConfig<StoredConfig>(env, async (raw) => {
    const next = await mutate(raw);
    if (!next) {
      return next;
    }
    const scrubbed: Partial<StoredConfig> = { ...next };
    for (const field of NON_PERSISTED_CONFIG_FIELDS) {
      delete scrubbed[field];
    }
    return scrubbed;
  });
}

async function mergeStoredConfig(
  env: Env,
  config: Partial<StoredConfig> | null | undefined,
  userId?: string,
  ctx?: { isAdmin?: boolean },
): Promise<StoredConfig> {
  const defaultChannel = config?.defaultChannel === 'whatsapp'
    ? 'whatsapp'
    : config?.defaultChannel === 'telegram'
      ? 'telegram'
    : config?.defaultChannel === 'instagram'
      ? 'instagram'
    : config?.defaultChannel === 'gmail'
      ? 'gmail'
      : 'linkedin';
  const disconnectedAuthProviders = normalizeDisconnectedAuthProviders(config?.disconnectedAuthProviders);
  const instagramDisconnected = disconnectedAuthProviders.includes('instagram');
  const linkedinDisconnected = disconnectedAuthProviders.includes('linkedin');
  const whatsappDisconnected = disconnectedAuthProviders.includes('whatsapp');
  const gmailDisconnected = disconnectedAuthProviders.includes('gmail');

  const devSpreadsheetId = String(env.DEV_SPREADSHEET_ID || '').trim();
  const kvSpreadsheetId = String(config?.spreadsheetId || '').trim();
  // Shared (KV / env-var) LinkedIn, Instagram and Gmail credentials belong to the admin workspace only.
  // A signed-in non-admin must publish with their own social_integrations row, so we hide the shared ones.
  const isAdminCtx = userId ? (ctx?.isAdmin ?? isAdminEmail(env, userId)) : true;
  const sharedSocial = (value: string | undefined): string | undefined => (isAdminCtx ? value : undefined);

  // Per-user spreadsheet from D1 when a user session is loaded. Optional Sheets: tenants without a
  // connected sheet use D1 only — we do not fall back to CONFIG_KV spreadsheetId (that caused
  // Google 403s when the global sheet was not shared with every tenant). Admins one-time migrate
  // legacy KV workspace sheet into their D1 row so existing single-tenant setups keep working.
  let userSpreadsheetId = '';
  let userRules = '';
  let userWhoAmI = '';
  if (userId) {
    const userRow = await env.PIPELINE_DB
      .prepare('SELECT spreadsheet_id, user_rules, user_who_am_i FROM users WHERE id = ?1')
      .bind(userId)
      .first<{ spreadsheet_id: string; user_rules: string; user_who_am_i: string }>();
    if (!devSpreadsheetId) {
      userSpreadsheetId = String(userRow?.spreadsheet_id || '').trim();
      if (!userSpreadsheetId && kvSpreadsheetId && ctx?.isAdmin) {
        await setUserSpreadsheetId(env.PIPELINE_DB, userId, kvSpreadsheetId);
        userSpreadsheetId = kvSpreadsheetId;
      }
    }
    userRules = String(userRow?.user_rules || '').trim();
    userWhoAmI = String(userRow?.user_who_am_i || '').trim();
  }

  const spreadsheetId = userId
    ? devSpreadsheetId || userSpreadsheetId
    : devSpreadsheetId || kvSpreadsheetId;

  return {
    spreadsheetId,
    githubRepo: config?.githubRepo || '',
    googleModel: config?.googleModel || GOOGLE_MODEL_DEFAULT,
    allowedGoogleModels: config?.allowedGoogleModels,
    generationRules: config?.generationRules || '',
    authorProfile: config?.authorProfile || '',
    userRules,
    userWhoAmI,
    disconnectedAuthProviders,
    githubTokenCiphertext: config?.githubTokenCiphertext || undefined,
    defaultChannel,
    instagramUserId: instagramDisconnected || !isAdminCtx ? '' : (config?.instagramUserId || String(env.INSTAGRAM_USER_ID || '').trim()),
    instagramUsername: instagramDisconnected || !isAdminCtx ? '' : (config?.instagramUsername || String(env.INSTAGRAM_USERNAME || '').trim()),
    instagramAccessTokenCiphertext: instagramDisconnected ? undefined : sharedSocial(config?.instagramAccessTokenCiphertext || undefined),
    instagramAccessToken: instagramDisconnected ? undefined : sharedSocial(String(env.INSTAGRAM_ACCESS_TOKEN || '').trim() || undefined),
    linkedinPersonUrn: linkedinDisconnected || !isAdminCtx ? '' : (config?.linkedinPersonUrn || String(env.LINKEDIN_PERSON_URN || '').trim()),
    linkedinAccessTokenCiphertext: linkedinDisconnected ? undefined : sharedSocial(config?.linkedinAccessTokenCiphertext || undefined),
    linkedinAccessToken: linkedinDisconnected ? undefined : sharedSocial(String(env.LINKEDIN_ACCESS_TOKEN || '').trim() || undefined),
    gmailEmailAddress: gmailDisconnected || !isAdminCtx ? '' : (config?.gmailEmailAddress || ''),
    gmailDefaultTo: config?.gmailDefaultTo || '',
    gmailDefaultCc: config?.gmailDefaultCc || '',
    gmailDefaultBcc: config?.gmailDefaultBcc || '',
    gmailDefaultSubject: config?.gmailDefaultSubject || '',
    gmailAccessTokenCiphertext: gmailDisconnected ? undefined : sharedSocial(config?.gmailAccessTokenCiphertext || undefined),
    gmailAccessToken: gmailDisconnected ? undefined : sharedSocial(config?.gmailAccessToken || undefined),
    gmailRefreshTokenCiphertext: gmailDisconnected ? undefined : sharedSocial(config?.gmailRefreshTokenCiphertext || undefined),
    gmailRefreshToken: gmailDisconnected ? undefined : sharedSocial(config?.gmailRefreshToken || undefined),
    telegramBotTokenCiphertext: config?.telegramBotTokenCiphertext || undefined,
    telegramBotToken: String(env.TELEGRAM_BOT_TOKEN || '').trim() || undefined,
    telegramRecipients: normalizeTelegramRecipients(config?.telegramRecipients),
    whatsappPhoneNumberId: whatsappDisconnected ? '' : (config?.whatsappPhoneNumberId || String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim()),
    whatsappAccessTokenCiphertext: whatsappDisconnected ? undefined : (config?.whatsappAccessTokenCiphertext || undefined),
    whatsappAccessToken: whatsappDisconnected ? undefined : (String(env.WHATSAPP_ACCESS_TOKEN || '').trim() || undefined),
    whatsappRecipients: normalizeWhatsAppRecipients(config?.whatsappRecipients),
    generationRulesHistory: config?.generationRulesHistory || [],
    newsResearch: normalizeNewsResearchStored(config?.newsResearch),
    llm: config?.llm,
    contentReview: FEATURE_CONTENT_REVIEW
      ? normalizeContentReviewStored(config?.contentReview)
      : config?.contentReview,
  };
}

function toPublicConfig(config: StoredConfig, env: Env): BotConfig {
  const allowedGoogleModels = resolveAllowedGoogleModelIds(config);
  let base: BotConfig = {
    spreadsheetId: config.spreadsheetId,
    githubRepo: config.githubRepo,
    googleModel: resolveEffectiveGoogleModel(config, config.googleModel),
    allowedGoogleModels,
    generationRules: config.generationRules || '',
    authorProfile: config.authorProfile || '',
    userRules: config.userRules || '',
    userWhoAmI: config.userWhoAmI || '',
    hasGitHubToken: Boolean(config.githubTokenCiphertext),
    hasGenerationWorker: isGenerationWorkerConfigured(env),
    defaultChannel: config.defaultChannel,
    instagramAuthAvailable: hasInstagramOAuthConfig(env),
    instagramUserId: config.instagramUserId,
    instagramUsername: config.instagramUsername,
    hasInstagramAccessToken: Boolean(config.instagramAccessTokenCiphertext || config.instagramAccessToken),
    linkedinAuthAvailable: hasLinkedInOAuthConfig(env),
    linkedinPersonUrn: config.linkedinPersonUrn,
    hasLinkedInAccessToken: Boolean(config.linkedinAccessTokenCiphertext || config.linkedinAccessToken),
    gmailAuthAvailable: hasGmailOAuthConfig(env),
    gmailEmailAddress: config.gmailEmailAddress,
    hasGmailAccessToken: Boolean(config.gmailAccessTokenCiphertext || config.gmailAccessToken),
    gmailDefaultTo: config.gmailDefaultTo || '',
    gmailDefaultCc: config.gmailDefaultCc || '',
    gmailDefaultBcc: config.gmailDefaultBcc || '',
    gmailDefaultSubject: config.gmailDefaultSubject || '',
    hasTelegramBotToken: Boolean(config.telegramBotTokenCiphertext || config.telegramBotToken),
    telegramRecipients: normalizeTelegramRecipients(config.telegramRecipients),
    whatsappAuthAvailable: hasMetaOAuthConfig(env),
    whatsappPhoneNumberId: config.whatsappPhoneNumberId,
    hasWhatsAppAccessToken: Boolean(config.whatsappAccessTokenCiphertext || config.whatsappAccessToken),
    whatsappRecipients: normalizeWhatsAppRecipients(config.whatsappRecipients),
  };
  if (FEATURE_MULTI_PROVIDER_LLM) {
    const ws = workspaceConfigFromStored(config.googleModel, config.allowedGoogleModels, config.llm);
    base = {
      ...base,
      llm: {
        primary: resolveStoredPrimary(ws, true),
        fallback: resolveStoredFallback(ws, true),
        allowedGrokModels: resolveAllowedGrokModelIds(ws),
        allowedOpenrouterModels: resolveAllowedOpenrouterModelIds(ws),
      },
      llmProviderKeys: (() => {
        const ids = getConfiguredLlmProviderIds(env);
        return { gemini: ids.includes('gemini'), grok: ids.includes('grok'), openrouter: ids.includes('openrouter') };
      })(),
    };
  }
  if (!FEATURE_NEWS_RESEARCH && !FEATURE_CONTENT_REVIEW) {
    return base;
  }
  let out: BotConfig = base;
  if (FEATURE_NEWS_RESEARCH) {
    out = {
      ...out,
      newsResearch: normalizeNewsResearchStored(config.newsResearch),
      newsProviderKeys: getNewsProviderKeyStatus(env),
    };
  }
  if (FEATURE_CONTENT_REVIEW) {
    out = {
      ...out,
      contentReview: normalizeContentReviewStored(config.contentReview),
    };
  }
  if (config.imageGen) {
    out = { ...out, imageGen: { provider: config.imageGen.provider ?? 'pixazo', model: config.imageGen.model } };
  }
  return out;
}

/**
 * Per-user connections live in `social_integrations`, not in the shared KV blob. Reflect them in the
 * public config flags the dashboard uses to enable LinkedIn / Instagram / Gmail publishing.
 */
function overlayUserIntegrations(config: BotConfig, integrations: PublicIntegration[]): BotConfig {
  const next: BotConfig = { ...config };
  for (const integration of integrations) {
    if (integration.needsReauth) continue;
    if (integration.provider === 'linkedin') {
      next.hasLinkedInAccessToken = true;
      next.linkedinPersonUrn = integration.internalId || next.linkedinPersonUrn;
    } else if (integration.provider === 'instagram') {
      next.hasInstagramAccessToken = true;
      next.instagramUserId = integration.internalId || next.instagramUserId;
      next.instagramUsername = integration.displayName || next.instagramUsername;
    } else if (integration.provider === 'gmail') {
      next.hasGmailAccessToken = true;
      next.gmailEmailAddress = integration.internalId || integration.displayName || next.gmailEmailAddress;
    }
  }
  return next;
}

async function buildPublicConfigForUser(env: Env, config: StoredConfig, userId: string): Promise<BotConfig> {
  const base = toPublicConfig(config, env);
  try {
    return overlayUserIntegrations(base, await listSocialIntegrations(env.PIPELINE_DB, userId));
  } catch (error) {
    console.error('[buildPublicConfigForUser] could not load integrations', error instanceof Error ? error.message : String(error));
    return base;
  }
}

function hasInstagramOAuthConfig(env: Env): boolean {
  return Boolean(String(env.INSTAGRAM_APP_ID || '').trim() && String(env.INSTAGRAM_APP_SECRET || '').trim());
}

function hasLinkedInOAuthConfig(env: Env): boolean {
  return Boolean(String(env.LINKEDIN_CLIENT_ID || '').trim() && String(env.LINKEDIN_CLIENT_SECRET || '').trim());
}

function hasMetaOAuthConfig(env: Env): boolean {
  return Boolean(String(env.META_APP_ID || '').trim() && String(env.META_APP_SECRET || '').trim());
}

function hasGmailOAuthConfig(env: Env): boolean {
  return Boolean(String(env.GMAIL_CLIENT_ID || '').trim() && String(env.GMAIL_CLIENT_SECRET || '').trim());
}

function buildWorkerOrigin(request: Request, env?: Pick<Env, 'OAUTH_REDIRECT_BASE_URL'>): string {
  const override = String(env?.OAUTH_REDIRECT_BASE_URL || '').trim().replace(/\/$/, '');
  if (override) return override;
  return new URL(request.url).origin;
}

function requireFrontendOrigin(request: Request, env: Env): string {
  const origin = String(request.headers.get('origin') || '').trim();
  if (!origin) {
    throw new ValidationError('Missing frontend origin. Open the dashboard in a browser and try again.', 'MISSING_ORIGIN');
  }
  // The origin is later used as the postMessage target of the OAuth popup, so it must be one we trust.
  if (!isOriginAllowed(origin, env.CORS_ALLOWED_ORIGINS)) {
    throw new ForbiddenError('This origin is not allowed to start a channel connection.', 'ORIGIN_NOT_ALLOWED');
  }

  return origin;
}

/**
 * Optional `returnUrl` from the frontend: where to send the browser after OAuth when there is no popup
 * opener (popup blocked -> full-page redirect). Must be an http(s) URL on the same origin as the request.
 */
function resolveReturnUrl(payload: Record<string, unknown>, origin: string): string | undefined {
  const raw = String(payload.returnUrl || '').trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (normalizeOriginForCors(parsed.origin) !== normalizeOriginForCors(origin)) return undefined;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    parsed.searchParams.delete('connected');
    parsed.searchParams.delete('connect_error');
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Build the non-popup fallback redirect: `?connected=<provider>` on success, `?connect_error=<provider>` on failure. */
function buildOAuthReturnRedirect(state: OAuthStateRecord, ok: boolean, errorMessage?: string): string | undefined {
  const base = state.returnUrl || (state.origin ? `${state.origin.replace(/\/+$/, '')}/` : '');
  if (!base) return undefined;
  try {
    const target = new URL(base);
    if (ok) {
      target.searchParams.set('connected', state.provider);
    } else {
      target.searchParams.set('connect_error', state.provider);
      if (errorMessage) target.searchParams.set('connect_error_message', errorMessage.slice(0, 300));
    }
    return target.toString();
  } catch {
    return undefined;
  }
}

/** Popup result for a callback whose state record has been consumed. Validates the stored origin first. */
function oauthResult(
  env: Env,
  state: OAuthStateRecord,
  message: Record<string, unknown>,
): Response {
  if (!isOriginAllowed(state.origin, env.CORS_ALLOWED_ORIGINS)) {
    return oauthPopupResponse(null, {
      ...message,
      ok: false,
      error: 'The frontend origin for this connection is not allowed.',
    });
  }
  const ok = Boolean(message.ok);
  return oauthPopupResponse(state.origin, message, buildOAuthReturnRedirect(state, ok, ok ? undefined : String(message.error || '')));
}

function createRandomToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

async function storeOAuthState(env: Env, state: string, record: OAuthStateRecord): Promise<void> {
  await env.CONFIG_KV.put(`${OAUTH_STATE_PREFIX}${state}`, JSON.stringify(record), {
    expirationTtl: OAUTH_STATE_TTL_SECONDS,
  });
}

async function consumeOAuthState(env: Env, state: string, provider: AuthProvider): Promise<OAuthStateRecord> {
  const key = `${OAUTH_STATE_PREFIX}${state}`;
  const record = await env.CONFIG_KV.get<OAuthStateRecord>(key, 'json');
  await env.CONFIG_KV.delete(key);

  if (!record || record.provider !== provider) {
    throw new ValidationError('The OAuth session is missing or expired. Start the connection again.', 'OAUTH_STATE_EXPIRED');
  }

  return record;
}

async function startLinkedInAuth(
  request: Request,
  env: Env,
  session: VerifiedSession,
  payload: Record<string, unknown> = {},
): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasLinkedInOAuthConfig(env)) {
    throw new NotConfiguredError('LinkedIn OAuth is not configured in the Worker environment. Add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET first.');
  }

  const frontendOrigin = requireFrontendOrigin(request, env);
  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/linkedin/callback`;
  await storeOAuthState(env, state, {
    provider: 'linkedin',
    email: session.email,
    origin: frontendOrigin,
    returnUrl: resolveReturnUrl(payload, frontendOrigin),
    redirectUri,
  });

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: String(env.LINKEDIN_CLIENT_ID || '').trim(),
    redirect_uri: redirectUri,
    state,
    scope: LINKEDIN_OAUTH_SCOPE,
  });

  return {
    authorizationUrl: `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`,
    callbackOrigin,
  };
}

async function startInstagramAuth(
  request: Request,
  env: Env,
  session: VerifiedSession,
  payload: Record<string, unknown> = {},
): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasInstagramOAuthConfig(env)) {
    throw new NotConfiguredError('Instagram OAuth is not configured in the Worker environment. Add INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET first.');
  }

  const frontendOrigin = requireFrontendOrigin(request, env);
  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/instagram/callback`;
  await storeOAuthState(env, state, {
    provider: 'instagram',
    email: session.email,
    origin: frontendOrigin,
    returnUrl: resolveReturnUrl(payload, frontendOrigin),
    redirectUri,
  });

  const params = new URLSearchParams({
    client_id: String(env.INSTAGRAM_APP_ID || '').trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: INSTAGRAM_OAUTH_SCOPE,
    state,
  });

  return {
    authorizationUrl: `https://www.instagram.com/oauth/authorize?${params.toString()}`,
    callbackOrigin,
  };
}

async function startWhatsAppAuth(
  request: Request,
  env: Env,
  session: VerifiedSession,
  payload: Record<string, unknown> = {},
): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasMetaOAuthConfig(env)) {
    throw new NotConfiguredError('Meta OAuth is not configured in the Worker environment. Add META_APP_ID and META_APP_SECRET first.');
  }

  const frontendOrigin = requireFrontendOrigin(request, env);
  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/whatsapp/callback`;
  await storeOAuthState(env, state, {
    provider: 'whatsapp',
    email: session.email,
    origin: frontendOrigin,
    returnUrl: resolveReturnUrl(payload, frontendOrigin),
    redirectUri,
  });

  const params = new URLSearchParams({
    client_id: String(env.META_APP_ID || '').trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
    scope: META_OAUTH_SCOPES,
  });

  return {
    authorizationUrl: `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth?${params.toString()}`,
    callbackOrigin,
  };
}

async function startGmailAuth(
  request: Request,
  env: Env,
  session: VerifiedSession,
  payload: Record<string, unknown> = {},
): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasGmailOAuthConfig(env)) {
    throw new NotConfiguredError('Gmail OAuth is not configured in the Worker environment. Add GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET first.');
  }

  const frontendOrigin = requireFrontendOrigin(request, env);
  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/gmail/callback`;
  await storeOAuthState(env, state, {
    provider: 'gmail',
    email: session.email,
    origin: frontendOrigin,
    returnUrl: resolveReturnUrl(payload, frontendOrigin),
    redirectUri,
  });

  const params = new URLSearchParams({
    client_id: String(env.GMAIL_CLIENT_ID || '').trim(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_OAUTH_SCOPES,
    access_type: 'offline', // We need a refresh token
    prompt: 'consent', // Force consent to ensure we get a refresh token
    state,
  });

  return {
    authorizationUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    callbackOrigin,
  };
}

async function completeWhatsAppConnection(
  env: Env,
  session: VerifiedSession,
  payload: Record<string, unknown>,
): Promise<BotConfig> {
  const connectionId = String(payload.connectionId || '').trim();
  const phoneNumberId = String(payload.phoneNumberId || '').trim();

  if (!connectionId || !phoneNumberId) {
    throw new ValidationError('Missing WhatsApp phone selection.');
  }

  const key = `${WHATSAPP_PENDING_PREFIX}${connectionId}`;
  const pending = await env.CONFIG_KV.get<PendingWhatsAppConnectionRecord>(key, 'json');
  if (!pending) {
    throw new ValidationError('The WhatsApp connection session expired. Start the connection again.', 'OAUTH_STATE_EXPIRED');
  }

  if (pending.email !== session.email) {
    throw new ForbiddenError('This WhatsApp connection belongs to a different admin session. Start the connection again.');
  }

  const selectedOption = pending.options.find((option) => option.phoneNumberId === phoneNumberId);
  if (!selectedOption) {
    throw new Error('The selected WhatsApp phone number is no longer available. Start the connection again.');
  }

  const accessToken = await decryptSecret(
    pending.accessTokenCiphertext,
    requireSecretEncryptionKey(env),
    WHATSAPP_TOKEN_REAUTH_MESSAGE,
  );

  await env.CONFIG_KV.delete(key);
  return persistWhatsAppConnection(env, accessToken, selectedOption.phoneNumberId);
}

async function handleLinkedInCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const state = String(url.searchParams.get('state') || '').trim();
  if (!state) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: false,
      error: 'Missing LinkedIn OAuth state.',
    });
  }

  let oauthState: OAuthStateRecord;
  try {
    oauthState = await consumeOAuthState(env, state, 'linkedin');
  } catch (error) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: false,
      error: error instanceof Error ? error.message : 'The LinkedIn OAuth session expired.',
    });
  }

  const errorMessage = String(url.searchParams.get('error_description') || url.searchParams.get('error') || '').trim();
  if (errorMessage) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: false,
      error: safeDecodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  if (!code) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: false,
      error: 'LinkedIn did not return an authorization code.',
    });
  }

  try {
    const { accessToken, expiresInSec } = await exchangeLinkedInCodeForToken(code, oauthState.redirectUri, env);
    const personUrn = await fetchLinkedInPersonUrn(accessToken, env);
    await persistLinkedInConnection(env, oauthState.email, accessToken, personUrn, expiresInSec);
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: true,
    });
  } catch (error) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: false,
      error: error instanceof Error ? error.message : 'LinkedIn connection failed.',
    });
  }
}

async function handleInstagramCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const state = String(url.searchParams.get('state') || '').trim();
  if (!state) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: false,
      error: 'Missing Instagram OAuth state.',
    });
  }

  let oauthState: OAuthStateRecord;
  try {
    oauthState = await consumeOAuthState(env, state, 'instagram');
  } catch (error) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: false,
      error: error instanceof Error ? error.message : 'The Instagram OAuth session expired.',
    });
  }

  const errorMessage = String(url.searchParams.get('error_description') || url.searchParams.get('error') || '').trim();
  if (errorMessage) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: false,
      error: safeDecodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').replace(/#_$/, '').trim();
  if (!code) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: false,
      error: 'Instagram did not return an authorization code.',
    });
  }

  try {
    const { accessToken, expiresInSec } = await exchangeInstagramCodeForLongLivedToken(code, oauthState.redirectUri, env);
    const instagramAccount = await fetchInstagramAccount(accessToken);
    await persistInstagramConnection(env, oauthState.email, accessToken, instagramAccount.userId, instagramAccount.username, expiresInSec);
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: true,
    });
  } catch (error) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: false,
      error: error instanceof Error ? error.message : 'Instagram connection failed.',
    });
  }
}

async function handleWhatsAppCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const state = String(url.searchParams.get('state') || '').trim();
  if (!state) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: false,
      error: 'Missing Meta OAuth state.',
    });
  }

  let oauthState: OAuthStateRecord;
  try {
    oauthState = await consumeOAuthState(env, state, 'whatsapp');
  } catch (error) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: false,
      error: error instanceof Error ? error.message : 'The WhatsApp connection session expired.',
    });
  }

  const errorMessage = String(url.searchParams.get('error_description') || url.searchParams.get('error') || '').trim();
  if (errorMessage) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: false,
      error: safeDecodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  if (!code) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: false,
      error: 'Meta did not return an authorization code.',
    });
  }

  try {
    const accessToken = await exchangeMetaCodeForLongLivedToken(code, oauthState.redirectUri, env);
    const options = await discoverWhatsAppPhoneOptions(accessToken);

    if (options.length === 0) {
      throw new Error('No WhatsApp Business phone numbers were found for this Meta account.');
    }

    if (options.length === 1) {
      await persistWhatsAppConnection(env, accessToken, options[0].phoneNumberId);
      return oauthResult(env, oauthState, {
        source: 'channel-bot-oauth',
        provider: 'whatsapp',
        ok: true,
      });
    }

    const connectionId = createRandomToken();
    const accessTokenCiphertext = await encryptSecret(accessToken, requireSecretEncryptionKey(env));
    await env.CONFIG_KV.put(
      `${WHATSAPP_PENDING_PREFIX}${connectionId}`,
      JSON.stringify({
        email: oauthState.email,
        origin: oauthState.origin,
        accessTokenCiphertext,
        options,
      } satisfies PendingWhatsAppConnectionRecord),
      { expirationTtl: WHATSAPP_PENDING_TTL_SECONDS },
    );

    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: true,
      payload: {
        connectionId,
        options,
      },
    });
  } catch (error) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: false,
      error: error instanceof Error ? error.message : 'WhatsApp connection failed.',
    });
  }
}

async function handleGmailCallback(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const state = String(url.searchParams.get('state') || '').trim();
  if (!state) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: 'Missing Gmail OAuth state.',
    });
  }

  let oauthState: OAuthStateRecord;
  try {
    oauthState = await consumeOAuthState(env, state, 'gmail');
  } catch (error) {
    return oauthPopupResponse(null, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: error instanceof Error ? error.message : 'The Gmail OAuth session expired.',
    });
  }

  const errorMessage = String(url.searchParams.get('error') || '').trim();
  if (errorMessage) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: safeDecodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  if (!code) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: 'Gmail did not return an authorization code.',
    });
  }

  try {
    const tokens = await exchangeGmailCodeForToken(code, oauthState.redirectUri, env);
    const profile = await fetchGmailProfile(tokens.access_token);
    await persistGmailConnection(env, oauthState.email, tokens.access_token, tokens.refresh_token || '', profile.email, tokens.expires_in);
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: true,
    });
  } catch (error) {
    return oauthResult(env, oauthState, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: error instanceof Error ? error.message : 'Gmail connection failed.',
    });
  }
}

const DEFAULT_LINKEDIN_TOKEN_TTL_SEC = 60 * 24 * 60 * 60; // LinkedIn member tokens last 60 days
const DEFAULT_INSTAGRAM_TOKEN_TTL_SEC = 60 * 24 * 60 * 60; // long-lived Instagram tokens last 60 days
const DEFAULT_GMAIL_TOKEN_TTL_SEC = 60 * 60;

function expiryIso(expiresInSec: number | undefined, fallbackSec: number): string {
  const sec = typeof expiresInSec === 'number' && Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : fallbackSec;
  return new Date(Date.now() + sec * 1000).toISOString();
}

async function exchangeLinkedInCodeForToken(
  code: string,
  redirectUri: string,
  env: Env,
): Promise<{ accessToken: string; expiresInSec?: number }> {
  const response = await fetch(`${upstreamBase(env.LINKEDIN_OAUTH_BASE_URL, 'https://www.linkedin.com')}/oauth/v2/accessToken`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: String(env.LINKEDIN_CLIENT_ID || '').trim(),
      client_secret: String(env.LINKEDIN_CLIENT_SECRET || '').trim(),
      redirect_uri: redirectUri,
    }),
  });

  const payload = (await response.json().catch(() => null)) as LinkedInTokenResponse | null;
  const accessToken = String(payload?.access_token || '').trim();
  if (!response.ok || !accessToken) {
    throw new Error(payload?.error_description || payload?.error || `LinkedIn token exchange failed with status ${response.status}.`);
  }

  return { accessToken, expiresInSec: payload?.expires_in };
}

async function exchangeGmailCodeForToken(
  code: string,
  redirectUri: string,
  env: Env,
): Promise<{ access_token: string; refresh_token?: string; expires_in?: number }> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: String(env.GMAIL_CLIENT_ID || '').trim(),
      client_secret: String(env.GMAIL_CLIENT_SECRET || '').trim(),
      redirect_uri: redirectUri,
    }),
  });

  const payload = (await response.json().catch(() => null)) as GmailTokenResponse | null;
  const accessToken = String(payload?.access_token || '').trim();
  if (!response.ok || !accessToken) {
    throw new Error(payload?.error_description || payload?.error || `Gmail token exchange failed with status ${response.status}.`);
  }

  return {
    access_token: accessToken,
    refresh_token: payload?.refresh_token ? String(payload.refresh_token).trim() : undefined,
    expires_in: payload?.expires_in,
  };
}

async function refreshGmailAccessToken(
  env: Env,
  refreshToken: string,
): Promise<{ accessToken: string; expiresInSec?: number }> {
  if (!refreshToken) {
    throw new ReauthRequiredError('gmail');
  }

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: String(env.GMAIL_CLIENT_ID || '').trim(),
      client_secret: String(env.GMAIL_CLIENT_SECRET || '').trim(),
    }),
  });

  const payload = (await response.json().catch(() => null)) as GmailTokenResponse | null;
  const newAccessToken = String(payload?.access_token || '').trim();
  if (!response.ok || !newAccessToken) {
    if (response.status === 400 || response.status === 401) {
      // invalid_grant: the refresh token was revoked/expired.
      throw new ReauthRequiredError('gmail');
    }
    throw new Error(payload?.error_description || payload?.error || 'Gmail token refresh failed.');
  }

  return { accessToken: newAccessToken, expiresInSec: payload?.expires_in };
}

async function fetchGmailProfile(accessToken: string): Promise<{ email: string }> {
  // Use OAuth userinfo — `gmail.send` does not authorize gmail.googleapis.com/users/me/profile (403).
  const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const payload = (await response.json().catch(() => null)) as { email?: string } | null;
  const email = String(payload?.email || '').trim();

  if (!response.ok || !email) {
    throw new Error(`Gmail profile lookup failed with status ${response.status}.`);
  }

  return { email };
}

async function exchangeInstagramCodeForLongLivedToken(
  code: string,
  redirectUri: string,
  env: Env,
): Promise<{ accessToken: string; expiresInSec?: number }> {
  const shortResponse = await fetch('https://api.instagram.com/oauth/access_token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: String(env.INSTAGRAM_APP_ID || '').trim(),
      client_secret: String(env.INSTAGRAM_APP_SECRET || '').trim(),
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      code,
    }),
  });

  const shortPayload = (await shortResponse.json().catch(() => null)) as InstagramOAuthTokenResponse | null;
  const shortToken = String(shortPayload?.access_token || '').trim();
  if (!shortResponse.ok || !shortToken) {
    throw new Error(shortPayload?.error_message || shortPayload?.error_type || `Instagram token exchange failed with status ${shortResponse.status}.`);
  }

  const longResponse = await fetch(
    `https://graph.instagram.com/access_token?${new URLSearchParams({
      grant_type: 'ig_exchange_token',
      client_secret: String(env.INSTAGRAM_APP_SECRET || '').trim(),
      access_token: shortToken,
    }).toString()}`,
  );
  const longPayload = (await longResponse.json().catch(() => null)) as MetaTokenResponse | null;
  const longToken = String(longPayload?.access_token || '').trim();
  return longResponse.ok && longToken
    ? { accessToken: longToken, expiresInSec: longPayload?.expires_in }
    : { accessToken: shortToken, expiresInSec: 60 * 60 }; // short-lived fallback token: ~1 hour
}

async function fetchInstagramAccount(accessToken: string): Promise<{ userId: string; username: string }> {
  const response = await fetch(
    `https://graph.instagram.com/${META_GRAPH_VERSION}/me?fields=user_id,username&access_token=${encodeURIComponent(accessToken)}`,
  );
  const payload = (await response.json().catch(() => null)) as InstagramMeResponse | null;
  const firstRecord = payload?.data?.[0];
  const userId = String(firstRecord?.user_id ?? payload?.user_id ?? '').trim();
  const username = String(firstRecord?.username ?? payload?.username ?? '').trim();

  if (!response.ok || !userId) {
    throw new Error(`Instagram profile lookup failed with status ${response.status}.`);
  }

  return { userId, username };
}

async function fetchLinkedInPersonUrn(accessToken: string, env: Env): Promise<string> {
  const liApi = upstreamBase(env.LINKEDIN_API_BASE_URL, 'https://api.linkedin.com');
  const userInfoResponse = await fetch(`${liApi}/v2/userinfo`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const userInfoPayload = (await userInfoResponse.json().catch(() => null)) as LinkedInUserInfoResponse | null;
  const subjectId = String(userInfoPayload?.sub || '').trim();
  if (userInfoResponse.ok && subjectId) {
    return `urn:li:person:${subjectId}`;
  }

  const response = await fetch(`${liApi}/v2/me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const payload = (await response.json().catch(() => null)) as LinkedInMeResponse | null;
  const id = String(payload?.id || '').trim();
  if (!response.ok || !id) {
    if (response.status === 403) {
      if (userInfoResponse.status === 403) {
        throw new Error('LinkedIn profile lookup failed with status 403. The app is not returning member identity from either the OpenID userinfo endpoint or the legacy profile endpoint. Ensure the LinkedIn app has OpenID Connect profile access, then reconnect the channel.');
      }

      throw new Error('LinkedIn profile lookup failed with status 403. The OAuth token is missing legacy profile-read permission. The Worker now prefers OpenID identity lookup, so reconnect the channel and ensure the app keeps the openid and profile scopes enabled.');
    }

    throw new Error(`LinkedIn profile lookup failed with status ${response.status}.`);
  }

  return `urn:li:person:${id}`;
}

async function exchangeMetaCodeForLongLivedToken(code: string, redirectUri: string, env: Env): Promise<string> {
  const baseParams = new URLSearchParams({
    client_id: String(env.META_APP_ID || '').trim(),
    client_secret: String(env.META_APP_SECRET || '').trim(),
    redirect_uri: redirectUri,
  });

  const shortResponse = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token?${new URLSearchParams({
      ...Object.fromEntries(baseParams.entries()),
      code,
    }).toString()}`,
  );
  const shortPayload = (await shortResponse.json().catch(() => null)) as MetaTokenResponse | null;
  const shortToken = String(shortPayload?.access_token || '').trim();
  if (!shortResponse.ok || !shortToken) {
    throw new Error(shortPayload?.error?.message || `Meta token exchange failed with status ${shortResponse.status}.`);
  }

  const longResponse = await fetch(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token?${new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: String(env.META_APP_ID || '').trim(),
      client_secret: String(env.META_APP_SECRET || '').trim(),
      fb_exchange_token: shortToken,
    }).toString()}`,
  );
  const longPayload = (await longResponse.json().catch(() => null)) as MetaTokenResponse | null;
  const longToken = String(longPayload?.access_token || '').trim();
  return longResponse.ok && longToken ? longToken : shortToken;
}

async function discoverWhatsAppPhoneOptions(accessToken: string): Promise<WhatsAppPhoneOption[]> {
  const assignedAccounts = await graphApiGet<MetaWhatsAppBusinessAccountNode>(
    '/me/assigned_whatsapp_business_accounts?fields=id,name,phone_numbers{id,display_phone_number,verified_name}',
    accessToken,
  );
  const businesses = await graphApiGet<MetaBusinessNode>(
    '/me/businesses?fields=owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name}}',
    accessToken,
  );

  const options = [
    ...extractWhatsAppPhoneOptions(assignedAccounts.data ?? []),
    ...extractWhatsAppPhoneOptionsFromBusinesses(businesses.data ?? []),
  ];

  return Array.from(new Map(options.map((option) => [option.phoneNumberId, option])).values());
}

async function graphApiGet<T>(path: string, accessToken: string): Promise<GraphDataResponse<T>> {
  const separator = path.includes('?') ? '&' : '?';
  const response = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}${path}${separator}access_token=${encodeURIComponent(accessToken)}`);
  const payload = (await response.json().catch(() => null)) as GraphDataResponse<T> | null;
  if (!response.ok) {
    throw new Error(payload?.error?.message || `Meta Graph request failed with status ${response.status}.`);
  }

  return payload || {};
}

function extractWhatsAppPhoneOptions(accounts: MetaWhatsAppBusinessAccountNode[]): WhatsAppPhoneOption[] {
  return accounts.flatMap((account) =>
    (account.phone_numbers?.data ?? [])
      .filter((phone) => Boolean(phone?.id))
      .map((phone) => ({
        businessAccountId: String(account.id || '').trim(),
        businessAccountName: String(account.name || 'WhatsApp Business Account').trim(),
        phoneNumberId: String(phone.id || '').trim(),
        displayPhoneNumber: String(phone.display_phone_number || '').trim(),
        verifiedName: String(phone.verified_name || '').trim(),
      })),
  );
}

function extractWhatsAppPhoneOptionsFromBusinesses(businesses: MetaBusinessNode[]): WhatsAppPhoneOption[] {
  return businesses.flatMap((business) => extractWhatsAppPhoneOptions(business.owned_whatsapp_business_accounts?.data ?? []));
}

/**
 * Persist a LinkedIn connection. The per-user `social_integrations` row is the source of truth and its
 * failure is propagated (the popup reports it). Only admins also refresh the shared KV workspace blob.
 */
async function persistLinkedInConnection(
  env: Env,
  userEmail: string,
  accessToken: string,
  personUrn: string,
  expiresInSec?: number,
): Promise<void> {
  const encKey = requireEncryptionKey(env);
  const accessTokenEnc = await encryptSecret(accessToken, encKey);
  await upsertSocialIntegration(env.PIPELINE_DB, {
    userId: userEmail,
    provider: 'linkedin',
    internalId: personUrn,
    displayName: '',
    profilePicture: '',
    accessTokenEnc,
    refreshTokenEnc: '',
    tokenExpiresAt: expiryIso(expiresInSec, DEFAULT_LINKEDIN_TOKEN_TTL_SEC),
    scopes: LINKEDIN_OAUTH_SCOPE,
  });

  if (isAdminEmail(env, userEmail)) {
    await updateConfig(env, (raw) => ({
      ...raw,
      disconnectedAuthProviders: withoutDisconnectedAuthProvider(normalizeDisconnectedAuthProviders(raw.disconnectedAuthProviders), 'linkedin'),
      linkedinPersonUrn: personUrn,
      linkedinAccessTokenCiphertext: accessTokenEnc,
    }));
  }
}

async function persistInstagramConnection(
  env: Env,
  userEmail: string,
  accessToken: string,
  instagramUserId: string,
  instagramUsername: string,
  expiresInSec?: number,
): Promise<void> {
  const encKey = requireEncryptionKey(env);
  const accessTokenEnc = await encryptSecret(accessToken, encKey);
  await upsertSocialIntegration(env.PIPELINE_DB, {
    userId: userEmail,
    provider: 'instagram',
    internalId: instagramUserId,
    displayName: instagramUsername,
    profilePicture: '',
    accessTokenEnc,
    refreshTokenEnc: '',
    tokenExpiresAt: expiryIso(expiresInSec, DEFAULT_INSTAGRAM_TOKEN_TTL_SEC),
    scopes: INSTAGRAM_OAUTH_SCOPE,
  });

  if (isAdminEmail(env, userEmail)) {
    await updateConfig(env, (raw) => ({
      ...raw,
      disconnectedAuthProviders: withoutDisconnectedAuthProvider(normalizeDisconnectedAuthProviders(raw.disconnectedAuthProviders), 'instagram'),
      instagramUserId,
      instagramUsername,
      instagramAccessTokenCiphertext: accessTokenEnc,
    }));
  }
}

async function persistWhatsAppConnection(env: Env, accessToken: string, phoneNumberId: string): Promise<BotConfig> {
  const whatsappAccessTokenCiphertext = await encryptSecret(accessToken, requireSecretEncryptionKey(env));
  await updateConfig(env, (raw) => ({
    ...raw,
    disconnectedAuthProviders: withoutDisconnectedAuthProvider(normalizeDisconnectedAuthProviders(raw.disconnectedAuthProviders), 'whatsapp'),
    whatsappPhoneNumberId: phoneNumberId,
    whatsappAccessTokenCiphertext,
  }));
  return toPublicConfig(await loadStoredConfig(env), env);
}

async function persistGmailConnection(
  env: Env,
  userEmail: string,
  accessToken: string,
  refreshToken: string,
  gmailAddress: string,
  expiresInSec?: number,
): Promise<void> {
  const encKey = requireEncryptionKey(env);
  const accessTokenEnc = await encryptSecret(accessToken, encKey);
  // Google only returns a refresh token on (re)consent; keep the stored one when this response has none.
  const existing = await env.PIPELINE_DB
    .prepare(`SELECT refresh_token_enc FROM social_integrations WHERE user_id = ?1 AND provider = 'gmail'`)
    .bind(userEmail)
    .first<{ refresh_token_enc: string }>();
  const refreshTokenEnc = refreshToken
    ? await encryptSecret(refreshToken, encKey)
    : String(existing?.refresh_token_enc || '');

  await upsertSocialIntegration(env.PIPELINE_DB, {
    userId: userEmail,
    provider: 'gmail',
    internalId: gmailAddress,
    displayName: gmailAddress,
    profilePicture: '',
    accessTokenEnc,
    refreshTokenEnc,
    tokenExpiresAt: expiryIso(expiresInSec, DEFAULT_GMAIL_TOKEN_TTL_SEC),
    scopes: GMAIL_OAUTH_SCOPES,
  });

  if (isAdminEmail(env, userEmail)) {
    const refreshTokenCiphertext = refreshToken ? await encryptSecret(refreshToken, encKey) : undefined;
    await updateConfig(env, (raw) => {
      const next: Partial<StoredConfig> = {
        ...raw,
        disconnectedAuthProviders: withoutDisconnectedAuthProvider(normalizeDisconnectedAuthProviders(raw.disconnectedAuthProviders), 'gmail'),
        gmailEmailAddress: gmailAddress,
        gmailAccessTokenCiphertext: accessTokenEnc,
        gmailAccessToken: undefined,
      };
      if (refreshTokenCiphertext) {
        next.gmailRefreshTokenCiphertext = refreshTokenCiphertext;
        next.gmailRefreshToken = undefined;
      }
      return next;
    });
  }
}

/**
 * Disconnect a channel for the CALLER: their `social_integrations` row is deleted. Admins additionally
 * clear the shared KV credentials (WhatsApp is shared-only and therefore admin-only).
 */
async function disconnectChannelAuth(
  env: Env,
  session: VerifiedSession,
  current: StoredConfig,
  provider: string,
): Promise<BotConfig> {
  if (provider !== 'instagram' && provider !== 'linkedin' && provider !== 'whatsapp' && provider !== 'gmail') {
    throw new ValidationError('Choose a valid OAuth channel to disconnect.');
  }
  if (provider === 'whatsapp') {
    ensureAdmin(session);
  } else {
    await deleteSocialIntegration(env.PIPELINE_DB, session.userId, provider);
  }

  if (!session.isAdmin) {
    return buildPublicConfigForUser(env, current, session.userId);
  }

  await updateConfig(env, (raw) => {
    const next: Partial<StoredConfig> = {
      ...raw,
      disconnectedAuthProviders: withDisconnectedAuthProvider(normalizeDisconnectedAuthProviders(raw.disconnectedAuthProviders), provider),
    };
    if (provider === 'instagram') {
      next.instagramUserId = '';
      next.instagramUsername = '';
      next.instagramAccessTokenCiphertext = undefined;
    }
    if (provider === 'linkedin') {
      next.linkedinPersonUrn = '';
      next.linkedinAccessTokenCiphertext = undefined;
    }
    if (provider === 'gmail') {
      next.gmailEmailAddress = '';
      next.gmailAccessTokenCiphertext = undefined;
      next.gmailAccessToken = undefined;
      next.gmailRefreshTokenCiphertext = undefined;
      next.gmailRefreshToken = undefined;
    }
    if (provider === 'whatsapp') {
      next.whatsappPhoneNumberId = '';
      next.whatsappAccessTokenCiphertext = undefined;
    }
    return next;
  });
  return buildPublicConfigForUser(env, await loadStoredConfig(env, session.userId, { isAdmin: session.isAdmin }), session.userId);
}


async function resolveTelegramBotToken(env: Env, config: StoredConfig): Promise<string> {
  if (!config.telegramBotTokenCiphertext && !config.telegramBotToken) {
    throw new NotConfiguredError('Telegram delivery is not configured. Ask an admin to add the bot token.');
  }

  if (config.telegramBotTokenCiphertext) {
    try {
      return await decryptSecret(
        config.telegramBotTokenCiphertext,
        requireSecretEncryptionKey(env),
        TELEGRAM_TOKEN_REAUTH_MESSAGE,
      );
    } catch (error) {
      if (error instanceof Error && error.message === TELEGRAM_TOKEN_REAUTH_MESSAGE) {
        await updateConfig(env, (raw) => (raw.telegramBotTokenCiphertext === config.telegramBotTokenCiphertext ? { ...raw, telegramBotTokenCiphertext: undefined } : null));
      }
      throw error;
    }
  }

  return String(config.telegramBotToken || '').trim();
}

async function verifyTelegramChat(
  env: Env,
  config: StoredConfig,
  payload: Record<string, unknown>,
): Promise<TelegramChatVerificationResult> {
  const chatId = normalizeTelegramChatId(String(payload.chatId || ''));
  if (!chatId) {
    throw new ValidationError('Enter a valid Telegram chat ID or @channel username.');
  }

  const providedToken = String(payload.botToken || '').trim();
  const botToken = providedToken || await resolveTelegramBotToken(env, config);
  return verifyTelegramChatRequest({ botToken, chatId });
}

function oauthPopupResponse(origin: string | null, message: Record<string, unknown>, returnUrl?: string): Response {
  const returnUrlJson = returnUrl ? JSON.stringify(returnUrl).replace(/</g, '\\u003c') : 'null';
  const messageJson = JSON.stringify(message).replace(/</g, '\\u003c');
  const originJson = origin ? JSON.stringify(origin) : 'null';
  const statusText = JSON.stringify(
    message.ok
      ? 'Connection finished. You can close this window.'
      : String(message.error || 'Connection failed.'),
  );

  return new Response(
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Channel Connection</title>
  <style>
    :root { color-scheme: light; }
    body { margin: 0; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif; background: #f7f9fc; color: #0f172a; }
    main { min-height: 100vh; display: grid; place-items: center; padding: 24px; }
    .panel { width: min(440px, 100%); background: white; border-radius: 20px; padding: 24px; box-shadow: 0 20px 60px rgba(15, 23, 42, 0.12); }
    h1 { margin: 0 0 8px; font-size: 1.1rem; }
    p { margin: 0; line-height: 1.6; color: #475569; }
  </style>
</head>
<body>
  <main>
    <section class="panel">
      <h1>Returning to Channel Bot</h1>
      <p id="status">Finishing the connection...</p>
    </section>
  </main>
  <script>
    const message = ${messageJson};
    const targetOrigin = ${originJson};
    const returnUrl = ${returnUrlJson};
    let handedBack = false;
    if (targetOrigin && window.opener) {
      try {
        window.opener.postMessage(message, targetOrigin);
        handedBack = true;
      } catch (e) {
        console.error(e);
      }
    }
    document.getElementById('status').textContent = ${statusText};
    if (handedBack) {
      window.setTimeout(() => { try { window.close(); } catch (e) { console.error(e); } }, 120);
    } else if (returnUrl) {
      // Non-popup fallback: no opener to message, so go back to the app with ?connected=<provider>.
      window.setTimeout(() => { window.location.replace(returnUrl); }, 400);
    }
  </script>
</body>
</html>`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
      },
    },
  );
}

async function normalizeAllowedGrokModelsAgainstCatalog(env: Env, raw: unknown[]): Promise<string[]> {
  const catalogModels = await listGrokModels(env);
  const catalog = new Set<string>();
  for (const m of catalogModels) {
    catalog.add(m.value);
  }
  for (const m of STATIC_GROK_MODELS) {
    catalog.add(m.value);
  }
  const picked = [...new Set(
    raw
      .map((x) => String(x ?? '').trim())
      .filter(Boolean)
      .filter((id) => catalog.has(id)),
  )];
  if (picked.length === 0) {
    throw new Error('Choose at least one allowed Grok model from the catalog.');
  }
  return picked;
}

async function normalizeAllowedOpenrouterModelsAgainstCatalog(env: Env, raw: unknown[]): Promise<string[]> {
  const catalogModels = await listOpenrouterModels(env);
  const catalog = new Set<string>();
  for (const m of catalogModels) {
    catalog.add(m.value);
  }
  for (const m of STATIC_OPENROUTER_MODELS) {
    catalog.add(m.value);
  }
  const picked = [...new Set(
    raw
      .map((x) => String(x ?? '').trim())
      .filter(Boolean)
      .filter((id) => catalog.has(id)),
  )];
  if (picked.length === 0) {
    throw new Error('Choose at least one allowed OpenRouter model from the catalog.');
  }
  return picked;
}

async function normalizeAllowedGoogleModelsAgainstCatalog(env: Env, raw: unknown[]): Promise<string[]> {
  const catalogModels = await listGeminiModels(env);
  const catalog = new Set<string>();
  for (const m of catalogModels) {
    catalog.add(m.value);
  }
  for (const m of STATIC_GEMINI_MODELS) {
    catalog.add(m.value);
  }
  const picked = [...new Set(
    raw
      .map((x) => String(x ?? '').trim())
      .filter(Boolean)
      .filter((id) => catalog.has(id)),
  )];
  if (picked.length === 0) {
    throw new Error('Choose at least one allowed Gemini model from the catalog.');
  }
  return picked;
}

async function computeNextAllowedGoogleModels(env: Env, current: StoredConfig, update: BotConfigUpdate): Promise<string[]> {
  if (Array.isArray(update.allowedGoogleModels)) {
    return normalizeAllowedGoogleModelsAgainstCatalog(env, update.allowedGoogleModels);
  }
  return resolveAllowedGoogleModelIds(current);
}

async function computeNextAllowedGrokModels(
  env: Env,
  current: StoredConfig,
  update: BotConfigUpdate,
  nextAllowedGoogle: string[],
  resolvedGoogleModel: string,
): Promise<string[]> {
  if (!FEATURE_MULTI_PROVIDER_LLM) {
    return resolveAllowedGrokModelIds(
      workspaceConfigFromStored(resolvedGoogleModel, nextAllowedGoogle, current.llm),
    );
  }
  if (Array.isArray(update.llm?.allowedGrokModels) && update.llm.allowedGrokModels.length > 0) {
    return normalizeAllowedGrokModelsAgainstCatalog(env, update.llm.allowedGrokModels);
  }
  return resolveAllowedGrokModelIds(
    workspaceConfigFromStored(resolvedGoogleModel, nextAllowedGoogle, current.llm),
  );
}

async function computeNextAllowedOpenrouterModels(
  env: Env,
  current: StoredConfig,
  update: BotConfigUpdate,
): Promise<string[]> {
  if (!FEATURE_MULTI_PROVIDER_LLM) {
    return resolveAllowedOpenrouterModelIds(
      workspaceConfigFromStored(current.googleModel, current.allowedGoogleModels, current.llm),
    );
  }
  if (Array.isArray(update.llm?.allowedOpenrouterModels) && update.llm.allowedOpenrouterModels.length > 0) {
    return normalizeAllowedOpenrouterModelsAgainstCatalog(env, update.llm.allowedOpenrouterModels);
  }
  return resolveAllowedOpenrouterModelIds(
    workspaceConfigFromStored(current.googleModel, current.allowedGoogleModels, current.llm),
  );
}

async function computeNextLlmStored(
  env: Env,
  current: StoredConfig,
  update: BotConfigUpdate,
  nextAllowedGoogle: string[],
  resolvedGoogleModel: string,
): Promise<StoredConfig['llm'] | undefined> {
  if (!FEATURE_MULTI_PROVIDER_LLM) {
    return undefined;
  }
  const grokAllowed = await computeNextAllowedGrokModels(env, current, update, nextAllowedGoogle, resolvedGoogleModel);
  const openrouterAllowed = await computeNextAllowedOpenrouterModels(env, current, update);
  const geminiPolicy = { googleModel: resolvedGoogleModel, allowedGoogleModels: nextAllowedGoogle };
  const ws = workspaceConfigFromStored(resolvedGoogleModel, nextAllowedGoogle, {
    ...current.llm,
    allowedGrokModels: grokAllowed,
    allowedOpenrouterModels: openrouterAllowed,
  });

  let primary: LlmRef = update.llm?.primary ?? current.llm?.primary ?? resolveStoredPrimary(ws, true);
  if (primary.provider === 'grok' && !grokAllowed.includes(primary.model)) {
    primary = resolveStoredPrimary(ws, true);
  }
  if (primary.provider === 'openrouter' && !openrouterAllowed.includes(primary.model)) {
    primary = resolveStoredPrimary(ws, true);
  }
  if (primary.provider === 'gemini') {
    primary = {
      provider: 'gemini',
      model: resolveEffectiveGoogleModel(geminiPolicy, primary.model),
    };
  }

  let fallback: LlmRef | undefined =
    update.llm?.fallback === null ? undefined : (update.llm?.fallback ?? current.llm?.fallback);
  if (fallback) {
    if (fallback.provider === 'gemini') {
      fallback = {
        provider: 'gemini',
        model: resolveEffectiveGoogleModel(geminiPolicy, fallback.model),
      };
    }
    if (fallback && fallback.provider === primary.provider && fallback.model === primary.model) {
      fallback = undefined;
    }
  }

  return { primary, fallback, allowedGrokModels: grokAllowed, allowedOpenrouterModels: openrouterAllowed };
}

/**
 * Admin settings save. The whole read-merge-write runs inside {@link updateConfig}'s compare-and-set loop, so it
 * is computed from the document as it is at write time: a concurrent save/OAuth connect of other fields is
 * retried over instead of being overwritten.
 */
async function saveConfig(env: Env, _loaded: StoredConfig, update: BotConfigUpdate, session: VerifiedSession): Promise<BotConfig> {
  const stored = await updateConfig(env, async (raw) => {
    const current = await mergeStoredConfig(env, raw, session.userId, { isAdmin: session.isAdmin });
    return buildNextStoredConfig(env, current, update, session);
  });
  const nextConfig = stored as StoredConfig;
  await setUserSpreadsheetId(env.PIPELINE_DB, session.userId, String(nextConfig.spreadsheetId || '').trim());
  return buildPublicConfigForUser(env, await loadStoredConfig(env, session.userId, { isAdmin: session.isAdmin }), session.userId);
}

async function buildNextStoredConfig(env: Env, current: StoredConfig, update: BotConfigUpdate, session: VerifiedSession): Promise<StoredConfig> {
  let nextHistory = [...(current.generationRulesHistory || [])];
  if (typeof update.generationRules === 'string') {
    const trimmedNew = update.generationRules.trim();
    const trimmedOld = (current.generationRules || '').trim();
    if (trimmedNew !== trimmedOld) {
      nextHistory.unshift({
        savedAt: new Date().toISOString(),
        savedBy: session.email,
        text: current.generationRules || '',
      });
      nextHistory = nextHistory.slice(0, 50);
    }
  }

  const nextAllowed = await computeNextAllowedGoogleModels(env, current, update);
  const candidateGoogleModel = typeof update.googleModel === 'string' && update.googleModel.trim() ? update.googleModel.trim() : current.googleModel;
  const resolvedGoogleModel = resolveEffectiveGoogleModel(
    { googleModel: candidateGoogleModel, allowedGoogleModels: nextAllowed },
    candidateGoogleModel,
  );

  const nextLlm = await computeNextLlmStored(env, current, update, nextAllowed, resolvedGoogleModel);

  const nextConfig: StoredConfig = {
    spreadsheetId: typeof update.spreadsheetId === 'string' ? update.spreadsheetId.trim() : current.spreadsheetId,
    githubRepo: typeof update.githubRepo === 'string' ? update.githubRepo.trim() : current.githubRepo,
    googleModel: resolvedGoogleModel,
    allowedGoogleModels: nextAllowed,
    generationRules: typeof update.generationRules === 'string' ? update.generationRules.trim() : current.generationRules,
    authorProfile: typeof update.authorProfile === 'string' ? update.authorProfile.trim() : (current.authorProfile || ''),
    disconnectedAuthProviders: current.disconnectedAuthProviders || [],
    githubTokenCiphertext: current.githubTokenCiphertext,
    defaultChannel: update.defaultChannel === 'whatsapp'
      ? 'whatsapp'
      : update.defaultChannel === 'telegram'
        ? 'telegram'
      : update.defaultChannel === 'instagram'
        ? 'instagram'
      : update.defaultChannel === 'gmail'
        ? 'gmail'
      : update.defaultChannel === 'linkedin'
        ? 'linkedin'
        : current.defaultChannel,
    instagramUserId: typeof update.instagramUserId === 'string' ? update.instagramUserId.trim() : current.instagramUserId,
    instagramUsername: typeof update.instagramUsername === 'string' ? update.instagramUsername.trim() : current.instagramUsername,
    instagramAccessTokenCiphertext: current.instagramAccessTokenCiphertext,
    linkedinPersonUrn: typeof update.linkedinPersonUrn === 'string' ? update.linkedinPersonUrn.trim() : current.linkedinPersonUrn,
    linkedinAccessTokenCiphertext: current.linkedinAccessTokenCiphertext,
    gmailEmailAddress: typeof update.gmailEmailAddress === 'string' ? update.gmailEmailAddress.trim() : current.gmailEmailAddress,
    gmailDefaultTo: typeof update.gmailDefaultTo === 'string' ? update.gmailDefaultTo.trim() : (current.gmailDefaultTo || ''),
    gmailDefaultCc: typeof update.gmailDefaultCc === 'string' ? update.gmailDefaultCc.trim() : (current.gmailDefaultCc || ''),
    gmailDefaultBcc: typeof update.gmailDefaultBcc === 'string' ? update.gmailDefaultBcc.trim() : (current.gmailDefaultBcc || ''),
    gmailDefaultSubject: typeof update.gmailDefaultSubject === 'string' ? update.gmailDefaultSubject.trim() : (current.gmailDefaultSubject || ''),
    gmailAccessTokenCiphertext: current.gmailAccessTokenCiphertext,
    gmailRefreshTokenCiphertext: current.gmailRefreshTokenCiphertext,
    telegramBotTokenCiphertext: current.telegramBotTokenCiphertext,
    telegramRecipients: Array.isArray(update.telegramRecipients)
      ? normalizeTelegramRecipients(update.telegramRecipients)
      : current.telegramRecipients,
    whatsappPhoneNumberId: typeof update.whatsappPhoneNumberId === 'string' ? update.whatsappPhoneNumberId.trim() : current.whatsappPhoneNumberId,
    whatsappAccessTokenCiphertext: current.whatsappAccessTokenCiphertext,
    whatsappRecipients: Array.isArray(update.whatsappRecipients)
      ? normalizeWhatsAppRecipients(update.whatsappRecipients)
      : current.whatsappRecipients,
    generationRulesHistory: nextHistory,
    newsResearch:
      FEATURE_NEWS_RESEARCH && update.newsResearch !== undefined
        ? normalizeNewsResearchStored(update.newsResearch)
        : normalizeNewsResearchStored(current.newsResearch),
    llm: nextLlm,
    contentReview: FEATURE_CONTENT_REVIEW
      ? (update.contentReview !== undefined
          ? normalizeContentReviewStored({ ...(current.contentReview || {}), ...update.contentReview })
          : normalizeContentReviewStored(current.contentReview))
      : current.contentReview,
    imageGen: update.imageGen !== undefined
      ? { provider: update.imageGen.provider || current.imageGen?.provider, model: update.imageGen.model }
      : current.imageGen,
  };

  if (update.githubToken) {
    nextConfig.githubTokenCiphertext = await encryptSecret(update.githubToken.trim(), requireSecretEncryptionKey(env));
  }

  if (update.instagramAccessToken) {
    nextConfig.instagramAccessTokenCiphertext = await encryptSecret(update.instagramAccessToken.trim(), requireSecretEncryptionKey(env));
    nextConfig.disconnectedAuthProviders = withoutDisconnectedAuthProvider(nextConfig.disconnectedAuthProviders || [], 'instagram');
  }

  if (update.linkedinAccessToken) {
    nextConfig.linkedinAccessTokenCiphertext = await encryptSecret(update.linkedinAccessToken.trim(), requireSecretEncryptionKey(env));
    nextConfig.disconnectedAuthProviders = withoutDisconnectedAuthProvider(nextConfig.disconnectedAuthProviders || [], 'linkedin');
  }

  if (update.gmailAccessToken) {
    nextConfig.gmailAccessTokenCiphertext = await encryptSecret(update.gmailAccessToken.trim(), requireSecretEncryptionKey(env));
    nextConfig.disconnectedAuthProviders = withoutDisconnectedAuthProvider(nextConfig.disconnectedAuthProviders || [], 'gmail');
  }

  if (update.gmailRefreshToken) {
    nextConfig.gmailRefreshTokenCiphertext = await encryptSecret(update.gmailRefreshToken.trim(), requireSecretEncryptionKey(env));
  }

  if (update.telegramBotToken) {
    nextConfig.telegramBotTokenCiphertext = await encryptSecret(update.telegramBotToken.trim(), requireSecretEncryptionKey(env));
  }

  if (update.whatsappAccessToken) {
    nextConfig.whatsappAccessTokenCiphertext = await encryptSecret(update.whatsappAccessToken.trim(), requireSecretEncryptionKey(env));
    nextConfig.disconnectedAuthProviders = withoutDisconnectedAuthProvider(nextConfig.disconnectedAuthProviders || [], 'whatsapp');
  }

  return nextConfig;
}

async function triggerGithubAction(
  env: Env,
  config: StoredConfig,
  payload: Record<string, unknown>,
  userId = '',
): Promise<{ success: true }> {
  if (!config.githubRepo || !config.githubTokenCiphertext) {
    throw new NotConfiguredError('GitHub dispatch is not configured. Complete the GitHub settings first.');
  }
  const githubRepo = assertGithubRepo(config.githubRepo);

  const eventType = String(payload.eventType || '').trim();
  if (!eventType) {
    throw new ValidationError('Missing repository dispatch event type.');
  }
  if (!(ALLOWED_GITHUB_EVENT_TYPES as readonly string[]).includes(eventType)) {
    throw new ValidationError(
      `Unsupported repository dispatch event type. Allowed: ${ALLOWED_GITHUB_EVENT_TYPES.join(', ')}.`,
      'EVENT_TYPE_NOT_ALLOWED',
    );
  }

  let githubToken: string;
  try {
    githubToken = await decryptSecret(config.githubTokenCiphertext, requireSecretEncryptionKey(env), GITHUB_TOKEN_REAUTH_MESSAGE);
  } catch (error) {
    if (error instanceof Error && error.message === GITHUB_TOKEN_REAUTH_MESSAGE) {
      await updateConfig(env, (raw) => (raw.githubTokenCiphertext === config.githubTokenCiphertext ? { ...raw, githubTokenCiphertext: undefined } : null));
    }
    throw error;
  }

  const innerBase =
    payload.payload && typeof payload.payload === 'object' && !Array.isArray(payload.payload)
      ? (payload.payload as Record<string, unknown>)
      : {};
  const innerPayload = { ...innerBase };
  const ws = workspaceConfigFromStored(config.googleModel, config.allowedGoogleModels, config.llm);
  const llmSettings = await seedLlmSettingsIfEmpty(
    env.PIPELINE_DB,
    config.spreadsheetId,
    config,
    GOOGLE_MODEL_DEFAULT,
    userId,
  );
  const auto = llmSettings.github_automation;
  const automationGemini =
    auto.provider === 'gemini'
      ? auto.model
      : resolveGithubAutomationGeminiModel(ws, FEATURE_MULTI_PROVIDER_LLM);
  const requested = String(innerPayload.google_model ?? '').trim();
  innerPayload.google_model = requested
    ? resolveEffectiveGoogleModel(
        { googleModel: config.googleModel, allowedGoogleModels: config.allowedGoogleModels },
        requested,
      )
    : automationGemini;

  const response = await fetch(`${upstreamBase(env.GITHUB_API_BASE_URL, 'https://api.github.com')}/repos/${githubRepo}/dispatches`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${githubToken}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'linkedin-bot-worker',
    },
    body: JSON.stringify({
      event_type: eventType,
      client_payload: innerPayload,
    }),
  });

  if (response.status !== 204) {
    const message = await response.text().catch(() => '');
    let detail = message.slice(0, 300);
    try { detail = String((JSON.parse(message) as { message?: unknown }).message ?? detail).slice(0, 300); } catch { /* not JSON */ }
    console.error('[github] repository dispatch rejected', { status: response.status, detail });
    // GitHub 401/403/404 on dispatch mean the saved token/repo is wrong -> actionable config error (never a 401 for Google).
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw new UpstreamError(`GitHub rejected the dispatch (${response.status}). Check the repository name and that the token can trigger workflows in Settings. ${detail}`.trim(), 'GITHUB_DISPATCH_REJECTED', 502);
    }
    throw new UpstreamError(`GitHub dispatch failed (${response.status}): ${detail || 'no details'}`, 'GITHUB_DISPATCH_FAILED', response.status === 429 ? 429 : 502);
  }

  return { success: true };
}

export type ScheduledPublishOutcome =
  | { outcome: 'published'; messageId: string | null; warning?: string }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; error: string };

/**
 * Run a scheduled publish (called from the ScheduledPublishAlarm Durable Object).
 *
 * Contract:
 * - Never returns silently: every exit path is logged and returns a typed outcome.
 * - A missing row / failed provider call marks the row 'Failed' with `publish_error` (or keeps 'Published'
 *   with the error text for a failed republish) instead of throwing into the alarm.
 * - The row is atomically claimed as 'Publishing' BEFORE the provider call, so a duplicate alarm delivery
 *   cannot post twice.
 * - It only THROWS for transient infrastructure errors that happen before the claim (e.g. D1 unavailable);
 *   the DO caps how often it retries those.
 */
export async function executeScheduledPublish(env: Env, task: ScheduledPublishTask): Promise<ScheduledPublishOutcome> {
  // The alarm runs outside fetch(): apply the env-driven upstream base URLs here too.
  configureIntegrationBases(env);
  const topicId = String(task.topicId || '').trim();
  if (!topicId) {
    console.error('[scheduled-publish] task has no topicId', { task });
    return { outcome: 'failed', error: 'Scheduled task has no topicId.' };
  }

  let userId = String(task.userId || '').trim().toLowerCase();
  if (!userId) {
    // Tasks armed before userId was persisted: fall back to the workspace owner / first admin.
    userId = await resolveInternalUserId(new Request('https://scheduled-publish.internal/'), env);
    console.warn('[scheduled-publish] legacy task without userId; resolved owner', { topicId, userId });
  }
  if (!userId) {
    console.error('[scheduled-publish] cannot determine task owner', { topicId });
    return { outcome: 'failed', error: 'Scheduled task has no owner (userId) and no admin could be resolved.' };
  }

  const config = await loadStoredConfig(env, userId, { isAdmin: isAdminEmail(env, userId) });
  const { sheets, pipeline } = buildServices(env, userId);
  const row = await pipeline.getRowByTopicId(sheets, config.spreadsheetId, topicId);
  if (!row) {
    console.error('[scheduled-publish] row not found; nothing to publish', { topicId, userId });
    return { outcome: 'failed', error: `Row ${topicId} was not found for ${userId}.` };
  }

  const intent = task.intent || 'publish';
  const normalizedStatus = String(row.status || '').trim().toLowerCase();
  const skip = (reason: string): ScheduledPublishOutcome => {
    console.warn('[scheduled-publish] skipped', { topicId, userId, intent, status: row.status, reason });
    return { outcome: 'skipped', reason };
  };

  if (normalizedStatus === 'blocked') {
    return skip('row is Blocked');
  }
  if (intent === 'publish' && normalizedStatus !== 'approved') {
    return skip(`row status is "${row.status}", expected Approved`);
  }
  if (intent === 'republish' && normalizedStatus !== 'published') {
    return skip(`row status is "${row.status}", expected Published`);
  }
  // Compare INSTANTS, not strings: the row's Post Time is read in the zone the task was armed with.
  const armedInstant = resolveTaskInstantMs(task);
  const rowInstant = parseScheduledTimeToTimestamp(String(row.postTime || ''), task.timeZone);
  if (armedInstant === null || rowInstant === null || rowInstant !== armedInstant) {
    return skip('row was rescheduled after this alarm was armed');
  }

  const restoreStatus = intent === 'republish' ? 'Published' : undefined;
  const fail = async (message: string): Promise<ScheduledPublishOutcome> => {
    console.error('[scheduled-publish] failed', { topicId, userId, channel: task.channel, error: message });
    try {
      await pipeline.markRowPublishFailed(topicId, message, restoreStatus);
    } catch (markError) {
      console.error('[scheduled-publish] could not record failure on row', {
        topicId,
        error: markError instanceof Error ? markError.message : String(markError),
      });
    }
    return { outcome: 'failed', error: message };
  };

  if (!String(row.selectedText || '').trim()) {
    return fail('Approved content text is empty.');
  }

  // Idempotency: only one execution may move the row into 'Publishing'.
  const claimed = await pipeline.claimRowForPublish(topicId, [intent === 'republish' ? 'published' : 'approved']);
  if (!claimed) {
    return skip('row was already claimed by another publish attempt');
  }

  try {
    const result = await publishContent(
      env,
      userId,
      config,
      {
        row: { ...row, status: 'Publishing' },
        channel: task.channel || 'linkedin',
        recipientId: task.recipientId,
        message: row.selectedText,
        documentUrl: task.documentUrl,
        documentTitle: task.documentTitle,
        isScheduledExecution: true,
      },
      sheets,
      pipeline,
    );
    return { outcome: 'published', messageId: result.messageId, warning: result.warning };
  } catch (error) {
    return fail(describeError(error).message);
  }
}

/**
 * Decrypt a SHARED (KV workspace) credential. A ciphertext that no longer decrypts is cleared from KV and
 * surfaces as a typed reconnect error - there is no silent fallback to some other token.
 */
async function decryptSharedCredential(
  env: Env,
  config: StoredConfig,
  cipherField:
    | 'linkedinAccessTokenCiphertext'
    | 'instagramAccessTokenCiphertext'
    | 'gmailAccessTokenCiphertext'
    | 'gmailRefreshTokenCiphertext',
  plain: string | undefined,
  provider: string,
  reauthMessage: string,
): Promise<string> {
  const cipher = config[cipherField];
  if (!cipher) {
    return String(plain || '').trim();
  }
  try {
    return await decryptSecret(cipher, requireSecretEncryptionKey(env), reauthMessage);
  } catch (error) {
    if (error instanceof SecretDecryptError) {
      await updateConfig(env, (raw) => (raw[cipherField] === cipher ? { ...raw, [cipherField]: undefined } : null));
      throw new ReauthRequiredError(provider);
    }
    throw error;
  }
}

interface LinkedInCredential {
  source: 'user' | 'shared';
  accessToken: string;
  personUrn: string;
}

/** Per-user credential first; the shared KV token is a fallback for admins ONLY. */
async function resolveLinkedInCredential(
  env: Env,
  userId: string,
  isAdmin: boolean,
  config: StoredConfig,
): Promise<LinkedInCredential> {
  const user = await loadUserCredential(env.PIPELINE_DB, env, userId, 'linkedin');
  if (user) {
    if (!user.internalId) {
      throw new ReauthRequiredError('linkedin');
    }
    return { source: 'user', accessToken: user.accessToken, personUrn: user.internalId };
  }
  if (isAdmin && config.linkedinPersonUrn && (config.linkedinAccessTokenCiphertext || config.linkedinAccessToken)) {
    const accessToken = await decryptSharedCredential(
      env,
      config,
      'linkedinAccessTokenCiphertext',
      config.linkedinAccessToken,
      'linkedin',
      LINKEDIN_TOKEN_REAUTH_MESSAGE,
    );
    return { source: 'shared', accessToken, personUrn: config.linkedinPersonUrn };
  }
  throw new NotConfiguredError('LinkedIn is not connected. Connect your LinkedIn account from Connections.', 'NOT_CONNECTED');
}

interface InstagramCredential {
  source: 'user' | 'shared';
  accessToken: string;
  instagramUserId: string;
}

async function resolveInstagramCredential(
  env: Env,
  userId: string,
  isAdmin: boolean,
  config: StoredConfig,
): Promise<InstagramCredential> {
  const user = await loadUserCredential(env.PIPELINE_DB, env, userId, 'instagram');
  if (user) {
    if (!user.internalId) {
      throw new ReauthRequiredError('instagram');
    }
    return { source: 'user', accessToken: user.accessToken, instagramUserId: user.internalId };
  }
  if (isAdmin && config.instagramUserId && (config.instagramAccessTokenCiphertext || config.instagramAccessToken)) {
    const accessToken = await decryptSharedCredential(
      env,
      config,
      'instagramAccessTokenCiphertext',
      config.instagramAccessToken,
      'instagram',
      INSTAGRAM_TOKEN_REAUTH_MESSAGE,
    );
    return { source: 'shared', accessToken, instagramUserId: config.instagramUserId };
  }
  throw new NotConfiguredError('Instagram is not connected. Connect your Instagram account from Connections.', 'NOT_CONNECTED');
}

interface GmailCredential {
  source: 'user' | 'shared';
  accessToken: string;
}

/** Exchange a per-user Gmail refresh token for a new access token and persist it. */
async function refreshUserGmailCredential(
  env: Env,
  userId: string,
  user: { internalId: string; displayName: string; refreshTokenEnc: string },
): Promise<string> {
  if (!user.refreshTokenEnc) {
    await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, 'gmail');
    throw new ReauthRequiredError('gmail');
  }
  const encKey = requireSecretEncryptionKey(env);
  let refreshToken: string;
  try {
    refreshToken = await decryptSecret(user.refreshTokenEnc, encKey, GMAIL_TOKEN_REAUTH_MESSAGE);
  } catch (error) {
    if (error instanceof SecretDecryptError) {
      await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, 'gmail');
      throw new ReauthRequiredError('gmail');
    }
    throw error;
  }
  let refreshed: { accessToken: string; expiresInSec?: number };
  try {
    refreshed = await refreshGmailAccessToken(env, refreshToken);
  } catch (error) {
    if (error instanceof ReauthRequiredError) {
      await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, 'gmail');
    }
    throw error;
  }
  await upsertSocialIntegration(env.PIPELINE_DB, {
    userId,
    provider: 'gmail',
    internalId: user.internalId,
    displayName: user.displayName,
    profilePicture: '',
    accessTokenEnc: await encryptSecret(refreshed.accessToken, encKey),
    refreshTokenEnc: user.refreshTokenEnc,
    tokenExpiresAt: expiryIso(refreshed.expiresInSec, DEFAULT_GMAIL_TOKEN_TTL_SEC),
    scopes: GMAIL_OAUTH_SCOPES,
  });
  return refreshed.accessToken;
}

async function resolveGmailCredential(
  env: Env,
  userId: string,
  isAdmin: boolean,
  config: StoredConfig,
): Promise<GmailCredential> {
  const user = await loadUserCredential(env.PIPELINE_DB, env, userId, 'gmail', { allowExpired: true });
  if (user) {
    // Gmail access tokens last ~1h: refresh proactively instead of failing a scheduled send.
    const accessToken = user.expired ? await refreshUserGmailCredential(env, userId, user) : user.accessToken;
    return { source: 'user', accessToken };
  }
  if (isAdmin && config.gmailEmailAddress && (config.gmailAccessTokenCiphertext || config.gmailAccessToken)) {
    const accessToken = await decryptSharedCredential(
      env,
      config,
      'gmailAccessTokenCiphertext',
      config.gmailAccessToken,
      'gmail',
      GMAIL_TOKEN_REAUTH_MESSAGE,
    );
    return { source: 'shared', accessToken };
  }
  throw new NotConfiguredError('Gmail is not connected. Connect your Gmail account from Connections.', 'NOT_CONNECTED');
}

/** A provider rejected the token: flag the caller's integration and surface a stable reconnect error. */
async function handleProviderAuthFailure(
  env: Env,
  userId: string,
  provider: 'linkedin' | 'instagram' | 'gmail',
  source: 'user' | 'shared',
): Promise<never> {
  if (source === 'user') {
    try {
      await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, provider);
    } catch (error) {
      console.error('[publish] could not flag integration needs_reauth', {
        provider,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  throw new ReauthRequiredError(provider);
}

async function publishContent(
  env: Env,
  userId: string,
  config: StoredConfig,
  payload: Record<string, unknown>,
  _sheets: SheetsGateway,
  pipeline: PipelineStore,
): Promise<{
  success: true;
  channel: ChannelId;
  recipientId: string | null;
  messageId: string | null;
  deliveryMode: 'queued' | 'sent';
  mediaMode: 'image' | 'text';
  scheduledTime?: string;
  /** UTC instant (ISO-8601) the post was armed for; present when `deliveryMode` is 'queued'. */
  scheduledAtUtc?: string;
  /** Canonical zone `scheduledTime` is local to, when the caller supplied one. */
  timeZone?: string;
  /** Present when the post went out but saving the result locally did not fully succeed. */
  warning?: string;
}> {
  configureImageFetch({ allowLocalUrls: env.ALLOW_LOCAL_IMAGE_URLS === 'true' });
  const row = coerceSheetRow(payload.row);
  const channel = coerceChannelId(payload.channel);
  const isAdmin = isAdminEmail(env, userId);
  const rawRecipientId = String(payload.recipientId || payload.recipientPhoneNumber || '').trim();
  const recipientId = channel === 'telegram'
    ? normalizeTelegramChatId(rawRecipientId)
    : normalizePhoneNumber(rawRecipientId);
  const message = String(payload.message || row.selectedText || '').trim();
  const { urls: imageUrls, altTexts: imageAltTexts } = resolvePublishImages(payload, row);
  const documentUrl = channel === 'linkedin' ? String(payload.documentUrl || '').trim() : '';
  const documentTitle = String(payload.documentTitle || '').trim().slice(0, 400) || row.topic || 'Document';
  const publishedAt = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const topicIdForRow = requireTopicId(row);

  /**
   * Called AFTER the provider accepted the post. The post is live at this point, so a failure while
   * saving it locally must never surface as a publish failure (the user would re-publish and duplicate
   * it, and a scheduled run would retry). We try the full write, then a minimal one, and report a warning.
   */
  async function markPublishedForChannel(): Promise<string | undefined> {
    let cleanedRow = row;
    try {
      cleanedRow = await cleanupUnusedGeneratedImages(env, row, imageUrls);
    } catch (error) {
      console.warn('[publish] image cleanup skipped', error instanceof Error ? error.message : String(error));
    }
    const { selectedImageId, selectedImageUrlsJson } = serializeRowImageUrls(imageUrls);
    try {
      await pipeline.markRowPublished(config.spreadsheetId, {
        ...cleanedRow,
        status: 'Published',
        selectedText: message,
        selectedImageId,
        selectedImageUrlsJson,
        postTime: publishedAt,
        publishError: '',
      });
      return undefined;
    } catch (error) {
      console.error('[publish] post is live but saving the Published row failed', {
        topicId: topicIdForRow,
        channel,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    try {
      await pipeline.forceStatusPublished(topicIdForRow, new Date().toISOString());
      return `Published to ${channel}, but some post details could not be saved.`;
    } catch (error) {
      console.error('[publish] post is live but even the minimal Published status write failed', {
        topicId: topicIdForRow,
        channel,
        error: error instanceof Error ? error.message : String(error),
      });
      return `Published to ${channel}, but the row status could not be updated. Do not publish it again.`;
    }
  }

  if (!message) {
    throw new ValidationError('Approved content text is empty. Approve or edit the draft before sending it.');
  }

  // Immediate publish accepts altTexts in the payload; remember them on the row so later publishes reuse them.
  if (!payload.isScheduledExecution && Array.isArray(payload.altTexts) && imageUrls.length > 0) {
    const serialized = serializeAltTexts(imageAltTexts, imageUrls.length);
    if (serialized !== String(row.imageAltTextsJson || '')) {
      try {
        const saved = await pipeline.saveImageAltTexts(config.spreadsheetId, row, serialized);
        row.imageAltTextsJson = saved.imageAltTextsJson;
      } catch (e) {
        console.error('[publishContent] saving alt texts failed:', e);
      }
    }
  }

  if (channel === 'instagram' && imageUrls.length === 0) {
    throw new ValidationError('Instagram posts need at least one image. Add or generate an image, then try again.');
  }

  // Optional IANA zone: the row's Post Time is then LOCAL wall time in it (unset = UTC, as before).
  const timeZone = resolveTimeZoneInput(payload.timeZone);
  const scheduledAt = parseScheduledTimeToTimestamp(row.postTime || '', timeZone);
  if (!payload.isScheduledExecution && scheduledAt && scheduledAt > Date.now() + 60000) {
    // Fail now (not at alarm time) when the channel cannot publish for this user anyway.
    if (channel === 'linkedin') {
      await resolveLinkedInCredential(env, userId, isAdmin, config);
    } else if (channel === 'instagram') {
      if (imageUrls.length === 0) {
        throw new ValidationError('Instagram publishing requires a selected image.');
      }
      await resolveInstagramCredential(env, userId, isAdmin, config);
    } else if (channel === 'gmail') {
      await resolveGmailCredential(env, userId, isAdmin, config);
    }
    const intent = String(row.status || '').trim().toLowerCase() === 'published' ? 'republish' : 'publish';
    const armResponse = await armScheduledPublish(env, {
      topicId: topicIdForRow,
      topic: row.topic,
      date: row.date,
      scheduledTime: row.postTime!,
      ...(timeZone ? { timeZone } : {}),
      intent,
      channel,
      recipientId: recipientId || undefined,
      userId,
      documentUrl: documentUrl || undefined,
      documentTitle: documentUrl ? documentTitle : undefined,
    });
    if (!armResponse.ok) {
      const detail = (await armResponse.text().catch(() => '')).slice(0, 200);
      throw new Error(`Could not schedule the post (${armResponse.status}). ${detail}`.trim());
    }
    return {
      success: true,
      channel,
      recipientId: recipientId || null,
      messageId: null,
      deliveryMode: 'queued',
      mediaMode: imageUrls.length > 0 ? 'image' : 'text',
      scheduledTime: row.postTime!.trim(),
      scheduledAtUtc: new Date(scheduledAt).toISOString(),
      ...(timeZone ? { timeZone } : {}),
    };
  }

  if (channel === 'instagram') {
    if (imageUrls.length === 0) {
      throw new ValidationError('Instagram publishing requires a selected image.');
    }

    const credential = await resolveInstagramCredential(env, userId, isAdmin, config);
    let publishResult: { postId: string | null };
    try {
      publishResult = await publishInstagramPost({
        accessToken: credential.accessToken,
        instagramUserId: credential.instagramUserId,
        caption: message,
        imageUrls,
        altText: deriveAltText(message, row.topic),
        altTexts: imageAltTexts,
      });
    } catch (error) {
      // The Instagram client throws InstagramAuthError (Meta code 190); map it to the stable reconnect error.
      if (error instanceof ProviderAuthError || isAuthRejection(error, 'InstagramAuthError')) {
        return handleProviderAuthFailure(env, userId, 'instagram', credential.source);
      }
      throw error;
    }

    const warning = await markPublishedForChannel();

    return {
      success: true,
      channel,
      recipientId: null,
      messageId: publishResult.postId,
      deliveryMode: 'sent',
      mediaMode: 'image',
      ...(warning ? { warning } : {}),
    };
  }

  if (channel === 'linkedin') {
    const credential = await resolveLinkedInCredential(env, userId, isAdmin, config);
    let publishResult: { postId: string | null };
    try {
      publishResult = documentUrl
        ? await publishLinkedInDocument({
            accessToken: credential.accessToken,
            personUrn: credential.personUrn,
            text: message,
            documentUrl,
            documentTitle,
          })
        : await publishLinkedInPost({
            accessToken: credential.accessToken,
            personUrn: credential.personUrn,
            text: message,
            imageUrl: imageUrls.length === 1 ? imageUrls[0] : undefined,
            imageUrls: imageUrls.length > 1 ? imageUrls : undefined,
            altTexts: imageAltTexts,
          });
    } catch (error) {
      // The LinkedIn client throws LinkedInAuthError on a 401; map it to the stable reconnect error.
      if (error instanceof ProviderAuthError || isAuthRejection(error, 'LinkedInAuthError')) {
        return handleProviderAuthFailure(env, userId, 'linkedin', credential.source);
      }
      throw error;
    }

    const warning = await markPublishedForChannel();

    return {
      success: true,
      channel,
      recipientId: null,
      messageId: publishResult.postId,
      deliveryMode: 'sent',
      mediaMode: documentUrl || imageUrls.length > 0 ? 'image' : 'text',
      ...(warning ? { warning } : {}),
    };
  }

  if (channel === 'telegram') {
    if (!recipientId) {
      throw new ValidationError('A valid Telegram chat ID is required.');
    }

    const botToken = await resolveTelegramBotToken(env, config);

    const sendResult = await sendTelegramMessage({
      botToken,
      chatId: recipientId,
      text: message,
      imageUrl: imageUrls.length === 1 ? imageUrls[0] : undefined,
      imageUrls: imageUrls.length > 1 ? imageUrls : undefined,
    });

    const warning = await markPublishedForChannel();

    return {
      success: true,
      channel,
      recipientId,
      messageId: sendResult.messageId,
      deliveryMode: 'sent',
      mediaMode: imageUrls.length > 0 ? 'image' : 'text',
      ...(warning ? { warning } : {}),
    };
  }

  if (channel === 'gmail') {
    const credential = await resolveGmailCredential(env, userId, isAdmin, config);

    const gmailRequest: Parameters<typeof sendGmailMessage>[0] = {
      accessToken: credential.accessToken,
      to: String(payload.emailTo || row.emailTo || ''),
      cc: String(payload.emailCc || row.emailCc || ''),
      bcc: String(payload.emailBcc || row.emailBcc || ''),
      subject: String(payload.emailSubject || row.emailSubject || row.topic || 'New Message'),
      body: message,
    };
    if (imageUrls.length > 0) {
      const assets = await Promise.all(imageUrls.map((u) => fetchImageAsset(u)));
      gmailRequest.inlineImages = assets.map((a) => ({ contentType: a.contentType, bytes: a.bytes }));
    }

    let sendResult: { messageId: string | null };
    try {
      sendResult = await sendGmailMessage(gmailRequest);
    } catch (error) {
      if (!(error instanceof GmailAuthError)) {
        throw error;
      }
      // Access token rejected: refresh once, then retry the send.
      let newAccessToken: string;
      if (credential.source === 'user') {
        const row2 = await loadUserCredential(env.PIPELINE_DB, env, userId, 'gmail', { allowExpired: true });
        if (!row2) {
          throw new ReauthRequiredError('gmail');
        }
        newAccessToken = await refreshUserGmailCredential(env, userId, row2);
      } else {
        const sharedRefresh = await decryptSharedCredential(
          env,
          config,
          'gmailRefreshTokenCiphertext',
          config.gmailRefreshToken,
          'gmail',
          GMAIL_TOKEN_REAUTH_MESSAGE,
        );
        newAccessToken = (await refreshGmailAccessToken(env, sharedRefresh)).accessToken;
        const gmailAccessTokenCiphertext = await encryptSecret(newAccessToken, requireSecretEncryptionKey(env));
        await updateConfig(env, (raw) => ({ ...raw, gmailAccessTokenCiphertext, gmailAccessToken: undefined }));
      }
      try {
        sendResult = await sendGmailMessage({ ...gmailRequest, accessToken: newAccessToken });
      } catch (retryError) {
        if (retryError instanceof GmailAuthError) {
          return handleProviderAuthFailure(env, userId, 'gmail', credential.source);
        }
        throw retryError;
      }
    }

    const warning = await markPublishedForChannel();

    const gmailTo = String(payload.emailTo || row.emailTo || '').trim();

    return {
      success: true,
      channel,
      recipientId: gmailTo || null,
      messageId: sendResult.messageId,
      deliveryMode: 'sent',
      mediaMode: imageUrls.length > 0 ? 'image' : 'text',
      ...(warning ? { warning } : {}),
    };
  }

  if (!recipientId) {
    throw new ValidationError('A valid WhatsApp recipient phone number is required.');
  }

  if (!config.whatsappPhoneNumberId || (!config.whatsappAccessTokenCiphertext && !config.whatsappAccessToken)) {
    throw new NotConfiguredError('WhatsApp delivery is not configured. Ask an admin to add the phone number ID and access token.');
  }

  let accessToken: string;
  if (config.whatsappAccessTokenCiphertext) {
    try {
      accessToken = await decryptSecret(
        config.whatsappAccessTokenCiphertext,
        requireSecretEncryptionKey(env),
        WHATSAPP_TOKEN_REAUTH_MESSAGE,
      );
    } catch (error) {
      if (error instanceof SecretDecryptError) {
        await updateConfig(env, (raw) => (raw.whatsappAccessTokenCiphertext === config.whatsappAccessTokenCiphertext ? { ...raw, whatsappAccessTokenCiphertext: undefined } : null));
      }
      throw error;
    }
  } else {
    accessToken = String(config.whatsappAccessToken || '').trim();
  }

  const sendResult = await sendWhatsAppMessage({
    accessToken,
    phoneNumberId: config.whatsappPhoneNumberId,
    to: recipientId,
    text: message,
    imageUrl: imageUrls.length === 1 ? imageUrls[0] : undefined,
    imageUrls: imageUrls.length > 1 ? imageUrls : undefined,
    template: env.WHATSAPP_TEMPLATE_NAME ? { name: env.WHATSAPP_TEMPLATE_NAME, bodyParams: [message] } : undefined,
  });

  const warning = await markPublishedForChannel();

  return {
    success: true,
    channel,
    recipientId,
    messageId: sendResult.messageId,
    deliveryMode: 'sent',
    mediaMode: imageUrls.length > 0 ? 'image' : 'text',
    ...(warning ? { warning } : {}),
  };
}

function shouldDeleteUnusedGeneratedImages(env: Env): boolean {
  const raw = String(env.DELETE_UNUSED_GENERATED_IMAGES || 'true').trim().toLowerCase();
  return raw !== '0' && raw !== 'false' && raw !== 'no';
}

function parseGcsObjectReference(url: string): { bucketName: string; objectName: string } {
  const value = String(url || '').trim();
  if (!value) {
    return { bucketName: '', objectName: '' };
  }

  if (value.startsWith('gs://')) {
    const withoutScheme = value.slice(5);
    const slashIndex = withoutScheme.indexOf('/');
    if (slashIndex === -1) {
      return { bucketName: withoutScheme, objectName: '' };
    }
    return {
      bucketName: withoutScheme.slice(0, slashIndex),
      objectName: withoutScheme.slice(slashIndex + 1),
    };
  }

  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.replace(/^\//, '');

    if (host === 'storage.googleapis.com') {
      const slashIndex = path.indexOf('/');
      if (slashIndex === -1) {
        return { bucketName: path, objectName: '' };
      }
      return {
        bucketName: decodeURIComponent(path.slice(0, slashIndex)),
        objectName: decodeURIComponent(path.slice(slashIndex + 1)),
      };
    }

    if (host.endsWith('.storage.googleapis.com')) {
      return {
        bucketName: host.slice(0, -'.storage.googleapis.com'.length),
        objectName: decodeURIComponent(path),
      };
    }
  } catch {
    return { bucketName: '', objectName: '' };
  }

  return { bucketName: '', objectName: '' };
}

async function cleanupUnusedGeneratedImages(env: Env, row: SheetRow, selectedImageUrls: string[]): Promise<SheetRow> {
  const configuredBucket = String(env.GOOGLE_CLOUD_STORAGE_BUCKET || '').trim();
  if (!configuredBucket || !shouldDeleteUnusedGeneratedImages(env)) {
    return row;
  }

  const candidateUrls = [row.imageLink1, row.imageLink2, row.imageLink3, row.imageLink4]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  if (candidateUrls.length === 0) {
    return row;
  }

  const keep = new Set(selectedImageUrls.map((u) => u.trim()).filter(Boolean));
  const accessToken = await mintGoogleAccessToken(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const deletedUrls = new Set<string>();

  for (const candidate of candidateUrls) {
    if (keep.has(candidate)) {
      continue;
    }

    const { bucketName, objectName } = parseGcsObjectReference(candidate);
    if (bucketName !== configuredBucket || !objectName) {
      continue;
    }

    const deleteUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucketName)}/o/${encodeURIComponent(objectName)}`;
    const response = await fetch(deleteUrl, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (response.ok || response.status === 404) {
      deletedUrls.add(candidate);
      continue;
    }

    const message = await response.text();
    console.warn(`Unable to delete unused GCS image ${candidate}: ${message || response.status}`);
  }

  if (deletedUrls.size === 0) {
    return row;
  }

  return {
    ...row,
    imageLink1: deletedUrls.has(row.imageLink1) ? '' : row.imageLink1,
    imageLink2: deletedUrls.has(row.imageLink2) ? '' : row.imageLink2,
    imageLink3: deletedUrls.has(row.imageLink3) ? '' : row.imageLink3,
    imageLink4: deletedUrls.has(row.imageLink4) ? '' : row.imageLink4,
  };
}

/** Best-effort: remove all row image URLs that live in the configured GCS bucket before sheet rows are deleted. Respects DELETE_UNUSED_GENERATED_IMAGES like publish-time cleanup. */
async function deleteGcsObjectsForTopicRow(env: Env, row: SheetRow): Promise<void> {
  const configuredBucket = String(env.GOOGLE_CLOUD_STORAGE_BUCKET || '').trim();
  if (!configuredBucket || !shouldDeleteUnusedGeneratedImages(env)) {
    return;
  }

  const fromSlots = [row.imageLink1, row.imageLink2, row.imageLink3, row.imageLink4]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const fromSelected = parseRowImageUrls(row);
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const u of [...fromSlots, ...fromSelected]) {
    const t = String(u || '').trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      candidates.push(t);
    }
  }
  if (candidates.length === 0) {
    return;
  }

  let accessToken: string;
  try {
    accessToken = await mintGoogleAccessToken(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  } catch (error) {
    console.warn('deleteGcsObjectsForTopicRow: failed to mint access token', {
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  for (const candidate of candidates) {
    const { bucketName, objectName } = parseGcsObjectReference(candidate);
    if (bucketName !== configuredBucket || !objectName) {
      continue;
    }

    const deleteUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucketName)}/o/${encodeURIComponent(objectName)}`;
    const response = await fetch(deleteUrl, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (response.ok || response.status === 404) {
      continue;
    }

    const message = await response.text();
    console.warn(`Unable to delete GCS object for removed topic (${candidate}): ${message || response.status}`);
  }
}

function coerceChannelId(value: unknown): ChannelId {
  if (
    value !== 'instagram' &&
    value !== 'linkedin' &&
    value !== 'telegram' &&
    value !== 'whatsapp' &&
    value !== 'gmail'
  ) {
    throw new ValidationError('Unsupported delivery channel.');
  }

  return value;
}

function normalizeTelegramRecipients(value: unknown): TelegramRecipient[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((entry) => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      label: String((entry as TelegramRecipient).label || '').trim(),
      chatId: normalizeTelegramChatId(String((entry as TelegramRecipient).chatId || '')),
    }))
    .filter((entry) => entry.label && entry.chatId);
}

function normalizeWhatsAppRecipients(value: unknown): WhatsAppRecipient[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((entry) => Boolean(entry) && typeof entry === 'object')
    .map((entry) => ({
      label: String((entry as WhatsAppRecipient).label || '').trim(),
      phoneNumber: normalizePhoneNumber(String((entry as WhatsAppRecipient).phoneNumber || '')),
    }))
    .filter((entry) => entry.label && entry.phoneNumber);
}

function normalizeTelegramChatId(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  if (trimmed.startsWith('@')) {
    return /^@[A-Za-z0-9_]{4,}$/.test(trimmed) ? trimmed : '';
  }

  const compact = trimmed.replace(/\s+/g, '');
  return /^-?\d+$/.test(compact) ? compact : '';
}

function normalizePhoneNumber(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  const hasPlusPrefix = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  return digits ? `${hasPlusPrefix ? '+' : ''}${digits}` : '';
}

function requireSecretEncryptionKey(env: Env): string {
  return requireEncryptionKey(env);
}



























/** Hosts whose image URLs usually fail in browser <img> (hotlink / tracking / auth) or spam the console. */
const SERP_IMAGE_HOTLINK_BLOCKED_HOST_SUFFIXES = [
  'tiktok.com',
  'tiktokcdn.com',
  'tiktokv.com',
  'instagram.com',
  'cdninstagram.com',
  'facebook.com',
  'fb.com',
] as const;

function isSerpImageHotlinkBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return SERP_IMAGE_HOTLINK_BLOCKED_HOST_SUFFIXES.some((suff) => h === suff || h.endsWith(`.${suff}`));
}

function isLikelyBrowserHotlinkableImageUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return false;
    }
    const host = u.hostname.toLowerCase();
    if (isSerpImageHotlinkBlockedHost(host)) {
      return false;
    }
    if ((host === 'www.google.com' || host === 'google.com') && u.pathname.startsWith('/url')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Prefer thumbnail first (often Google's cached copy on gstatic), then original, then link —
 * so topic-based search does not surface TikTok originals that break in the media panel.
 */
function pickHotlinkFriendlySerpImageUrl(item: SerpApiImageResult): string | null {
  const candidates = [item.thumbnail, item.original, item.link];
  for (const raw of candidates) {
    if (typeof raw !== 'string') {
      continue;
    }
    const trimmed = raw.trim();
    if (isLikelyBrowserHotlinkableImageUrl(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

function collectHotlinkFriendlySerpImageUrls(results: SerpApiImageResult[] | undefined, maxUrls: number): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const item of results || []) {
    if (urls.length >= maxUrls) {
      break;
    }
    const url = pickHotlinkFriendlySerpImageUrl(item);
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function normalizeSearchText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function deriveSearchSubject(topic: string): string {
  let subject = normalizeSearchText(topic);
  if (!subject) {
    return '';
  }

  subject = subject
    .replace(/\b\d+\s*(?:word|words|sentence|sentences|line|lines|caption|captions)\b/gi, ' ')
    .replace(/\b(?:in|within|under)\s+\d+\s*words?\b/gi, ' ')
    .replace(/\bwith\s+[^.?!,;]{0,120}?\bimages?\b.*$/gi, ' ')
    .replace(/\bwith\s+[^.?!,;]{0,120}?\bpictures?\b.*$/gi, ' ');
  subject = normalizeSearchText(subject);

  const lowered = subject.toLowerCase();
  for (const separator of [' about ', ' on ']) {
    const index = lowered.indexOf(separator);
    if (index > -1 && subject.slice(0, index).trim().split(/\s+/).length <= 6) {
      subject = subject.slice(index + separator.length);
      break;
    }
  }

  subject = subject
    .replace(/^(?:write|draft|create|generate|make|give|prepare|find|show)\s+/i, '')
    .replace(/^(?:a|an|the)\s+/i, '')
    .replace(/^(?:topic|caption|captions|post|posts|sentence|sentences)\s+/i, '')
    .replace(/^(?:about|on)\s+/i, '')
    .replace(/\bfor\s+linkedin\b/gi, ' ');

  return normalizeSearchText(subject.replace(/^[\s\-:,.]+|[\s\-:,.]+$/g, '')) || normalizeSearchText(topic);
}

function buildSearchQueries(topic: string, imageSearch = false): string[] {
  const subject = deriveSearchSubject(topic);
  const queries: string[] = [];
  const seen = new Set<string>();

  const addQuery = (value: string) => {
    const normalized = normalizeSearchText(value);
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      return;
    }

    seen.add(key);
    queries.push(normalized);
  };

  addQuery(subject);
  if (imageSearch) {
    addQuery(`${subject} image`);
    addQuery(`${subject} cartoon image`);
    addQuery(`${subject} characters`);
  } else {
    addQuery(`${subject} cartoon`);
    addQuery(`${subject} characters`);
    addQuery(`${subject} background`);
  }
  addQuery(topic);

  return queries;
}

function requireSerpApiKey(env: Env): string {
  const apiKey = String(env.SERPAPI_API_KEY || '').trim();
  if (!apiKey) {
    throw new NotConfiguredError('Missing SERPAPI_API_KEY in the Worker environment. Add it before requesting alternate images.');
  }

  return apiKey;
}

function requireStorageBucket(env: Env): string {
  const bucketName = String(env.GOOGLE_CLOUD_STORAGE_BUCKET || '').trim();
  if (!bucketName) {
    throw new NotConfiguredError('Missing GOOGLE_CLOUD_STORAGE_BUCKET in the Worker environment. Add it before uploading or refreshing images.');
  }

  return bucketName;
}

async function runSerpApiSearch(env: Env, query: string, numResults: number, imageSearch = false): Promise<SerpApiSearchResponse> {
  const apiKey = requireSerpApiKey(env);
  const params = new URLSearchParams({
    api_key: apiKey,
    q: query,
    num: String(Math.max(1, numResults)),
    safe: 'active',
    hl: 'en',
    no_cache: 'true',
    engine: imageSearch ? 'google_images' : 'google',
  });

  const response = await fetch(`${upstreamBase(env.SERPAPI_BASE_URL, 'https://serpapi.com')}/search.json?${params.toString()}`);
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`SerpApi image search failed with status ${response.status}. Verify SERPAPI_API_KEY and available credits. ${message.slice(0, 240)}`.trim());
  }

  const payload = (await response.json()) as SerpApiSearchResponse;
  if (payload.error) {
    throw new Error(`SerpApi image search failed: ${payload.error}`);
  }

  return payload;
}

async function fetchCandidateImageUrls(env: Env, topic: string, count: number): Promise<string[]> {
  const collected: string[] = [];
  const seen = new Set<string>();

  for (const query of buildSearchQueries(topic, true)) {
    if (collected.length >= count) {
      break;
    }

    const payload = await runSerpApiSearch(env, query, Math.max(count * 12, 36), true);
    const batch = collectHotlinkFriendlySerpImageUrls(payload.images_results, Number.MAX_SAFE_INTEGER);
    for (const url of batch) {
      if (seen.has(url)) {
        continue;
      }
      seen.add(url);
      collected.push(url);
      if (collected.length >= count) {
        break;
      }
    }
  }

  return collected;
}

function guessFileExtension(contentType: string, fileName = ''): string {
  const normalizedType = contentType.toLowerCase();
  if (normalizedType.includes('png')) {
    return '.png';
  }
  if (normalizedType.includes('webp')) {
    return '.webp';
  }
  if (normalizedType.includes('pdf')) {
    return '.pdf';
  }
  if (normalizedType.includes('gif')) {
    return '.gif';
  }
  if (normalizedType.includes('svg')) {
    return '.svg';
  }
  if (normalizedType.includes('jpeg') || normalizedType.includes('jpg')) {
    return '.jpg';
  }

  const explicitExtension = fileName.match(/\.[a-zA-Z0-9]+$/)?.[0]?.toLowerCase();
  return explicitExtension || '.jpg';
}

function gcsObjectPrefixFromTopicId(topicId: string): string {
  const s = topicId.replace(/-/g, '').slice(0, 40);
  return s || 'img';
}

function buildPublicGcsUrl(bucketName: string, objectName: string): string {
  const encodedPath = objectName
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `https://storage.googleapis.com/${bucketName}/${encodedPath}`;
}

function buildDraftImageObjectName(topicKey: string, ordinal: number, contentType: string, fileName = ''): string {
  const extension = guessFileExtension(contentType, fileName);
  const time = Date.now().toString(36);
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  const suffix = `-${time}-${random}-${ordinal}${extension}`;
  return `${topicKey}${suffix}`;
}

async function uploadBytesToGcs(
  env: Env,
  topicKey: string,
  ordinal: number,
  bytes: ArrayBuffer,
  contentType: string,
  fileName = '',
): Promise<string> {
  const bucketName = requireStorageBucket(env);
  const objectName = buildDraftImageObjectName(topicKey, ordinal, contentType, fileName);
  const accessToken = await mintGoogleAccessToken(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const response = await fetch(
    `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucketName)}/o?uploadType=media&name=${encodeURIComponent(objectName)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': contentType,
      },
      body: bytes,
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Google Cloud Storage upload failed: ${message || response.status}`);
  }

  return buildPublicGcsUrl(bucketName, objectName);
}

/** Max decoded size of an uploaded draft image (matches the download cap in integrations/media.ts). */
const MAX_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024;

function decodeDataUrl(dataUrl: string): { bytes: ArrayBuffer; contentType: string } {
  // base64 inflates by 4/3; reject before decoding so a huge payload cannot exhaust Worker memory.
  if (dataUrl.length > Math.ceil((MAX_UPLOAD_IMAGE_BYTES * 4) / 3) + 512) {
    throw new ValidationError('Uploaded image is larger than the 10MB limit.', 'PAYLOAD_TOO_LARGE');
  }
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/);
  if (!match) {
    throw new ValidationError('Invalid uploaded image payload.');
  }

  const contentType = match[1]?.trim() || 'image/jpeg';
  const bytes = Uint8Array.from(atob(match[2] || ''), (character) => character.charCodeAt(0));
  return {
    bytes: bytes.buffer,
    contentType,
  };
}

async function fetchDraftImages(env: Env, payload: Record<string, unknown>): Promise<DraftImageListResult> {
  const topic = String(payload.topic || '').trim();
  const searchQuery = String(payload.searchQuery ?? '').trim();
  const requestedCount = Number(payload.count || 8);
  const count = Number.isFinite(requestedCount) ? Math.min(8, Math.max(1, Math.trunc(requestedCount))) : 8;

  if (!topic) {
    throw new ValidationError('Topic is required to fetch alternate images.');
  }

  let candidates: string[];

  if (searchQuery) {
    const serpPayload = await runSerpApiSearch(env, searchQuery, Math.max(count * 12, 36), true);
    candidates = collectHotlinkFriendlySerpImageUrls(serpPayload.images_results, count);
    if (candidates.length === 0) {
      throw new Error(`No images found for "${searchQuery}".`);
    }
  } else {
    candidates = await fetchCandidateImageUrls(env, topic, count);
    if (candidates.length === 0) {
      throw new Error(`No alternate images were found for "${topic}".`);
    }
  }

  return { imageUrls: candidates.slice(0, count) };
}

async function promoteDraftImageUrl(env: Env, payload: Record<string, unknown>): Promise<DraftImagePromoteResult> {
  const topicId = String(payload.topicId || '').trim();
  const sourceUrl = String(payload.sourceUrl || '').trim();

  if (!topicId) {
    throw new ValidationError('topicId is required to save the selected image.');
  }
  if (!sourceUrl) {
    throw new ValidationError('Image URL is required.');
  }

  let asset: Awaited<ReturnType<typeof fetchImageAsset>>;
  try {
    asset = await fetchImageAsset(normalizeDeliveryImageUrl(sourceUrl));
  } catch (error) {
    console.error('[promoteDraftImageUrl] image fetch failed:', error);
    throw new AppError('IMAGE_FETCH_FAILED', 'We could not download that image. Try again or pick a different image.');
  }
  const imageUrl = await uploadBytesToGcs(env, gcsObjectPrefixFromTopicId(topicId), 1, asset.bytes, asset.contentType);
  return { imageUrl };
}

async function uploadDraftImage(env: Env, payload: Record<string, unknown>): Promise<DraftImageUploadResult> {
  const topicId = String(payload.topicId || '').trim();
  const fileName = String(payload.fileName || '').trim();
  const fallbackContentType = String(payload.contentType || '').trim() || 'image/jpeg';
  const dataUrl = String(payload.dataUrl || '').trim();

  if (!topicId) {
    throw new ValidationError('topicId is required to upload an image.');
  }

  if (!dataUrl) {
    throw new ValidationError('Missing uploaded image payload.');
  }

  const decoded = decodeDataUrl(dataUrl);
  const contentType = decoded.contentType || fallbackContentType;
  if (!contentType.toLowerCase().startsWith('image/')) {
    throw new ValidationError('Only image uploads are supported.');
  }

  const imageUrl = await uploadBytesToGcs(env, gcsObjectPrefixFromTopicId(topicId), 1, decoded.bytes, contentType, fileName);
  return { imageUrl };
}

const MAX_DRAFT_DOCUMENT_BYTES = 25 * 1024 * 1024;

/** Stores a PDF (LinkedIn native document carousel) in the same storage path as draft images. */
export async function uploadDraftDocument(env: Env, payload: Record<string, unknown>): Promise<DraftDocumentUploadResult> {
  const topicId = String(payload.topicId || '').trim();
  const fileName = String(payload.fileName || '').trim();
  const dataUrl = String(payload.dataUrl || '').trim();
  if (!topicId) throw new Error('topicId is required to upload a document.');
  if (!dataUrl) throw new Error('Missing uploaded document payload.');
  const decoded = decodeDataUrl(dataUrl);
  const contentType = (decoded.contentType || String(payload.contentType || '')).toLowerCase();
  if (contentType !== 'application/pdf') {
    throw new Error('Only PDF documents are supported.');
  }
  if (decoded.bytes.byteLength > MAX_DRAFT_DOCUMENT_BYTES) {
    throw new Error('That PDF is too large. Keep it under 25 MB.');
  }
  const documentUrl = await uploadBytesToGcs(env, gcsObjectPrefixFromTopicId(topicId), 1, decoded.bytes, contentType, fileName || 'carousel.pdf');
  return { documentUrl };
}

/** Persists per-image alt texts (aligned to the row's selected image URLs) on the draft row. */
export async function saveImageAltTexts(
  pipeline: PipelineStore,
  sheets: SheetsGateway,
  spreadsheetId: string,
  payload: Record<string, unknown>,
): Promise<SheetRow> {
  const topicId = String(payload.topicId || '').trim();
  if (!topicId) throw new Error('topicId is required.');
  if (!Array.isArray(payload.altTexts)) throw new Error('altTexts must be an array of strings.');
  const row = await findRowForCarouselImpl(pipeline, sheets, spreadsheetId, topicId);
  if (!row) throw new Error(`Row not found for topicId: ${topicId}`);
  const urlCount = parseRowImageUrls(row).length;
  const serialized = serializeAltTexts(payload.altTexts, urlCount > 0 ? urlCount : payload.altTexts.length);
  return pipeline.saveImageAltTexts(spreadsheetId, row, serialized);
}



/** Sends a short, clearly labelled test message to the channel's configured destination. */
export async function sendTestMessage(
  env: Env,
  session: VerifiedSession,
  config: StoredConfig,
  payload: Record<string, unknown>,
): Promise<{ ok: true }> {
  const channel = String(payload.channel || '').trim().toLowerCase();
  const text = String(payload.text || '').trim() || undefined;
  if (channel === 'telegram') {
    const chatId = normalizeTelegramChatId(String(payload.recipientId || config.telegramRecipients[0]?.chatId || ''));
    if (!chatId) {
      throw new AppError('CHANNEL_NOT_CONNECTED', 'Add a Telegram chat ID on the Connections page first.');
    }
    const botToken = await resolveTelegramBotToken(env, config);
    await sendTelegramTestMessage({ botToken, chatId, text });
    return { ok: true };
  }
  if (channel === 'whatsapp') {
    const to = normalizePhoneNumber(String(payload.recipientId || config.whatsappRecipients[0]?.phoneNumber || ''));
    if (!to) {
      throw new AppError('CHANNEL_NOT_CONNECTED', 'Add a WhatsApp recipient on the Connections page first.');
    }
    if (!config.whatsappPhoneNumberId || (!config.whatsappAccessTokenCiphertext && !config.whatsappAccessToken)) {
      throw new AppError('CHANNEL_NOT_CONNECTED', 'WhatsApp is not connected yet. Connect it on the Connections page.');
    }
    const accessToken = config.whatsappAccessTokenCiphertext
      ? await decryptSecret(config.whatsappAccessTokenCiphertext, requireSecretEncryptionKey(env), WHATSAPP_TOKEN_REAUTH_MESSAGE)
      : String(config.whatsappAccessToken || '').trim();
    await sendWhatsAppTestMessage({ accessToken, phoneNumberId: config.whatsappPhoneNumberId, to, text });
    return { ok: true };
  }
  if (channel === 'gmail') {
    let accessToken = '';
    const userGmail = await getSocialIntegration(env.PIPELINE_DB, session.userId, 'gmail');
    if (userGmail && !userGmail.needs_reauth) {
      try {
        accessToken = await decryptSecret(userGmail.access_token_enc, requireSecretEncryptionKey(env), 'Gmail token could not be decrypted.');
      } catch {
        accessToken = '';
      }
    }
    if (!accessToken) {
      if (config.gmailAccessTokenCiphertext) {
        accessToken = await decryptSecret(config.gmailAccessTokenCiphertext, requireSecretEncryptionKey(env), GMAIL_TOKEN_REAUTH_MESSAGE);
      } else {
        accessToken = String(config.gmailAccessToken || '').trim();
      }
    }
    if (!accessToken) {
      throw new AppError('CHANNEL_NOT_CONNECTED', 'Gmail is not connected yet. Connect it on the Connections page.');
    }
    try {
      await sendGmailTestMessage({ accessToken, to: session.email, text });
    } catch (error) {
      if (error instanceof GmailAuthError) {
        throw new AppError('TOKEN_EXPIRED', 'Your Gmail connection has expired. Reconnect Gmail on the Connections page and try again.');
      }
      throw error;
    }
    return { ok: true };
  }
  throw new Error('channel must be one of: telegram, whatsapp, gmail.');
}

function sanitizeDownloadFileName(fileName: string, contentType: string): string {
  // ASCII allowlist only (no quotes, CR/LF, slashes or path dots), capped, so it is safe inside a header.
  const cleaned = fileName
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 100);
  if (cleaned) {
    return cleaned;
  }

  return `linkedin-post-image${guessFileExtension(contentType, fileName)}`;
}

async function downloadDraftImage(payload: Record<string, unknown>): Promise<Response> {
  const rawUrl = String(payload.url || '').trim();
  const suggestedFileName = String(payload.fileName || '').trim();

  if (!rawUrl) {
    throw new ValidationError('Image URL is required to download an image.');
  }

  const asset = await fetchImageAsset(normalizeDeliveryImageUrl(rawUrl));
  const fileName = sanitizeDownloadFileName(suggestedFileName, asset.contentType);
  return new Response(asset.bytes, {
    status: 200,
    headers: {
      'Content-Type': asset.contentType,
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  });
}



export async function mintGoogleAccessToken(serviceAccountJson: string): Promise<string> {
  let credentials: ServiceAccountCredentials;
  try {
    credentials = JSON.parse(serviceAccountJson) as ServiceAccountCredentials;
  } catch {
    throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON value in Worker secrets.');
  }

  if (!credentials.client_email || !credentials.private_key) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON must include client_email and private_key.');
  }

  const tokenUri = credentials.token_uri || 'https://oauth2.googleapis.com/token';
  const issuedAt = Math.floor(Date.now() / 1000);
  const assertion = await signJwt(
    { alg: 'RS256', typ: 'JWT' },
    {
      iss: credentials.client_email,
      scope: GOOGLE_API_SCOPES,
      aud: tokenUri,
      exp: issuedAt + 3600,
      iat: issuedAt,
    },
    credentials.private_key,
  );

  const response = await fetch(tokenUri, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Failed to mint Google access token: ${message || response.status}`);
  }

  const payload = (await response.json()) as { access_token?: string };
  if (!payload.access_token) {
    throw new Error('Google token endpoint did not return an access token.');
  }

  return payload.access_token;
}

async function signJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKeyPem: string,
): Promise<string> {
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem),
    {
      name: 'RSASSA-PKCS1-v1_5',
      hash: 'SHA-256',
    },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, textEncoder.encode(signingInput));
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

function buildCorsHeaders(request: Request, env: Env): Headers {
  const origin = request.headers.get('Origin');
  const allowedOrigins = parseEmailList(env.CORS_ALLOWED_ORIGINS).map(normalizeOriginForCors);
  const allowAnyOrigin = allowedOrigins.length === 0 || allowedOrigins.includes('*');
  const originNorm = origin ? normalizeOriginForCors(origin) : '';
  const allowOrigin = allowAnyOrigin
    ? '*'
    : originNorm && allowedOrigins.includes(originNorm)
      ? origin
      : '';

  const headers = new Headers({
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  });

  if (allowOrigin) {
    headers.set('Access-Control-Allow-Origin', allowOrigin);
  }

  return headers;
}

function jsonResponse<T>(payload: ApiEnvelope<T>, status: number, corsHeaders: Headers): Response {
  const headers = new Headers(corsHeaders);
  headers.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(payload), { status, headers });
}

function withCorsHeaders(response: Response, corsHeaders: Headers): Response {
  const headers = new Headers(response.headers);
  corsHeaders.forEach((value, key) => {
    headers.set(key, value);
  });

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\n/g, '')
    .replace(/\s+/g, '');

  const bytes = base64ToBytes(normalized);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function base64UrlEncode(value: string | ArrayBuffer): string {
  const bytes = typeof value === 'string' ? textEncoder.encode(value) : new Uint8Array(value);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const textEncoder = new TextEncoder();

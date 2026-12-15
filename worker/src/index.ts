import { publishInstagramPost } from './integrations/instagram';
import { publishLinkedInPost, publishLinkedInDocument } from './integrations/linkedin';
import { configureIntegrationBases } from './integrations/config';
import { fetchImageAsset, normalizeDeliveryImageUrl } from './integrations/media';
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
import {
  armScheduledPublish,
  handleCancelScheduledPublishDispatch,
  parseScheduledTimeToTimestamp,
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
import { AppError, classifyError } from './db/apiErrors';
import { buildServices } from './services';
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
  code?: string;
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
  name?: string;
  picture?: string;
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

const CONFIG_KEY = 'shared-config';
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

      return jsonResponse({ ok: false, error: 'Not found.' }, 404, corsHeaders);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405, corsHeaders);
    }

    if (url.pathname === '/internal/schedule-linkedin-publish') {
      return handleScheduledLinkedInPublishRequest(request, env);
    }

    if (url.pathname === '/internal/render-jobs') {
      return handleCreateRenderJob(request, renderDeps(env));
    }

    if (url.pathname === '/internal/render-callback') {
      return handleRenderCallback(request, renderDeps(env));
    }

    if (url.pathname === '/internal/render-publish') {
      return handleRenderPublish(request, await renderPublishDeps(env));
    }

    if (url.pathname === '/internal/render-job-status') {
      return handleRenderJobStatus(request, renderDeps(env));
    }

    if (url.pathname === '/internal/merged-rows') {
      return handleInternalMergedRowsRequest(request, env);
    }

    if (url.pathname === '/internal/pipeline-upsert') {
      return handleInternalPipelineUpsertRequest(request, env);
    }

    if (url.pathname === '/internal/github-automation-gemini-model') {
      return handleInternalGithubAutomationGeminiModelRequest(request, env);
    }

    if (url.pathname === '/internal/github-automation-generate-variants') {
      return handleInternalGithubAutomationGenerateVariantsRequest(request, env);
    }

    try {
      const { action, idToken, payload } = await parseRequest(request);
      if (!action) {
        throw new Error('Missing action.');
      }

      const session = await verifySession(idToken, env);
      if (action === 'downloadDraftImage') {
        const response = await downloadDraftImage(payload ?? {});
        return withCorsHeaders(response, corsHeaders);
      }

      const storedConfig = await loadStoredConfig(env, session.userId, { isAdmin: session.isAdmin });
      const { sheets, pipeline } = buildServices(env, session.userId);
      const data = await dispatchAction(action, payload ?? {}, session, storedConfig, env, sheets, pipeline, request);
      return jsonResponse({ ok: true, data }, 200, corsHeaders);
    } catch (error) {
      console.error('[request] failed:', error instanceof Error ? error.stack || error.message : error);
      const { code, message } = classifyError(error);
      return jsonResponse({ ok: false, error: message, code, message }, 400, corsHeaders);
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
      ).catch(() => undefined),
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

async function verifySchedulerSecret(request: Request, env: Env): Promise<Response | null> {
  const providedSecret = String(request.headers.get('X-Scheduler-Secret') || '').trim();
  const expectedSecret = String(env.WORKER_SCHEDULER_SECRET || '').trim();
  if (!expectedSecret || providedSecret !== expectedSecret) {
    return Response.json({ ok: false, error: 'Unauthorized scheduler request.' }, { status: 401 });
  }
  return null;
}

async function handleScheduledLinkedInPublishRequest(request: Request, env: Env): Promise<Response> {
  const authError = await verifySchedulerSecret(request, env);
  if (authError) {
    return authError;
  }

  const config = await loadStoredConfig(env);
  ensureSpreadsheetConfigured(config);
  if (!config.linkedinPersonUrn || (!config.linkedinAccessTokenCiphertext && !config.linkedinAccessToken)) {
    return Response.json({ ok: false, error: 'LinkedIn publishing is not configured in the Worker.' }, { status: 400 });
  }

  const payload = await request.json<ScheduledPublishTask & { topic?: string; date?: string }>();
  let topicId = String(payload.topicId || '').trim();
  const scheduledTime = String(payload.scheduledTime || '').trim();
  const topic = String(payload.topic || '').trim();
  const date = String(payload.date || '').trim();

  if (!scheduledTime) {
    return Response.json({ ok: false, error: 'Missing scheduledTime in scheduling payload.' }, { status: 400 });
  }

  if (!topicId && topic && date) {
    const { sheets, pipeline } = buildServices(env);
    const rows = await pipeline.getMergedRows(sheets, config.spreadsheetId);
    const match = rows.find((r) => r.topic.trim() === topic && r.date.trim() === date);
    topicId = String(match?.topicId || '').trim();
  }

  if (!topicId) {
    return Response.json(
      { ok: false, error: 'Missing topicId (or topic + date so the Worker can resolve it).' },
      { status: 400 },
    );
  }

  const response = await armScheduledPublish(env, {
    topicId,
    topic,
    date,
    scheduledTime,
    intent: payload.intent || 'publish',
    channel: payload.channel,
    recipientId: payload.recipientId,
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
  const authError = await verifySchedulerSecret(request, env);
  if (authError) {
    return authError;
  }

  const config = await loadStoredConfig(env);
  ensureSpreadsheetConfigured(config);
  const { sheets, pipeline } = buildServices(env);
  const rows = await pipeline.getMergedRows(sheets, config.spreadsheetId);
  return Response.json({ ok: true, data: rows });
}

async function handleInternalPipelineUpsertRequest(request: Request, env: Env): Promise<Response> {
  const authError = await verifySchedulerSecret(request, env);
  if (authError) {
    return authError;
  }

  const config = await loadStoredConfig(env);
  ensureSpreadsheetConfigured(config);
  const body = (await request.json()) as { row?: unknown };
  const row = coerceSheetRow(body.row);
  const { pipeline } = buildServices(env);
  await pipeline.upsertFull(config.spreadsheetId, row);
  return Response.json({ ok: true });
}

/** Same Gemini model id the Worker injects into GitHub `repository_dispatch` for draft automation. */
async function handleInternalGithubAutomationGeminiModelRequest(request: Request, env: Env): Promise<Response> {
  const authError = await verifySchedulerSecret(request, env);
  if (authError) {
    return authError;
  }

  const config = await loadStoredConfig(env);
  ensureSpreadsheetConfigured(config);
  const llmSettings = await seedLlmSettingsIfEmpty(
    env.PIPELINE_DB,
    config.spreadsheetId,
    config,
    GOOGLE_MODEL_DEFAULT,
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
  const authError = await verifySchedulerSecret(request, env);
  if (authError) {
    return authError;
  }

  const config = await loadStoredConfig(env);
  ensureSpreadsheetConfigured(config);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  try {
    const data = await runGithubAutomationGenerateVariants(
      env,
      config.spreadsheetId,
      config,
      body,
      GOOGLE_MODEL_DEFAULT,
    );
    return Response.json({ ok: true, data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'GitHub automation generation failed.';
    return Response.json({ ok: false, error: message }, { status: 400 });
  }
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
      const llmSettings = storedConfig.spreadsheetId
        ? await seedLlmSettingsIfEmpty(env.PIPELINE_DB, workspaceIdOf(storedConfig, env), storedConfig, GOOGLE_MODEL_DEFAULT)
        : undefined;
      const publicConfig = toPublicConfig(storedConfig, env);
      const [integrations, userRow] = await Promise.all([
        listSocialIntegrations(env.PIPELINE_DB, session.userId),
        env.PIPELINE_DB.prepare('SELECT onboarding_completed FROM users WHERE id = ?1')
          .bind(session.userId).first<{ onboarding_completed: number }>(),
      ]);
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
        throw new Error('Multi-provider LLM is disabled for this deployment.');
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
      throw new Error('Unknown LLM provider.');
    }
    case 'getLlmProviderCatalog': {
      if (!FEATURE_MULTI_PROVIDER_LLM) {
        throw new Error('Multi-provider LLM is disabled for this deployment.');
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
      const settings = await seedLlmSettingsIfEmpty(env.PIPELINE_DB, workspaceIdOf(storedConfig, env), storedConfig, GOOGLE_MODEL_DEFAULT);
      return settings;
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
        throw new Error(`Unknown LLM setting key: ${key}`);
      }
      const ref = payload.ref as { provider?: string; model?: string } | undefined;
      if (!ref?.provider || !ref?.model) {
        throw new Error('saveLlmSetting requires payload.ref with provider and model.');
      }
      const provider = String(ref.provider).trim();
      const model = String(ref.model).trim();
      if (provider !== 'gemini' && provider !== 'grok' && provider !== 'openrouter') {
        throw new Error(`Unknown provider: ${provider}`);
      }
      if (!isLlmProviderConfigured(env, provider as import('./llm/types').LlmProviderId)) {
        throw new Error(`Provider "${provider}" is not configured in this Worker environment.`);
      }
      await setLlmSettingInD1(env.PIPELINE_DB, workspaceIdOf(storedConfig, env), key, { provider: provider as import('./llm/types').LlmProviderId, model });
      return { ok: true, key, provider, model };
    }
    case 'getRows': {
      const sid = String(storedConfig.spreadsheetId || '').trim();
      if (!sid) {
        // No sheet configured — return rows from D1 only
        return pipeline.getRowsByUserId();
      }
      // Sheet configured — merge Sheets + D1; fall back to D1 on access errors (e.g. 403)
      try {
        return await pipeline.getMergedRows(sheets, sid);
      } catch (e) {
        console.error('[getRows] Sheets merge failed, falling back to D1:', e);
        return pipeline.getRowsByUserId();
      }
    }
    case 'generateQuickChange':
      return generateQuickChangePreview(env, storedConfig, payload, (templateId) =>
        storedConfig.spreadsheetId ? sheets.getPostTemplateRulesById(storedConfig.spreadsheetId, templateId) : Promise.resolve(null),
      );
    case 'generateVariantsPreview':
      return generateVariantsPreview(env, storedConfig, payload, (templateId) =>
        storedConfig.spreadsheetId ? sheets.getPostTemplateRulesById(storedConfig.spreadsheetId, templateId) : Promise.resolve(null),
      );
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
      if (!topicText) throw new Error('topic is required.');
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
        String(payload.status || ''),
        String(payload.selectedText || ''),
        String(payload.selectedImageId || ''),
        String(payload.postTime || ''),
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
      ensureSheetsConfigured(storedConfig);
      return pipeline.createDraftFromPublished(
        sheets,
        storedConfig.spreadsheetId,
        coerceSheetRow(payload.row),
        String(payload.selectedText || ''),
        String(payload.selectedImageId || ''),
        String(payload.postTime || ''),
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
        String(payload.postTime || ''),
      );
    case 'deleteRow': {
      const rowToDelete = coerceSheetRow(payload.row);
      const topicIdToDelete = requireTopicId(rowToDelete);
      await deleteGcsObjectsForTopicRow(env, rowToDelete);
      return deleteTopicRow({
        deleteLocal: () =>
          Promise.all([
            pipeline.deletePipelineRow(storedConfig.spreadsheetId, topicIdToDelete),
            deleteNewsSnapshotsByTopicId(env.PIPELINE_DB, storedConfig.spreadsheetId, topicIdToDelete),
          ]),
        deleteSheet: storedConfig.spreadsheetId
          ? () => sheets.deleteRow(storedConfig.spreadsheetId, rowToDelete)
          : undefined,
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
        return [];
      }
      try {
        return await sheets.listPostTemplates(sid);
      } catch (e) {
        console.error('[listPostTemplates] Sheets read failed:', e);
        return [];
      }
    }
    case 'createPostTemplate':
      ensureSheetsConfigured(storedConfig);
      return sheets.createPostTemplate(
        storedConfig.spreadsheetId,
        String(payload.name || '').trim(),
        String(payload.rules ?? ''),
      );
    case 'updatePostTemplate':
      ensureSheetsConfigured(storedConfig);
      return sheets.updatePostTemplate(
        storedConfig.spreadsheetId,
        String(payload.templateId || '').trim(),
        String(payload.name || '').trim(),
        String(payload.rules ?? ''),
      );
    case 'deletePostTemplate':
      ensureSheetsConfigured(storedConfig);
      return sheets.deletePostTemplate(storedConfig.spreadsheetId, String(payload.templateId || '').trim());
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
      return startLinkedInAuth(request, env, session);
    case 'startInstagramAuth':
      return startInstagramAuth(request, env, session);
    case 'startWhatsAppAuth':
      ensureAdmin(session);
      return startWhatsAppAuth(request, env, session);
    case 'startGmailAuth':
      return startGmailAuth(request, env, session);
    case 'disconnectChannelAuth':
      ensureAdmin(session);
      return disconnectChannelAuth(env, storedConfig, String(payload.provider || '').trim());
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
      return triggerGithubAction(env, storedConfig, payload);
    case 'publishContent':
      return publishContent(env, session.userId, storedConfig, payload, sheets, pipeline);
    case 'cancelScheduledPublish':
      return handleCancelScheduledPublishDispatch(env, payload);
    case 'searchNewsResearch':
      if (!FEATURE_NEWS_RESEARCH) {
        throw new Error('News research is disabled for this deployment.');
      }
      return searchNewsResearch(
        env,
        normalizeNewsResearchStored(storedConfig.newsResearch),
        payload,
        storedConfig.spreadsheetId,
      );
    case 'bulkImportCampaign':
      ensureSheetsConfigured(storedConfig);
      if (!FEATURE_CAMPAIGN) {
        throw new Error('Campaign import is disabled for this deployment.');
      }
      return pipeline.bulkImportCampaign(
        sheets,
        storedConfig.spreadsheetId,
        coerceBulkCampaignPostsFromPayload(payload),
      );
    case 'listNewsResearchHistory':
      if (!FEATURE_NEWS_RESEARCH) {
        throw new Error('News research is disabled for this deployment.');
      }
      {
        const topicId = String(payload.topicId || '').trim();
        const limitRaw = Number(payload.limit);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(50, Math.floor(limitRaw)) : 20;
        return listNewsResearchHistory(env.PIPELINE_DB, storedConfig.spreadsheetId, {
          topicId: topicId || undefined,
          limit,
        });
      }
    case 'getNewsResearchSnapshot':
      if (!FEATURE_NEWS_RESEARCH) {
        throw new Error('News research is disabled for this deployment.');
      }
      {
        const id = String(payload.id || '').trim();
        if (!id) {
          throw new Error('Snapshot id is required.');
        }
        const snap = await getNewsResearchSnapshotById(env.PIPELINE_DB, storedConfig.spreadsheetId, id);
        if (!snap) {
          throw new Error('Snapshot not found.');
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
        throw new Error('Content review is disabled for this deployment.');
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
        throw new Error('Generation worker integration is disabled for this deployment.');
      }
      if (!isGenerationWorkerConfigured(env)) {
        throw new Error('GENERATION_WORKER_URL is not configured. Set it in Worker environment.');
      }
      // D1-only workspaces (no Google Sheet) look the row up directly in D1.
      const findRowForCarousel = (topicId: string) =>
        findRowForCarouselImpl(pipeline, sheets, storedConfig.spreadsheetId, topicId);
      const { format: rawFormat, ...genPayload } = payload as Record<string, unknown>;
      const genFormat = parseGenerationFormat(rawFormat);
      const genResult = await callGenerationWorker(env, {
        spreadsheetId: storedConfig.spreadsheetId,
        ...genPayload,
        ...(genFormat ? { format: genFormat } : {}),
        ...(storedConfig.imageGen ? { imageGen: storedConfig.imageGen } : {}),
      } as Parameters<typeof callGenerationWorker>[1]);

      // C4: Auto-save generation results to D1
      const topicIdForSave = String((payload as Record<string, unknown>).topicId || '').trim();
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
        if (!topicId) throw new Error('topicId is required.');
        const row = await pipeline.getRowByTopicId(sheets, storedConfig.spreadsheetId, topicId);
        if (!row) throw new Error(`Row not found for topicId: ${topicId}`);
        return row;
      });
    }
    case 'getTestGroup': {
      return handleGetTestGroup(payload);
    }
    case 'listPatterns': {
      const baseUrl = String(env.GENERATION_WORKER_URL || '').trim().replace(/\/$/, '');
      if (!baseUrl) {
        throw new Error('GENERATION_WORKER_URL is not configured. Set it in Worker environment.');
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
      return pipeline.savePatternMetadata(storedConfig.spreadsheetId, coerceSheetRow(row), {
        generationRunId: generationRunId || '',
        patternId: String(patternId || '').trim(),
        patternName: patternName || '',
        patternRationale: patternRationale || '',
      });
    }
    case 'getIntegrations':
      return listSocialIntegrations(env.PIPELINE_DB, session.userId);

    case 'deleteIntegration': {
      const provider = String(payload.provider || '').trim();
      if (!provider) throw new Error('Missing provider.');
      await deleteSocialIntegration(env.PIPELINE_DB, session.userId, provider);
      return { ok: true };
    }

    case 'connectSpreadsheet': {
      const { spreadsheetId, driveAccessToken } = payload as {
        spreadsheetId: string;
        driveAccessToken: string;
      };
      if (!String(spreadsheetId || '').trim()) throw new Error('spreadsheetId is required.');
      if (!String(driveAccessToken || '').trim()) throw new Error('driveAccessToken is required.');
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
      if (!sid) throw new Error('No Google Sheet is connected. Connect one from the Connections page first.');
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
      throw new Error(`Unknown action: ${action}`);
  }
}

function isPastExpiry(iso: string | null | undefined): boolean {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) && t <= Date.now();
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

/** Workspace key for D1-only features (LLM settings etc.) when no Google Sheet is connected. */
function workspaceIdOf(config: StoredConfig, env: Env): string {
  return String(config.spreadsheetId || env.DEV_SPREADSHEET_ID || '').trim() || 'default';
}

/** Throws a coded error when the action genuinely needs a connected Google Sheet. */
function ensureSheetsConfigured(config: StoredConfig): void {
  if (!config.spreadsheetId) {
    throw new AppError('SHEETS_NOT_CONFIGURED', 'This action needs a connected Google Sheet. Connect one from the Connections page, or keep working without it.');
  }
}

function ensureSpreadsheetConfigured(config: StoredConfig): void {
  if (!config.spreadsheetId) {
    throw new Error('Missing spreadsheet configuration. Ask an admin to configure the shared workspace.');
  }
}

function ensureAdmin(session: VerifiedSession): void {
  if (!session.isAdmin) {
    throw new Error('Only admin users can change shared configuration.');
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
    throw new Error('Missing row payload.');
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj['topic'] !== 'string') {
    throw new Error('Row payload is missing required field: topic');
  }
  if (typeof obj['date'] !== 'string') {
    throw new Error('Row payload is missing required field: date');
  }
  if (typeof obj['topicId'] !== 'string') {
    throw new Error('Row payload is missing required field: topicId');
  }
  return value as SheetRow;
}

async function parseRequest(request: Request): Promise<RequestPayload> {
  const contentType = request.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    return request.json<RequestPayload>();
  }

  const formData = await request.formData();
  const rawPayload = formData.get('payload');
  return {
    action: String(formData.get('action') || ''),
    idToken: String(formData.get('idToken') || ''),
    payload: rawPayload ? (JSON.parse(String(rawPayload)) as Record<string, unknown>) : {},
  };
}

function parseEmailList(value: string | undefined): string[] {
  return String(value || '')
    .split(/[\s,]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** Used when `ADMIN_EMAILS` is missing or empty so we never treat every user as admin. */
const DEFAULT_ADMIN_EMAIL = '99pratyush@gmail.com';

function resolveAdminEmailAllowlist(env: Env): string[] {
  const fromEnv = parseEmailList(env.ADMIN_EMAILS);
  if (fromEnv.length > 0) {
    return fromEnv;
  }
  return [DEFAULT_ADMIN_EMAIL];
}

async function verifySession(idToken: string | undefined, env: Env): Promise<VerifiedSession> {
  if (!idToken) {
    throw new Error('Unauthorized: missing Google ID token.');
  }

  const bypassSession = tryResolveDevGoogleAuthBypassSession(idToken, env);
  if (bypassSession) {
    // Dev bypass: upsert a synthetic user row so the rest of the code works.
    await upsertUser(env.PIPELINE_DB, bypassSession.email, 'Dev User', '').catch(() => undefined);
    return { ...bypassSession, userId: bypassSession.email };
  }

  const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
  if (!response.ok) {
    throw new Error('Unauthorized: invalid or expired Google token.');
  }

  const tokenInfo = (await response.json()) as GoogleTokenInfo;
  const email = String(tokenInfo.email || '').toLowerCase();
  const emailVerified = String(tokenInfo.email_verified || '').toLowerCase() === 'true';

  if (!email || !emailVerified) {
    throw new Error('Unauthorized: Google account email is not verified.');
  }

  if (env.GOOGLE_CLIENT_ID && tokenInfo.aud !== env.GOOGLE_CLIENT_ID) {
    throw new Error('Unauthorized: Google token audience does not match this app.');
  }

  // ALLOWED_EMAILS is now optional: if set, acts as an allowlist; if empty, any Google account can log in.
  const allowedEmails = parseEmailList(env.ALLOWED_EMAILS);
  if (allowedEmails.length > 0 && !allowedEmails.includes(email)) {
    throw new Error('Unauthorized: this Google account is not on the allowed users list.');
  }

  // Upsert user into D1 on every login (updates name/avatar if they changed).
  const displayName = String(tokenInfo.name || '').trim();
  const avatarUrl = String(tokenInfo.picture || '').trim();
  await upsertUser(env.PIPELINE_DB, email, displayName, avatarUrl).catch(() => undefined);

  const adminEmails = resolveAdminEmailAllowlist(env);
  return {
    email,
    userId: email,
    isAdmin: adminEmails.includes(email),
  };
}

async function loadStoredConfig(
  env: Env,
  userId?: string,
  ctx?: { isAdmin?: boolean },
): Promise<StoredConfig> {
  const config = await env.CONFIG_KV.get<StoredConfig>(CONFIG_KEY, 'json');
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
    instagramUserId: instagramDisconnected ? '' : (config?.instagramUserId || String(env.INSTAGRAM_USER_ID || '').trim()),
    instagramUsername: instagramDisconnected ? '' : (config?.instagramUsername || String(env.INSTAGRAM_USERNAME || '').trim()),
    instagramAccessTokenCiphertext: instagramDisconnected ? undefined : (config?.instagramAccessTokenCiphertext || undefined),
    instagramAccessToken: instagramDisconnected ? undefined : (String(env.INSTAGRAM_ACCESS_TOKEN || '').trim() || undefined),
    linkedinPersonUrn: linkedinDisconnected ? '' : (config?.linkedinPersonUrn || String(env.LINKEDIN_PERSON_URN || '').trim()),
    linkedinAccessTokenCiphertext: linkedinDisconnected ? undefined : (config?.linkedinAccessTokenCiphertext || undefined),
    linkedinAccessToken: linkedinDisconnected ? undefined : (String(env.LINKEDIN_ACCESS_TOKEN || '').trim() || undefined),
    gmailEmailAddress: gmailDisconnected ? '' : (config?.gmailEmailAddress || ''),
    gmailDefaultTo: config?.gmailDefaultTo || '',
    gmailDefaultCc: config?.gmailDefaultCc || '',
    gmailDefaultBcc: config?.gmailDefaultBcc || '',
    gmailDefaultSubject: config?.gmailDefaultSubject || '',
    gmailAccessTokenCiphertext: gmailDisconnected ? undefined : (config?.gmailAccessTokenCiphertext || undefined),
    gmailAccessToken: gmailDisconnected ? undefined : (config?.gmailAccessToken || undefined),
    gmailRefreshTokenCiphertext: gmailDisconnected ? undefined : (config?.gmailRefreshTokenCiphertext || undefined),
    gmailRefreshToken: gmailDisconnected ? undefined : (config?.gmailRefreshToken || undefined),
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

function requireFrontendOrigin(request: Request): string {
  const origin = String(request.headers.get('origin') || '').trim();
  if (!origin) {
    throw new Error('Missing frontend origin. Open the dashboard in a browser and try again.');
  }

  return origin;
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
    throw new Error('The OAuth session is missing or expired. Start the connection again.');
  }

  return record;
}

async function startLinkedInAuth(request: Request, env: Env, session: VerifiedSession): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasLinkedInOAuthConfig(env)) {
    throw new Error('LinkedIn OAuth is not configured in the Worker environment. Add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET first.');
  }

  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/linkedin/callback`;
  await storeOAuthState(env, state, {
    provider: 'linkedin',
    email: session.email,
    origin: requireFrontendOrigin(request),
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

async function startInstagramAuth(request: Request, env: Env, session: VerifiedSession): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasInstagramOAuthConfig(env)) {
    throw new Error('Instagram OAuth is not configured in the Worker environment. Add INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET first.');
  }

  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/instagram/callback`;
  await storeOAuthState(env, state, {
    provider: 'instagram',
    email: session.email,
    origin: requireFrontendOrigin(request),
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

async function startWhatsAppAuth(request: Request, env: Env, session: VerifiedSession): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasMetaOAuthConfig(env)) {
    throw new Error('Meta OAuth is not configured in the Worker environment. Add META_APP_ID and META_APP_SECRET first.');
  }

  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/whatsapp/callback`;
  await storeOAuthState(env, state, {
    provider: 'whatsapp',
    email: session.email,
    origin: requireFrontendOrigin(request),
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

async function startGmailAuth(request: Request, env: Env, session: VerifiedSession): Promise<{ authorizationUrl: string; callbackOrigin: string }> {
  if (!hasGmailOAuthConfig(env)) {
    throw new Error('Gmail OAuth is not configured in the Worker environment. Add GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET first.');
  }

  const state = createRandomToken();
  const callbackOrigin = buildWorkerOrigin(request, env);
  const redirectUri = `${callbackOrigin}/auth/gmail/callback`;
  await storeOAuthState(env, state, {
    provider: 'gmail',
    email: session.email,
    origin: requireFrontendOrigin(request),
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
    throw new Error('Missing WhatsApp phone selection.');
  }

  const key = `${WHATSAPP_PENDING_PREFIX}${connectionId}`;
  const pending = await env.CONFIG_KV.get<PendingWhatsAppConnectionRecord>(key, 'json');
  if (!pending) {
    throw new Error('The WhatsApp connection session expired. Start the connection again.');
  }

  if (pending.email !== session.email) {
    throw new Error('This WhatsApp connection belongs to a different admin session. Start the connection again.');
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
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: false,
      error: decodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  if (!code) {
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: false,
      error: 'LinkedIn did not return an authorization code.',
    });
  }

  try {
    const linkedinToken = await exchangeLinkedInCodeForToken(code, oauthState.redirectUri, env);
    const accessToken = linkedinToken.accessToken;
    const personUrn = await fetchLinkedInPersonUrn(accessToken);
    await persistLinkedInConnection(env, accessToken, personUrn);
    // Also store per-user token in D1
    const encKey = requireSecretEncryptionKey(env);
    await upsertSocialIntegration(env.PIPELINE_DB, {
      userId: oauthState.email,
      provider: 'linkedin',
      internalId: personUrn,
      displayName: '',
      profilePicture: '',
      accessTokenEnc: await encryptSecret(accessToken, encKey),
      refreshTokenEnc: '',
      tokenExpiresAt: new Date(Date.now() + (linkedinToken.expiresIn && linkedinToken.expiresIn > 0 ? linkedinToken.expiresIn : 60 * 24 * 60 * 60) * 1000).toISOString(),
      scopes: String(linkedinToken.scope || '').replace(/,/g, ' ').trim() || LINKEDIN_OAUTH_SCOPE,
    }).catch(() => undefined);
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'linkedin',
      ok: true,
    });
  } catch (error) {
    return oauthPopupResponse(oauthState.origin, {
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
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: false,
      error: decodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').replace(/#_$/, '').trim();
  if (!code) {
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: false,
      error: 'Instagram did not return an authorization code.',
    });
  }

  try {
    const igToken = await exchangeInstagramCodeForLongLivedToken(code, oauthState.redirectUri, env);
    const accessToken = igToken.token;
    const instagramAccount = await fetchInstagramAccount(accessToken);
    await persistInstagramConnection(env, accessToken, instagramAccount.userId, instagramAccount.username);
    // Also store per-user token in D1
    const encKey = requireSecretEncryptionKey(env);
    await upsertSocialIntegration(env.PIPELINE_DB, {
      userId: oauthState.email,
      provider: 'instagram',
      internalId: instagramAccount.userId,
      displayName: instagramAccount.username,
      profilePicture: '',
      accessTokenEnc: await encryptSecret(accessToken, encKey),
      refreshTokenEnc: '',
      tokenExpiresAt: new Date(Date.now() + (igToken.expiresIn && igToken.expiresIn > 0 ? igToken.expiresIn : 60 * 24 * 60 * 60) * 1000).toISOString(),
      scopes: INSTAGRAM_OAUTH_SCOPE,
    }).catch(() => undefined);
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'instagram',
      ok: true,
    });
  } catch (error) {
    return oauthPopupResponse(oauthState.origin, {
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
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: false,
      error: decodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  if (!code) {
    return oauthPopupResponse(oauthState.origin, {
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
      return oauthPopupResponse(oauthState.origin, {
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

    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'whatsapp',
      ok: true,
      payload: {
        connectionId,
        options,
      },
    });
  } catch (error) {
    return oauthPopupResponse(oauthState.origin, {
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
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: decodeURIComponent(errorMessage),
    });
  }

  const code = String(url.searchParams.get('code') || '').trim();
  if (!code) {
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: 'Gmail did not return an authorization code.',
    });
  }

  try {
    const tokens = await exchangeGmailCodeForToken(code, oauthState.redirectUri, env);
    const profile = await fetchGmailProfile(tokens.access_token);
    await persistGmailConnection(env, tokens.access_token, tokens.refresh_token || '', profile.email);
    // Also store per-user token in D1
    const encKey = requireSecretEncryptionKey(env);
    const refreshToken = tokens.refresh_token || '';
    await upsertSocialIntegration(env.PIPELINE_DB, {
      userId: oauthState.email,
      provider: 'gmail',
      internalId: profile.email,
      displayName: profile.email,
      profilePicture: '',
      accessTokenEnc: await encryptSecret(tokens.access_token, encKey),
      refreshTokenEnc: refreshToken ? await encryptSecret(refreshToken, encKey) : '',
      tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(), // 1 hour
      scopes: GMAIL_OAUTH_SCOPES,
    }).catch(() => undefined);
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: true,
    });
  } catch (error) {
    return oauthPopupResponse(oauthState.origin, {
      source: 'channel-bot-oauth',
      provider: 'gmail',
      ok: false,
      error: error instanceof Error ? error.message : 'Gmail connection failed.',
    });
  }
}

async function exchangeLinkedInCodeForToken(code: string, redirectUri: string, env: Env): Promise<{ accessToken: string; expiresIn?: number; scope?: string }> {
  const response = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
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

  return { accessToken, expiresIn: payload?.expires_in, scope: payload?.scope };
}

async function exchangeGmailCodeForToken(code: string, redirectUri: string, env: Env): Promise<{ access_token: string; refresh_token?: string }> {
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
  };
}

async function refreshGmailAccessToken(env: Env, config: StoredConfig): Promise<string> {
  const refreshToken = config.gmailRefreshTokenCiphertext
    ? await decryptSecret(config.gmailRefreshTokenCiphertext, requireSecretEncryptionKey(env), GMAIL_TOKEN_REAUTH_MESSAGE)
    : String(config.gmailRefreshToken || '').trim();

  if (!refreshToken) {
    throw new Error(GMAIL_TOKEN_REAUTH_MESSAGE);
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
    throw new Error(payload?.error_description || payload?.error || 'Gmail token refresh failed. Reconnect Gmail in Settings.');
  }

  return newAccessToken;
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

async function exchangeInstagramCodeForLongLivedToken(code: string, redirectUri: string, env: Env): Promise<{ token: string; expiresIn?: number }> {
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
    ? { token: longToken, expiresIn: longPayload?.expires_in }
    : { token: shortToken, expiresIn: 60 * 60 };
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

async function fetchLinkedInPersonUrn(accessToken: string): Promise<string> {
  const userInfoResponse = await fetch('https://api.linkedin.com/v2/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const userInfoPayload = (await userInfoResponse.json().catch(() => null)) as LinkedInUserInfoResponse | null;
  const subjectId = String(userInfoPayload?.sub || '').trim();
  if (userInfoResponse.ok && subjectId) {
    return `urn:li:person:${subjectId}`;
  }

  const response = await fetch('https://api.linkedin.com/v2/me', {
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

async function persistLinkedInConnection(env: Env, accessToken: string, personUrn: string): Promise<BotConfig> {
  const current = await loadStoredConfig(env);
  const nextConfig: StoredConfig = {
    ...current,
    disconnectedAuthProviders: withoutDisconnectedAuthProvider(current.disconnectedAuthProviders || [], 'linkedin'),
    linkedinPersonUrn: personUrn,
    linkedinAccessTokenCiphertext: await encryptSecret(accessToken, requireSecretEncryptionKey(env)),
    linkedinAccessToken: undefined,
  };
  await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
  return toPublicConfig(nextConfig, env);
}

async function persistInstagramConnection(env: Env, accessToken: string, instagramUserId: string, instagramUsername: string): Promise<BotConfig> {
  const current = await loadStoredConfig(env);
  const nextConfig: StoredConfig = {
    ...current,
    disconnectedAuthProviders: withoutDisconnectedAuthProvider(current.disconnectedAuthProviders || [], 'instagram'),
    instagramUserId,
    instagramUsername,
    instagramAccessTokenCiphertext: await encryptSecret(accessToken, requireSecretEncryptionKey(env)),
    instagramAccessToken: undefined,
  };
  await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
  return toPublicConfig(nextConfig, env);
}

async function persistWhatsAppConnection(env: Env, accessToken: string, phoneNumberId: string): Promise<BotConfig> {
  const current = await loadStoredConfig(env);
  const nextConfig: StoredConfig = {
    ...current,
    disconnectedAuthProviders: withoutDisconnectedAuthProvider(current.disconnectedAuthProviders || [], 'whatsapp'),
    whatsappPhoneNumberId: phoneNumberId,
    whatsappAccessTokenCiphertext: await encryptSecret(accessToken, requireSecretEncryptionKey(env)),
    whatsappAccessToken: undefined,
  };
  await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
  return toPublicConfig(nextConfig, env);
}

async function persistGmailConnection(env: Env, accessToken: string, refreshToken: string, email: string): Promise<BotConfig> {
  const current = await loadStoredConfig(env);
  const nextConfig: StoredConfig = {
    ...current,
    disconnectedAuthProviders: withoutDisconnectedAuthProvider(current.disconnectedAuthProviders || [], 'gmail'),
    gmailEmailAddress: email,
    gmailAccessTokenCiphertext: await encryptSecret(accessToken, requireSecretEncryptionKey(env)),
    gmailAccessToken: undefined,
  };

  if (refreshToken) {
    nextConfig.gmailRefreshTokenCiphertext = await encryptSecret(refreshToken, requireSecretEncryptionKey(env));
    nextConfig.gmailRefreshToken = undefined;
  }

  await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
  return toPublicConfig(nextConfig, env);
}

async function disconnectChannelAuth(env: Env, current: StoredConfig, provider: string): Promise<BotConfig> {
  if (provider !== 'instagram' && provider !== 'linkedin' && provider !== 'whatsapp' && provider !== 'gmail') {
    throw new Error('Choose a valid OAuth channel to disconnect.');
  }

  const nextConfig: StoredConfig = {
    ...current,
    disconnectedAuthProviders: withDisconnectedAuthProvider(current.disconnectedAuthProviders || [], provider),
  };

  if (provider === 'instagram') {
    nextConfig.instagramUserId = '';
    nextConfig.instagramUsername = '';
    nextConfig.instagramAccessTokenCiphertext = undefined;
    nextConfig.instagramAccessToken = undefined;
  }

  if (provider === 'linkedin') {
    nextConfig.linkedinPersonUrn = '';
    nextConfig.linkedinAccessTokenCiphertext = undefined;
    nextConfig.linkedinAccessToken = undefined;
  }

  if (provider === 'gmail') {
    nextConfig.gmailEmailAddress = '';
    nextConfig.gmailAccessTokenCiphertext = undefined;
    nextConfig.gmailAccessToken = undefined;
    nextConfig.gmailRefreshTokenCiphertext = undefined;
    nextConfig.gmailRefreshToken = undefined;
  }

  if (provider === 'whatsapp') {
    nextConfig.whatsappPhoneNumberId = '';
    nextConfig.whatsappAccessTokenCiphertext = undefined;
    nextConfig.whatsappAccessToken = undefined;
  }

  await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
  return toPublicConfig(nextConfig, env);
}


async function resolveTelegramBotToken(env: Env, config: StoredConfig): Promise<string> {
  if (!config.telegramBotTokenCiphertext && !config.telegramBotToken) {
    throw new Error('Telegram delivery is not configured. Ask an admin to add the bot token.');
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
        const nextConfig: StoredConfig = {
          ...config,
          telegramBotTokenCiphertext: undefined,
        };
        await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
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
    throw new Error('Enter a valid Telegram chat ID or @channel username.');
  }

  const providedToken = String(payload.botToken || '').trim();
  const botToken = providedToken || await resolveTelegramBotToken(env, config);
  return verifyTelegramChatRequest({ botToken, chatId });
}

function oauthPopupResponse(origin: string | null, message: Record<string, unknown>): Response {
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
    if (targetOrigin && window.opener) {
      try {
        window.opener.postMessage(message, targetOrigin);
      } catch (e) {
        console.error(e);
      }
    }
    window.setTimeout(() => { try { window.close(); } catch (e) { console.error(e); } }, 120);
    document.getElementById('status').textContent = ${statusText};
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

async function saveConfig(env: Env, current: StoredConfig, update: BotConfigUpdate, session: VerifiedSession): Promise<BotConfig> {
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

  await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
  await setUserSpreadsheetId(env.PIPELINE_DB, session.userId, String(nextConfig.spreadsheetId || '').trim());
  return toPublicConfig(nextConfig, env);
}

async function triggerGithubAction(env: Env, config: StoredConfig, payload: Record<string, unknown>): Promise<{ success: true }> {
  if (!config.githubRepo || !config.githubTokenCiphertext) {
    throw new Error('GitHub dispatch is not configured. Ask an admin to complete the shared settings.');
  }

  const eventType = String(payload.eventType || '');
  if (!eventType) {
    throw new Error('Missing repository dispatch event type.');
  }

  let githubToken: string;
  try {
    githubToken = await decryptSecret(config.githubTokenCiphertext, requireSecretEncryptionKey(env), GITHUB_TOKEN_REAUTH_MESSAGE);
  } catch (error) {
    if (error instanceof Error && error.message === GITHUB_TOKEN_REAUTH_MESSAGE) {
      const nextConfig: StoredConfig = {
        ...config,
        githubTokenCiphertext: undefined,
      };
      await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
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

  const response = await fetch(`https://api.github.com/repos/${config.githubRepo}/dispatches`, {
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
    const message = await response.text();
    throw new Error(`GitHub dispatch failed: ${message || response.status}`);
  }

  return { success: true };
}

export async function executeScheduledPublish(env: Env, task: ScheduledPublishTask): Promise<void> {
  configureIntegrationBases(env);
  const config = await loadStoredConfig(env);
  ensureSpreadsheetConfigured(config);

  const { sheets, pipeline } = buildServices(env);
  const topicId = String(task.topicId || '').trim();
  if (!topicId) {
    return;
  }
  const row = await pipeline.getRowByTopicId(sheets, config.spreadsheetId, topicId);
  if (!row) {
    return;
  }

  const normalizedStatus = String(row.status || '').trim().toLowerCase();
  if (normalizedStatus === 'blocked') {
    return;
  }
  const intent = task.intent || 'publish';

  if (intent === 'publish' && (normalizedStatus === 'published' || normalizedStatus !== 'approved')) {
    return;
  }
  if (intent === 'republish' && normalizedStatus !== 'published') {
    return;
  }

  if (String(row.postTime || '').trim() !== task.scheduledTime.trim()) {
    return;
  }

  if (!String(row.selectedText || '').trim()) {
    return;
  }

  await publishContent(
    env,
    task.userId || '',
    config,
    {
      row,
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
}> {
  const row = coerceSheetRow(payload.row);
  const channel = coerceChannelId(payload.channel);
  const rawRecipientId = String(payload.recipientId || payload.recipientPhoneNumber || '').trim();
  const recipientId = channel === 'telegram'
    ? normalizeTelegramChatId(rawRecipientId)
    : normalizePhoneNumber(rawRecipientId);
  const message = String(payload.message || row.selectedText || '').trim();
  const { urls: imageUrls, altTexts: imageAltTexts } = resolvePublishImages(payload, row);
  const documentUrl = channel === 'linkedin' ? String(payload.documentUrl || '').trim() : '';
  const documentTitle = String(payload.documentTitle || '').trim().slice(0, 400) || row.topic || 'Document';
  const publishedAt = new Date().toISOString().slice(0, 16).replace('T', ' ');

  async function markPublishedForChannel(): Promise<void> {
    const cleanedRow = await cleanupUnusedGeneratedImages(env, row, imageUrls);
    const { selectedImageId, selectedImageUrlsJson } = serializeRowImageUrls(imageUrls);
    await pipeline.markRowPublished(config.spreadsheetId, {
      ...cleanedRow,
      status: 'Published',
      selectedText: message,
      selectedImageId,
      selectedImageUrlsJson,
      postTime: publishedAt,
    });
  }

  if (!message) {
    throw new Error('Approved content text is empty. Approve or edit the draft before sending it.');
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
    throw new Error('Instagram posts need at least one image. Add or generate an image, then try again.');
  }

  const scheduledAt = parseScheduledTimeToTimestamp(row.postTime || '');
  if (!payload.isScheduledExecution && scheduledAt && scheduledAt > Date.now() + 60000) {
    const intent = String(row.status || '').trim().toLowerCase() === 'published' ? 'republish' : 'publish';
    await armScheduledPublish(env, {
      topicId: requireTopicId(row),
      topic: row.topic,
      date: row.date,
      scheduledTime: row.postTime!,
      intent,
      channel,
      recipientId: recipientId || undefined,
      userId,
      documentUrl: documentUrl || undefined,
      documentTitle: documentUrl ? documentTitle : undefined,
    });
    return {
      success: true,
      channel,
      recipientId: recipientId || null,
      messageId: null,
      deliveryMode: 'queued',
      mediaMode: imageUrls.length > 0 ? 'image' : 'text',
      scheduledTime: row.postTime!.trim(),
    };
  }

  if (channel === 'instagram') {
    // Try per-user D1 token first
    let instagramAccessToken: string | undefined;
    let instagramUserId: string | undefined;
    const userInstagram = await getSocialIntegration(env.PIPELINE_DB, userId, 'instagram');
    if (userInstagram && !userInstagram.needs_reauth) {
      try {
        instagramAccessToken = await decryptSecret(
          userInstagram.access_token_enc,
          requireSecretEncryptionKey(env),
          'Instagram token could not be decrypted.',
        );
        instagramUserId = userInstagram.internal_id;
      } catch {
        // Fall through to shared config
      }
    }

    if (!instagramAccessToken) {
      if (!config.instagramUserId || (!config.instagramAccessTokenCiphertext && !config.instagramAccessToken)) {
        throw new Error('Instagram publishing is not configured. Ask an admin to complete the Instagram settings.');
      }
      if (config.instagramAccessTokenCiphertext) {
        try {
          instagramAccessToken = await decryptSecret(
            config.instagramAccessTokenCiphertext,
            requireSecretEncryptionKey(env),
            INSTAGRAM_TOKEN_REAUTH_MESSAGE,
          );
        } catch (error) {
          if (error instanceof Error && error.message === INSTAGRAM_TOKEN_REAUTH_MESSAGE) {
            const nextConfig: StoredConfig = {
              ...config,
              instagramAccessTokenCiphertext: undefined,
            };
            await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
          }
          throw error;
        }
      } else {
        instagramAccessToken = String(config.instagramAccessToken || '').trim();
      }
      instagramUserId = config.instagramUserId;
    }

    let publishResult: Awaited<ReturnType<typeof publishInstagramPost>>;
    try {
      publishResult = await publishInstagramPost({
        accessToken: instagramAccessToken,
        instagramUserId: instagramUserId!,
        caption: message,
        imageUrls,
        altText: deriveAltText(message, row.topic),
        altTexts: imageAltTexts,
      });
    } catch (error) {
      if (isAuthRejection(error, 'InstagramAuthError') && userId) {
        await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, 'instagram').catch(() => undefined);
        throw new AppError('TOKEN_EXPIRED', 'Your Instagram connection has expired. Reconnect Instagram on the Connections page and try again.');
      }
      throw error;
    }

    await markPublishedForChannel();

    return {
      success: true,
      channel,
      recipientId: null,
      messageId: publishResult.postId,
      deliveryMode: 'sent',
      mediaMode: 'image',
    };
  }

  if (channel === 'linkedin') {
    // Try per-user D1 token first
    let linkedinAccessToken: string | undefined;
    let linkedinPersonUrn: string | undefined;
    const userLinkedin = await getSocialIntegration(env.PIPELINE_DB, userId, 'linkedin');
    if (userLinkedin && !userLinkedin.needs_reauth && isPastExpiry(userLinkedin.token_expires_at)) {
      await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, 'linkedin').catch(() => undefined);
      throw new AppError('LINKEDIN_REAUTH', 'Your LinkedIn connection has expired. Reconnect LinkedIn on the Connections page and try again.');
    }
    if (userLinkedin && userLinkedin.needs_reauth) {
      throw new AppError('LINKEDIN_REAUTH', 'Your LinkedIn connection needs to be reconnected. Reconnect LinkedIn on the Connections page and try again.');
    }
    if (userLinkedin && !userLinkedin.needs_reauth) {
      try {
        linkedinAccessToken = await decryptSecret(
          userLinkedin.access_token_enc,
          requireSecretEncryptionKey(env),
          'LinkedIn token could not be decrypted.',
        );
        linkedinPersonUrn = userLinkedin.internal_id;
      } catch {
        // Fall through to shared config
      }
    }

    if (!linkedinAccessToken) {
      if (!config.linkedinPersonUrn || (!config.linkedinAccessTokenCiphertext && !config.linkedinAccessToken)) {
        throw new Error('LinkedIn publishing is not configured. Ask an admin to complete the LinkedIn settings.');
      }
      if (config.linkedinAccessTokenCiphertext) {
        try {
          linkedinAccessToken = await decryptSecret(
            config.linkedinAccessTokenCiphertext,
            requireSecretEncryptionKey(env),
            LINKEDIN_TOKEN_REAUTH_MESSAGE,
          );
        } catch (error) {
          if (error instanceof Error && error.message === LINKEDIN_TOKEN_REAUTH_MESSAGE) {
            const nextConfig: StoredConfig = {
              ...config,
              linkedinAccessTokenCiphertext: undefined,
            };
            await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
          }
          throw error;
        }
      } else {
        linkedinAccessToken = String(config.linkedinAccessToken || '').trim();
      }
      linkedinPersonUrn = config.linkedinPersonUrn;
    }

    let publishResult: Awaited<ReturnType<typeof publishLinkedInPost>>;
    try {
      publishResult = documentUrl
        ? await publishLinkedInDocument({
            accessToken: linkedinAccessToken,
            personUrn: linkedinPersonUrn!,
            text: message,
            documentUrl,
            documentTitle,
          })
        : await publishLinkedInPost({
            accessToken: linkedinAccessToken,
            personUrn: linkedinPersonUrn!,
            text: message,
            imageUrl: imageUrls.length === 1 ? imageUrls[0] : undefined,
            imageUrls: imageUrls.length > 1 ? imageUrls : undefined,
            altTexts: imageAltTexts,
          });
    } catch (error) {
      if (isAuthRejection(error, 'LinkedInAuthError') || /\b401\b/.test(error instanceof Error ? error.message : '')) {
        if (userId) await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, 'linkedin').catch(() => undefined);
        throw new AppError('LINKEDIN_REAUTH', 'Your LinkedIn connection has expired. Reconnect LinkedIn on the Connections page and try again.');
      }
      throw error;
    }

    await markPublishedForChannel();

    return {
      success: true,
      channel,
      recipientId: null,
      messageId: publishResult.postId,
      deliveryMode: 'sent',
      mediaMode: imageUrls.length > 0 ? 'image' : 'text',
    };
  }

  if (channel === 'telegram') {
    if (!recipientId) {
      throw new Error('A valid Telegram chat ID is required.');
    }

    const botToken = await resolveTelegramBotToken(env, config);

    const sendResult = await sendTelegramMessage({
      botToken,
      chatId: recipientId,
      text: message,
      imageUrl: imageUrls.length === 1 ? imageUrls[0] : undefined,
      imageUrls: imageUrls.length > 1 ? imageUrls : undefined,
    });

    await markPublishedForChannel();

    return {
      success: true,
      channel,
      recipientId,
      messageId: sendResult.messageId,
      deliveryMode: 'sent',
      mediaMode: imageUrls.length > 0 ? 'image' : 'text',
    };
  }

  if (channel === 'gmail') {
    // Try per-user D1 token first
    let accessToken: string | undefined;
    let usedUserGmail = false;
    const userGmail = await getSocialIntegration(env.PIPELINE_DB, userId, 'gmail');
    if (userGmail && !userGmail.needs_reauth) {
      try {
        accessToken = await decryptSecret(
          userGmail.access_token_enc,
          requireSecretEncryptionKey(env),
          'Gmail token could not be decrypted.',
        );
        usedUserGmail = true;
      } catch {
        // Fall through to shared config
      }
    }

    if (!accessToken) {
      if (!config.gmailEmailAddress || (!config.gmailAccessTokenCiphertext && !config.gmailAccessToken)) {
        throw new Error('Gmail delivery is not configured. Ask an admin to connect a Gmail account.');
      }
      if (config.gmailAccessTokenCiphertext) {
        try {
          accessToken = await decryptSecret(
            config.gmailAccessTokenCiphertext,
            requireSecretEncryptionKey(env),
            GMAIL_TOKEN_REAUTH_MESSAGE,
          );
        } catch (error) {
          if (error instanceof Error && error.message === GMAIL_TOKEN_REAUTH_MESSAGE) {
            const nextConfig: StoredConfig = {
              ...config,
              gmailAccessTokenCiphertext: undefined,
            };
            await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
          }
          throw error;
        }
      } else {
        accessToken = String(config.gmailAccessToken || '').trim();
      }
    }

    const gmailRequest: Parameters<typeof sendGmailMessage>[0] = {
      accessToken,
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
      if (error instanceof GmailAuthError) {
        const encryptionKey = requireSecretEncryptionKey(env);
        let newAccessToken: string;
        if (usedUserGmail && userGmail) {
          try {
            const refreshToken = userGmail.refresh_token_enc
              ? await decryptSecret(userGmail.refresh_token_enc, encryptionKey, GMAIL_TOKEN_REAUTH_MESSAGE)
              : '';
            if (!refreshToken) throw new Error(GMAIL_TOKEN_REAUTH_MESSAGE);
            newAccessToken = await refreshGmailAccessToken(env, { ...config, gmailRefreshTokenCiphertext: undefined, gmailRefreshToken: refreshToken });
          } catch (refreshError) {
            console.error('[gmail] per-user refresh failed:', refreshError);
            await markSocialIntegrationNeedsReauth(env.PIPELINE_DB, userId, 'gmail').catch(() => undefined);
            throw new AppError('TOKEN_EXPIRED', 'Your Gmail connection has expired. Reconnect Gmail on the Connections page and try again.');
          }
          await env.PIPELINE_DB
            .prepare(`UPDATE social_integrations SET access_token_enc = ?1, token_expires_at = ?2, updated_at = datetime('now') WHERE user_id = ?3 AND provider = 'gmail'`)
            .bind(await encryptSecret(newAccessToken, encryptionKey), new Date(Date.now() + 55 * 60 * 1000).toISOString(), userId)
            .run();
        } else {
          newAccessToken = await refreshGmailAccessToken(env, config);
          const nextConfig: StoredConfig = {
            ...config,
            gmailAccessTokenCiphertext: await encryptSecret(newAccessToken, encryptionKey),
            gmailAccessToken: undefined,
          };
          await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
        }
        sendResult = await sendGmailMessage({ ...gmailRequest, accessToken: newAccessToken });
      } else {
        throw error;
      }
    }

    await markPublishedForChannel();

    const gmailTo = String(payload.emailTo || row.emailTo || '').trim();

    return {
      success: true,
      channel,
      recipientId: gmailTo || null,
      messageId: sendResult.messageId,
      deliveryMode: 'sent',
      mediaMode: imageUrls.length > 0 ? 'image' : 'text',
    };
  }

  if (!recipientId) {
    throw new Error('A valid WhatsApp recipient phone number is required.');
  }

  if (!config.whatsappPhoneNumberId || (!config.whatsappAccessTokenCiphertext && !config.whatsappAccessToken)) {
    throw new Error('WhatsApp delivery is not configured. Ask an admin to add the phone number ID and access token.');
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
      if (error instanceof Error && error.message === WHATSAPP_TOKEN_REAUTH_MESSAGE) {
        const nextConfig: StoredConfig = {
          ...config,
          whatsappAccessTokenCiphertext: undefined,
        };
        await env.CONFIG_KV.put(CONFIG_KEY, JSON.stringify(nextConfig));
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

  await markPublishedForChannel();

  return {
    success: true,
    channel,
    recipientId,
    messageId: sendResult.messageId,
    deliveryMode: 'sent',
    mediaMode: imageUrls.length > 0 ? 'image' : 'text',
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
    throw new Error('Unsupported delivery channel.');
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
  if (!env.GITHUB_TOKEN_ENCRYPTION_KEY) {
    throw new Error('Missing GITHUB_TOKEN_ENCRYPTION_KEY in the Worker environment.');
  }

  return env.GITHUB_TOKEN_ENCRYPTION_KEY;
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
    throw new Error('Missing SERPAPI_API_KEY in the Worker environment. Add it before requesting alternate images.');
  }

  return apiKey;
}

function requireStorageBucket(env: Env): string {
  const bucketName = String(env.GOOGLE_CLOUD_STORAGE_BUCKET || '').trim();
  if (!bucketName) {
    throw new Error('Missing GOOGLE_CLOUD_STORAGE_BUCKET in the Worker environment. Add it before uploading or refreshing images.');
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

  const response = await fetch(`https://serpapi.com/search.json?${params.toString()}`);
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

function decodeDataUrl(dataUrl: string): { bytes: ArrayBuffer; contentType: string } {
  const match = dataUrl.match(/^data:([^;,]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Invalid uploaded image payload.');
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
    throw new Error('Topic is required to fetch alternate images.');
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
    throw new Error('topicId is required to save the selected image.');
  }
  if (!sourceUrl) {
    throw new Error('Image URL is required.');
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
    throw new Error('topicId is required to upload an image.');
  }

  if (!dataUrl) {
    throw new Error('Missing uploaded image payload.');
  }

  const decoded = decodeDataUrl(dataUrl);
  const contentType = decoded.contentType || fallbackContentType;
  if (!contentType.toLowerCase().startsWith('image/')) {
    throw new Error('Only image uploads are supported.');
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
  const cleaned = fileName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (cleaned) {
    return cleaned;
  }

  return `linkedin-post-image${guessFileExtension(contentType, fileName)}`;
}

async function downloadDraftImage(payload: Record<string, unknown>): Promise<Response> {
  const rawUrl = String(payload.url || '').trim();
  const suggestedFileName = String(payload.fileName || '').trim();

  if (!rawUrl) {
    throw new Error('Image URL is required to download an image.');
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

function normalizeOriginForCors(value: string): string {
  return value.trim().toLowerCase().replace(/\/+$/, '');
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

async function encryptSecret(plaintext: string, base64Key: string): Promise<string> {
  const key = await importAesKey(base64Key, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textEncoder.encode(plaintext));

  const payload = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  payload.set(iv, 0);
  payload.set(new Uint8Array(ciphertext), iv.byteLength);
  return bytesToBase64(payload);
}

async function decryptSecret(ciphertext: string, base64Key: string, reauthMessage: string): Promise<string> {
  const key = await importAesKey(base64Key, ['decrypt']);
  const bytes = base64ToBytes(ciphertext);
  const iv = bytes.slice(0, 12);
  const payload = bytes.slice(12);

  if (iv.byteLength !== 12 || payload.byteLength === 0) {
    throw new Error(reauthMessage);
  }

  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, payload);
    return textDecoder.decode(plaintext);
  } catch {
    throw new Error(reauthMessage);
  }
}

async function importAesKey(base64Key: string, usages: Array<'encrypt' | 'decrypt'>): Promise<CryptoKey> {
  const keyBytes = base64ToBytes(base64Key);
  if (keyBytes.byteLength !== 32) {
    throw new Error('GITHUB_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }

  return crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, usages);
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
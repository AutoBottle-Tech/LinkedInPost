/**
 * Env-driven API base URLs so scripts/mock-channels.mjs (or a proxy) can stand in for real hosts.
 * All optional. Call `configureIntegrationBases(env)` once per request from the worker entry point;
 * unset values fall back to the real hosts. Gemini base is exposed for llm/providers/gemini.ts.
 */
export interface IntegrationBaseEnv {
  INSTAGRAM_GRAPH_BASE?: string;
  LINKEDIN_API_BASE?: string;
  TELEGRAM_API_BASE?: string;
  WHATSAPP_GRAPH_BASE?: string;
  GEMINI_BASE?: string;
  /** OAuth/token hosts (worker/src/index.ts connect flows). */
  INSTAGRAM_OAUTH_BASE?: string;
  LINKEDIN_OAUTH_BASE?: string;
  META_GRAPH_BASE?: string;
  GMAIL_API_BASE?: string;
  GOOGLE_OAUTH_BASE?: string;
  GOOGLE_API_BASE?: string;
}

export type IntegrationBaseKey = keyof IntegrationBaseEnv;

export const DEFAULT_INTEGRATION_BASES: Record<IntegrationBaseKey, string> = {
  INSTAGRAM_GRAPH_BASE: 'https://graph.instagram.com',
  LINKEDIN_API_BASE: 'https://api.linkedin.com',
  TELEGRAM_API_BASE: 'https://api.telegram.org',
  WHATSAPP_GRAPH_BASE: 'https://graph.facebook.com',
  GEMINI_BASE: 'https://generativelanguage.googleapis.com',
  INSTAGRAM_OAUTH_BASE: 'https://api.instagram.com',
  LINKEDIN_OAUTH_BASE: 'https://www.linkedin.com',
  META_GRAPH_BASE: 'https://graph.facebook.com',
  GMAIL_API_BASE: 'https://gmail.googleapis.com',
  GOOGLE_OAUTH_BASE: 'https://oauth2.googleapis.com',
  GOOGLE_API_BASE: 'https://www.googleapis.com',
};

let overrides: Partial<Record<IntegrationBaseKey, string>> = {};

function clean(value: unknown): string {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

export function configureIntegrationBases(env: IntegrationBaseEnv | undefined | null): void {
  const next: Partial<Record<IntegrationBaseKey, string>> = {};
  for (const key of Object.keys(DEFAULT_INTEGRATION_BASES) as IntegrationBaseKey[]) {
    const v = clean(env?.[key]);
    if (v) next[key] = v;
  }
  overrides = next;
}

export function integrationBase(key: IntegrationBaseKey): string {
  return overrides[key] || DEFAULT_INTEGRATION_BASES[key];
}

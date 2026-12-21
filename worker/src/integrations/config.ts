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
  /**
   * Alias of LINKEDIN_API_BASE used by scripts/fake-upstream (`LINKEDIN_API_BASE_URL`, same naming as the other
   * `*_BASE_URL` provider overrides). `LINKEDIN_API_BASE` wins when both are set.
   */
  LINKEDIN_API_BASE_URL?: string;
}

export type IntegrationBaseKey = Exclude<keyof IntegrationBaseEnv, 'LINKEDIN_API_BASE_URL'>;

export const DEFAULT_INTEGRATION_BASES: Record<IntegrationBaseKey, string> = {
  INSTAGRAM_GRAPH_BASE: 'https://graph.instagram.com',
  LINKEDIN_API_BASE: 'https://api.linkedin.com',
  TELEGRAM_API_BASE: 'https://api.telegram.org',
  WHATSAPP_GRAPH_BASE: 'https://graph.facebook.com',
  GEMINI_BASE: 'https://generativelanguage.googleapis.com',
};

let overrides: Partial<Record<IntegrationBaseKey, string>> = {};

function clean(value: unknown): string {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

export function configureIntegrationBases(env: IntegrationBaseEnv | undefined | null): void {
  const next: Partial<Record<IntegrationBaseKey, string>> = {};
  for (const key of Object.keys(DEFAULT_INTEGRATION_BASES) as IntegrationBaseKey[]) {
    const v = clean(env?.[key]) || (key === 'LINKEDIN_API_BASE' ? clean(env?.LINKEDIN_API_BASE_URL) : '');
    if (v) next[key] = v;
  }
  overrides = next;
}

export function integrationBase(key: IntegrationBaseKey): string {
  return overrides[key] || DEFAULT_INTEGRATION_BASES[key];
}

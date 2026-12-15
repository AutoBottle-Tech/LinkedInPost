// Re-export shared types from llm-core
export type { LlmProviderId, LlmRef, LlmModelOption, GenerationLlmPayload } from '@repo/llm-core';

/** Secrets + bindings used by LLM HTTP calls. */
export type WorkerEnvForLlm = {
  GEMINI_API_KEY?: string;
  XAI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  /** Optional base-URL overrides (local fake upstreams / proxies). Defaults to the real provider hosts. */
  GEMINI_API_BASE_URL?: string;
  XAI_API_BASE_URL?: string;
  OPENROUTER_API_BASE_URL?: string;
  /** Optional per-attempt LLM HTTP timeout in ms (default 45000). Mainly for tests. */
  LLM_REQUEST_TIMEOUT_MS?: string;
};

/** Resolve a provider base URL: trimmed env override (no trailing slash) or the default. */
export function resolveBaseUrl(override: string | undefined, fallback: string): string {
  const v = String(override || '').trim().replace(/\/+$/, '');
  return v || fallback;
}

/** Subset of StoredConfig for resolution (no import from index). */
export interface LlmWorkspaceConfig {
  googleModel: string;
  allowedGoogleModels?: string[];
  llm?: {
    primary?: import('@repo/llm-core').LlmRef;
    fallback?: import('@repo/llm-core').LlmRef;
    allowedGrokModels?: string[];
    allowedOpenrouterModels?: string[];
  };
}

export interface LlmGenerationOptions {
  temperature?: number;
  maxOutputTokens?: number;
  /** Aborts the provider HTTP call (e.g. `AbortSignal.timeout(45_000)`). */
  signal?: AbortSignal;
}

import { getConfiguredLlmProviderIds, listModelsForProvider } from './catalog';
import type { LlmProviderId, LlmRef, WorkerEnvForLlm } from './types';

function isProviderId(v: string): v is LlmProviderId {
  return v === 'gemini' || v === 'grok' || v === 'openrouter';
}

/**
 * Preferred models per provider when the caller did not (validly) pick one. The first entry that exists in
 * the live catalog wins; otherwise we fall back to the first catalog model.
 */
export const GEN_WORKER_DEFAULT_MODELS: Record<LlmProviderId, readonly string[]> = {
  gemini: ['gemini-2.5-flash', 'gemini-2.0-flash'],
  grok: [],
  openrouter: [],
};

/** LlmRef plus a diagnostic note when a requested provider/model could not be honoured. */
export type ResolvedGenerationLlmRef = LlmRef & {
  /** Set when `override` named a provider/model that is unavailable; surface this in the run trace. */
  overrideIgnored?: string;
};

/**
 * Pick provider/model for the generation worker using the same catalog as the main Worker
 * (`listGeminiModels` / `listGrokModels`). Optional body override must reference a configured provider.
 * When an override is ignored (unconfigured provider or unknown model) the reason is returned in
 * `overrideIgnored` so the generation trace can report it.
 */
export async function resolveGenerationWorkerLlmRef(
  env: WorkerEnvForLlm,
  override?: { provider?: string; model?: string },
): Promise<ResolvedGenerationLlmRef> {
  const configured = getConfiguredLlmProviderIds(env);
  if (configured.length === 0) {
    throw new Error('No LLM provider is configured. Set GEMINI_API_KEY, XAI_API_KEY or OPENROUTER_API_KEY.');
  }

  const prov = String(override?.provider || '').trim();
  const mod = String(override?.model || '').trim();
  const notes: string[] = [];

  let provId: LlmProviderId = configured[0]!;
  if (prov) {
    if (isProviderId(prov) && configured.includes(prov)) {
      provId = prov;
    } else {
      notes.push(`override ignored: provider "${prov}" is not configured (using ${provId})`);
    }
  }

  const models = await listModelsForProvider(env, provId);
  if (models.length === 0) {
    throw new Error(`No models returned for provider ${provId}. Check API keys and provider status.`);
  }

  // Only use the override model if it exists in the provider's catalog.
  // This prevents stale or invalid model values (e.g. from D1 settings) from
  // reaching the provider API and causing 400 "unexpected model name format" errors.
  if (mod) {
    if (models.some((m) => m.value === mod)) {
      return withNotes({ provider: provId, model: mod }, notes);
    }
    notes.push(`override ignored: model "${mod}" is not in the ${provId} catalog`);
  }

  const preferred = GEN_WORKER_DEFAULT_MODELS[provId].find((id) => models.some((m) => m.value === id));
  const model = preferred ?? models[0]!.value;
  return withNotes({ provider: provId, model }, notes);
}

function withNotes(ref: LlmRef, notes: string[]): ResolvedGenerationLlmRef {
  return notes.length > 0 ? { ...ref, overrideIgnored: notes.join('; ') } : ref;
}

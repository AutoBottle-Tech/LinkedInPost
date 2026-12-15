import { generateGeminiJson, generateGeminiMultimodalJson } from './providers/gemini';
import type { GeminiInlineImagePart } from './providers/gemini';
import { generateGrokJson } from './providers/grok';
import { generateOpenrouterJson } from './providers/openrouter';
import type { LlmGenerationOptions, LlmRef, WorkerEnvForLlm } from './types';

/** Per-attempt cap for a single provider call (Workers have no default fetch timeout). */
export const LLM_REQUEST_TIMEOUT_MS = 45_000;

export function isRetryableLlmError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
  const m = err.message;
  return /\bstatus 429\b|\bstatus 5\d\d\b|rate limit|overloaded|timeout|timed out|unavailable|empty generation response/i.test(m);
}

/** True only for the transient statuses worth retrying against the SAME model (429 / 5xx). */
export function isTransientStatusError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /\bstatus 429\b|\bstatus 5\d\d\b/i.test(err.message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Per-attempt timeout: `LLM_REQUEST_TIMEOUT_MS` env override (positive integer, ms) or the 45s default. */
export function resolveLlmTimeoutMs(env?: WorkerEnvForLlm): number {
  const raw = Number(String(env?.LLM_REQUEST_TIMEOUT_MS ?? '').trim());
  return Number.isFinite(raw) && raw >= 100 ? Math.floor(raw) : LLM_REQUEST_TIMEOUT_MS;
}

function withDefaultTimeout(env: WorkerEnvForLlm, opts?: LlmGenerationOptions): LlmGenerationOptions {
  if (opts?.signal) return opts;
  return { ...opts, signal: AbortSignal.timeout(resolveLlmTimeoutMs(env)) };
}

/**
 * generateForRef with a per-attempt timeout and up to `attempts` tries on 429/5xx (linear backoff).
 * Auth errors, bad requests and timeouts are rethrown immediately so the caller can fall back.
 */
export async function generateForRefWithRetry(
  env: WorkerEnvForLlm,
  ref: LlmRef,
  prompt: string,
  opts?: LlmGenerationOptions,
  retry: { attempts?: number; baseDelayMs?: number } = {},
): Promise<string> {
  const attempts = Math.max(1, retry.attempts ?? 2);
  const baseDelayMs = retry.baseDelayMs ?? 600;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      // Fresh timeout per attempt unless the caller supplied its own signal.
      return await generateForRef(env, ref, prompt, withDefaultTimeout(env, opts));
    } catch (err) {
      lastErr = err;
      if (attempt >= attempts || !isTransientStatusError(err)) {
        throw err;
      }
      await sleep(baseDelayMs * attempt);
    }
  }
  throw lastErr;
}

/** Returns true for 401/403 auth errors that should never trigger a fallback. */
function isAuthError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return /\bstatus 40[13]\b/i.test(err.message);
}

/** Core provider dispatch: routes to Gemini or Grok based on ref.provider. */
export async function generateForRef(
  env: WorkerEnvForLlm,
  ref: LlmRef,
  prompt: string,
  opts?: LlmGenerationOptions,
): Promise<string> {
  if (ref.provider === 'gemini') {
    return generateGeminiJson(env, ref.model, prompt, opts);
  }
  if (ref.provider === 'openrouter') {
    return generateOpenrouterJson(env, ref.model, prompt, opts);
  }
  return generateGrokJson(env, ref.model, prompt, opts);
}

export async function generateTextJsonWithFallback(
  env: WorkerEnvForLlm,
  primary: LlmRef,
  fallback: LlmRef | undefined,
  prompt: string,
  opts?: LlmGenerationOptions,
): Promise<{ text: string; used: LlmRef }> {
  try {
    const text = await generateForRefWithRetry(env, primary, prompt, opts);
    return { text, used: primary };
  } catch (firstErr) {
    if (!fallback || !isRetryableLlmError(firstErr)) {
      throw firstErr;
    }
    try {
      // Pass opts through so temperature/maxOutputTokens survive the fallback hop.
      const text = await generateForRefWithRetry(env, fallback, prompt, opts?.signal ? { ...opts, signal: undefined } : opts);
      return { text, used: fallback };
    } catch {
      throw firstErr;
    }
  }
}

/** Default Gemini model used as the multimodal fallback when the primary provider lacks vision support. */
const GEMINI_MULTIMODAL_FALLBACK_MODEL = 'gemini-2.0-flash';

/**
 * Multimodal dispatch: sends an image + text prompt to a provider that supports vision.
 *
 * - If `ref.provider` is `gemini`, calls `generateGeminiMultimodalJson` directly.
 * - If the provider does not support multimodal (e.g. Grok), falls back to Gemini
 *   using {@link GEMINI_MULTIMODAL_FALLBACK_MODEL}.
 *
 * Auth errors (401/403) are never retried and always rethrown immediately.
 */
export async function generateMultimodalForRef(
  env: WorkerEnvForLlm,
  ref: LlmRef,
  image: GeminiInlineImagePart,
  prompt: string,
): Promise<{ text: string; used: LlmRef }> {
  if (ref.provider === 'gemini') {
    try {
      const text = await generateGeminiMultimodalJson(env, ref.model, image, prompt);
      return { text, used: ref };
    } catch (err) {
      if (isAuthError(err)) throw err;
      if (!isRetryableLlmError(err)) throw err;
      // Retry with the default Gemini multimodal model if the chosen model fails transiently
      const fallbackRef: LlmRef = { provider: 'gemini', model: GEMINI_MULTIMODAL_FALLBACK_MODEL };
      const text = await generateGeminiMultimodalJson(env, fallbackRef.model, image, prompt);
      return { text, used: fallbackRef };
    }
  }

  // Provider does not support multimodal — fall back to Gemini vision
  const fallbackRef: LlmRef = { provider: 'gemini', model: GEMINI_MULTIMODAL_FALLBACK_MODEL };
  const text = await generateGeminiMultimodalJson(env, fallbackRef.model, image, prompt);
  return { text, used: fallbackRef };
}

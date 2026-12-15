import { generateForRefWithRetry } from './gateway';
import type { LlmGenerationOptions, LlmRef, WorkerEnvForLlm } from './types';

/** Remove a leading ```json fence and its closing fence (if any). */
export function stripJsonCodeFences(text: string): string {
  let s = String(text ?? '').trim();
  if (s.startsWith('```')) {
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  }
  return s.trim();
}

/**
 * Find the first balanced `{...}` or `[...]` in free-form text (prose, markdown fences, trailing chatter)
 * and return it as a string, or `null` when none is found / the value is unterminated (truncated).
 * String literals are respected, so braces inside quoted text do not affect depth.
 */
export function extractJsonObject(text: string): string | null {
  const s = String(text ?? '');
  let start = -1;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '{' || ch === '[') {
      start = i;
      break;
    }
  }
  if (start === -1) {
    return null;
  }

  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < s.length; i += 1) {
    const ch = s[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if (ch === '}' || ch === ']') {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) {
        // Mismatched closer: abandon this candidate and look for the next opener.
        const next = extractJsonObject(s.slice(start + 1));
        return next;
      }
      stack.pop();
      if (stack.length === 0) {
        return s.slice(start, i + 1);
      }
    }
  }
  return null;
}

/** Parse LLM output as JSON: tolerant of code fences and surrounding prose. Returns `undefined` on failure. */
export function parseLlmJson<T>(raw: string): T | undefined {
  const stripped = stripJsonCodeFences(raw);
  try {
    return JSON.parse(stripped) as T;
  } catch {
    /* fall through to extraction */
  }
  const extracted = extractJsonObject(stripped);
  if (extracted !== null) {
    try {
      return JSON.parse(extracted) as T;
    } catch {
      /* fall through */
    }
  }
  return undefined;
}

export const JSON_RETRY_SUFFIX =
  '\n\nYour previous reply was not valid JSON. Return valid JSON only: a single JSON value, no prose, no markdown, no code fences.';

function nonJsonError(raw: string): Error {
  const toParse = stripJsonCodeFences(raw);
  const hint =
    toParse.startsWith('{') && !toParse.trimEnd().endsWith('}')
      ? ' (response looks truncated - try raising maxOutputTokens)'
      : '';
  return new Error(`LLM returned non-JSON${hint}: ${toParse.slice(0, 200)}`);
}

/**
 * JSON structured output via gateway.generateForRef.
 * - Per-attempt AbortSignal timeout (~45s) and a 2-attempt backoff on 429/5xx (see generateForRefWithRetry).
 * - First `{...}`/`[...]` is extracted from prose.
 * - One re-ask with "return valid JSON only" when the first answer is not parseable.
 */
export async function generateLlmParsedJson<T>(
  env: WorkerEnvForLlm,
  ref: LlmRef,
  prompt: string,
  opts?: LlmGenerationOptions,
): Promise<T> {
  const first = await generateForRefWithRetry(env, ref, prompt, opts);
  const parsed = parseLlmJson<T>(first);
  if (parsed !== undefined) {
    return parsed;
  }

  const second = await generateForRefWithRetry(env, ref, prompt + JSON_RETRY_SUFFIX, opts);
  const reparsed = parseLlmJson<T>(second);
  if (reparsed !== undefined) {
    return reparsed;
  }
  throw nonJsonError(second);
}

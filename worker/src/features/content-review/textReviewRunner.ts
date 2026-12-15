import type { WorkerEnvForLlm } from '../../llm/types';
import type { LlmRef } from '../../llm/types';
import { generateForRef } from '../../llm/gateway';
import { parseLlmJson } from '../../llm/structuredJson';
import { classifyLlmFailure } from '../../errors';
import { buildTextGuardrailsPrompt } from './prompts/textGuardrails';
import type { TextReviewResult, ContentReviewVerdict } from './types';

function parseTextReviewJson(raw: string): TextReviewResult {
  // Models (especially Grok / OpenRouter) often wrap JSON in code fences or add a sentence of prose.
  const parsed = parseLlmJson<Record<string, unknown>>(raw);
  try {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    const severityTierRaw = String(parsed.severityTier || 'none');
    const severityTier = (['none', 'low', 'medium', 'high'].includes(severityTierRaw)
      ? severityTierRaw
      : 'none') as TextReviewResult['severityTier'];
    return {
      guardrailsOk: Boolean(parsed.guardrailsOk),
      doubleMeanings: Array.isArray(parsed.doubleMeanings)
        ? parsed.doubleMeanings.map((x) => String(x))
        : [],
      severityTier,
      summary: String(parsed.summary || '') || 'The review returned no findings; check the post manually.',
      verdict: (['pass', 'flag', 'block'].includes(String(parsed.verdict))
        ? String(parsed.verdict)
        : 'flag') as ContentReviewVerdict,
    };
  } catch {
    return {
      guardrailsOk: false,
      doubleMeanings: [],
      severityTier: 'none',
      summary: 'Could not parse text review response.',
      verdict: 'flag',
    };
  }
}

export async function runTextReview(
  env: WorkerEnvForLlm,
  ref: LlmRef,
  topic: string,
  postText: string,
  channel: string,
): Promise<TextReviewResult> {
  const prompt = buildTextGuardrailsPrompt({ topic, postText, channel });
  try {
    const raw = await generateForRef(env, ref, prompt);
    return parseTextReviewJson(raw);
  } catch (err) {
    return {
      guardrailsOk: false,
      doubleMeanings: [],
      severityTier: 'none',
      summary: `Text review failed: ${classifyLlmFailure(err).message}`,
      verdict: 'flag',
    };
  }
}

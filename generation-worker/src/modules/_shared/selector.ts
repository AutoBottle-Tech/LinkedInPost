import type { LlmRef } from '../../llmFromWorker';
import { generateLlmParsedJson, hasAnyLlmProvider } from '../../llmFromWorker';
import type { Env, RequirementReport } from '../../types';
import type { EnrichmentBundle, EnrichedTextVariant, ScoredVariant, VariantScores } from './types';
import { successFramework } from '../stickiness/index';
import { viralStructures, engagementTriggers } from '../viral-patterns/index';
import { buildKnowledgeContext } from './knowledgeLoader';
import { getChannelLimit } from './channelLimits';

// ---------------------------------------------------------------------------
// Stage 1: Rule-based pre-filter
// ---------------------------------------------------------------------------

function hasHook(text: string): boolean {
  const firstLine = text.split('\n').find((l) => l.trim())?.trim() ?? '';
  return firstLine.split(/\s+/).length >= 3;
}

function hookKey(text: string): string {
  return text.trim().slice(0, 50).toLowerCase();
}

/**
 * Violations that make a variant unusable no matter what: empty, over the channel's hard limit,
 * or containing a term the author explicitly banned. These are NEVER returned, not even as fallback.
 */
export function hardViolations(text: string, report: RequirementReport): string[] {
  const out: string[] = [];
  if (!text.trim()) out.push('empty');
  if (text.length > getChannelLimit(report.channel).hard) out.push('over-length');
  if (report.mustAvoid?.length) {
    const lower = text.toLowerCase();
    if (report.mustAvoid.some((term) => term.trim() && lower.includes(term.trim().toLowerCase()))) out.push('must-avoid');
  }
  return out;
}

/** Violations that lower quality but can be surfaced to the user (per-variant review flags them). */
function softViolations(text: string, report: RequirementReport): string[] {
  const out: string[] = [];
  if (!hasHook(text)) out.push('no-hook');
  if (report.mustInclude?.length) {
    const lower = text.toLowerCase();
    if (report.mustInclude.some((term) => term.trim() && !lower.includes(term.trim().toLowerCase()))) out.push('must-include');
  }
  return out;
}

/** Strict filter: keeps only variants that satisfy every rule (hard limit, hook, unique hook, mustInclude, mustAvoid). */
export function ruleFilter(
  variants: EnrichedTextVariant[],
  report: RequirementReport,
): EnrichedTextVariant[] {
  const seenHookStarts = new Set<string>();

  return variants.filter((v) => {
    if (hardViolations(v.text, report).length > 0) return false;
    if (softViolations(v.text, report).length > 0) return false;

    // No duplicate hook openings (first 50 chars)
    const key = hookKey(v.text);
    if (seenHookStarts.has(key)) return false;
    seenHookStarts.add(key);

    return true;
  });
}

/**
 * Candidates rejected by the strict filter that are still safe to show (no hard violation).
 * Ordered by fewest soft violations so the best "almost passing" variants top up first.
 */
function topUpCandidates(
  all: EnrichedTextVariant[],
  strict: EnrichedTextVariant[],
  report: RequirementReport,
): EnrichedTextVariant[] {
  const strictSet = new Set(strict);
  return all
    .filter((v) => !strictSet.has(v) && hardViolations(v.text, report).length === 0)
    .map((v, order) => ({ v, order, soft: softViolations(v.text, report).length }))
    .sort((a, b) => a.soft - b.soft || a.order - b.order)
    .map((x) => x.v);
}

// ---------------------------------------------------------------------------
// Stage 2: LLM-as-judge scoring
// ---------------------------------------------------------------------------

interface LlmJudgeResponse {
  scores: Array<{
    variantIndex: number;
    stickiness: number;
    viralPotential: number;
    personaFit: number;
    emotionalImpact: number;
    rationale: string;
  }>;
}

function defaultScores(rationale: string): VariantScores {
  return {
    stickiness: 5,
    viralPotential: 5,
    personaFit: 5,
    emotionalImpact: 5,
    weightedTotal: 5,
    rationale,
  };
}

async function llmJudge(
  variants: EnrichedTextVariant[],
  bundle: EnrichmentBundle,
  env: Env,
  llmRef: LlmRef,
): Promise<ScoredVariant[]> {
  const rubrics = buildKnowledgeContext({
    'Stickiness Rubric (SUCCESs)': successFramework,
    'Viral Patterns': viralStructures,
    'Engagement Triggers': engagementTriggers,
  });

  const variantList = variants
    .map((v, i) => `[${i}] ${v.label}\n${v.text.slice(0, 800)}`)
    .join('\n\n---\n\n');

  const prompt = `You are a content evaluation expert. Score each variant on 4 dimensions.

SCORING RUBRICS:
${rubrics}

TARGET PERSONA: ${bundle.persona.name}
Persona concerns: ${bundle.persona.concerns.slice(0, 3).join(', ')}
Target emotion: ${bundle.emotion.primaryEmotion} (intensity ${bundle.emotion.intensity}/10)
Emotional arc: ${bundle.emotion.arc}

VARIANTS TO SCORE:
${variantList}

Score each on 0-10 scale:
- stickiness: How memorable? (SUCCESs framework)
- viralPotential: How shareable? (viral patterns + engagement triggers)
- personaFit: How well does it speak to ${bundle.persona.name}?
- emotionalImpact: Does it land the ${bundle.emotion.primaryEmotion} emotion?

Return JSON:
{
  "scores": [
    { "variantIndex": 0, "stickiness": 7, "viralPotential": 8, "personaFit": 6, "emotionalImpact": 7, "rationale": "<1 sentence>" }
  ]
}`;

  const result = await generateLlmParsedJson<LlmJudgeResponse>(env, llmRef, prompt, {
    temperature: 0.3,
    maxOutputTokens: 2000,
  });

  const scored: ScoredVariant[] = variants.map((v, i) => {
    const score = result.scores?.find((s) => s.variantIndex === i);
    const stickiness = score?.stickiness ?? 5;
    const viralPotential = score?.viralPotential ?? 5;
    const personaFit = score?.personaFit ?? 5;
    const emotionalImpact = score?.emotionalImpact ?? 5;
    const weightedTotal = stickiness * 0.3 + viralPotential * 0.3 + personaFit * 0.2 + emotionalImpact * 0.2;

    const scores: VariantScores = {
      stickiness,
      viralPotential,
      personaFit,
      emotionalImpact,
      weightedTotal,
      rationale: score?.rationale ?? '',
    };

    return { ...v, scores };
  });

  return scored.sort((a, b) => b.scores.weightedTotal - a.scores.weightedTotal);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface SelectionResult {
  variants: ScoredVariant[];
  warnings: string[];
}

function withDefaults(vs: EnrichedTextVariant[], rationale: string): ScoredVariant[] {
  return vs.map((v) => ({ ...v, scores: defaultScores(rationale) }));
}

/**
 * Pick up to `topN` variants. Strict rule-filtered variants rank first (LLM-judged when a provider exists); when fewer
 * than `topN` survive, the gap is topped up from rejected candidates that have no hard violation. Result `index`
 * values are renumbered 0..n-1 so the UI index equals the array position.
 */
export async function selectTopVariants(
  variants: EnrichedTextVariant[],
  bundle: EnrichmentBundle,
  report: RequirementReport,
  env: Env,
  llmRef: LlmRef,
  topN = 4,
): Promise<SelectionResult> {
  const warnings: string[] = [];

  // Stage 1: Rule filter (+ safe top-up candidates)
  const strict = ruleFilter(variants, report);
  const extras = topUpCandidates(variants, strict, report);

  // Stage 2: LLM judge (if available)
  let ranked: ScoredVariant[];
  if (strict.length === 0) {
    ranked = withDefaults(extras, 'No variant passed every rule; using closest candidates');
  } else if (!hasAnyLlmProvider(env)) {
    ranked = withDefaults(strict, 'No LLM available; using rule-filtered order');
  } else {
    try {
      ranked = await llmJudge(strict, bundle, env, llmRef);
    } catch {
      ranked = withDefaults(strict, 'LLM judge failed; using rule-filtered order');
      warnings.push('Variant scoring failed; variants are shown in generation order.');
    }
  }

  let picked = ranked.slice(0, topN);
  let toppedUp = 0;
  if (strict.length > 0 && picked.length < topN) {
    const fill = withDefaults(extras.slice(0, topN - picked.length), 'Topped up: did not meet every rule');
    toppedUp = fill.length;
    picked = [...picked, ...fill];
  }
  if (strict.length === 0) toppedUp = picked.length;

  if (toppedUp > 0) {
    warnings.push(`${toppedUp} variant(s) did not satisfy every rule (hook / must-include) and were included to reach ${topN}; see per-variant review.`);
  }
  if (picked.length < topN) {
    warnings.push(`Only ${picked.length} of ${topN} variants are available: the rest were empty, over the channel limit, or used banned terms.`);
  }

  return {
    variants: picked.map((v, i) => ({ ...v, index: i })),
    warnings,
  };
}

import { joinList } from './safeText';
import type { LlmRef } from '../../llmFromWorker';
import { generateLlmParsedJson, hasAnyLlmProvider } from '../../llmFromWorker';
import type { Env, RequirementReport } from '../../types';
import type { EnrichmentBundle, EnrichedTextVariant, ScoredVariant, VariantScores } from './types';
import { successFramework } from '../stickiness/index';
import { viralStructures, engagementTriggers } from '../viral-patterns/index';
import { buildKnowledgeContext } from './knowledgeLoader';
import { getChannelTextLimit } from './channelLimits';

// ---------------------------------------------------------------------------
// Stage 1: Rule-based pre-filter
// ---------------------------------------------------------------------------

function hasHook(text: string): boolean {
  const firstLine = text.split('\n')[0]?.trim() ?? '';
  return firstLine.split(/\s+/).length >= 3;
}

/** Hard rules: a variant violating these cannot be published/approved as-is. */
function passesHardRules(v: EnrichedTextVariant, report: RequirementReport): boolean {
  if (v.text.length > getChannelTextLimit(report.channel).hardMax) return false;
  const textLower = v.text.toLowerCase();
  if (report.mustInclude?.some((term) => !textLower.includes(term.toLowerCase()))) return false;
  if (report.mustAvoid?.some((term) => term && textLower.includes(term.toLowerCase()))) return false;
  return true;
}

/**
 * Hard rules filter everything; soft rules (hook present, no duplicate opening)
 * are applied first but relaxed to backfill up to `minKeep` so the user still
 * gets a full set of options.
 */
function ruleFilter(
  variants: EnrichedTextVariant[],
  report: RequirementReport,
  minKeep: number,
): EnrichedTextVariant[] {
  const hard = variants.filter((v) => passesHardRules(v, report));
  const seenHookStarts = new Set<string>();
  const strict = hard.filter((v) => {
    if (!hasHook(v.text)) return false;
    const hookStart = v.text.slice(0, 50).toLowerCase();
    if (seenHookStarts.has(hookStart)) return false;
    seenHookStarts.add(hookStart);
    return true;
  });
  if (strict.length >= minKeep) return strict;
  const rest = hard.filter((v) => !strict.includes(v));
  return [...strict, ...rest].slice(0, Math.max(minKeep, strict.length));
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

function clampScore(n: unknown): number {
  const x = typeof n === 'number' ? n : Number(n);
  return Number.isFinite(x) ? Math.min(10, Math.max(0, x)) : 5;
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
    .map((v, i) => `[${i}] ${v.label}\n${v.text.slice(0, 1500)}`)
    .join('\n\n---\n\n');

  const prompt = `You are a content evaluation expert. Score each variant on 4 dimensions.

SCORING RUBRICS:
${rubrics}

TARGET PERSONA: ${bundle.persona.name}
Persona concerns: ${joinList(bundle.persona.concerns, ', ', 3)}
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
    maxOutputTokens: 3000,
  });

  const scored: ScoredVariant[] = variants.map((v, i) => {
    const score = Array.isArray(result?.scores)
      ? result.scores.find((s) => Number(s?.variantIndex) === i)
      : undefined;
    const stickiness = clampScore(score?.stickiness);
    const viralPotential = clampScore(score?.viralPotential);
    const personaFit = clampScore(score?.personaFit);
    const emotionalImpact = clampScore(score?.emotionalImpact);
    const weightedTotal = stickiness * 0.3 + viralPotential * 0.3 + personaFit * 0.2 + emotionalImpact * 0.2;

    const scores: VariantScores = {
      stickiness,
      viralPotential,
      personaFit,
      emotionalImpact,
      weightedTotal,
      rationale: typeof score?.rationale === 'string' ? score.rationale : '',
    };

    return { ...v, scores };
  });

  return scored.sort((a, b) => b.scores.weightedTotal - a.scores.weightedTotal);
}

// ---------------------------------------------------------------------------
// Stage 3: diversity
// ---------------------------------------------------------------------------

/**
 * Pick `topN` variants (input assumed best-first) so that the result spans as
 * many distinct emphasis groups, then hook types, as possible. Each pass takes
 * the best remaining variant whose emphasis group and hook type are both new;
 * then relaxes to a new group only, a new hook type only, and finally to rank
 * order. Final order is by original rank.
 */
export function pickDiverse<T extends { emphasisGroup?: string; hookType?: string }>(ranked: T[], topN: number): T[] {
  if (ranked.length <= 1 || topN <= 0) return ranked.slice(0, Math.max(0, topN));
  const norm = (x?: string) => (x ?? '').trim().toLowerCase();
  const chosen = new Set<number>();
  const groups = new Set<string>();
  const hooks = new Set<string>();
  const take = (i: number) => {
    chosen.add(i);
    groups.add(norm(ranked[i].emphasisGroup));
    hooks.add(norm(ranked[i].hookType));
  };
  const passes: Array<(v: T) => boolean> = [
    (v) => !groups.has(norm(v.emphasisGroup)) && !hooks.has(norm(v.hookType)),
    (v) => !groups.has(norm(v.emphasisGroup)),
    (v) => !hooks.has(norm(v.hookType)),
    () => true,
  ];
  take(0);
  for (const ok of passes) {
    for (let i = 0; i < ranked.length && chosen.size < topN; i++) {
      if (!chosen.has(i) && ok(ranked[i])) take(i);
    }
  }
  return [...chosen].sort((a, b) => a - b).map((i) => ranked[i]);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function selectTopVariants(
  variants: EnrichedTextVariant[],
  bundle: EnrichmentBundle,
  report: RequirementReport,
  env: Env,
  llmRef: LlmRef,
  topN = 4,
): Promise<ScoredVariant[]> {
  // Stage 1: Rule filter
  const filtered = ruleFilter(variants, report, topN);

  if (filtered.length === 0) {
    // Nothing satisfies the hard rules: prefer the shortest (closest to the limit) so
    // downstream review flags the real problem instead of hiding it.
    return [...variants].sort((a, b) => a.text.length - b.text.length).slice(0, topN).map((v) => ({
      ...v,
      scores: defaultScores('No variants passed rule filter; using fallback'),
    }));
  }

  // Stage 2: LLM judge (if available)
  if (!hasAnyLlmProvider(env)) {
    return pickDiverse(filtered, topN).map((v) => ({
      ...v,
      scores: defaultScores('No LLM available; using rule-filtered order'),
    }));
  }

  try {
    const scored = await llmJudge(filtered, bundle, env, llmRef);
    return pickDiverse(scored, topN);
  } catch {
    return pickDiverse(filtered, topN).map((v) => ({
      ...v,
      scores: defaultScores('LLM judge failed; using rule-filtered order'),
    }));
  }
}

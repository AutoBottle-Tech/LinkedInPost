import type { LlmRef } from '../llmFromWorker';
import { generateLlmParsedJson, hasAnyLlmProvider } from '../llmFromWorker';
import type { Env, Pattern, RequirementReport } from '../types';
import type { PatternRepository } from './patternRepository';

interface FinderResult {
  primaryId: string;
  runnerUpId: string;
  rationale: string;
  confidence: number;
}

interface LlmRankResponse {
  primaryId: string;
  runnerUpId: string;
  rationale: string;
  confidence: number;
}

// ---------------------------------------------------------------------------
// Deterministic tag-overlap scoring (runs before the LLM and is the fallback when no LLM is available)
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(['and', 'the', 'for', 'with', 'that', 'this', 'your', 'our', 'from', 'about', 'into', 'out', 'how', 'who', 'are', 'you']);

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\d]+/u)
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t)),
  );
}

/** Two words match when equal or one is a stem-like prefix of the other ("humor" ~ "humorous", "teach" ~ "teaching"). */
function wordsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.startsWith(short.slice(0, Math.max(4, short.length - 1)));
}

function overlap(wanted: Set<string>, tagValues: string[]): number {
  if (wanted.size === 0 || tagValues.length === 0) return 0;
  let hits = 0;
  for (const tag of tagValues) {
    const tagWords = [...tokens(tag)];
    if (tagWords.some((tw) => [...wanted].some((w) => wordsMatch(w, tw)))) hits += 1;
  }
  return hits;
}

export interface PatternScore {
  id: string;
  score: number;
  reasons: string[];
}

/** Score every pattern against the request. Higher is better; ties keep repository order (stable, deterministic). */
export function scorePatterns(patterns: Pattern[], report: RequirementReport): PatternScore[] {
  const tone = tokens(report.tone ?? '');
  const jtbd = tokens(report.jtbd ?? '');
  const audience = tokens(report.audience ?? '');
  const topic = tokens(`${report.topic ?? ''} ${report.contentSummary ?? ''}`);
  const channel = String(report.channel ?? '').toLowerCase();

  return patterns.map((p) => {
    const reasons: string[] = [];
    let score = 0;

    if (p.tags.channels.length === 0 || p.tags.channels.includes(channel)) {
      score += 1;
    } else {
      score -= 3;
      reasons.push('channel mismatch');
    }

    const t = overlap(tone, p.tags.tone);
    const j = overlap(jtbd, p.tags.jtbd);
    const a = overlap(audience, p.tags.audience);
    if (t) reasons.push(`tone x${t}`);
    if (j) reasons.push(`jtbd x${j}`);
    if (a) reasons.push(`audience x${a}`);
    score += t * 2 + j * 3 + a * 1.5;

    if (report.factual) {
      score += p.tags.factual ? 3 : -1;
      if (p.tags.factual) reasons.push('factual');
    } else if (p.tags.factual) {
      score -= 1;
    }

    // Weak topical signal: words from the topic appearing in the pattern's name / whenToUse (capped).
    const patternWords = tokens(`${p.name} ${p.whenToUse}`);
    let topical = 0;
    for (const w of topic) if ([...patternWords].some((pw) => wordsMatch(w, pw))) topical += 1;
    if (topical) reasons.push(`topic x${Math.min(topical, 3)}`);
    score += Math.min(topical, 3) * 0.5;

    return { id: p.id, score, reasons };
  });
}

function rankByScore(patterns: Pattern[], report: RequirementReport): Pattern[] {
  const scores = new Map(scorePatterns(patterns, report).map((s) => [s.id, s.score]));
  return patterns
    .map((p, order) => ({ p, order, score: scores.get(p.id) ?? 0 }))
    .sort((x, y) => y.score - x.score || x.order - y.order)
    .map((x) => x.p);
}

const MAX_LLM_CANDIDATES = 8;

export async function findPattern(
  repo: PatternRepository,
  report: RequirementReport,
  env: Env,
  llmRef: LlmRef,
  preferPatternId?: string,
): Promise<FinderResult> {
  const all = repo.getAll();
  if (all.length === 0) throw new Error('PatternRepository is empty');

  // Fast path: if caller specifies a valid pattern and we have >=2 patterns
  if (preferPatternId && repo.getById(preferPatternId)) {
    const others = all.filter((p) => p.id !== preferPatternId);
    const runnerUp = rankByScore(others, report)[0]?.id ?? preferPatternId;
    return { primaryId: preferPatternId, runnerUpId: runnerUp, rationale: 'Caller-specified pattern', confidence: 1 };
  }

  // Step 1: deterministic tag pre-filter → top-K candidates
  const channel = report.channel.toLowerCase();
  const channelFiltered = all.filter(
    (p) => p.tags.channels.length === 0 || p.tags.channels.includes(channel),
  );
  const pool = channelFiltered.length >= 2 ? channelFiltered : all;
  // Rank by tag overlap (tone / jtbd / audience / factual) and keep the top-K for the LLM.
  const ranked = rankByScore(pool, report);
  const candidates = ranked.slice(0, MAX_LLM_CANDIDATES);
  const topScore = scorePatterns([ranked[0]], report)[0];
  const topReasons = topScore.reasons.length ? ` (${topScore.reasons.join(', ')})` : '';

  // If only 1-2 patterns after filter, skip LLM
  if (candidates.length === 1) {
    return { primaryId: candidates[0].id, runnerUpId: candidates[0].id, rationale: 'Only one matching pattern', confidence: 0.8 };
  }

  if (!hasAnyLlmProvider(env)) {
    return { primaryId: candidates[0].id, runnerUpId: candidates[1].id, rationale: `No LLM provider — chose best tag match: ${candidates[0].name}${topReasons}`, confidence: 0.5 };
  }

  // Step 2: LLM ranking over compact summaries
  const summaries = candidates.map((p) => ({
    id: p.id,
    name: p.name,
    whenToUse: p.whenToUse,
    tags: p.tags,
  }));

  const prompt = `You are a content strategy expert. Given the requirements below, select the BEST matching post pattern from the candidates.

REQUIREMENTS:
- Topic: ${report.topic}
- Channel: ${report.channel}
- Audience: ${report.audience || 'general professionals'}
- Tone: ${report.tone || 'professional'}
- Job-to-be-done: ${report.jtbd || 'not specified'}
- Factual/news content: ${report.factual ? 'yes' : 'no'}
- Content summary: ${report.contentSummary || 'none'}

PATTERN CANDIDATES (compact summaries):
${JSON.stringify(summaries, null, 2)}

Return JSON with this exact shape:
{
  "primaryId": "<id of best pattern>",
  "runnerUpId": "<id of second-best pattern>",
  "rationale": "<1-2 sentence explanation of why primaryId fits best>",
  "confidence": <0.0-1.0>
}`;

  try {
    const result = await generateLlmParsedJson<LlmRankResponse>(env, llmRef, prompt, {
      temperature: 0.2,
      maxOutputTokens: 512,
    });

    const inCandidates = (id: string) => candidates.some((p) => p.id === id);
    const primary = inCandidates(result.primaryId) ? result.primaryId : candidates[0].id;
    const runnerUp = inCandidates(result.runnerUpId) && result.runnerUpId !== primary
      ? result.runnerUpId
      : candidates.find((p) => p.id !== primary)?.id ?? primary;

    return {
      primaryId: primary,
      runnerUpId: runnerUp,
      rationale: result.rationale ?? '',
      confidence: result.confidence ?? 0.8,
    };
  } catch {
    return { primaryId: candidates[0].id, runnerUpId: candidates[1]?.id ?? candidates[0].id, rationale: `LLM ranking failed — chose best tag match: ${candidates[0].name}${topReasons}`, confidence: 0.5 };
  }
}

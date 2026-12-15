import { runNewsResearch, trimForPrompt } from '@linkedinpost/researcher';
import type { NewsResearchStored, ResearchArticleRef } from '@linkedinpost/researcher';
import { buildRequirementReport } from './players/requirementReport';
import { loadBundledRepository } from './players/patternRepository';
import { findPattern } from './players/patternFinder';
import { createVariants } from './players/creator';
import { reviewVariants } from './players/review';
import { relateImages } from './players/imageRelator';
import { buildCandidatesFromRelator } from './players/imagePicker';
import type { LlmByModule } from './modules/_shared/llmSelect';
import { pickLlm } from './modules/_shared/llmSelect';
import { runEnrichment } from './modules/_shared/orchestrator';
import { createEnrichedVariants } from './modules/_shared/creator';
import { selectTopVariants } from './modules/_shared/selector';
import { formatForChannel } from './modules/channel-adapter/index';
import { FEATURE_ENRICHMENT } from '../../worker/src/generated/features';
import type { Env, GenerateRequest, GenerateResponse, ComposableAssets, PerVariantImageCandidates, ImageCandidate, TextVariant } from './types';
import type { LlmRef } from './llmFromWorker';
import { resolveGenerationWorkerLlmRef } from './llmFromWorker';

/** Every run aims to return this many comparable variants. */
export const TARGET_VARIANTS = 4;

const EMPTY_ASSETS: ComposableAssets = {
  brandContext: '',
  globalRules: '',
  fewShotExamples: '',
  reviewChecklist: [],
  authorProfile: '',
};

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(v: string | undefined): v is string {
  return Boolean(v) && !Number.isNaN(Date.parse(DATE_ONLY_RE.test(v!) ? `${v}T00:00:00Z` : v!));
}

/**
 * Research window as date strings. Defaults to the last 7 days; an invalid or inverted window falls back to the
 * default (and says so). The end date is inclusive: the researcher treats a date-only end as end-of-day.
 */
export function resolveResearchWindow(
  start: string | undefined,
  end: string | undefined,
  now = new Date(),
): { windowStart: string; windowEnd: string; adjusted: boolean } {
  const defaultEnd = now.toISOString().slice(0, 10);
  const defaultStart = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const windowEnd = isValidDate(end) ? end : defaultEnd;
  let windowStart = isValidDate(start) ? start : defaultStart;
  let adjusted = (start !== undefined && !isValidDate(start)) || (end !== undefined && !isValidDate(end));
  if (Date.parse(windowStart.slice(0, 10)) > Date.parse(windowEnd.slice(0, 10))) {
    windowStart = new Date(Date.parse(windowEnd.slice(0, 10)) - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    adjusted = true;
  }
  return { windowStart, windowEnd, adjusted };
}

async function resolveLlmByModule(
  req: GenerateRequest,
  env: Env,
  warnings: string[],
): Promise<LlmByModule> {
  const out: LlmByModule = {};
  const cache = new Map<string, LlmRef>();
  for (const [moduleName, override] of Object.entries(req.llmByModule ?? {})) {
    const key = `${override.provider}:${override.model}`;
    try {
      let ref = cache.get(key);
      if (!ref) {
        ref = await resolveGenerationWorkerLlmRef(env, override);
        cache.set(key, ref);
      }
      out[moduleName] = ref;
    } catch (e) {
      warnings.push(`Model override for "${moduleName}" ignored: ${e instanceof Error ? e.message.slice(0, 120) : 'unavailable'}.`);
    }
  }
  return out;
}

export async function runPipeline(
  req: GenerateRequest,
  env: Env,
  db: D1Database,
): Promise<GenerateResponse> {
  const trace: Record<string, unknown> = {};
  const warnings: string[] = [];
  const runId = crypto.randomUUID();

  // 0. RequirementReport
  const report = buildRequirementReport(req);
  trace.requirementReport = report;

  // 1. LLM ref from shared provider catalog (+ optional per-module overrides)
  const llmRef = await resolveGenerationWorkerLlmRef(env, req.llm);
  trace.llmRef = llmRef;
  const llmByModule = await resolveLlmByModule(req, env, warnings);
  if (Object.keys(llmByModule).length > 0) trace.llmByModule = llmByModule;

  // 2. PatternRepository + PatternFinder
  const repo = loadBundledRepository();
  const finder = await findPattern(repo, report, env, pickLlm(llmByModule, 'pattern-finder', llmRef), req.preferPatternId);
  trace.patternFinder = finder;

  const pattern = repo.getById(finder.primaryId);
  if (!pattern) throw new Error(`Pattern not found: ${finder.primaryId}`);

  // 3. Research (optional — only when factual flag set)
  let research: ResearchArticleRef[] = [];
  const researchTask = async () => {
    if (!report.factual) return;
    if (!req.newsResearchConfig) {
      warnings.push('Factual mode is on but no news research is configured; writing from general knowledge.');
      return;
    }
    const { windowStart, windowEnd, adjusted } = resolveResearchWindow(req.newsWindowStart, req.newsWindowEnd);
    if (adjusted) warnings.push(`Invalid research window; using ${windowStart} to ${windowEnd}.`);
    try {
      const result = await runNewsResearch(env, req.newsResearchConfig as unknown as NewsResearchStored, {
        topicId: runId,
        topic: report.topic,
        date: windowEnd,
        windowStart,
        windowEnd,
      });
      research = trimForPrompt(result.articles);
      trace.research = { windowStart, windowEnd, articleCount: research.length, warnings: result.warnings };
      if (research.length === 0) {
        warnings.push(`No news articles found for ${windowStart} to ${windowEnd}; writing from general knowledge.`);
      }
      for (const w of result.warnings.slice(0, 3)) warnings.push(`Research: ${w}`);
    } catch (e) {
      trace.researchError = String(e);
      warnings.push('News research failed; writing from general knowledge.');
    }
  };

  let variants: TextVariant[];
  const assets = req.composableAssets ?? EMPTY_ASSETS;
  const creatorLlm = pickLlm(llmByModule, 'creator', llmRef);

  if (FEATURE_ENRICHMENT) {
    // --- ENRICHMENT PATH ---
    // Run research and enrichment in parallel
    const [, enrichmentBundle] = await Promise.all([
      researchTask(),
      runEnrichment(report, pattern, env, llmRef, llmByModule),
    ]);
    trace.enrichmentBundle = enrichmentBundle;

    // Enhanced Creator (4 parallel groups -> 8-12 variants). Throws a clear error when the model returns nothing.
    const allVariants = await createEnrichedVariants(
      pattern, report, research, enrichmentBundle, assets, env, creatorLlm,
    );
    trace.creatorVariantCount = allVariants.length;
    trace.creatorGroups = [...new Set(allVariants.map((v) => v.emphasisGroup))];

    // Selector (rule filter + LLM judge + top-up -> 4, reindexed 0..n-1)
    const selection = await selectTopVariants(
      allVariants, enrichmentBundle, report, env, pickLlm(llmByModule, 'selector', llmRef), TARGET_VARIANTS,
    );
    warnings.push(...selection.warnings);
    trace.selectorScores = selection.variants.map((v) => ({ label: v.label, ...v.scores }));

    if (selection.variants.length === 0) {
      throw new Error(
        'Every generated variant was empty, over the channel limit, or used a banned term. Relax "must avoid" or try again.',
      );
    }

    // Channel adapter
    variants = selection.variants.map((v) => {
      const out = formatForChannel(v, enrichmentBundle.typography, report.channel);
      if (out.truncationApplied) warnings.push(`"${v.label}" was truncated to fit the ${report.channel} limit.`);
      return { ...v, text: out.formattedText };
    });
  } else {
    // --- LEGACY PATH ---
    await researchTask();
    variants = await createVariants(pattern, report, research, assets, env, creatorLlm);
    trace.creatorVariantCount = variants.length;
    if (variants.length < TARGET_VARIANTS && !warnings.some((w) => /^Only \d+ of/.test(w))) {
      warnings.push(`Only ${variants.length} of ${TARGET_VARIANTS} variants were generated.`);
    }
  }

  // Reindex so variant.index === array position (UI selects by index)
  variants = variants.map((v, i) => ({ ...v, index: i }));

  // 5. Review (per variant + overall)
  const { result: review, perVariant } = reviewVariants(variants, report);
  variants = variants.map((v, i) => ({ ...v, review: perVariant[i] }));
  trace.review = review;

  // 6. ImageRelator + ImagePicker (per-variant, parallel). Image problems never fail the run.
  let perVariantImageCandidates: PerVariantImageCandidates[] = [];
  let imageCandidates: ImageCandidate[] = [];
  if (!req.skipImages) {
    const imageWarnings = new Set<string>();
    const imageLlm = pickLlm(llmByModule, 'image-relator', llmRef);
    try {
      const relatorResults = await Promise.all(
        variants.map((v) => relateImages(v, pattern, report, env, imageLlm)),
      );
      perVariantImageCandidates = await Promise.all(
        relatorResults.map(async (rel, i) => {
          const res = await buildCandidatesFromRelator(rel, i, env, req.imageGen);
          res.warnings.forEach((w) => imageWarnings.add(w));
          return { variantIndex: i, candidates: res.candidates };
        }),
      );
      imageCandidates = perVariantImageCandidates.flatMap((pv) => pv.candidates);
      trace.imageRelator = relatorResults.map((rel, i) => ({
        variantIndex: i,
        visualBrief: rel.visualBrief,
        keywordCount: rel.searchKeywords.length,
      }));
    } catch (e) {
      trace.imageError = String(e);
      imageWarnings.add('Image suggestions failed; you can still publish text-only or upload an image.');
    }
    warnings.push(...imageWarnings);
  } else {
    trace.imageRelator = 'skipped';
  }

  trace.warnings = warnings;

  // 7. Persist run to D1 (best effort: a DB problem must not lose the generated content)
  try {
    await db
      .prepare(
        `INSERT INTO generation_runs
          (run_id, spreadsheet_id, topic, channel, pattern_id, pattern_runner_up,
           pattern_rationale, requirement_report_json, variants_json,
           image_candidates_json, review_json, trace_json, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        runId,
        req.spreadsheetId ?? '',
        report.topic,
        report.channel,
        finder.primaryId,
        finder.runnerUpId,
        finder.rationale,
        JSON.stringify(report),
        JSON.stringify(variants),
        JSON.stringify(imageCandidates),
        JSON.stringify(review),
        JSON.stringify(trace),
        'completed',
      )
      .run();
  } catch (e) {
    trace.persistError = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
    warnings.push('This run could not be saved to history; feedback for it will not be recorded.');
  }

  return {
    runId,
    requirementReport: report,
    primaryPatternId: finder.primaryId,
    runnerUpPatternId: finder.runnerUpId,
    patternRationale: finder.rationale,
    variants,
    imageCandidates,
    perVariantImageCandidates,
    review,
    warnings,
    trace,
  };
}

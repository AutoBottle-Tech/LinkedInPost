import { runNewsResearch, trimForPrompt } from '@linkedinpost/researcher';
import type { NewsResearchStored, ResearchArticleRef } from '@linkedinpost/researcher';
import { buildRequirementReport } from './players/requirementReport';
import { loadBundledRepository } from './players/patternRepository';
import { findPattern } from './players/patternFinder';
import { createVariants } from './players/creator';
import { reviewContent } from './players/review';
import { relateImages } from './players/imageRelator';
import { buildCandidatesFromRelator } from './players/imagePicker';
import { runEnrichment } from './modules/_shared/orchestrator';
import { createEnrichedVariants } from './modules/_shared/creator';
import { selectTopVariants } from './modules/_shared/selector';
import { planCarousel, supportsCarousel } from './players/carousel';
import { formatForChannel } from './modules/channel-adapter/index';
import { FEATURE_ENRICHMENT } from '../../worker/src/generated/features';
import type { Env, GenerateRequest, GenerateResponse, ComposableAssets, PerVariantImageCandidates, ImageCandidate, TextVariant } from './types';
import { resolveGenerationWorkerLlmRef } from './llmFromWorker';

const EMPTY_ASSETS: ComposableAssets = {
  brandContext: '',
  globalRules: '',
  fewShotExamples: '',
  reviewChecklist: [],
  authorProfile: '',
};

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

  // 1. LLM ref from shared provider catalog
  const llmRef = await resolveGenerationWorkerLlmRef(env, req.llm);
  trace.llmRef = llmRef;

  // 2. PatternRepository + PatternFinder
  const repo = loadBundledRepository();
  const finder = await findPattern(repo, report, env, llmRef, req.preferPatternId);
  trace.patternFinder = finder;

  const pattern = repo.getById(finder.primaryId);
  if (!pattern) throw new Error(`Pattern not found: ${finder.primaryId}`);

  // 3. Research (optional — only when factual flag set)
  let research: ResearchArticleRef[] = [];
  const researchTask = async () => {
    if (report.factual && req.newsResearchConfig) {
      try {
        const windowStart = req.newsWindowStart ?? new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const windowEnd = req.newsWindowEnd ?? new Date().toISOString().slice(0, 10);
        const result = await runNewsResearch(env, req.newsResearchConfig as unknown as NewsResearchStored, {
          topicId: runId,
          topic: report.topic,
          date: windowEnd,
          windowStart,
          windowEnd,
        });
        research = trimForPrompt(result.articles);
        trace.research = { articleCount: research.length, warnings: result.warnings };
        if (research.length === 0) warnings.push('Research returned no articles; the post was written from general knowledge.');
      } catch (e) {
        trace.researchError = String(e);
        warnings.push('Research failed; the post was written from general knowledge.');
      }
    }
  };

  let variants: TextVariant[];
  const assets = req.composableAssets ?? EMPTY_ASSETS;

  if (FEATURE_ENRICHMENT) {
    // --- ENRICHMENT PATH ---
    // Run research and enrichment in parallel
    const [, enrichmentBundle] = await Promise.all([
      researchTask(),
      runEnrichment(report, pattern, env, llmRef),
    ]);
    trace.enrichmentBundle = enrichmentBundle;

    // Enhanced Creator (4 parallel groups -> 8-12 variants)
    const allVariants = await createEnrichedVariants(
      pattern, report, research, enrichmentBundle, assets, env, llmRef,
    );
    trace.creatorVariantCount = allVariants.length;
    trace.creatorGroups = [...new Set(allVariants.map((v) => v.emphasisGroup))];

    if (allVariants.length === 0) {
      // Every enrichment group failed (bad JSON / provider error): degrade to the simple creator
      // instead of returning an empty result.
      trace.enrichmentFallback = 'all groups failed; used legacy creator';
      variants = await createVariants(pattern, report, research, assets, env, llmRef);
    } else {
      // Selector (rule filter + LLM judge -> top 4)
      const scored = await selectTopVariants(allVariants, enrichmentBundle, report, env, llmRef);
      trace.selectorScores = scored.map((v) => ({ label: v.label, ...v.scores }));

      // Channel adapter; re-index so index matches array position (image candidates use position)
      variants = scored.map((v, i) => ({
        index: i,
        label: v.label,
        text: formatForChannel(v, enrichmentBundle.typography, report.channel).formattedText,
      }));
    }
  } else {
    // --- LEGACY PATH ---
    await researchTask();
    variants = await createVariants(pattern, report, research, assets, env, llmRef);
    trace.creatorVariantCount = variants.length;
  }

  // 5. Review
  const review = reviewContent(variants, report);
  trace.review = review;

  // 6. ImageRelator + ImagePicker (per-variant, parallel)
  let perVariantImageCandidates: PerVariantImageCandidates[] = [];
  let imageCandidates: ImageCandidate[] = [];
  if (!req.skipImages) {
    const relatorResults = await Promise.all(
      variants.map((v) => relateImages(v, pattern, report, env, llmRef))
    );
    perVariantImageCandidates = await Promise.all(
      relatorResults.map(async (rel, i) => ({
        variantIndex: i,
        candidates: await buildCandidatesFromRelator(rel, i, env, req.imageGen),
      })),
    );
    imageCandidates = perVariantImageCandidates.flatMap((pv) => pv.candidates);
    trace.imageRelator = relatorResults.map((rel, i) => ({
      variantIndex: i,
      visualBrief: rel.visualBrief,
      keywordCount: rel.searchKeywords.length,
    }));
  } else {
    trace.imageRelator = 'skipped';
  }

  // 6b. Carousel slide planning (optional)
  let carouselPlans: GenerateResponse['carouselPlans'];
  if (req.format === 'carousel' && supportsCarousel(report.channel)) {
    const plans = await Promise.all(variants.map(async (v, i) => {
      try {
        return { variantIndex: i, plan: await planCarousel(v, report, env, llmRef) };
      } catch {
        return { variantIndex: i, plan: null };
      }
    }));
    carouselPlans = plans.flatMap((p) => (p.plan ? [{ variantIndex: p.variantIndex, plan: p.plan }] : []));
    trace.carousel = carouselPlans.map((c) => ({ variantIndex: c.variantIndex, slides: c.plan.slides.length, source: c.plan.source }));
  }

  // 7. Persist run to D1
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
    ...(warnings.length ? { warnings } : {}),
    ...(carouselPlans ? { carouselPlans } : {}),
    trace,
  };
}

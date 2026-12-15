import type { LlmRef } from '../../llmFromWorker';
import type { Env, Pattern, RequirementReport } from '../../types';
import type { EnrichmentBundle, ModuleContext } from './types';
import { pickLlm } from './llmSelect';
import type { LlmByModule } from './llmSelect';

import { personaModule } from '../persona/index';
import { emotionModule } from '../emotion/index';
import { psychologyDeepModule } from '../psychology-deep/index';
import { persuasionModule } from '../persuasion/index';
import { copywritingModule } from '../copywriting/index';
import { storytellingModule } from '../storytelling/index';
import { typographyModule } from '../typography/index';
import { buildColorSignal } from '../color-emotion/index';
import { imageStrategyModule } from '../image-strategy/index';
import { vocabularyModule } from '../vocabulary/index';
import { trendingModule } from '../trending/index';

export async function runEnrichment(
  report: RequirementReport,
  pattern: Pattern,
  env: Env,
  llmRef: LlmRef,
  llmByModule?: LlmByModule,
): Promise<EnrichmentBundle> {
  /** Per-module model override (request.llmByModule), falling back to the run's default model. */
  const withLlm = (ctx: ModuleContext, moduleName: string): ModuleContext => ({
    ...ctx,
    llmRef: pickLlm(llmByModule, moduleName, llmRef),
  });

  // Phase 1: Persona (must run first — all other modules depend on it)
  const baseCtx: ModuleContext = {
    report,
    persona: null,
    pattern,
    channel: report.channel,
    topic: report.topic,
    env,
    llmRef,
  };

  const persona = await personaModule.enrich(withLlm(baseCtx, personaModule.name));

  // Phase 2: Run 7 enrichment modules in parallel (all get persona context)
  const ctxWithPersona: ModuleContext = { ...baseCtx, persona };

  const [emotion, psychology, persuasion, copy, story, typography, imageStrategy, vocabulary, trending] = await Promise.all([
    emotionModule.enrich(withLlm(ctxWithPersona, emotionModule.name)),
    psychologyDeepModule.enrich(withLlm(ctxWithPersona, psychologyDeepModule.name)),
    persuasionModule.enrich(withLlm(ctxWithPersona, persuasionModule.name)),
    copywritingModule.enrich(withLlm(ctxWithPersona, copywritingModule.name)),
    storytellingModule.enrich(withLlm(ctxWithPersona, storytellingModule.name)),
    typographyModule.enrich(withLlm(ctxWithPersona, typographyModule.name)),
    imageStrategyModule.enrich(withLlm(ctxWithPersona, imageStrategyModule.name)),
    vocabularyModule.enrich(withLlm(ctxWithPersona, vocabularyModule.name)),
    trendingModule.enrich(withLlm(ctxWithPersona, trendingModule.name)),
  ]);

  // Phase 3: Color-emotion (pure logic, depends on EmotionSignal)
  const color = buildColorSignal(emotion);

  return {
    persona,
    emotion,
    psychology,
    persuasion,
    copy,
    story,
    typography,
    color,
    imageStrategy,
    vocabulary,
    trending,
  };
}

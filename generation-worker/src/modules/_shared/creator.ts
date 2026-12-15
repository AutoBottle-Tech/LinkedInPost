import { joinList } from './safeText';
import type { LlmRef } from '../../llmFromWorker';
import { generateLlmParsedJson } from '../../llmFromWorker';
import type { ComposableAssets, Env, Pattern, RequirementReport } from '../../types';
import type { ResearchArticleRef } from '@linkedinpost/researcher';
import { getChannelTextLimit, resolveTargetChars, truncateAtBoundary } from './channelLimits';
import { channelWriterGuidance } from '../channel-adapter/guidance';
import type { EnrichmentBundle, EnrichedTextVariant } from './types';

interface LlmGroupResponse {
  variants: Array<{
    label: string;
    text: string;
    hookType: string;
  }>;
}

function buildResearchBlock(articles: ResearchArticleRef[]): string {
  if (articles.length === 0) return 'No research — write from general knowledge.';
  return articles
    .slice(0, 8)
    .map((a, i) => `[${i + 1}] ${a.title} — ${a.snippet ?? ''}`)
    .join('\n');
}

function buildAssetsBlock(assets: ComposableAssets): string {
  const parts: string[] = [];
  if (assets.brandContext) parts.push(`Brand context: ${assets.brandContext}`);
  if (assets.authorProfile) parts.push(`Author profile: ${assets.authorProfile}`);
  if (assets.globalRules) parts.push(`Global rules: ${assets.globalRules}`);
  if (assets.fewShotExamples) parts.push(`Examples:\n${assets.fewShotExamples}`);
  return parts.join('\n\n');
}

export interface GroupConfig {
  name: string;
  emphasis: string;
  signalWeights: Record<string, number>;
  variantCount: number;
}

export const GROUPS: GroupConfig[] = [
  {
    name: 'emotion-story',
    emphasis: 'Lead with emotional arc and narrative structure. Use psychology and persuasion as supporting elements.',
    signalWeights: { emotion: 0.35, story: 0.35, psychology: 0.15, persuasion: 0.15 },
    variantCount: 3,
  },
  {
    name: 'persuasion-psychology',
    emphasis: 'Lead with the persuasion framework. Use cognitive biases as structural elements. Build the argument methodically.',
    signalWeights: { persuasion: 0.35, psychology: 0.35, emotion: 0.15, copy: 0.15 },
    variantCount: 3,
  },
  {
    name: 'viral-copy',
    emphasis: 'Optimize for engagement metrics. Hook-driven, punchy, share-optimized. Viral patterns and copywriting techniques front and center.',
    signalWeights: { copy: 0.35, viral: 0.35, emotion: 0.15, persuasion: 0.15 },
    variantCount: 3,
  },
  {
    name: 'balanced',
    emphasis: 'Even weighting across all signals. Natural, well-rounded content that integrates all enrichment signals smoothly.',
    signalWeights: { emotion: 0.2, psychology: 0.15, persuasion: 0.15, copy: 0.2, story: 0.15, viral: 0.15 },
    variantCount: 3,
  },
];

export function buildGroupPrompt(
  group: GroupConfig,
  bundle: EnrichmentBundle,
  pattern: Pattern,
  report: RequirementReport,
  research: ResearchArticleRef[],
  assets: ComposableAssets,
  maxChars: number,
): string {
  return `You are an expert content writer. Write ${group.variantCount} post variants using the enrichment signals below.

GROUP EMPHASIS: ${group.emphasis}

PATTERN: ${pattern.name}
${pattern.outline}
Writer guidance: ${pattern.writerSnippet}

TARGET PERSONA: ${bundle.persona.name}
Concerns: ${joinList(bundle.persona.concerns, ', ', 3)}
Language: ${bundle.persona.language}
Decision drivers: ${joinList(bundle.persona.decisionDrivers, ', ', 3)}

EMOTION SIGNAL:
Primary: ${bundle.emotion.primaryEmotion} (intensity ${bundle.emotion.intensity}/10)
Arc: ${bundle.emotion.arc}
Hook trigger: ${bundle.emotion.emotionalHook}

PSYCHOLOGY SIGNAL:
Maslow level: ${bundle.psychology.maslowLevel}
Primary bias: ${bundle.psychology.primaryBias}
Behavioral trigger: ${bundle.psychology.behavioralTrigger}
Frame: ${bundle.psychology.psychologicalFrame}

PERSUASION SIGNAL:
Framework: ${bundle.persuasion.framework}
Steps: ${joinList(bundle.persuasion.frameworkSteps, ' → ')}
Principles: ${joinList(bundle.persuasion.principles, ', ')}
Proof type: ${bundle.persuasion.proofType}

COPYWRITING SIGNAL:
Hook type: ${bundle.copy.hookType}
Hook example: ${bundle.copy.hookExample}
Power words: ${joinList(bundle.copy.powerWords, ', ')}
CTA: ${bundle.copy.ctaStyle} — "${bundle.copy.ctaPhrase}"
Rhythm: ${bundle.copy.sentenceRhythm}

STORY SIGNAL:
Structure: ${bundle.story.structure}
Protagonist: ${bundle.story.protagonist}
Devices: ${joinList(bundle.story.devices, ', ')}
Tension: ${bundle.story.tensionPoint}

TYPOGRAPHY:
Format: ${bundle.typography.lineBreakStrategy}, ${bundle.typography.whitespaceRatio}
Emoji: ${bundle.typography.emojiUsage}

VOCABULARY SIGNAL:
Industry terms: ${joinList(bundle.vocabulary.industryTerms, ', ')}
Power phrases: ${joinList(bundle.vocabulary.powerPhrases, ', ')}
Avoid: ${joinList(bundle.vocabulary.avoidWords, ', ')}
Register: ${bundle.vocabulary.registerLevel}
Jargon budget: ${bundle.vocabulary.jargonBudget}/10

TRENDING SIGNAL:
${joinList(bundle.trending.trendingTopics) ? `Trending topics: ${joinList(bundle.trending.trendingTopics)}` : ''}
${joinList(bundle.trending.buzzwords) ? `Buzzwords: ${joinList(bundle.trending.buzzwords)}` : ''}
${joinList(bundle.trending.genZSlang) ? `GenZ/internet terms: ${joinList(bundle.trending.genZSlang)}` : ''}
${bundle.trending.timelySuggestion ? `Timely angle: ${bundle.trending.timelySuggestion}` : ''}
Trend confidence: ${bundle.trending.trendConfidence}/10

POST REQUIREMENTS:
- Topic: ${report.topic}
- Channel: ${report.channel}
- Audience: ${report.audience || 'general professionals'}
- Tone: ${report.tone || 'professional'}
${joinList(report.mustInclude) ? `- Must include: ${joinList(report.mustInclude)}` : ''}
${joinList(report.mustAvoid) ? `- Must avoid: ${joinList(report.mustAvoid)}` : ''}
${report.cta ? `- CTA: ${report.cta}` : ''}

CHANNEL RULES (${report.channel}):
${channelWriterGuidance(report.channel)}

RESEARCH: ${buildResearchBlock(research)}

${buildAssetsBlock(assets)}

Write exactly ${group.variantCount} variants. Each MUST:
1. Aim for roughly ${Math.round(maxChars * 0.7)}-${maxChars} characters and NEVER exceed ${maxChars} (count before answering; cut content, not the CTA)
2. Follow the ${group.emphasis.split('.')[0].toLowerCase()} emphasis
3. Be complete and publication-ready
4. Use the designated hook type and emotional arc
5. Open with a hook that is a complete, standalone first line (it is all readers see before "see more"); no emoji, hashtag or greeting in it
6. Be genuinely different from the other variants in hook, angle and structure (no re-worded copies)
7. Never invent statistics, quotes or customer names; use only research/brief facts, or clearly personal-experience framing

Return JSON:
{
  "variants": [
    { "label": "Variant — <angle>", "text": "<full post>", "hookType": "<hook used>" }
  ]
}`;
}

export async function createEnrichedVariants(
  pattern: Pattern,
  report: RequirementReport,
  research: ResearchArticleRef[],
  bundle: EnrichmentBundle,
  assets: ComposableAssets,
  env: Env,
  llmRef: LlmRef,
): Promise<EnrichedTextVariant[]> {
  const maxChars = resolveTargetChars(report.channel, pattern.maxPostChars);
  const hardMax = getChannelTextLimit(report.channel).hardMax;

  // Run 4 groups in parallel
  const groupResults = await Promise.all(
    GROUPS.map(async (group, groupIdx) => {
      const prompt = buildGroupPrompt(group, bundle, pattern, report, research, assets, maxChars);
      try {
        const result = await generateLlmParsedJson<LlmGroupResponse>(env, llmRef, prompt, {
          temperature: 0.8,
          // 3 variants × up to 3000 chars each ≈ 6750 tokens of content + JSON overhead.
          maxOutputTokens: 16384,
        });
        if (!Array.isArray(result?.variants)) return [];
        return result.variants
          .filter((v) => v && typeof v.text === 'string' && v.text.trim().length > 0)
          .map((v, i) => ({
          index: groupIdx * 3 + i,
          label: typeof v.label === 'string' && v.label.trim() ? v.label : `${group.name} ${String.fromCharCode(65 + i)}`,
          text: truncateAtBoundary(v.text.trim(), hardMax),
          emphasisGroup: group.name,
          signalWeights: group.signalWeights,
          hookType: typeof v.hookType === 'string' ? v.hookType : bundle.copy.hookType,
          persuasionFramework: bundle.persuasion.framework,
          emotionalArc: bundle.emotion.arc,
        }));
      } catch (e) {
        console.warn(`[creator] group ${group.name} failed: ${e instanceof Error ? e.message : String(e)}`);
        return [];
      }
    }),
  );

  return groupResults.flat().filter((v) => v.text.length > 0);
}

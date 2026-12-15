import type { LlmRef } from '../llmFromWorker';
import { generateLlmParsedJson } from '../llmFromWorker';
import type { ComposableAssets, Env, Pattern, RequirementReport, TextVariant } from '../types';
import type { ResearchArticleRef } from '@linkedinpost/researcher';
import { getChannelLimit, resolveTargetChars } from '../modules/_shared/channelLimits';
import { hookFormulasForPattern } from '../modules/copywriting/index';

interface LlmVariantsResponse {
  variants: Array<{
    label: string;
    text: string;
  }>;
}

function buildResearchBlock(articles: ResearchArticleRef[]): string {
  if (articles.length === 0) return 'No research — write from general knowledge.';
  return articles
    .slice(0, 10)
    .map((a, i) => `[${i + 1}] ${a.title} — ${a.url}\n    ${a.snippet ?? ''}`)
    .join('\n');
}

function buildAssetsBlock(assets: ComposableAssets): string {
  const parts: string[] = [];
  if (assets.brandContext) parts.push(`Brand context: ${assets.brandContext}`);
  if (assets.authorProfile) parts.push(`Author profile: ${assets.authorProfile}`);
  if (assets.globalRules) parts.push(`Global rules: ${assets.globalRules}`);
  if (assets.fewShotExamples) parts.push(`Examples of good posts:\n${assets.fewShotExamples}`);
  if (assets.reviewChecklist?.length) parts.push(`Quality checklist: ${assets.reviewChecklist.join(', ')}`);
  return parts.join('\n\n');
}

export async function createVariants(
  pattern: Pattern,
  report: RequirementReport,
  research: ResearchArticleRef[],
  assets: ComposableAssets,
  env: Env,
  llmRef: LlmRef,
): Promise<TextVariant[]> {
  const targetChars = resolveTargetChars(report.channel, pattern.maxPostChars);
  const hardChars = getChannelLimit(report.channel).hard;

  const prompt = `You are an expert content writer. Write 4 comparable post variants using the pattern below.

PATTERN: ${pattern.name}
Pattern outline:
${pattern.outline}

Writer guidance:
${pattern.writerSnippet}

${pattern.fewShotLines?.length ? `Example lines:\n${pattern.fewShotLines.map((l: string) => `• ${l}`).join('\n')}` : ''}

---
POST REQUIREMENTS:
- Topic: ${report.topic}
- Channel: ${report.channel}
- Audience: ${report.audience || 'general professionals'}
- Tone: ${report.tone || 'professional'}
- Job-to-be-done: ${report.jtbd || 'not specified'}
${report.mustInclude?.length ? `- Must include: ${report.mustInclude.join(', ')}` : ''}
${report.mustAvoid?.length ? `- Must avoid: ${report.mustAvoid.join(', ')}` : ''}
${report.cta ? `- CTA: ${report.cta}` : ''}
${report.constraints ? `- Constraints: ${report.constraints}` : ''}

---
RESEARCH MATERIAL:
${buildResearchBlock(research)}

---
IMAGE GUIDANCE:
${JSON.stringify(
  {
    mood: pattern.imageHints?.mood ?? '',
    searchKeywords: pattern.imageHints?.searchKeywords ?? [],
  },
  null,
  2,
)}

---
${buildAssetsBlock(assets)}

---
INSTRUCTIONS:
Write exactly 4 variants. Each variant MUST:
1. Follow the same pattern (${pattern.name}) — same structure, different hook/angle/emphasis
2. Be platform-native for ${report.channel} (appropriate length, formatting, tone)
3. Be complete and publication-ready
4. Ground any factual claims in the research material if provided
5. Aim for about ${targetChars} characters and NEVER exceed ${hardChars} (hard channel limit — cut content before exceeding it)
6. Use real paragraph breaks: short paragraphs separated by blank lines
7. Open with a strong hook (one of the formulas below; fill brackets with specifics):
${hookFormulasForPattern(pattern.id)}

Return JSON with this exact shape:
{
  "variants": [
    { "label": "Variant A — <hook style>", "text": "<full post text>" },
    { "label": "Variant B — <hook style>", "text": "<full post text>" },
    { "label": "Variant C — <hook style>", "text": "<full post text>" },
    { "label": "Variant D — <hook style>", "text": "<full post text>" }
  ]
}`;

  const result = await generateLlmParsedJson<LlmVariantsResponse>(env, llmRef, prompt, {
    temperature: 0.8,
    // Four full posts + JSON overhead; a low cap yields truncated JSON and JSON.parse fails with "non-JSON".
    maxOutputTokens: 8192,
  });

  const usable = (Array.isArray(result.variants) ? result.variants : []).filter(
    (v) => typeof v?.text === 'string' && v.text.trim().length > 0,
  );
  if (usable.length === 0) {
    throw new Error('Creator: the model returned no usable variants. Try again or pick a different model.');
  }

  return usable.map((v, i) => ({
    index: i,
    label: v.label ?? `Variant ${String.fromCharCode(65 + i)}`,
    text: v.text,
  }));
}

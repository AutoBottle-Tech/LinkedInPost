import type { RequirementReport, ReviewIssue, ReviewResult, TextVariant, VariantReview } from '../types';
import { getChannelLimit } from '../modules/_shared/channelLimits';

const MIN_HOOK_WORDS = 3;
/** recipe.md: "Keep [the hook] under 50 characters." */
export const MAX_HOOK_CHARS = 50;
export const MAX_HASHTAGS = 5;

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s)]+/gi;
const HASHTAG_RE = /(?<!\w)#[\p{L}\d_]+/gu;

function firstLine(text: string): string {
  return text.split('\n').find((l) => l.trim())?.trim() ?? '';
}

function normalizeUrl(u: string): string {
  return u.trim().replace(/[.,;:!?]+$/, '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '').toLowerCase();
}

/** Review a single variant. Blocking = cannot be published as-is; warn = should be fixed; info = polish. */
export function reviewVariant(text: string, report: RequirementReport): VariantReview {
  const issues: ReviewIssue[] = [];
  const lower = text.toLowerCase();

  if (!text.trim()) {
    issues.push({ code: 'empty_text', severity: 'block', message: 'Variant text is empty' });
    return { status: 'block', issues };
  }

  const hard = getChannelLimit(report.channel).hard;
  if (text.length > hard) {
    issues.push({
      code: 'over_length',
      severity: 'block',
      message: `Post exceeds the ${report.channel} limit (${text.length}/${hard} chars)`,
    });
  }

  for (const term of report.mustAvoid ?? []) {
    if (term.trim() && lower.includes(term.trim().toLowerCase())) {
      issues.push({ code: 'banned_term', severity: 'block', message: `Banned term present: "${term}"` });
    }
  }

  for (const term of report.mustInclude ?? []) {
    if (term.trim() && !lower.includes(term.trim().toLowerCase())) {
      issues.push({ code: 'missing_must_include', severity: 'warn', message: `Missing required term: "${term}"` });
    }
  }

  const hook = firstLine(text);
  if (hook.split(/\s+/).length < MIN_HOOK_WORDS) {
    issues.push({ code: 'hook_missing', severity: 'warn', message: 'Hook is missing or too short' });
  } else if (hook.length > MAX_HOOK_CHARS) {
    issues.push({
      code: 'hook_too_long',
      severity: 'info',
      message: `Hook is ${hook.length} chars; under ${MAX_HOOK_CHARS} reads better before "see more"`,
    });
  }

  const hashtagCount = new Set((text.match(HASHTAG_RE) ?? []).map((h) => h.toLowerCase())).size;
  if (hashtagCount > MAX_HASHTAGS) {
    issues.push({
      code: 'too_many_hashtags',
      severity: 'warn',
      message: `${hashtagCount} hashtags; keep to ${MAX_HASHTAGS} or fewer`,
    });
  }

  const allowedUrl = report.optionalUrl ? normalizeUrl(report.optionalUrl) : '';
  const externalUrls = (text.match(URL_RE) ?? []).filter((u) => normalizeUrl(u) !== allowedUrl);
  if (externalUrls.length > 0) {
    issues.push({
      code: 'external_url',
      severity: 'warn',
      message: `External link in the post body (${externalUrls[0].slice(0, 60)}); put links in the first comment to protect reach`,
    });
  }

  const status: VariantReview['status'] = issues.some((i) => i.severity === 'block')
    ? 'block'
    : issues.some((i) => i.severity === 'warn')
    ? 'flag'
    : 'pass';
  return { status, issues };
}

/** Review all variants. Returns the overall result plus the per-variant reviews (same order as `variants`). */
export function reviewVariants(
  variants: TextVariant[],
  report: RequirementReport,
): { result: ReviewResult; perVariant: VariantReview[] } {
  const perVariant = variants.map((v) => reviewVariant(v.text, report));
  const issues: string[] = [];
  variants.forEach((v, i) => {
    for (const issue of perVariant[i].issues) issues.push(`[${v.label}] ${issue.message}`);
  });

  const counts = { pass: 0, flag: 0, block: 0 };
  for (const r of perVariant) counts[r.status] += 1;

  // Overall verdict: one blocked variant is not a blocker (the user can pick another);
  // only when NO variant is publishable do we block. Any blocked/flagged variant makes the batch "flag".
  const verdict: ReviewResult['verdict'] =
    variants.length === 0 || counts.block === variants.length
      ? 'block'
      : counts.flag + counts.block > 0
      ? 'flag'
      : 'pass';

  const actionable = issues.filter((_, idx) => {
    // exclude pure "info" polish from the headline count
    const flat = perVariant.flatMap((r) => r.issues);
    return flat[idx]?.severity !== 'info';
  });

  return {
    perVariant,
    result: {
      passed: verdict === 'pass',
      verdict,
      issues,
      counts,
      summary:
        variants.length === 0
          ? 'No variants to review'
          : issues.length === 0
          ? 'All checks passed'
          : `${counts.pass} pass, ${counts.flag} flagged, ${counts.block} blocked. ${actionable[0] ?? issues[0]}${issues.length > 1 ? ` (+${issues.length - 1} more)` : ''}`,
    },
  };
}

/** Backwards-compatible entry point: overall review result only. */
export function reviewContent(variants: TextVariant[], report: RequirementReport): ReviewResult {
  return reviewVariants(variants, report).result;
}

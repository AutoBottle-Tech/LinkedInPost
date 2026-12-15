import type { ContentReviewReport } from './types';

/**
 * A review "could not run" when the provider failed and the backend returned an empty shell
 * (guardrails not OK, no severity, no summary, no per-image results) rather than a real verdict.
 */
export function reviewCouldNotRun(report: ContentReviewReport): boolean {
  const t = report.textResult;
  if (!t) return true;
  const noSignal =
    !t.guardrailsOk &&
    (t.severityTier === 'none' || !t.severityTier) &&
    !(t.summary ?? '').trim() &&
    (t.doubleMeanings?.length ?? 0) === 0;
  const imagesEmpty = (report.imageResults ?? []).every(
    (img) => !img.meaning && !img.visibleText && !img.keyElements,
  );
  return noSignal && imagesEmpty;
}

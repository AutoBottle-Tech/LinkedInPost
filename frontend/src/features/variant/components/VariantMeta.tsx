import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ImageIcon, Info, Loader2, ShieldAlert, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '../../../lib/cn';
import type { VariantReview } from '../../../services/backendApi';
import type { StoredGenerationMeta, StoredVariantMeta } from '../../../lib/generationMeta';
import { ContentReviewIndicator } from '../../content-review';
import { FEATURE_CONTENT_REVIEW } from '../../../generated/features';
import { useGenerationActions } from '../../generation/GenerationActionsContext';
import type { SheetRow } from '../../../services/sheets';

const VERDICT_STYLE = {
  pass: {
    label: 'Passed checks',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    Icon: CheckCircle2,
  },
  flag: {
    label: 'Needs a look',
    className: 'border-amber-200 bg-amber-50 text-amber-700',
    Icon: AlertTriangle,
  },
  block: {
    label: 'Blocked',
    className: 'border-red-200 bg-red-50 text-red-700',
    Icon: ShieldAlert,
  },
} as const;

/** Issues that actually carry a message (partial API shapes may send `issues` missing or with empty entries). */
function reviewIssues(review: VariantReview): Array<{ message: string }> {
  return (Array.isArray(review.issues) ? review.issues : []).filter(
    (i): i is VariantReview['issues'][number] => Boolean(i) && typeof i.message === 'string' && i.message.trim() !== '',
  );
}

/** pass / flag / block badge for one variant; issues are listed in the tooltip. Renders nothing without a review. */
export function ReviewVerdictBadge({ review, className }: { review?: VariantReview; className?: string }) {
  if (!review || !(review.status in VERDICT_STYLE)) return null;
  const style = VERDICT_STYLE[review.status];
  const issues = reviewIssues(review);
  const tooltip = issues.length > 0 ? issues.map((i) => `• ${i.message}`).join('\n') : 'No issues found.';
  return (
    <span
      title={tooltip}
      data-testid="review-verdict-badge"
      data-verdict={review.status}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.7rem] font-semibold',
        style.className,
        className,
      )}
    >
      <style.Icon className="h-3 w-3" aria-hidden />
      {style.label}
      {issues.length > 0 ? <span className="font-medium opacity-80">({issues.length})</span> : null}
    </span>
  );
}

/** Thumbnails of image candidates that have a url; each opens full-size in a new tab. */
export function ImageCandidateStrip({ images }: { images: StoredVariantMeta['images'] }) {
  const usable = (Array.isArray(images) ? images : []).filter((i) => typeof i?.url === 'string' && i.url.trim());
  if (usable.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="image-candidates">
      <ImageIcon className="h-3.5 w-3.5 text-muted" aria-hidden />
      {usable.slice(0, 4).map((img) => (
        <a
          key={img.id || img.url}
          href={img.url}
          target="_blank"
          rel="noreferrer"
          title={img.visualBrief || 'Image candidate'}
          className="block h-10 w-10 overflow-hidden rounded-md border border-border bg-surface-muted transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          <img src={img.url} alt={img.visualBrief || 'Image candidate'} loading="lazy" className="h-full w-full object-cover" />
        </a>
      ))}
    </div>
  );
}

/** Review verdict + image candidates for the variant in one slot, shown under the carousel card. */
export function VariantMetaRow({ meta }: { meta: StoredVariantMeta | null }) {
  const images = Array.isArray(meta?.images) ? meta.images : [];
  if (!meta || (!meta.review && images.length === 0)) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
      <ReviewVerdictBadge review={meta.review} />
      <ImageCandidateStrip images={images} />
    </div>
  );
}

/**
 * Topic-level generation notes: pattern + rationale, worker warnings (e.g. "No image provider configured"),
 * the "Generate images" action and an optional content review. All inputs are optional.
 */
export function GenerationNotices({
  row,
  meta,
  firstVariantText,
  compact = false,
}: {
  row: SheetRow;
  meta: StoredGenerationMeta | null;
  firstVariantText: string;
  /** Single wrapped row for use inside the editor's variant bar. */
  compact?: boolean;
}) {
  const { onGenerateImages, imageGenTopicId, onRunContentReview, generationWorkerAvailable } = useGenerationActions();
  const [reviewBusy, setReviewBusy] = useState(false);

  const warnings = Array.isArray(meta?.warnings) ? meta.warnings : [];
  const hasImages = Boolean(meta?.variants?.some((v) => Array.isArray(v?.images) && v.images.length > 0));
  const imagesBusy = imageGenTopicId != null && imageGenTopicId === row.topicId;
  const canGenerateImages = Boolean(onGenerateImages) && generationWorkerAvailable !== false;
  const canReview = FEATURE_CONTENT_REVIEW && Boolean(onRunContentReview) && firstVariantText.trim().length > 0;

  if (!meta && !canGenerateImages) return null;

  const patternLabel = meta?.patternName || meta?.patternId;
  return (
    <div
      className={compact ? 'flex flex-wrap items-center gap-2 px-4 pb-2' : 'mb-4 space-y-2'}
      data-testid="generation-notices"
    >
      {patternLabel ? (
        <div
          title={meta?.patternRationale || undefined}
          className="flex items-start gap-2 rounded-xl border border-violet-200/70 bg-violet-50/60 px-3 py-1.5 text-xs text-ink"
        >
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
          <p className="min-w-0">
            <span className="font-semibold">Pattern: {patternLabel}</span>
            {meta?.patternRationale && !compact ? <span className="text-muted"> — {meta.patternRationale}</span> : null}
          </p>
        </div>
      ) : null}

      {warnings.map((w, i) => (
        <div
          key={`${i}-${w}`}
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <p>{w}</p>
        </div>
      ))}

      {meta?.reviewVerdict && meta.reviewVerdict !== 'pass' && meta.reviewSummary && !compact ? (
        <p className="text-xs text-muted">Review: {meta.reviewSummary}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {canGenerateImages ? (
          <Button
            type="button"
            variant="outline"
            size="md"
            className="gap-1.5 rounded-xl text-xs"
            disabled={imagesBusy}
            onClick={() => void onGenerateImages!(row)}
          >
            {imagesBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ImageIcon className="h-3.5 w-3.5" aria-hidden />}
            {imagesBusy ? 'Generating images…' : hasImages ? 'Regenerate images' : 'Generate images'}
          </Button>
        ) : null}
        {canReview ? (
          <Button
            type="button"
            variant="ghost"
            size="md"
            className="gap-1.5 rounded-xl text-xs"
            disabled={reviewBusy}
            onClick={async () => {
              setReviewBusy(true);
              try {
                await onRunContentReview!(row, firstVariantText);
              } finally {
                setReviewBusy(false);
              }
            }}
          >
            {reviewBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
            {reviewBusy ? 'Reviewing…' : 'Run content review'}
          </Button>
        ) : null}
        {meta?.contentReviewJson ? <ContentReviewIndicator reviewJson={meta.contentReviewJson} /> : null}
      </div>
    </div>
  );
}

/** Compact verdict marker for a variant tab; the issues appear in the tooltip. */
export function ReviewVerdictDot({ review }: { review?: VariantReview }) {
  if (!review || !(review.status in VERDICT_STYLE)) return null;
  const style = VERDICT_STYLE[review.status];
  const issues = reviewIssues(review);
  return (
    <span
      title={`${style.label}${issues.length ? `\n${issues.map((i) => `• ${i.message}`).join('\n')}` : ''}`}
      aria-label={`Review: ${review.status}`}
      data-testid="review-verdict-dot"
      data-verdict={review.status}
      className="ml-1 inline-flex rounded-full bg-white/90 p-px align-middle"
    >
      <style.Icon
        className={cn(
          'h-3 w-3',
          review.status === 'pass' && 'text-emerald-500',
          review.status === 'flag' && 'text-amber-500',
          review.status === 'block' && 'text-red-500',
        )}
        aria-hidden
      />
    </span>
  );
}

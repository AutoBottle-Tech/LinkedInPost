import { useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { Panel, Group as PanelGroup, Separator as PanelResizeHandle } from 'react-resizable-panels';
import { DraftEditor } from '../../editor/DraftEditor';
import { useReviewFlow } from '../../review/context/useReviewFlow';
import { useReviewFlowEditor } from '../../review/context/ReviewFlowEditorContext';
import { EditorSidebar } from '../components/EditorSidebar';
import { LivePreviewSidebar } from '../components/LivePreviewSidebar';
import { EditorVariantBar } from '../../variant/components/EditorVariantBar';
import { ContentReviewReport } from '@/features/content-review/ContentReviewReport';
import type { ContentReviewReport as ContentReviewReportData } from '@/features/content-review/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { getChannelLabel } from '@/integrations/channels';
import { ScheduledPublishBanner, rowMatchesPendingScheduledPublish } from '@/features/scheduled-publish';
import { FEATURE_CONTENT_REVIEW } from '@/generated/features';

function ResizeHandle() {
  return (
    <PanelResizeHandle className="relative flex w-4 shrink-0 items-center justify-center bg-transparent outline-none group">
      <div className="z-10 flex h-10 w-1.5 items-center justify-center rounded-full bg-violet-200/50 transition-colors group-hover:bg-violet-400 group-active:bg-violet-500" />
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-violet-200/30 transition-colors group-hover:bg-violet-300" />
    </PanelResizeHandle>
  );
}

export function EditorScreen() {
  const {
    sheetRow,
    handleSaveDraft,
    savingDraft,
    handleApprove,
    handlePublishNow,
    publishSubmitting,
    submitting,
    deliveryChannel,
    pendingScheduledPublish,
    scheduledPublishCancelBusy,
    onCancelScheduledPublish,
    postTime,
    setPostTime,
    previewReadyCount,
    routed,
    editorStartMediaPanel,
    sheetVariants,
    selectedImageUrls,
    onRunContentReview,
    onAfterContentReview,
    reviewFlag,
  } = useReviewFlow();
  const {
    editorText,
    setEditorText,
    selection,
    setSelection,
    scope,
    setScope,
    editorDirty,
    handleFormatting,
  } = useReviewFlowEditor();

  const [contentReviewOpen, setContentReviewOpen] = useState(false);
  const [contentReviewBusy, setContentReviewBusy] = useState(false);
  const [contentReviewResult, setContentReviewResult] = useState<ContentReviewReportData | null>(null);

  const editorHistoryResetKey = `${sheetRow.topic}:${routed?.screen ?? ''}:${routed?.editorVariantSlot ?? ''}:${editorStartMediaPanel}`;

  const isPublished = (sheetRow.status || '').trim().toLowerCase() === 'published';
  const hasSheetVariants = sheetVariants.length > 0;
  const isDesktop = useMediaQuery('(min-width: 1280px)');
  const footerBusy = submitting || publishSubmitting || savingDraft || contentReviewBusy;
  const showContentReview =
    FEATURE_CONTENT_REVIEW && typeof onRunContentReview === 'function';

  const runManualContentReview = async () => {
    if (!onRunContentReview) return;
    setContentReviewBusy(true);
    try {
      const report = await onRunContentReview(editorText, selectedImageUrls, deliveryChannel);
      // null = the check failed and the failure was already shown to the user.
      if (!report) return;
      setContentReviewResult(report);
      setContentReviewOpen(true);
      await onAfterContentReview?.();
    } finally {
      setContentReviewBusy(false);
    }
  };
  const channelLabel = getChannelLabel(deliveryChannel);
  const isApproved = (sheetRow.status || '').trim().toLowerCase() === 'approved';
  /** Approved in the sheet AND the editor matches what was approved. */
  const approvedAndClean = isApproved && !editorDirty;
  const scheduleSet = postTime.trim() !== '';

  // Warn before closing / reloading the tab with unsaved edits (in-app navigation is guarded by the review flow).
  useEffect(() => {
    if (!editorDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [editorDirty]);
  const showScheduledBanner =
    pendingScheduledPublish != null
    && rowMatchesPendingScheduledPublish(
      { topicId: sheetRow.topicId, postTime },
      pendingScheduledPublish,
      deliveryChannel,
    );
  const publishDisabledReason = !isApproved
    ? 'Approve this draft first. Publish and Schedule unlock after approval.'
    : editorDirty
      ? 'You have unsaved edits. Approve again to include them before publishing.'
      : showScheduledBanner
        ? 'Already scheduled for this time. Cancel above or change the schedule.'
        : '';
  const publishLabel = publishSubmitting
    ? scheduleSet ? 'Scheduling…' : 'Publishing…'
    : scheduleSet ? 'Schedule post' : `Publish to ${channelLabel}`;

  const editorSection = (
    <section
      aria-labelledby="review-draft-editor-heading"
      className="order-1 flex min-h-0 min-w-0 flex-col overflow-hidden border-b border-violet-200/30 px-4 py-3 xl:order-none xl:h-full xl:max-h-full xl:flex-1 xl:border-b-0"
    >
      <h2 id="review-draft-editor-heading" className="sr-only">
        Draft editor
      </h2>
      <DraftEditor
        value={editorText}
        selection={selection}
        preferredScope={scope}
        dirty={editorDirty}
        onChange={setEditorText}
        onSelectionChange={setSelection}
        onScopeChange={setScope}
        onFormatting={handleFormatting}
        historyResetKey={editorHistoryResetKey}
        compact
        className="min-h-0 xl:flex-none"
      />
    </section>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto xl:overflow-hidden">
        <EditorVariantBar />
        {isDesktop ? (
          <PanelGroup
            orientation="horizontal"
            className="min-h-0 w-full flex-1"
            resizeTargetMinimumSize={{ coarse: 28, fine: 14 }}
          >
            <Panel
              id="review-refine"
              defaultSize="26%"
              minSize="16%"
              maxSize="48%"
              className="flex min-h-0 flex-col"
            >
              <EditorSidebar />
            </Panel>
            <ResizeHandle />
            <Panel
              id="review-editor"
              defaultSize="48%"
              minSize="28%"
              className="flex min-h-0 flex-col"
            >
              {editorSection}
            </Panel>
            <ResizeHandle />
            <Panel
              id="review-preview"
              defaultSize="26%"
              minSize="16%"
              maxSize="48%"
              className="flex min-h-0 flex-col"
            >
              <LivePreviewSidebar />
            </Panel>
          </PanelGroup>
        ) : (
          <>
            {editorSection}
            <EditorSidebar />
            <LivePreviewSidebar />
          </>
        )}
      </div>

      <footer className="shrink-0 border-t border-violet-200/35 bg-canvas/95 px-4 py-3 backdrop-blur-sm">
        {showScheduledBanner && pendingScheduledPublish ? (
          <div className="mb-3">
            <ScheduledPublishBanner
              pending={pendingScheduledPublish}
              onCancel={() => void onCancelScheduledPublish()}
              cancelBusy={scheduledPublishCancelBusy}
            />
          </div>
        ) : null}
        <p className="sr-only" role="status" aria-live="polite">
          {savingDraft ? 'Saving draft…' : submitting ? 'Approving…' : publishSubmitting ? 'Publishing…' : contentReviewBusy ? 'Checking content…' : ''}
        </p>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {editorDirty ? (
              <Badge variant="warning" size="xs" className="normal-case font-bold shadow-sm" role="status">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-600" aria-hidden />
                Unsaved changes
              </Badge>
            ) : isApproved ? (
              <Badge variant="approved" size="xs" className="normal-case font-bold shadow-sm">
                <CheckCircle2 aria-hidden /> Approved
              </Badge>
            ) : null}
            {reviewFlag ? (
              <Badge
                variant={reviewFlag.verdict === 'pass' ? 'success' : reviewFlag.verdict === 'flag' ? 'warning' : 'danger'}
                size="xs"
                className="normal-case font-bold shadow-sm"
                title={reviewFlag.summary || undefined}
              >
                {reviewFlag.verdict === 'pass'
                  ? 'Content check passed'
                  : reviewFlag.verdict === 'flag'
                    ? 'Content check: needs a look'
                    : 'Content check: blocked'}
              </Badge>
            ) : null}
            {reviewFlag?.summary && reviewFlag.verdict !== 'pass' ? (
              <p className="basis-full text-xs text-ink/70">{reviewFlag.summary}</p>
            ) : null}
            {previewReadyCount > 0 ? (
              <Badge variant="neutral" size="xs" className="normal-case font-bold shadow-sm">
                {previewReadyCount} AI preview{previewReadyCount === 1 ? '' : 's'}
              </Badge>
            ) : null}
          </div>
          <div
            className={cn(
              'flex shrink-0 flex-col gap-2 justify-stretch sm:flex-row sm:flex-wrap sm:items-end sm:justify-end sm:gap-3',
              (!isPublished || (isPublished && hasSheetVariants)) && 'sm:items-center',
            )}
          >
            <div className="flex w-full min-w-0 flex-col gap-1 sm:w-auto sm:max-w-[240px] sm:shrink-0">
              <label
                htmlFor="review-post-time-input"
                className="text-[10px] font-bold uppercase tracking-wider text-ink/70"
              >
                Schedule (optional)
              </label>
              <Input
                id="review-post-time-input"
                type="datetime-local"
                value={postTime}
                onChange={(event) => setPostTime(event.target.value)}
                aria-label="Schedule post time"
                title="Leave empty to publish immediately"
                className={cn(
                  'min-h-[44px] w-full min-w-0 rounded-xl border border-violet-200/70 bg-white px-3 py-2 text-xs font-semibold text-ink shadow-sm outline-none transition-all duration-200 hover:border-violet-300/80 hover:shadow-md',
                  'focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-white/95 sm:w-[220px]',
                )}
              />
              <p className="flex min-h-4 items-center gap-1 text-[11px] text-muted">
                {scheduleSet ? (
                  <>
                    <span>Scheduled time set.</span>
                    <button
                      type="button"
                      onClick={() => setPostTime('')}
                      className="inline-flex cursor-pointer items-center gap-0.5 font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    >
                      <X className="h-3 w-3" aria-hidden /> Clear
                    </button>
                  </>
                ) : (
                  'Empty = publish now'
                )}
              </p>
            </div>
            {showContentReview ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void runManualContentReview()}
                disabled={footerBusy}
                title="Run AI checks on the current editor text and selected image(s). You do not need to save first."
                className="min-h-[44px] w-full border-violet-200/80 bg-white/90 shadow-sm sm:w-auto sm:min-w-[9rem]"
              >
                {contentReviewBusy ? (
                  'Checking…'
                ) : (
                  <>
                    <ShieldCheck className="mr-1.5 h-4 w-4 shrink-0" aria-hidden />
                    Check content
                  </>
                )}
              </Button>
            ) : null}
            {isPublished && !hasSheetVariants ? (
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => void handleApprove()}
                disabled={footerBusy}
                title="No generated variants on this row yet — save a draft copy first (e.g. after GitHub draft generation)."
                className="min-h-[44px] w-full cursor-pointer shadow-[0_6px_20px_rgba(124,58,237,0.32)] transition-all duration-200 hover:shadow-[0_10px_28px_rgba(109,40,217,0.36)] active:shadow-[0_4px_12px_rgba(109,40,217,0.28)] disabled:opacity-75 focus:ring-2 focus:ring-primary/50 focus:outline-none lg:w-auto lg:min-w-[9rem]"
              >
                {submitting ? 'Saving…' : 'Save as draft'}
              </Button>
            ) : isPublished && hasSheetVariants ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleApprove()}
                  disabled={footerBusy}
                  title="Writes your edits to a new drafted row. The current published post stays until you publish that copy."
                  className="min-h-[44px] w-full border-primary/25 shadow-sm sm:w-auto sm:min-w-[8.5rem]"
                >
                  {submitting ? 'Saving…' : 'Save edits'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  onClick={() => void handlePublishNow()}
                  disabled={footerBusy || showScheduledBanner}
                  title={
                    showScheduledBanner
                      ? 'Already scheduled for this time — cancel above or change the schedule.'
                      : `Save a draft copy with your edits, approve it, and send to ${channelLabel} (same as queue Publish).`
                  }
                  className="min-h-[44px] w-full cursor-pointer shadow-[0_6px_20px_rgba(124,58,237,0.32)] transition-all duration-200 hover:shadow-[0_10px_28px_rgba(109,40,217,0.36)] active:shadow-[0_4px_12px_rgba(109,40,217,0.28)] disabled:opacity-75 focus:ring-2 focus:ring-primary/50 focus:outline-none sm:w-auto sm:min-w-[9rem]"
                >
                  {publishSubmitting
                    ? 'Publishing…'
                    : `Publish to ${channelLabel}`}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleSaveDraft()}
                  disabled={footerBusy}
                  title="Save your edits as a draft without approving."
                  className="min-h-[44px] w-full border border-violet-200/70 bg-white/80 sm:w-auto sm:min-w-[8rem]"
                >
                  {savingDraft ? 'Saving…' : 'Save draft'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={approvedAndClean ? 'secondary' : 'primary'}
                  onClick={() => void handleApprove()}
                  disabled={footerBusy || approvedAndClean}
                  title={
                    approvedAndClean
                      ? 'This draft is approved. Publish or schedule it next.'
                      : isApproved
                        ? 'Approve your latest edits.'
                        : 'Step 1: approve this draft. Publish and Schedule unlock afterwards.'
                  }
                  className={cn(
                    'min-h-[44px] w-full cursor-pointer sm:w-auto sm:min-w-[8.5rem]',
                    !approvedAndClean && 'shadow-[0_6px_20px_rgba(124,58,237,0.32)] hover:shadow-[0_10px_28px_rgba(109,40,217,0.36)]',
                  )}
                >
                  {submitting ? 'Saving…' : approvedAndClean ? 'Approved' : isApproved ? 'Approve changes' : 'Approve'}
                </Button>
                <span
                  className="inline-flex w-full sm:w-auto"
                  title={publishDisabledReason || `Send to ${channelLabel}${scheduleSet ? ' at the scheduled time' : ' right now'}.`}
                >
                  <Button
                    type="button"
                    size="sm"
                    variant={approvedAndClean ? 'primary' : 'secondary'}
                    onClick={() => void handlePublishNow()}
                    disabled={footerBusy || publishDisabledReason !== ''}
                    aria-describedby={publishDisabledReason ? 'review-publish-hint' : undefined}
                    className={cn(
                      'min-h-[44px] w-full cursor-pointer sm:w-auto sm:min-w-[9rem]',
                      approvedAndClean && 'shadow-[0_6px_20px_rgba(124,58,237,0.32)] hover:shadow-[0_10px_28px_rgba(109,40,217,0.36)]',
                    )}
                  >
                    {publishLabel}
                  </Button>
                </span>
                {publishDisabledReason ? (
                  <span id="review-publish-hint" className="sr-only">
                    {publishDisabledReason}
                  </span>
                ) : null}
              </>
            )}
          </div>
        </div>
      </footer>
      {contentReviewOpen && contentReviewResult ? (
        <ContentReviewReport
          report={contentReviewResult}
          onClose={() => {
            setContentReviewOpen(false);
            setContentReviewResult(null);
          }}
        />
      ) : null}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Check, ChevronUp, Loader2, MoreHorizontal, ShieldCheck, X } from 'lucide-react';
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAlert } from '@/components/useAlert';
import { friendlyError } from '../../review/context/friendlyError';
import { getCounterInfo, getPublishChecklist, getPublishReadiness } from '../publishReadiness';
import { useNavigate } from 'react-router-dom';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { getChannelLabel } from '@/integrations/channels';
import { ScheduledPublishBanner, rowMatchesPendingScheduledPublish } from '@/features/scheduled-publish';
import { FEATURE_CONTENT_REVIEW } from '@/generated/features';
import { CarouselProvider } from '../../carousel/CarouselProvider';
import { useCarousel } from '../../carousel/useCarousel';
import { carouselSignature } from '../../carousel/carouselContext';
import { FormatTemplateBar } from '../components/FormatTemplateBar';
import { PublishChecklist } from '../components/PublishChecklist';
import { ChannelMultiSelect } from '../components/ChannelMultiSelect';
import { PublishResultsList } from '../components/PublishResultsList';

function ResizeHandle() {
  return (
    <PanelResizeHandle className="relative flex w-4 shrink-0 items-center justify-center bg-transparent outline-none group">
      <div className="z-10 flex h-10 w-1.5 items-center justify-center rounded-full bg-violet-200/50 transition-colors group-hover:bg-violet-400 group-active:bg-violet-500" />
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-violet-200/30 transition-colors group-hover:bg-violet-300" />
    </PanelResizeHandle>
  );
}

function formatRelativeSaved(savedAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - savedAt) / 1000));
  if (seconds < 45) return 'Saved just now';
  const minutes = Math.round(seconds / 60);
  return `Saved ${minutes} min ago`;
}

function EditorScreenInner() {
  const {
    sheetRow,
    handleSaveDraft,
    savingDraft,
    handleApprove,
    handlePublishNow,
    publishSubmitting,
    publishProgress,
    deliveryChannels,
    setDeliveryChannels,
    publishResults,
    handleRetryFailedChannels,
    dismissPublishResults,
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
    previewChannel,
    isChannelConnected,
    imageAltByUrl,
    lastSavedAt,
    setActiveWorkspacePanel,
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
  const { showError } = useAlert();
  const navigate = useNavigate();

  const [contentReviewOpen, setContentReviewOpen] = useState(false);
  const [contentReviewBusy, setContentReviewBusy] = useState(false);
  const [contentReviewResult, setContentReviewResult] = useState<ContentReviewReportData | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (lastSavedAt === null) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [lastSavedAt]);

  const editorHistoryResetKey = `${sheetRow.topic}:${routed?.screen ?? ''}:${routed?.editorVariantSlot ?? ''}:${editorStartMediaPanel}`;

  const isPublished = (sheetRow.status || '').trim().toLowerCase() === 'published';
  const hasSheetVariants = sheetVariants.length > 0;
  const isDesktop = useMediaQuery('(min-width: 1280px)');
  const isWide = useMediaQuery('(min-width: 768px)');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const footerBusy = submitting || publishSubmitting || savingDraft || contentReviewBusy;
  const showContentReview =
    FEATURE_CONTENT_REVIEW && typeof onRunContentReview === 'function';

  const runManualContentReview = async () => {
    if (!onRunContentReview) return;
    setContentReviewBusy(true);
    try {
      const report = await onRunContentReview(editorText, selectedImageUrls, deliveryChannel);
      setContentReviewResult(report);
      setContentReviewOpen(true);
      await onAfterContentReview?.();
    } catch (error) {
      const f = friendlyError(error, 'The content check did not finish.');
      void showError({
        title: 'Check could not run',
        description: 'The AI check did not finish. Your post is unchanged. Try again in a moment.',
        details: f.details,
        actions: [{ label: 'Retry', primary: true, onClick: () => void runManualContentReview() }],
      });
    } finally {
      setContentReviewBusy(false);
    }
  };
  const channelLabel = getChannelLabel(deliveryChannel);
  const multiChannel = deliveryChannels.length > 1;
  const targetsLabel = multiChannel ? `${deliveryChannels.length} channels` : channelLabel;
  const showScheduledBanner =
    pendingScheduledPublish != null
    && rowMatchesPendingScheduledPublish(
      { topicId: sheetRow.topicId, postTime },
      pendingScheduledPublish,
      deliveryChannel,
    );

  // Counter follows the previewed channel (informational); gating always uses the real delivery channel.
  const counter = getCounterInfo(previewChannel, editorText, selectedImageUrls.length);
  const carousel = useCarousel();
  const carouselPending =
    carousel.format === 'carousel' &&
    carousel.slides.length > 0 &&
    carousel.appliedSig !== carouselSignature(carousel.slides, carousel.aspect, carousel.themeId);
  // Unapplied carousel slides are attached automatically on publish, so they count as images for readiness.
  const effectiveImageCount = carouselPending ? carousel.slides.length : selectedImageUrls.length;
  const readiness = getPublishReadiness({
    channel: deliveryChannel,
    text: editorText,
    imageCount: effectiveImageCount,
    isChannelConnected,
  });
  const checklist = getPublishChecklist({
    channel: deliveryChannel,
    text: editorText,
    imageUrls: selectedImageUrls,
    altByUrl: imageAltByUrl,
    carouselPending,
    isChannelConnected,
  });
  const blockers = readiness.filter((item) => !item.ok);
  const publishBlocked = blockers.length > 0;
  const blockedReason = blockers.map((item) => item.reason).join(' ');
  const lengthBlocker = blockers.find((item) => item.id === 'length');

  const scheduleDate = postTime ? new Date(postTime) : null;
  const scheduledForFuture = scheduleDate !== null && !Number.isNaN(scheduleDate.getTime()) && scheduleDate.getTime() > Date.now();
  const scheduleLabel = scheduleDate && scheduledForFuture
    ? scheduleDate.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '';
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time';
  const publishLabel = publishSubmitting
    ? scheduledForFuture ? 'Scheduling…' : 'Publishing…'
    : scheduledForFuture ? `Schedule for ${scheduleLabel}` : `Publish to ${targetsLabel}`;
  const publishTitle = showScheduledBanner
    ? 'Already scheduled for this time. Cancel above or change the schedule.'
    : publishBlocked
      ? blockedReason
      : scheduledForFuture
        ? `Queue this post for ${targetsLabel} on ${scheduleLabel} (${timeZone}).`
        : `Send to ${targetsLabel} right away.`;

  const counterTone =
    counter.state === 'over' || counter.hashtagState === 'over'
      ? 'text-red-600'
      : counter.state === 'warn' || counter.hashtagState === 'warn'
        ? 'text-amber-600'
        : 'text-muted';

  const editorSection = (
    <section
      aria-labelledby="review-draft-editor-heading"
      className="order-1 flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden xl:shrink border-b border-violet-200/30 px-4 py-3 xl:order-none xl:h-full xl:max-h-full xl:flex-1 xl:border-b-0"
    >
      <h3 id="review-draft-editor-heading" className="sr-only">
        Draft editor
      </h3>
      <FormatTemplateBar
        channel={deliveryChannel}
        text={editorText}
        onTextChange={setEditorText}
        onCarouselChosen={() => setActiveWorkspacePanel('media')}
      />
      <div className="min-h-[220px] flex-1 overflow-y-auto xl:min-h-[320px]">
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
        className="min-h-0"
      />
      </div>
      <div
        className={cn('mt-2 flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-semibold tabular-nums', counterTone)}
        aria-live="polite"
      >
        <span data-testid="char-counter">
          {counter.length} / {counter.max}
          {counter.usesCaptionLimit ? ' (caption with media)' : ''}
          {counter.hashtags !== null && counter.maxHashtags !== null
            ? ` · ${counter.hashtags} / ${counter.maxHashtags} hashtags`
            : ''}
        </span>
        {lengthBlocker ? (
          <span role="alert" className="text-red-600">
            {lengthBlocker.reason} Shorten it to publish.
          </span>
        ) : null}
      </div>
      {!(isPublished && !hasSheetVariants) ? <PublishChecklist items={checklist} channelLabel={channelLabel} /> : null}
    </section>
  );

  const secondaryActions: {
    key: string;
    label: string;
    title: string;
    onClick: () => void;
    disabled?: boolean;
    icon?: typeof ShieldCheck;
  }[] = [];
  if (showContentReview) {
    secondaryActions.push({
      key: 'check',
      label: contentReviewBusy ? 'Checking…' : 'Check content',
      title: 'Run AI checks on the current text and selected image(s). No need to save first.',
      onClick: () => void runManualContentReview(),
      icon: ShieldCheck,
    });
  }
  if (isPublished && hasSheetVariants) {
    secondaryActions.push({
      key: 'save-edits',
      label: submitting ? 'Saving…' : 'Save edits',
      title: 'Writes your edits to a new drafted row. The published post stays until you publish that copy.',
      onClick: () => void handleApprove(),
    });
  } else if (!isPublished) {
    secondaryActions.push(
      {
        key: 'save-draft',
        label: savingDraft ? 'Saving…' : 'Save draft',
        title: 'Save your edits as a draft without approving.',
        onClick: () => void handleSaveDraft(),
      },
      {
        key: 'approve',
        label: submitting ? 'Saving…' : 'Approve',
        title: publishBlocked ? blockedReason : 'Mark as approved. Publish later from the queue.',
        onClick: () => void handleApprove(),
        disabled: publishBlocked,
      },
    );
  }

  const showPublishButton = !(isPublished && !hasSheetVariants);
  const primaryButtonClass =
    'min-h-[44px] cursor-pointer shadow-[0_6px_20px_rgba(124,58,237,0.32)] transition-all duration-200 hover:shadow-[0_10px_28px_rgba(109,40,217,0.36)] active:shadow-[0_4px_12px_rgba(109,40,217,0.28)] disabled:opacity-60 focus:ring-2 focus:ring-primary/50 focus:outline-none';

  const scheduleField = (
    <div className="flex w-full min-w-0 flex-col gap-0.5 sm:w-auto">
      <label
        htmlFor="review-post-time-input"
        className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-ink/70"
      >
        Schedule (optional)
        <span className="font-medium normal-case tracking-normal text-muted">· {timeZone}</span>
      </label>
      <div className="flex items-center gap-1">
        <Input
          id="review-post-time-input"
          type="datetime-local"
          value={postTime}
          onChange={(event) => setPostTime(event.target.value)}
          aria-label="Schedule post time"
          className={cn(
            'min-h-[44px] w-full min-w-0 rounded-xl border border-violet-200/70 bg-white px-3 py-2 text-xs font-semibold text-ink shadow-sm outline-none transition-all duration-200 hover:border-violet-300/80',
            'focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/40 sm:w-[210px]',
          )}
        />
        {postTime ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            onClick={() => setPostTime('')}
            aria-label="Clear schedule (publish now)"
            title="Clear schedule (publish now)"
            className="shrink-0"
          >
            <X className="size-4" aria-hidden />
          </Button>
        ) : null}
      </div>
    </div>
  );

  const statusChips = (
    <>
            {editorDirty ? (
              <Badge variant="warning" size="xs" className="normal-case font-bold shadow-sm">
                Unsaved changes
              </Badge>
            ) : lastSavedAt !== null ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                <Check className="size-3.5" aria-hidden />
                {formatRelativeSaved(lastSavedAt, now)}
              </span>
            ) : null}
            {previewReadyCount > 0 ? (
              <Badge variant="neutral" size="xs" className="normal-case font-bold shadow-sm">
                {previewReadyCount} AI preview{previewReadyCount === 1 ? '' : 's'}
              </Badge>
            ) : null}
            {showPublishButton
              ? blockers.map((item) => (
                  <span
                    key={item.id}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700"
                    title={item.reason}
                  >
                    <X className="size-3.5" aria-hidden />
                    {item.reason}
                    {item.id === 'connected' ? (
                      <Button
                        type="button"
                        variant="link"
                        size="inline"
                        onClick={() => navigate('/connections')}
                        className="ml-1 text-xs"
                      >
                        Go to Connections
                      </Button>
                    ) : null}
                  </span>
                ))
              : null}
    </>
  );
  const secondaryControls = (
    <>
            {isDesktop ? (
              secondaryActions.map((action) => (
                <Button
                  key={action.key}
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={action.onClick}
                  disabled={footerBusy || action.disabled}
                  title={action.title}
                  className="min-h-[44px] min-w-[8rem] border-primary/25 shadow-sm"
                >
                  {action.icon ? <action.icon className="mr-1.5 h-4 w-4 shrink-0" aria-hidden /> : null}
                  {action.label}
                </Button>
              ))
            ) : secondaryActions.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label="More actions"
                      disabled={footerBusy}
                      className="min-h-[44px] min-w-[44px] border-primary/25 shadow-sm"
                    />
                  }
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" sideOffset={6} className="min-w-[200px]">
                  {secondaryActions.map((action) => (
                    <DropdownMenuItem
                      key={action.key}
                      title={action.title}
                      disabled={action.disabled}
                      onClick={action.onClick}
                    >
                      {action.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
    </>
  );
  const publishControl = (
    <>
            {showPublishButton ? (
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => void handlePublishNow()}
                disabled={footerBusy || showScheduledBanner || publishBlocked}
                title={publishTitle}
                className={cn(primaryButtonClass, 'min-w-0 flex-1 sm:flex-none sm:min-w-[9rem]')}
              >
                {publishSubmitting ? <Loader2 className="mr-1.5 size-4 shrink-0 animate-spin" aria-hidden /> : null}
                <span className="truncate">{publishProgress ?? publishLabel}</span>
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => void handleApprove()}
                disabled={footerBusy}
                title="No generated variants on this row yet. Save a draft copy first."
                className={cn(primaryButtonClass, 'min-w-0 flex-1 sm:flex-none sm:min-w-[9rem]')}
              >
                {submitting ? 'Saving…' : 'Save as draft'}
              </Button>
            )}
    </>
  );
  const channelsBlock = showPublishButton ? (
    <ChannelMultiSelect
      primary={deliveryChannel}
      selected={deliveryChannels}
      onChange={setDeliveryChannels}
      isChannelConnected={isChannelConnected}
      disabled={footerBusy}
    />
  ) : null;
  const resultsBlock = (
    <PublishResultsList results={publishResults} busy={publishSubmitting} onRetryFailed={() => void handleRetryFailedChannels()} onDismiss={dismissPublishResults} />
  );
  const blockerCount = showPublishButton ? blockers.length : 0;
  const detailsSummary = blockerCount > 0 ? `${blockerCount} to fix` : editorDirty ? 'Unsaved' : publishResults.length > 0 ? 'Results' : 'Options';
  const detailsVisible = detailsOpen || publishResults.length > 0;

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

      <footer
        data-testid="publish-footer"
        className="sticky bottom-0 z-10 shrink-0 border-t border-violet-200/35 bg-canvas/95 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md md:pt-3 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        {showScheduledBanner && pendingScheduledPublish ? (
          <div className="mb-2">
            <ScheduledPublishBanner
              pending={pendingScheduledPublish}
              onCancel={() => void onCancelScheduledPublish()}
              cancelBusy={scheduledPublishCancelBusy}
            />
          </div>
        ) : null}
        {isWide ? (
          <div className="space-y-2">
            {publishResults.length > 0 ? resultsBlock : null}
            {channelsBlock}
            <div className="flex flex-col gap-2 xl:flex-row xl:items-end xl:justify-between xl:gap-6">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5" aria-label="Publish readiness">
                {statusChips}
              </div>
              <div className="flex w-full shrink-0 flex-wrap items-end justify-end gap-2 sm:w-auto sm:gap-3">
                {scheduleField}
                {secondaryControls}
                {publishControl}
              </div>
            </div>
          </div>
        ) : (
          <div>
            <div
              id="publish-details"
              hidden={!detailsVisible}
              className="mb-2 max-h-[45vh] space-y-3 overflow-y-auto overscroll-contain pb-1"
              data-testid="publish-details"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" aria-label="Publish readiness">{statusChips}</div>
              {scheduleField}
              {channelsBlock}
              {resultsBlock}
            </div>
            <div className="flex h-[52px] items-center gap-2" data-testid="publish-compact-bar">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-expanded={detailsVisible}
                aria-controls="publish-details"
                onClick={() => setDetailsOpen((v) => !v)}
                className={cn('min-h-[44px] shrink-0 gap-1 border-primary/25 px-3 shadow-sm', blockerCount > 0 && 'text-amber-800')}
              >
                <ChevronUp className={cn('size-4 transition-transform', detailsVisible && 'rotate-180')} aria-hidden />
                {detailsSummary}
              </Button>
              {secondaryControls}
              {publishControl}
            </div>
          </div>
        )}
        <p className="sr-only" role="status" aria-live="polite">{publishProgress ?? ''}</p>
      </footer>
      {contentReviewOpen && contentReviewResult ? (
        <ContentReviewReport
          report={contentReviewResult}
          retryBusy={contentReviewBusy}
          onRetry={() => {
            setContentReviewOpen(false);
            setContentReviewResult(null);
            void runManualContentReview();
          }}
          onClose={() => {
            setContentReviewOpen(false);
            setContentReviewResult(null);
          }}
        />
      ) : null}
    </div>
  );
}

export function EditorScreen() {
  const { sheetRow } = useReviewFlow();
  const topicKey = sheetRow.topicId || sheetRow.topic;
  return (
    <CarouselProvider key={topicKey} topicKey={topicKey}>
      <EditorScreenInner />
    </CarouselProvider>
  );
}

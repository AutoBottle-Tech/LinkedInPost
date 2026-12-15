import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { type PrePublishHook, type ReviewFlowProviderProps } from './types';
import { BackendApi } from '../../../services/backendApi';
import { readStoredIdToken } from '../../../services/authToken';
import { PublishAttemptKeys } from '../../../services/publishIdempotency';
import { failedChannels, publishToChannels, PublishSkippedError, type ChannelPublishResult } from '../../../services/publishChannels';
import { armPublishKey, disarmPublishKey, holdEditorOpen, takePublishOutcome } from '../../../services/publishKeyBridge';
import { getPublishReadiness } from '../../review-editor/publishReadiness';
import type { LlmRef } from '../../../services/configService';
import { type GenerationRequest, isAuthErrorMessage } from '../../../services/backendApi';
import { useAlert } from '../../../components/useAlert';
import { applyFormattingAction } from '@/features/draft-selection-target';
import { rowMatchesPendingScheduledPublish } from '@/features/scheduled-publish';
import { mergeUniqueImageOptions, type SheetVariantForReview } from './utils';
import { type ImageAssetOption } from '../../../components/ImageAssetManager';
import { shouldPromoteImageUrlBeforeDelivery } from '../../../services/deliveryImageUrl';
import {
  DRAFT_IMAGE_SEARCH_CHOICE_COUNT,
  MAX_IMAGES_PER_POST,
  alignAltTexts,
  parseRowImageUrls,
  serializeRowImageUrls,
} from '../../../services/selectedImageUrls';
import { topicNeedsFullTooltip, truncateTopicForUi } from '../../../lib/topicDisplay';
import { getChannelLabel, type ChannelId } from '../../../integrations/channels';
import { friendlyError } from './friendlyError';
import { FEATURE_MULTI_PROVIDER_LLM } from '../../../generated/features';

export function useReviewFlowActions(
  props: ReviewFlowProviderProps,
  state: ReturnType<typeof import('./useReviewFlowState').useReviewFlowState>
) {
  const {
    onApprove,
    onPublishNow,
    onSaveEmailFields,
    onGenerateQuickChange,
    onGenerateVariants,
    onSaveVariants,
    onFetchMoreImages,
    onPromoteRemoteImage,
    onUploadImage,
    onCancel,
    routed,
    googleModel,
    generationLlm,
    onSaveTopicGenerationRules,
    onSaveGenerationTemplateId,
    pendingScheduledPublish,
    deliveryChannel,
    isChannelConnected,
  } = props;

  const {
    sheetRow, setSheetRow,
    editorText, setEditorText,
    submitting,
    setEditorBaselineText,
    selection, setSelection,
    setScope,
    instruction, setInstruction,
    setGenerationLoading,
    quickChangePreview, setQuickChangePreview,
    variantsPreview, setVariantsPreview,
    setPreviewVariantSaveByIndex,
    setPreviewVariantSaveErrors,
    postTime,
    emailTo,
    emailCc,
    emailBcc,
    emailSubject,
    selectedImageUrls,
    setSelectedImageUrls,
    suppressAutoImageSelection,
    setSuppressAutoImageSelection,
    alternateImageOptions, setAlternateImageOptions,
    setUploadedImageOptions,
    pendingVariantIndex, setPendingVariantIndex,
    setOpenMediaAfterVariantConfirm,
    pendingClose, setPendingClose,
    pendingNavigateToVariants, setPendingNavigateToVariants,
    compareState, setCompareState,
    setSubmitting,
    setActiveWorkspacePanel,
    setReviewPhase,
    editorVariantIndex,
    setEditorVariantIndex,
    setPickCarouselIndex,
    sheetVariants,
    showPickPhase,
    showEditorLayout,
    effectiveScope,
    aiRefineBlocked,
    aiRefineBlockedReason,
    currentTargetText,
    hasUnsavedReviewState,
    pickCarouselIndex,
    setChrome,
    researchContextArticles,
    imageAltByUrl,
  } = state;

  const { showAlert, showConfirm, showError, showToast } = useAlert();
  const navigate = useNavigate();
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [publishSubmitting, setPublishSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  const leaveToTopics = useCallback(() => {
    if (hasUnsavedReviewState) {
      setPendingClose(true);
      return;
    }
    if (showPickPhase && routed) {
      routed.onNavigateToTopics();
      return;
    }
    onCancel();
  }, [hasUnsavedReviewState, showPickPhase, routed, onCancel, setPendingClose]);

  const requestNavigateToVariants = useCallback(() => {
    if (hasUnsavedReviewState) {
      setPendingNavigateToVariants(true);
      return;
    }
    if (routed) {
      routed.onNavigateToVariants();
    } else {
      setReviewPhase('pick-variant');
    }
  }, [hasUnsavedReviewState, routed, setPendingNavigateToVariants, setReviewPhase]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return;
      }
      // Escape inside any open dialog / popup only closes that dialog (checked in the capture
      // phase, before the dialog itself unmounts).
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [data-slot="dialog-content"], [role="menu"]')) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      ) {
        return;
      }
      if (
        pendingClose ||
        pendingNavigateToVariants ||
        pendingVariantIndex !== null ||
        compareState !== null ||
        submitting ||
        publishSubmitting
      ) {
        return;
      }
      event.preventDefault();
      leaveToTopics();
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [
    compareState,
    pendingClose,
    pendingNavigateToVariants,
    pendingVariantIndex,
    submitting,
    publishSubmitting,
    leaveToTopics,
  ]);

  // Warn before closing / reloading the tab while there are unsaved edits.
  useEffect(() => {
    if (!hasUnsavedReviewState) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedReviewState]);

  const buildGenerationRequest = (): GenerationRequest => {
    const { selectedImageId, selectedImageUrlsJson } = serializeRowImageUrls(selectedImageUrls);
    const base: GenerationRequest = {
      row: { ...sheetRow, selectedImageId, selectedImageUrlsJson },
      editorText,
      scope: effectiveScope,
      selection: effectiveScope === 'selection' ? selection : null,
      instruction,
      ...(researchContextArticles.length > 0 ? { researchArticles: researchContextArticles } : {}),
    };
    if (FEATURE_MULTI_PROVIDER_LLM && generationLlm) {
      base.llm = { provider: generationLlm.provider, model: generationLlm.model };
      if (generationLlm.provider === 'gemini') {
        base.googleModel = generationLlm.model;
      }
    } else {
      base.googleModel = googleModel;
    }
    return base;
  };

  const applySheetVariantBase = useCallback((variant: SheetVariantForReview, variantIndex?: number) => {
    setEditorText(variant.text);
    setEditorBaselineText(variant.text);
    setSelection(null);
    setScope('whole-post');
    setInstruction('');
    setQuickChangePreview(null);
    setVariantsPreview(null);
    setPreviewVariantSaveByIndex({});
    setPreviewVariantSaveErrors({});
    if (variant.imageUrls?.length) {
      setSuppressAutoImageSelection(false);
      setSelectedImageUrls(variant.imageUrls);
    } else if (variant.imageUrl) {
      setSuppressAutoImageSelection(false);
      setSelectedImageUrls([variant.imageUrl]);
    }
    setEditorVariantIndex(variantIndex ?? null);
    setReviewPhase('edit');
  }, [
    setEditorText,
    setEditorBaselineText,
    setSelection,
    setScope,
    setInstruction,
    setQuickChangePreview,
    setVariantsPreview,
    setPreviewVariantSaveByIndex,
    setPreviewVariantSaveErrors,
    setSelectedImageUrls,
    setSuppressAutoImageSelection,
    setEditorVariantIndex,
    setReviewPhase
  ]);

  const reportGenerationFailure = (error: unknown, title: string, retry: () => void) => {
    console.error(error);
    const f = friendlyError(error, title);
    void showError({
      title,
      description: f.description,
      details: f.details,
      actions: [
        { label: 'Retry', primary: true, onClick: retry },
        ...(f.needsConnections
          ? [{ label: 'Go to Connections', onClick: () => navigate('/connections') }]
          : []),
      ],
    });
  };

  const handleGenerateQuickChange = async () => {
    if (aiRefineBlocked) {
      void showAlert({ title: 'Notice', description: aiRefineBlockedReason });
      return;
    }

    if (!(editorText || '').trim()) {
      void showAlert({ title: 'Notice', description: 'Add or keep some draft text before generating a quick change.' });
      return;
    }

    if (!(instruction || '').trim()) {
      void showAlert({ title: 'Notice', description: 'Describe the change you want before using Quick Change.' });
      return;
    }

    setGenerationLoading('quick-change');
    try {
      const preview = await onGenerateQuickChange(buildGenerationRequest());
      setQuickChangePreview(preview);
    } catch (error) {
      reportGenerationFailure(error, "Couldn't generate a quick change", () => void handleGenerateQuickChange());
    } finally {
      setGenerationLoading(null);
    }
  };

  const handleGenerateVariants = async () => {
    if (aiRefineBlocked) {
      void showAlert({ title: 'Notice', description: aiRefineBlockedReason });
      return;
    }

    if (!(editorText || '').trim()) {
      void showAlert({ title: 'Notice', description: 'Add or keep some draft text before generating variants.' });
      return;
    }

    setGenerationLoading('variants');
    try {
      const preview = await onGenerateVariants(buildGenerationRequest());
      setVariantsPreview(preview);
      setPreviewVariantSaveByIndex({});
      setPreviewVariantSaveErrors({});
    } catch (error) {
      reportGenerationFailure(error, "Couldn't generate variants", () => void handleGenerateVariants());
    } finally {
      setGenerationLoading(null);
    }
  };

  const openCompare = (title: string, proposedText: string, resultingText: string) => {
    setCompareState({
      scope: effectiveScope,
      title,
      currentText: currentTargetText,
      proposedText,
      resultingText,
      onConfirm: () => {
        setEditorText(resultingText);
        setSelection(null);
        setScope('whole-post');
        setCompareState(null);
      },
    });
  };

  const handleApplyQuickChange = () => {
    if (!quickChangePreview) {
      return;
    }
    openCompare('Apply Quick Change preview', quickChangePreview.replacementText, quickChangePreview.fullText);
  };

  const handleApplyVariant = (index: number) => {
    const variant = variantsPreview?.variants[index];
    if (!variant) {
      return;
    }
    openCompare(`Apply preview ${index + 1}`, variant.replacementText, variant.fullText);
  };

  const handleSavePreviewVariantAtIndex = async (index: number) => {
    const variant = variantsPreview?.variants[index];
    if (!variant) {
      return;
    }

    setPreviewVariantSaveByIndex((current) => ({ ...current, [index]: 'saving' }));
    setPreviewVariantSaveErrors((current) => {
      const next = { ...current };
      delete next[index];
      return next;
    });
    try {
      const merged = [
        index === 0 ? variant.fullText : sheetRow.variant1,
        index === 1 ? variant.fullText : sheetRow.variant2,
        index === 2 ? variant.fullText : sheetRow.variant3,
        index === 3 ? variant.fullText : sheetRow.variant4,
      ];
      const updatedRow = await onSaveVariants(sheetRow, merged);
      setSheetRow(updatedRow);
      setPreviewVariantSaveByIndex((current) => ({ ...current, [index]: 'saved' }));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save to Sheets.';
      setPreviewVariantSaveByIndex((current) => ({ ...current, [index]: 'error' }));
      setPreviewVariantSaveErrors((current) => ({ ...current, [index]: message }));
    }
  };

  const handleFetchMoreImageOptions = async (searchQuery?: string) => {
    const nextImageUrls = await onFetchMoreImages(searchQuery);
    const nextOptions = nextImageUrls.map((imageUrl, index) => ({
      id: `alternate-${Date.now()}-${index}`,
      imageUrl,
      label: `Result ${index + 1}`,
      kind: 'alternate' as const,
      originalIndex: index,
    }));

    const dedupedAlternates = mergeUniqueImageOptions([
      ...nextOptions,
      ...alternateImageOptions.filter((option) => option.kind === 'alternate'),
    ]).slice(0, Math.max(nextOptions.length, DRAFT_IMAGE_SEARCH_CHOICE_COUNT));
    setAlternateImageOptions(dedupedAlternates);
    if (dedupedAlternates[0]?.imageUrl && !suppressAutoImageSelection && selectedImageUrls.length === 0) {
      setSelectedImageUrls([dedupedAlternates[0].imageUrl]);
    }
  };

  const handleClearSelectedImage = useCallback(() => {
    setSuppressAutoImageSelection(true);
    setSelectedImageUrls([]);
  }, [setSelectedImageUrls, setSuppressAutoImageSelection]);

  const handleSelectImageOption = (option: ImageAssetOption) => {
    const url = option.imageUrl;
    const idx = selectedImageUrls.indexOf(url);
    if (idx >= 0 && selectedImageUrls.length === 1) {
      setSuppressAutoImageSelection(true);
      setSelectedImageUrls([]);
      return;
    }
    setSuppressAutoImageSelection(false);
    setSelectedImageUrls((prev) => {
      const i = prev.indexOf(url);
      if (i >= 0) {
        return prev.filter((_, j) => j !== i);
      }
      if (prev.length >= MAX_IMAGES_PER_POST) {
        return prev;
      }
      return [...prev, url];
    });
  };

  /**
   * Copies remote images into workspace storage. Never throws and never opens a dialog:
   * callers decide how to surface `error`. With `skipFailed`, images that cannot be stored are
   * dropped so text can still be saved / published.
   */
  const storeSelectedImages = async (
    skipFailed = false,
    urlsOverride?: string[],
  ): Promise<{ urls: string[]; error: unknown | null }> => {
    const promotedBySource = new Map<string, string>();
    const next: string[] = [];
    const sourceToGcs = new Map<string, string>();
    let firstError: unknown | null = null;

    for (const url of urlsOverride ?? selectedImageUrls) {
      const trimmed = url.trim();
      if (!trimmed) {
        continue;
      }

      const already = promotedBySource.get(trimmed);
      if (already !== undefined) {
        next.push(already);
        continue;
      }

      if (!shouldPromoteImageUrlBeforeDelivery(trimmed)) {
        promotedBySource.set(trimmed, trimmed);
        next.push(trimmed);
        continue;
      }

      try {
        const gcsUrl = await onPromoteRemoteImage(trimmed);
        promotedBySource.set(trimmed, gcsUrl);
        sourceToGcs.set(trimmed, gcsUrl);
        next.push(gcsUrl);
      } catch (error) {
        console.error(error);
        firstError = firstError ?? error;
        if (!skipFailed) {
          return { urls: next, error };
        }
      }
    }

    if (sourceToGcs.size > 0) {
      setAlternateImageOptions((prev) =>
        prev.map((o) => {
          const gcsUrl = sourceToGcs.get(o.imageUrl);
          return gcsUrl ? { ...o, imageUrl: gcsUrl } : o;
        }),
      );
      setUploadedImageOptions((prev) =>
        prev.map((o) => {
          const gcsUrl = sourceToGcs.get(o.imageUrl);
          return gcsUrl ? { ...o, imageUrl: gcsUrl } : o;
        }),
      );
    }

    setSelectedImageUrls(next);
    return { urls: next, error: skipFailed ? null : firstError };
  };

  const handleUploadImageOption = async (file: File) => {
    const imageUrl = await onUploadImage(file);
    const uploadedOption: ImageAssetOption = {
      id: `upload-${Date.now()}`,
      imageUrl,
      label: file.name ? file.name.replace(/\.[^.]+$/, '') : 'Uploaded image',
      kind: 'upload',
    };

    setUploadedImageOptions((current) =>
      mergeUniqueImageOptions([uploadedOption, ...current]).slice(0, DRAFT_IMAGE_SEARCH_CHOICE_COUNT),
    );
    setSuppressAutoImageSelection(false);
    setSelectedImageUrls((prev) =>
      prev.length >= MAX_IMAGES_PER_POST ? prev : prev.includes(imageUrl) ? prev : [...prev, imageUrl],
    );
    return imageUrl;
  };

  const formatPostTimeForSheet = () => {
    if (!postTime) {
      return '';
    }
    const date = new Date(postTime);
    const yyyy = date.getUTCFullYear();
    const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(date.getUTCDate()).padStart(2, '0');
    const hh = String(date.getUTCHours()).padStart(2, '0');
    const min = String(date.getUTCMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  };

  const imageFailureDialog = (
    title: string,
    error: unknown,
    actions: { label: string; primary?: boolean; onClick: () => void }[],
  ) => {
    const f = friendlyError(error);
    void showError({
      title,
      description:
        f.kind === 'generic' || f.kind === 'image-fetch'
          ? 'The selected image could not be copied to storage. Your text is safe.'
          : f.description,
      details: f.details,
      actions,
    });
  };

  // Carousel auto-attach hook (registered by CarouselProvider) + multi-channel publish state.
  const prePublishRef = useRef<PrePublishHook | null>(null);
  const [extraChannels, setExtraChannels] = useState<ChannelId[]>([]);
  const deliveryChannels = useMemo<ChannelId[]>(
    () => [deliveryChannel, ...extraChannels.filter((c) => c !== deliveryChannel)],
    [deliveryChannel, extraChannels],
  );
  const setDeliveryChannels = useCallback((channels: ChannelId[]) => {
    setExtraChannels(channels.filter((c, i) => channels.indexOf(c) === i));
  }, []);
  const [publishResults, setPublishResults] = useState<ChannelPublishResult[]>([]);
  const [publishProgress, setPublishProgress] = useState<string | null>(null);
  const attemptKeys = useRef(new PublishAttemptKeys());
  const publishApi = useRef(new BackendApi());

  /** Attaches unapplied carousel slides (with rollback on failure) and copies remote images to storage. */
  const prepareMedia = async (textOnly: boolean) => {
    let urlsOverride: string[] | undefined;
    let altOverride: Record<string, string> = {};
    const hook = prePublishRef.current;
    if (hook && !textOnly) {
      const attached = await hook(setPublishProgress);
      if (attached) {
        urlsOverride = attached.imageUrls;
        altOverride = attached.altByUrl;
      }
    }
    setPublishProgress(null);
    const stored = await storeSelectedImages(textOnly, urlsOverride);
    return { stored, altByUrl: { ...imageAltByUrl, ...altOverride } };
  };

  const attachFailureDialog = (error: unknown, retry: () => void) => {
    const f = friendlyError(error, 'Could not attach the carousel slides.');
    void showError({
      title: "Couldn't attach the slides",
      description: 'Your previous images were kept and nothing was published. Try again.',
      details: f.details,
      actions: [{ label: 'Retry', primary: true, onClick: retry }],
    });
  };

  // Synchronous re-entry guard: state-based `disabled` lags a render behind rapid double-clicks.
  const publishGuard = useRef(false);

  const handleApprove = async (textOnly = false) => {
    if (!(editorText || '').trim()) {
      void showAlert({ title: 'Notice', description: 'Post text cannot be empty.' });
      return;
    }
    if (publishGuard.current) return;
    publishGuard.current = true;

    setSubmitting(true);
    try {
      const formattedTime = formatPostTimeForSheet();
      let prepared: Awaited<ReturnType<typeof prepareMedia>>;
      try {
        prepared = await prepareMedia(textOnly);
      } catch (error) {
        setPublishProgress(null);
        attachFailureDialog(error, () => void handleApprove(textOnly));
        return;
      }
      const stored = prepared.stored;
      if (stored.error) {
        imageFailureDialog("Couldn't prepare the image", stored.error, [
          { label: 'Retry', onClick: () => void handleApprove(false) },
          { label: 'Approve text without image', primary: true, onClick: () => void handleApprove(true) },
        ]);
        return;
      }
      const { selectedImageId, selectedImageUrlsJson } = serializeRowImageUrls(stored.urls);
      await onApprove(
        editorText.trim(),
        selectedImageId,
        formattedTime,
        emailTo,
        emailCc,
        emailBcc,
        emailSubject,
        selectedImageUrlsJson,
      );
    } catch (error) {
      console.error('Approval failed:', error);
      const f = friendlyError(error, 'An error occurred while approving the draft.');
      void showError({
        title: "Couldn't approve",
        description: f.description,
        details: f.details,
        actions: [
          { label: 'Retry', primary: true, onClick: () => void handleApprove(false) },
          ...(f.needsConnections
            ? [{ label: 'Go to Connections', onClick: () => navigate('/connections') }]
            : []),
        ],
      });
    } finally {
      setSubmitting(false);
      setPublishProgress(null);
      publishGuard.current = false;
    }
  };

  const handlePublishNow = async (options?: { textOnly?: boolean; skipConfirm?: boolean; onlyChannels?: ChannelId[] }) => {
    const textOnly = options?.textOnly ?? false;
    const onlyChannels = options?.onlyChannels;
    if (!(editorText || '').trim()) {
      void showAlert({ title: 'Notice', description: 'Post text cannot be empty.' });
      return;
    }

    if (
      !onlyChannels &&
      rowMatchesPendingScheduledPublish(
        { topicId: sheetRow.topicId, postTime },
        pendingScheduledPublish ?? null,
        deliveryChannel,
      )
    ) {
      void showAlert({
        title: 'Notice',
        description:
          'This topic is already queued for that scheduled time. Cancel in the banner or delivery panel, or change the schedule before publishing again.',
      });
      return;
    }

    if (publishGuard.current) return;
    publishGuard.current = true;
    const targets = onlyChannels ?? deliveryChannels;
    const multi = deliveryChannels.length > 1;
    const channelLabel = targets.map((c) => getChannelLabel(c)).join(', ');
    const scheduledForFuture = postTime !== '' && new Date(postTime).getTime() > Date.now();
    if (!scheduledForFuture && !options?.skipConfirm) {
      const confirmed = await showConfirm({
        title: `Publish to ${channelLabel} now?`,
        description: `This posts to ${channelLabel} immediately. To post later, set a schedule time first.`,
        confirmLabel: 'Publish now',
        cancelLabel: 'Cancel',
      });
      if (!confirmed) {
        publishGuard.current = false;
        return;
      }
    }

    setPublishSubmitting(true);
    try {
      const formattedTime = formatPostTimeForSheet();
      let prepared: Awaited<ReturnType<typeof prepareMedia>>;
      try {
        prepared = await prepareMedia(textOnly);
      } catch (error) {
        setPublishProgress(null);
        attachFailureDialog(error, () => void handlePublishNow({ ...options, skipConfirm: true }));
        return;
      }
      const stored = prepared.stored;
      if (stored.error) {
        imageFailureDialog("Couldn't publish", stored.error, [
          { label: 'Retry', onClick: () => void handlePublishNow({ ...options, skipConfirm: true }) },
          ...(deliveryChannel !== 'instagram'
            ? [{ label: 'Publish text only', primary: true, onClick: () => void handlePublishNow({ ...options, textOnly: true, skipConfirm: true }) }]
            : []),
        ]);
        return;
      }
      const { selectedImageId, selectedImageUrlsJson } = serializeRowImageUrls(stored.urls);
      const imageUrls = parseRowImageUrls({ selectedImageId, selectedImageUrlsJson });
      const altTexts = alignAltTexts(imageUrls, prepared.altByUrl);
      const text = editorText.trim();

      // One idempotency key per channel per attempt; reused on Retry until the channel succeeds or the content changes.
      attemptKeys.current.syncFingerprint(JSON.stringify([text, selectedImageUrlsJson, formattedTime]));
      if (!onlyChannels) setPublishResults([]);

      let primaryError: unknown = null;
      holdEditorOpen(sheetRow.topicId, multi);
      const mergedRow = {
        ...sheetRow,
        status: 'Approved',
        selectedText: text,
        selectedImageId,
        selectedImageUrlsJson,
        postTime: formattedTime,
        emailTo: emailTo || sheetRow.emailTo,
        emailCc: emailCc || sheetRow.emailCc,
        emailBcc: emailBcc || sheetRow.emailBcc,
        emailSubject: emailSubject || sheetRow.emailSubject,
      };

      const results = await publishToChannels({
        channels: targets,
        keys: attemptKeys.current,
        previous: onlyChannels ? publishResults : [],
        onProgress: multi ? setPublishResults : undefined,
        precheck: (channel) => {
          if (channel === deliveryChannel) return null; // host validates its own channel
          const blockers = getPublishReadiness({ channel, text, imageCount: imageUrls.length, isChannelConnected }).filter((i) => !i.ok);
          return blockers.length ? blockers.map((b) => b.reason).join(' ') : null;
        },
        publishOne: async (channel, key) => {
          setPublishProgress(`Publishing to ${getChannelLabel(channel)}…`);
          if (channel === deliveryChannel) {
            armPublishKey(sheetRow.topicId, channel, key);
            try {
              await onPublishNow(text, selectedImageId, formattedTime, emailTo, emailCc, emailBcc, emailSubject, selectedImageUrlsJson, altTexts);
            } catch (error) {
              primaryError = error;
              throw error;
            } finally {
              disarmPublishKey(sheetRow.topicId, channel);
            }
            const outcome = takePublishOutcome(sheetRow.topicId, channel);
            if (!outcome) throw new PublishSkippedError('Not sent. See the message shown.');
            if (!outcome.ok) throw outcome.error instanceof Error ? outcome.error : new Error(String(outcome.error));
            return { deduped: outcome.result.deduped, deliveryMode: outcome.result.deliveryMode, scheduledTime: outcome.result.scheduledTime };
          }
          const token = readStoredIdToken();
          if (!token) throw new Error('Sign in again to publish.');
          const result = await publishApi.current.publishContent(token, {
            row: mergedRow,
            channel,
            message: text,
            imageUrl: selectedImageId || undefined,
            imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
            ...(altTexts && altTexts.length === imageUrls.length ? { altTexts } : {}),
            idempotencyKey: key,
          });
          return { deduped: result.deduped, deliveryMode: result.deliveryMode, scheduledTime: result.scheduledTime };
        },
      });
      setPublishResults(multi ? results : []);

      const failed = failedChannels(results);
      if (!multi) {
        // Single channel keeps the original behavior: the host already reports its own failures; only errors it throws land here.
        if (primaryError) throw primaryError;
        return;
      }
      if (failed.length > 0) {
        const okCount = results.filter((r) => r.status === 'success').length;
        showToast({
          message: okCount > 0
            ? `Published to ${okCount} channel${okCount === 1 ? '' : 's'}. ${failed.length} failed. Retry sends only the failed ones.`
            : 'Could not publish. Nothing was sent. Retry when ready.',
          tone: 'error',
        });
      } else {
        showToast({ message: `Published to ${results.length} channels.`, tone: 'success' });
        navigate('/topics');
      }
    } catch (error) {
      console.error('Publish failed:', error);
      const f = friendlyError(error, 'An error occurred while publishing.');
      const hasImages = selectedImageUrls.length > 0;
      void showError({
        title: "Couldn't publish",
        description: f.description,
        details: f.details,
        actions: [
          { label: 'Retry', primary: !f.needsConnections, onClick: () => void handlePublishNow({ ...options, skipConfirm: true }) },
          ...(hasImages && deliveryChannel !== 'instagram' && f.kind === 'image-fetch'
            ? [{ label: 'Publish text only', onClick: () => void handlePublishNow({ ...options, textOnly: true, skipConfirm: true }) }]
            : []),
          ...(f.needsConnections
            ? [{ label: 'Go to Connections', primary: true, onClick: () => navigate('/connections') }]
            : []),
        ],
      });
    } finally {
      holdEditorOpen(sheetRow.topicId, false);
      setPublishSubmitting(false);
      setPublishProgress(null);
      publishGuard.current = false;
    }
  };

  const handleRetryFailedChannels = async () => {
    const failed = failedChannels(publishResults);
    if (failed.length === 0) return;
    await handlePublishNow({ onlyChannels: failed, skipConfirm: true });
  };

  const handleSaveDraft = async (textOnly = false) => {
    if (!(editorText || '').trim()) {
      void showAlert({ title: 'Notice', description: 'Post text cannot be empty.' });
      return;
    }
    setSavingDraft(true);
    try {
      const stored = await storeSelectedImages(textOnly);
      if (stored.error) {
        imageFailureDialog("Couldn't save the image", stored.error, [
          { label: 'Retry', onClick: () => void handleSaveDraft(false) },
          { label: 'Save text without image', primary: true, onClick: () => void handleSaveDraft(true) },
        ]);
        return;
      }
      const { selectedImageId, selectedImageUrlsJson } = serializeRowImageUrls(stored.urls);
      const slot = editorVariantIndex ?? 0;
      const merged = [
        slot === 0 ? editorText.trim() : (sheetRow.variant1 ?? ''),
        slot === 1 ? editorText.trim() : (sheetRow.variant2 ?? ''),
        slot === 2 ? editorText.trim() : (sheetRow.variant3 ?? ''),
        slot === 3 ? editorText.trim() : (sheetRow.variant4 ?? ''),
      ];
      const updatedRow = await onSaveVariants(sheetRow, merged, {
        selectedText: editorText.trim(),
        selectedImageId,
        selectedImageUrlsJson,
      });
      setSheetRow(updatedRow);
      setEditorBaselineText(editorText.trim());
      setLastSavedAt(Date.now());
      showToast({ message: textOnly ? 'Draft saved without image' : 'Draft saved', tone: 'success' });
    } catch (error) {
      console.error('Save draft failed:', error);
      const f = friendlyError(error, 'Could not save the draft.');
      void showError({
        title: "Couldn't save draft",
        description: f.description,
        details: f.details,
        actions: [{ label: 'Retry', primary: true, onClick: () => void handleSaveDraft(false) }],
      });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleLoadSheetVariant = useCallback(
    (index: number) => {
      const variant = sheetVariants[index];
      if (!variant) {
        return;
      }

      if (routed?.screen === 'variants') {
        routed.onNavigateToEditor(variant.originalIndex);
        return;
      }

      if (hasUnsavedReviewState) {
        setOpenMediaAfterVariantConfirm(false);
        setPendingVariantIndex(index);
        return;
      }

      applySheetVariantBase(variant, index);
    },
    [applySheetVariantBase, sheetVariants, routed, hasUnsavedReviewState, setOpenMediaAfterVariantConfirm, setPendingVariantIndex],
  );

  const handleOpenMediaFromPickTile = useCallback(
    (index: number) => {
      const variant = sheetVariants[index];
      if (!variant) {
        return;
      }

      if (routed?.screen === 'variants') {
        routed.onNavigateToEditor(variant.originalIndex, { openMedia: true });
        return;
      }

      if (hasUnsavedReviewState) {
        setOpenMediaAfterVariantConfirm(true);
        setPendingVariantIndex(index);
        return;
      }

      applySheetVariantBase(variant, index);
      setActiveWorkspacePanel('media');
    },
    [applySheetVariantBase, sheetVariants, routed, hasUnsavedReviewState, setOpenMediaAfterVariantConfirm, setPendingVariantIndex, setActiveWorkspacePanel],
  );

  useEffect(() => {
    if (!routed) {
      setChrome({ topicReviewHeader: null });
      return;
    }

    const t = sheetRow.topic.trim();
    const topicLabel = t ? truncateTopicForUi(t) : 'Topic';

    setChrome({
      topicReviewHeader: {
        onBackToTopics: leaveToTopics,
        onBackToVariants:
          showEditorLayout && sheetVariants.length > 0 && routed.screen !== 'editor'
            ? requestNavigateToVariants
            : undefined,
        crumbs: [
          { key: 'topics', label: 'Topics', onPress: leaveToTopics },
          {
            key: 'topic',
            label: topicLabel,
            labelTitle: topicNeedsFullTooltip(sheetRow.topic) ? t : undefined,
          },
          {
            key: 'phase',
            label: showPickPhase ? 'Choose variant' : 'Refine',
            current: true,
          },
        ],
        pickToolbar: showPickPhase
          ? {
              onMedia: () => handleOpenMediaFromPickTile(pickCarouselIndex),
              onOpenEditor: () => handleLoadSheetVariant(pickCarouselIndex),
            }
          : null,
      },
    });
  }, [
    routed,
    sheetRow.topic,
    showPickPhase,
    showEditorLayout,
    sheetVariants.length,
    pickCarouselIndex,
    leaveToTopics,
    requestNavigateToVariants,
    handleLoadSheetVariant,
    handleOpenMediaFromPickTile,
    setChrome,
  ]);

  const changePickCarouselBy = useCallback(
    (direction: -1 | 1) => {
      if (sheetVariants.length <= 1) {
        return;
      }
      setPickCarouselIndex((index) =>
        Math.max(0, Math.min(sheetVariants.length - 1, index + direction)),
      );
    },
    [sheetVariants.length, setPickCarouselIndex],
  );

  const handlePickCarouselKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        changePickCarouselBy(1);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        changePickCarouselBy(-1);
      }
    },
    [changePickCarouselBy],
  );

  const handleFormatting = (action: 'tighten-spacing' | 'bulletize' | 'emphasize') => {
    const nextState = applyFormattingAction(editorText, effectiveScope, selection, action);
    setEditorText(nextState.value);
    setSelection(nextState.selection);
  };

  const [savingEmailFields, setSavingEmailFields] = useState(false);
  const saveEmailFieldsInFlight = useRef(false);

  const handleSaveEmailFields = useCallback(async () => {
    if (saveEmailFieldsInFlight.current) return;
    saveEmailFieldsInFlight.current = true;
    setSavingEmailFields(true);
    try {
      await onSaveEmailFields(
        emailTo,
        emailCc,
        emailBcc,
        emailSubject,
      );
      void showAlert({ title: 'Saved', description: 'Email settings saved to this topic.' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save email settings.';
      void showAlert({ title: 'Could not save', description: message });
    } finally {
      saveEmailFieldsInFlight.current = false;
      setSavingEmailFields(false);
    }
  }, [onSaveEmailFields, emailTo, emailCc, emailBcc, emailSubject, showAlert]);

  const [savingTopicRules, setSavingTopicRules] = useState(false);
  const saveTopicRulesInFlight = useRef(false);

  const handleSaveTopicRules = useCallback(
    async (rules: string) => {
      if (saveTopicRulesInFlight.current) return;
      saveTopicRulesInFlight.current = true;
      setSavingTopicRules(true);
      try {
        const nextRow = await onSaveTopicGenerationRules(sheetRow, rules);
        setSheetRow(nextRow);
        void showAlert({ title: 'Saved', description: 'Topic rules were saved to the sheet.' });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to save topic rules.';
        console.error(error);
        if (isAuthErrorMessage(message)) {
          void showAlert({ title: 'Session expired', description: 'Sign in again to continue.' });
          return;
        }
        void showAlert({ title: 'Could not save', description: message });
      } finally {
        saveTopicRulesInFlight.current = false;
        setSavingTopicRules(false);
      }
    },
    [onSaveTopicGenerationRules, sheetRow, setSheetRow, showAlert],
  );

  const [savingGenerationTemplateId, setSavingGenerationTemplateId] = useState(false);
  const saveGenerationTemplateInFlight = useRef(false);

  const handleSaveGenerationTemplateId = useCallback(
    async (templateId: string) => {
      if (saveGenerationTemplateInFlight.current) return;
      saveGenerationTemplateInFlight.current = true;
      setSavingGenerationTemplateId(true);
      try {
        const nextRow = await onSaveGenerationTemplateId(sheetRow, templateId);
        setSheetRow(nextRow);
        void showAlert({ title: 'Saved', description: 'Post template selection was saved to the sheet.' });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to save template selection.';
        console.error(error);
        if (isAuthErrorMessage(message)) {
          void showAlert({ title: 'Session expired', description: 'Sign in again to continue.' });
          return;
        }
        void showAlert({ title: 'Could not save', description: message });
      } finally {
        saveGenerationTemplateInFlight.current = false;
        setSavingGenerationTemplateId(false);
      }
    },
    [onSaveGenerationTemplateId, sheetRow, setSheetRow, showAlert],
  );

  const [savingGenerationLlm, setSavingGenerationLlm] = useState(false);
  const saveGenerationLlmInFlight = useRef(false);

  const handleSaveGenerationLlm = useCallback(
    async (llm: LlmRef) => {
      if (saveGenerationLlmInFlight.current) return;
      if (!props.onSaveGenerationLlm) return;
      saveGenerationLlmInFlight.current = true;
      setSavingGenerationLlm(true);
      try {
        await props.onSaveGenerationLlm(llm);
        void showAlert({ title: 'Saved', description: 'LLM provider and model selection saved.' });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to save LLM selection.';
        console.error(error);
        void showAlert({ title: 'Could not save', description: message });
      } finally {
        saveGenerationLlmInFlight.current = false;
        setSavingGenerationLlm(false);
      }
    },
    [props, showAlert],
  );

  return {
    leaveToTopics,
    requestNavigateToVariants,
    applySheetVariantBase,
    handleGenerateQuickChange,
    handleGenerateVariants,
    openCompare,
    handleApplyQuickChange,
    handleApplyVariant,
    handleSavePreviewVariantAtIndex,
    handleFetchMoreImageOptions,
    handleSelectImageOption,
    handleClearSelectedImage,
    handleUploadImageOption,
    handleSaveDraft: () => handleSaveDraft(),
    savingDraft,
    handleApprove: () => handleApprove(),
    handlePublishNow: () => handlePublishNow(),
    publishSubmitting,
    publishProgress,
    deliveryChannels,
    setDeliveryChannels,
    publishResults,
    handleRetryFailedChannels,
    dismissPublishResults: () => setPublishResults([]),
    prePublishRef,
    lastSavedAt,
    handleLoadSheetVariant,
    handleOpenMediaFromPickTile,
    changePickCarouselBy,
    handlePickCarouselKeyDown,
    handleFormatting,
    handleSaveTopicRules,
    savingTopicRules,
    handleSaveGenerationTemplateId,
    savingGenerationTemplateId,
    handleSaveGenerationLlm,
    savingGenerationLlm,
    handleSaveEmailFields,
    savingEmailFields,
  };
}

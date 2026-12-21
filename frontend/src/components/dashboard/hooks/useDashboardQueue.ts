import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { type DraftPreviewSelection, type SheetRow } from '../../../services/sheets';
import type {
  CarouselPlanResult,
  NewsResearchSearchPayload,
  NewsResearchSearchResult,
  GenWorkerGenerateRequest,
  GenWorkerGenerateResponse,
} from '../../../services/backendApi';
import {
  type ContentReviewReport,
  type ContentPattern,
  type GenerationRequest,
  type QuickChangePreviewResult,
  type VariantsPreviewResponse,
} from '../../../services/backendApi';
import {
  type AppSession,
  type BackendApi,
  isReauthRequiredError,
  isUnauthorizedError,
} from '../../../services/backendApi';
import type { LlmRef } from '../../../services/configService';
import { type DeliverySummary } from '../types';
import { FEATURE_CONTENT_FLOW, FEATURE_CONTENT_REVIEW } from '../../../generated/features';
import { toastInfo, toastSuccess } from '../../../lib/toast';
import {
  buildGenerationMeta,
  patchGenerationMeta,
  readGenerationMeta,
  usableImageCandidates,
  writeGenerationMeta,
} from '../../../lib/generationMeta';

import { type ChannelId, getChannelOption, getChannelLabel } from '../../../integrations/channels';
import { effectiveChannel, effectiveLlmRef } from '@/lib/topicEffectivePrefs';
import { buildRowActionKey, findRowByTopicId, getNormalizedRowStatus, isSameTopicId } from '../utils';
import { encodeTopicRouteId, normalizeTopicRouteParam } from '../../../features/topic-navigation/utils/topicRoute';

import { useAlert } from '../../useAlert';
import { rowMatchesPendingScheduledPublish, usePendingScheduledPublish } from '@/features/scheduled-publish';
import {
  DRAFT_IMAGE_SEARCH_CHOICE_COUNT,
  parseRowImageUrls,
  serializeRowImageUrls,
} from '@/services/selectedImageUrls';

/** Max time to keep a row's Draft control busy after dispatch if the sheet never updates. */
const DRAFT_DISPATCH_PENDING_MAX_MS = 20 * 60 * 1000;

export function useDashboardQueue({
  idToken,
  api,
  session,
  onAuthExpired,
  workspaceLlm,
  selectedChannel,
  resolvedRecipientId,
  selectedRecipientLabel,
  telegramConfigured,
  whatsappConfigured,
  instagramConfigured,
  linkedinConfigured,
  gmailConfigured,
  setLastDeliverySummary,
  viewingTopicRouteId,
  onLeaveTopicRoute,
  onAfterApprove,
  /** Called after a draft GitHub dispatch succeeds and the queue refresh finishes — e.g. to hint “refresh again” in the header. */
  onDraftWorkflowStarted,
  onReauthRequired,
  onGoToConnections,
}: {
  idToken: string;
  api: BackendApi;
  session: AppSession;
  onAuthExpired: () => void;
  /** Workspace primary LLM; used with per-topic overrides for generation and GitHub dispatch. */
  workspaceLlm: LlmRef;
  selectedChannel: ChannelId;
  resolvedRecipientId: string;
  selectedRecipientLabel: string;
  telegramConfigured: boolean;
  whatsappConfigured: boolean;
  instagramConfigured: boolean;
  linkedinConfigured: boolean;
  gmailConfigured: boolean;
  setLastDeliverySummary: (summary: DeliverySummary) => void;
  /** When set, deleting this row navigates away from the topic route. */
  viewingTopicRouteId?: string | null;
  onLeaveTopicRoute?: () => void;
  onAfterApprove?: () => void;
  onDraftWorkflowStarted?: () => void;
  /** Called when the user accepts the "Reconnect <provider>" call to action (navigate to /connections). */
  onReauthRequired?: (provider: string) => void;
  /** Called when the user accepts the “Connect <channel> to publish” prompt. */
  onGoToConnections?: () => void;
}) {
  const [rows, setRows] = useState<SheetRow[]>([]);
  /** Start true when a sheet is configured so first paint does not run “loaded” logic before loadData runs. */
  const [loading, setLoading] = useState(true);
  /** True until the first rows fetch settles; drives skeleton rows (background refreshes keep existing rows visible). */
  const [initialLoading, setInitialLoading] = useState(true);
  /** True only while add-topic API + follow-up refresh run (not general queue loads). */
  const [addingTopic, setAddingTopic] = useState(false);
  const [newTopic, setNewTopic] = useState('');
  /** Topic id of the row most recently added in this session; the dashboard auto-selects it. */
  const [lastAddedTopicId, setLastAddedTopicId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [deletingRowIndex, setDeletingRowIndex] = useState<number | null>(null);
  /** Topic IDs with a draft GitHub dispatch already sent; row stays busy until sheet leaves Pending or timeout. */
  const [draftDispatchPendingTopicIds, setDraftDispatchPendingTopicIds] = useState<string[]>([]);
  const draftPendingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const { showAlert, showConfirm } = useAlert();

  useEffect(() => {
    const timers = draftPendingTimersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    setDraftDispatchPendingTopicIds((prev) => {
      const next = prev.filter((id) => {
        const row = rows.find((r) => (r.topicId || '').trim() === id);
        const keep = Boolean(row && getNormalizedRowStatus(row.status) === 'pending');
        if (!keep) {
          const t = draftPendingTimersRef.current.get(id);
          if (t) clearTimeout(t);
          draftPendingTimersRef.current.delete(id);
        }
        return keep;
      });
      return next.length === prev.length && next.every((x, i) => x === prev[i]) ? prev : next;
    });
  }, [rows]);

  // Keep the (usually inline) navigation callback out of handleFailure's deps: it feeds loadData's effect.
  const onReauthRequiredRef = useRef(onReauthRequired);
  useEffect(() => {
    onReauthRequiredRef.current = onReauthRequired;
  }, [onReauthRequired]);

  const handleFailure = useCallback((error: unknown, fallbackMessage: string) => {
    const message = error instanceof Error ? error.message : fallbackMessage;
    console.error(error);
    // 401: the Google session is gone -> clear the token and send the user back to sign-in.
    if (isUnauthorizedError(error)) {
      onAuthExpired();
      return;
    }
    // 409 REAUTH_REQUIRED: a provider token expired -> offer a direct "Reconnect <provider>" CTA.
    if (isReauthRequiredError(error)) {
      const provider = /reconnect\s+(\w+)/i.exec(message)?.[1] ?? 'your account';
      void showConfirm({
        title: 'Reconnection required',
        description: `${message || `Your ${provider} connection expired.`} Reconnect it on the Connections page, then try again.`,
        confirmLabel: `Reconnect ${provider}`,
        cancelLabel: 'Not now',
      }).then((accepted) => {
        if (accepted) onReauthRequiredRef.current?.(provider.toLowerCase());
      });
      return;
    }
    void showAlert({ title: 'Something went wrong', description: message || fallbackMessage });
  }, [onAuthExpired, showAlert, showConfirm]);

  const {
    pendingScheduledPublish,
    scheduledPublishCancelBusy,
    applyQueuedPublishResult,
    cancelPendingScheduledPublish,
    clearPendingIfMatchesRow,
  } = usePendingScheduledPublish({
    idToken,
    api,
    onError: useCallback(
      (message: string) => {
        void showAlert({ title: 'Something went wrong', description: message });
      },
      [showAlert],
    ),
  });

  // Topics live in D1 (a Google Sheet is optional), so rows are always loaded when authenticated.
  const loadData = useCallback(async (quiet = false): Promise<SheetRow[] | null> => {
    if (!idToken) {
      setRows([]);
      setLoading(false);
      return null;
    }
    setLoading(true);
    try {
      const data = await api.getRows(idToken);
      const next = [...data].reverse();
      setRows(next);
      return next;
    } catch (error) {
      if (!quiet) {
        handleFailure(error, 'Failed to load topics. Verify the backend deployment and try again.');
      } else if (isUnauthorizedError(error)) {
        onAuthExpired();
      }
      return null;
    } finally {
      setLoading(false);
      setInitialLoading(false);
    }
  }, [api, idToken, handleFailure, onAuthExpired]);

  useEffect(() => {
    void loadData(false);
  }, [idToken, loadData]);

  // Other pages (e.g. Connections -> "Sync from Google Sheets") ask for a quiet queue refresh.
  useEffect(() => {
    const onRefresh = () => void loadData(true);
    window.addEventListener('lip:refresh-topics', onRefresh);
    return () => window.removeEventListener('lip:refresh-topics', onRefresh);
  }, [loadData]);

  const isChannelConnected = useCallback(
    (ch: ChannelId): boolean => {
      switch (ch) {
        case 'telegram':
          return telegramConfigured;
        case 'whatsapp':
          return whatsappConfigured;
        case 'instagram':
          return instagramConfigured;
        case 'linkedin':
          return linkedinConfigured;
        case 'gmail':
          return gmailConfigured;
        default:
          return true;
      }
    },
    [telegramConfigured, whatsappConfigured, instagramConfigured, linkedinConfigured, gmailConfigured],
  );

  /** Shows “Connect X to publish” with a primary “Go to Connections” action. */
  const promptConnectChannel = useCallback(
    async (ch: ChannelId) => {
      const label = getChannelLabel(ch);
      const go = await showConfirm({
        title: `Connect ${label} to publish`,
        description: `${label} is not connected yet. Connect it on the Connections page, then publish again.`,
        confirmLabel: 'Go to Connections',
        cancelLabel: 'Not now',
      });
      if (go) onGoToConnections?.();
    },
    [showConfirm, onGoToConnections],
  );

  const handleAddTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTopic.trim() || addingTopic) return;

    setAddingTopic(true);
    try {
      const title = newTopic.trim();
      const knownIds = new Set(rows.map((r) => String(r.topicId).trim()));
      await api.addTopic(idToken, title);
      setNewTopic('');
      const next = await loadData(true);
      const added =
        next?.find((r) => !knownIds.has(String(r.topicId).trim()) && r.topic.trim() === title) ??
        next?.find((r) => !knownIds.has(String(r.topicId).trim()));
      if (added) setLastAddedTopicId(String(added.topicId).trim());
    } catch (error) {
      handleFailure(error, 'Failed to add topic.');
    } finally {
      setLoading(false);
      setAddingTopic(false);
    }
  };

  /** Progress of the first-run "Create your first post" chain (add topic -> generate -> open editor). */
  const [firstPostStage, setFirstPostStage] = useState<'idle' | 'adding' | 'generating'>('idle');

  /**
   * First-run chain, step 1+2: add the topic, then (when the AI generation worker is available) write a first
   * draft. Resolves the saved row so the caller can open the editor, or null when the topic could not be created.
   * A failed generation never strands the user: the topic exists and the editor offers "4 Variants" as a retry.
   */
  const createFirstPost = async (topicText: string): Promise<SheetRow | null> => {
    const topic = topicText.trim();
    if (!topic || firstPostStage !== 'idle') return null;
    setFirstPostStage('adding');
    try {
      await api.addTopic(idToken, topic);
      const findNewest = async (): Promise<SheetRow | null> => {
        const list = [...(await api.getRows(idToken))].reverse();
        setRows(list);
        return list.find((r) => (r.topic ?? '').trim() === topic) ?? null;
      };
      let row = await findNewest();
      if (!row) {
        throw new Error('Your topic was saved, but it could not be opened automatically. Pick it from the list below.');
      }
      setNewTopic('');
      if (session.config.hasGenerationWorker) {
        setFirstPostStage('generating');
        const drafted = await draftWithGenerationWorker(row, { topicId: row.topicId, topic: row.topic });
        if (drafted) {
          // Re-read so the editor opens on the drafted row (status + variant slot), not the pending one.
          row = (await findNewest()) ?? row;
        }
      }
      return row;
    } catch (error) {
      handleFailure(error, 'Failed to create your first post.');
      return null;
    } finally {
      setFirstPostStage('idle');
      setLoading(false);
    }
  };

  const handleApproveVariant = async (
    row: SheetRow,
    selectedText: string,
    selectedImageId: string,
    postTime: string,
    emailTo?: string,
    emailCc?: string,
    emailBcc?: string,
    emailSubject?: string,
    selectedImageUrlsJson?: string,
  ) => {
    try {
      const normalizedStatus = getNormalizedRowStatus(row.status);
      const urlsJson = selectedImageUrlsJson ?? '';
      if (normalizedStatus === 'published') {
        await api.createDraftFromPublished(
          idToken,
          row,
          selectedText,
          selectedImageId,
          postTime,
          emailTo || '',
          emailCc || '',
          emailBcc || '',
          emailSubject || '',
          urlsJson,
        );
        await loadData(true);
        toastSuccess(
          'Draft saved',
          `A new drafted copy of "${row.topic}" was added. The original published post is unchanged.`,
        );
        onAfterApprove?.();
        return;
      }

      await api.updateRowStatus(
        idToken,
        row,
        'Approved',
        selectedText,
        selectedImageId,
        postTime,
        emailTo,
        emailCc,
        emailBcc,
        emailSubject,
        urlsJson,
      );
      await loadData(true);
      onAfterApprove?.();
    } catch (error) {
      handleFailure(error, 'Failed to approve variant.');
    }
  };

  const handleSaveEmailFields = async (row: SheetRow, emailTo: string, emailCc: string, emailBcc: string, emailSubject: string) => {
    try {
      await api.saveEmailFields(idToken, row, emailTo, emailCc, emailBcc, emailSubject);
    } catch (error) {
      handleFailure(error, 'Failed to save email settings.');
      throw error;
    }
  };

  const dispatchGithubAction = async (
    rowForModel: SheetRow,
    action: 'draft' | 'publish',
    eventType: 'trigger-draft' | 'trigger-publish',
    payload: Record<string, unknown>,
    successMessage: string,
    loadingKey: string = action,
  ): Promise<boolean> => {
    if (!session.config.githubRepo || !session.config.hasGitHubToken) {
      if (session.isAdmin) {
        void showAlert({ title: 'Notice', description: 'Complete the GitHub settings on the Settings page first.' });
      } else {
        void showAlert({ title: 'Notice', description: 'A workspace admin still needs to configure GitHub dispatch settings.' });
      }
      return false;
    }

    setActionLoading(loadingKey);
    try {
      await api.triggerGithubAction(idToken, action, eventType, {
        google_model: effectiveLlmRef(rowForModel, workspaceLlm).model,
        ...payload,
      });
      toastSuccess('Request sent', successMessage);
      return true;
    } catch (error) {
      setActionLoading(null);
      handleFailure(error, 'Failed to trigger the GitHub Action.');
      // Not rethrown: callers fire this from click handlers, and the failure is already surfaced in a dialog.
      return false;
    }
  };

  const triggerRowGithubAction = async (row: SheetRow, action: 'draft' | 'publish') => {
    const actionKey = buildRowActionKey(action, row);
    try {
      const ok = await dispatchGithubAction(
        row,
        action,
        action === 'draft' ? 'trigger-draft' : 'trigger-publish',
        {
          target_topic: row.topic,
          target_date: row.date,
        },
        action === 'draft'
          ? `Requested post generation for "${row.topic}" using ${effectiveLlmRef(row, workspaceLlm).model}. GitHub is generating the draft — the sheet updates when the workflow finishes. Refresh the queue in a few seconds if status is still Pending.`
          : `Requested publishing for "${row.topic}". The queue will refresh from the sheet shortly.`,
        actionKey,
      );
      if (ok) {
        if (action === 'draft') {
          const tid = (row.topicId || '').trim();
          if (tid) {
            setDraftDispatchPendingTopicIds((prev) => (prev.includes(tid) ? prev : [...prev, tid]));
            const timers = draftPendingTimersRef.current;
            const old = timers.get(tid);
            if (old) clearTimeout(old);
            timers.set(
              tid,
              setTimeout(() => {
                timers.delete(tid);
                setDraftDispatchPendingTopicIds((p) => p.filter((x) => x !== tid));
              }, DRAFT_DISPATCH_PENDING_MAX_MS),
            );
          }
          onDraftWorkflowStarted?.();
        }
        await loadData(true);
      }
    } finally {
      setActionLoading(null);
    }
  };

  /** Human-friendly pattern label: catalog name when known, otherwise the prettified id. */
  const resolvePatternName = (patternId: string | undefined): string | undefined => {
    const id = patternId?.trim();
    if (!id) return undefined;
    const known = postTemplates.find((p) => p.id === id)?.name;
    if (known) return known;
    return id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const buildWorkerRequest = (
    row: SheetRow,
    request: GenWorkerGenerateRequest,
    skipImages: boolean,
  ): GenWorkerGenerateRequest => ({
    ...request,
    llm: effectiveLlmRef(row, workspaceLlm),
    newsResearchConfig: session.config.newsResearch,
    composableAssets: {
      brandContext: session.config.brandContext || '',
      globalRules: session.config.generationRules || '',
      fewShotExamples: '',
      reviewChecklist: [],
      authorProfile: session.config.authorProfile || '',
    },
    ...(!request.imageGen && session.config.imageGen
      ? { imageGen: { provider: session.config.imageGen.provider, model: session.config.imageGen.model } }
      : {}),
    skipImages,
  });

  /**
   * Text-first generation. Defaults to the fast text-only path (`skipImages: true`); the dedicated
   * "Generate images" action ({@link generateImagesForRow}) is the only caller that asks for images.
   *
   * Documented exception: unlike Quick Change / 4-Variants previews (which are "unsaved previews" until the
   * user presses Save), a generation-worker draft is auto-saved to the row so the topic opens ready to review.
   *
   * Resolves true on success and false on failure (failure is already shown in a dialog; never rethrows).
   */
  const draftWithGenerationWorker = async (row: SheetRow, request: GenWorkerGenerateRequest): Promise<boolean> => {
    try {
      const fullRequest = buildWorkerRequest(row, request, request.skipImages ?? true);
      const result: GenWorkerGenerateResponse = await api.callGenerationWorker(
        idToken,
        session.config.spreadsheetId,
        fullRequest,
      );

      if (!result || !Array.isArray(result.variants) || result.variants.length === 0) {
        throw new Error('Generation worker returned an invalid response (missing variants).');
      }

      // The sheet/D1 row only has four variant slots.
      const limited: GenWorkerGenerateResponse = { ...result, variants: result.variants.slice(0, 4) };
      const variantTexts = limited.variants.map((v) => String(v?.text ?? ''));
      const updated = await api.saveDraftVariants(idToken, row, variantTexts);
      setRows((prev) => prev.map((r) => (isSameTopicId(r, updated) ? updated : r)));

      // Persist what has no column yet (review verdicts, pattern, image candidates, warnings) so the
      // variant cards can render it after navigation / reload.
      writeGenerationMeta(buildGenerationMeta(row.topicId, limited, resolvePatternName(limited.primaryPatternId)));

      const patternName = resolvePatternName(limited.primaryPatternId);
      toastSuccess(
        'Draft generated',
        `${variantTexts.length} variant${variantTexts.length !== 1 ? 's' : ''} for "${row.topic}"${patternName ? ` using the ${patternName} pattern` : ''}. Open the topic to review and select one.`,
      );
      const warnings = (limited.warnings ?? []).filter((w) => typeof w === 'string' && w.trim());
      if (warnings.length > 0) {
        toastInfo('Generation notice', warnings.join(' '));
      }
      return true;
    } catch (error) {
      handleFailure(error, 'Failed to generate draft via generation worker.');
      return false;
    }
  };

  const [imageGenTopicId, setImageGenTopicId] = useState<string | null>(null);

  /**
   * Dedicated "Generate images" action: runs the generation worker with images enabled and stores the
   * usable image candidates (those with a url) next to the topic's existing variants. Variant text is not touched.
   */
  const generateImagesForRow = async (row: SheetRow): Promise<boolean> => {
    if (imageGenTopicId) return false;
    setImageGenTopicId(row.topicId);
    try {
      const result = await api.callGenerationWorker(
        idToken,
        session.config.spreadsheetId,
        buildWorkerRequest(
          row,
          { topicId: row.topicId, topic: row.topic, channel: effectiveChannel(row, selectedChannel) },
          false,
        ),
      );

      const seen = new Set<string>();
      const candidates = [
        ...usableImageCandidates(result?.imageCandidates),
        ...(Array.isArray(result?.perVariantImageCandidates) ? result.perVariantImageCandidates : []).flatMap((p) =>
          usableImageCandidates(p?.candidates),
        ),
      ].filter((c) => {
        const k = c.url as string;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      const images = candidates.map((c) => ({
        id: c.id,
        url: c.url as string,
        visualBrief: c.visualBrief,
        score: c.score,
      }));

      const existing = readGenerationMeta(row.topicId);
      const slots = [row.variant1, row.variant2, row.variant3, row.variant4];
      const variants = slots.flatMap((text, slot) => {
        const t = (text ?? '').trim();
        if (!t) return [];
        const prev = existing?.variants.find((v) => v.slot === slot && v.text === t);
        return [{ slot, text: t, review: prev?.review, images }];
      });
      // Drop stale image-provider notices once images arrive; keep other notices from the text run.
      const keptWarnings = (existing?.warnings ?? []).filter((w) => images.length === 0 || !/image/i.test(w));
      const warnings = Array.from(new Set([...keptWarnings, ...(result?.warnings ?? [])]));
      patchGenerationMeta(row.topicId, { variants, warnings, savedAt: Date.now() });

      if (images.length === 0) {
        toastInfo(
          'No images generated',
          (result?.warnings ?? [])[0] ?? 'No image provider returned images. Configure one in Settings.',
        );
      } else {
        toastSuccess('Images ready', `${images.length} image candidate${images.length !== 1 ? 's' : ''} for "${row.topic}".`);
      }
      return true;
    } catch (error) {
      handleFailure(error, 'Failed to generate images.');
      return false;
    } finally {
      setImageGenTopicId(null);
    }
  };

  /**
   * Quick Change preview. Returns null (never throws) when the request failed: the failure is already shown
   * in a dialog and review-flow callers treat a null preview as "nothing to show".
   * The result is an unsaved preview until the user presses Save on it.
   */
  const handleGenerateQuickChange = async (request: GenerationRequest): Promise<QuickChangePreviewResult | null> => {
    try {
      return await api.generateQuickChange(idToken, request);
    } catch (error) {
      handleFailure(error, 'Failed to generate the quick-change preview.');
      return null;
    }
  };

  const handleGenerateVariantsPreview = async (request: GenerationRequest): Promise<VariantsPreviewResponse | null> => {
    try {
      return await api.generateVariantsPreview(idToken, request);
    } catch (error) {
      handleFailure(error, 'Failed to generate preview variants.');
      return null;
    }
  };

  /** Errors are returned to the carousel builder, which shows its own inline message (no global alert). */
  const handleGenerateCarouselPlans = (request: GenerationRequest): Promise<CarouselPlanResult[]> =>
    api.generateCarouselPlans(idToken, request);

  /** Silent best-effort persistence; the builder keeps a sessionStorage copy as fallback. */
  const handleSaveCarouselPlans = async (row: SheetRow, plans: CarouselPlanResult[]): Promise<void> => {
    await api.saveCarouselPlans(idToken, row.topicId, plans);
  };

  const handleRunContentReview = async (
    row: SheetRow,
    editorText: string,
    selectedImageUrls: string[],
    deliveryChannel: ChannelId,
  ): Promise<ContentReviewReport | null> => {
    try {
      return await api.runContentReview(idToken, {
        row,
        editorText,
        selectedImageUrls,
        deliveryChannel,
      });
    } catch (error) {
      handleFailure(error, 'Content review failed. Check that your language model is configured and try again.');
      return null;
    }
  };

  /** Optional, non-blocking review of a generated variant; the verdict is stored with the generation metadata. */
  const runGeneratedContentReview = async (row: SheetRow, text: string): Promise<boolean> => {
    if (!FEATURE_CONTENT_REVIEW || !text.trim()) return false;
    const report = await handleRunContentReview(row, text, [], effectiveChannel(row, selectedChannel));
    if (!report) return false;
    patchGenerationMeta(row.topicId, { contentReviewJson: JSON.stringify(report) });
    if (report.overallVerdict !== 'pass') {
      toastInfo('Content review', report.textResult?.summary || `Verdict: ${report.overallVerdict}. Review before publishing.`);
    }
    return true;
  };

  const handleSearchNewsResearch = async (row: SheetRow, payload: NewsResearchSearchPayload): Promise<NewsResearchSearchResult> => {
    try {
      return await api.searchNewsResearch(idToken, {
        ...payload,
        topicId: row.topicId,
        topic: row.topic,
        date: row.date,
      });
    } catch (error) {
      handleFailure(error, 'News search failed.');
      throw error;
    }
  };

  const handleListNewsResearchHistory = async (row: SheetRow) => {
    try {
      return await api.listNewsResearchHistory(idToken, row.topicId);
    } catch (error) {
      handleFailure(error, 'Failed to load news search history.');
      throw error;
    }
  };

  const handleGetNewsResearchSnapshot = async (_row: SheetRow, snapshotId: string) => {
    try {
      return await api.getNewsResearchSnapshot(idToken, snapshotId);
    } catch (error) {
      handleFailure(error, 'Failed to load news snapshot.');
      throw error;
    }
  };

  const handleSaveDraftVariants = async (
    row: SheetRow,
    variants: string[],
    previewSelection?: DraftPreviewSelection,
  ): Promise<SheetRow> => {
    try {
      const updatedRow = await api.saveDraftVariants(idToken, row, variants, previewSelection);
      setRows((current: SheetRow[]) => current.map((entry) => (isSameTopicId(entry, updatedRow) ? updatedRow : entry)));
      return updatedRow;
    } catch (error) {
      handleFailure(error, 'Failed to save preview variants to Sheets.');
      throw error;
    }
  };

  const handleSaveTopicGenerationRules = async (row: SheetRow, topicRules: string): Promise<SheetRow> => {
    try {
      const updatedRow = await api.saveTopicGenerationRules(idToken, row, topicRules);
      setRows((current: SheetRow[]) => current.map((entry) => (isSameTopicId(entry, updatedRow) ? updatedRow : entry)));
      return updatedRow;
    } catch (error) {
      handleFailure(error, 'Failed to save topic rules to the sheet.');
      throw error;
    }
  };

  const loadPostTemplates = useCallback(async () => {
    return api.listPostTemplates(idToken);
  }, [api, idToken]);

  // E8: Load patterns once so queue items can display pattern names.
  const [postTemplates, setPostTemplates] = useState<ContentPattern[]>([]);
  useEffect(() => {
    if (!FEATURE_CONTENT_FLOW) return;
    let cancelled = false;
    void api.listPostTemplates(idToken)
      .then((list) => { if (!cancelled) setPostTemplates(list as ContentPattern[]); })
      .catch(() => { /* non-critical */ });
    return () => { cancelled = true; };
  }, [api, idToken]);

  /** Returns the pattern name for a generationTemplateId, or null when not found. */
  const getPatternName = useCallback(
    (templateId: string | undefined): string | null => {
      if (!templateId?.trim() || !FEATURE_CONTENT_FLOW) return null;
      return postTemplates.find((p) => p.id === templateId)?.name ?? null;
    },
    [postTemplates],
  );

  const handleSaveGenerationTemplateId = async (row: SheetRow, generationTemplateId: string): Promise<SheetRow> => {
    try {
      const updatedRow = await api.saveGenerationTemplateId(idToken, row, generationTemplateId);
      setRows((current: SheetRow[]) => current.map((entry) => (isSameTopicId(entry, updatedRow) ? updatedRow : entry)));
      return updatedRow;
    } catch (error) {
      handleFailure(error, 'Failed to save generation template on the draft row.');
      throw error;
    }
  };

  const handleSaveTopicDeliveryPreferences = async (
    row: SheetRow,
    prefs: { topicDeliveryChannel?: string; topicGenerationModel?: string },
  ): Promise<SheetRow> => {
    const updatedRow = await api.saveTopicDeliveryPreferences(idToken, row, prefs);
    setRows((current: SheetRow[]) => current.map((entry) => (isSameTopicId(entry, updatedRow) ? updatedRow : entry)));
    return updatedRow;
  };

  const handleFetchReviewImages = async (row: SheetRow, searchQuery?: string) => {
    const result = await api.fetchDraftImages(idToken, row.topic, DRAFT_IMAGE_SEARCH_CHOICE_COUNT, searchQuery);
    return result.imageUrls;
  };

  const handlePromoteReviewImage = async (row: SheetRow, sourceUrl: string) => {
    const result = await api.promoteDraftImageUrl(idToken, sourceUrl, row.topicId);
    return result.imageUrl;
  };

  const handleUploadReviewImage = async (row: SheetRow, file: File) => {
    const result = await api.uploadDraftImage(idToken, file, row.topicId);
    return result.imageUrl;
  };

  const handleDownloadReviewImage = async (imageUrl: string, fileName: string) => {
    const blob = await api.downloadDraftImage(idToken, imageUrl, fileName);
    const downloadUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = downloadUrl;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(downloadUrl);
  };

  const describePublishPrerequisiteFailure = useMemo(
    () =>
      (message: string, rowForImages: SheetRow, emailToForGmail: string, emptyTextHint: 'queue' | 'editor'): string | null => {
        const ch = effectiveChannel(rowForImages, selectedChannel);
        const chOpt = getChannelOption(ch);
        if (ch === 'telegram' && !telegramConfigured) {
          return session.isAdmin
            ? 'Complete the Telegram delivery settings on the Connections page first.'
            : 'A workspace admin still needs to configure Telegram delivery settings.';
        }
        if (ch === 'whatsapp' && !whatsappConfigured) {
          return session.isAdmin
            ? 'Complete the WhatsApp settings on the Connections page first.'
            : 'A workspace admin still needs to configure WhatsApp delivery settings.';
        }
        if (ch === 'instagram' && !instagramConfigured) {
          return session.isAdmin
            ? 'Complete the Instagram publishing settings on the Connections page first.'
            : 'A workspace admin still needs to configure Instagram publishing settings.';
        }
        if (ch === 'linkedin' && !linkedinConfigured) {
          return session.isAdmin
            ? 'Complete the LinkedIn publishing settings on the Connections page first.'
            : 'A workspace admin still needs to configure LinkedIn publishing settings.';
        }
        if (ch === 'gmail' && !gmailConfigured) {
          return session.isAdmin
            ? 'Connect Gmail on the Connections page first.'
            : 'A workspace admin still needs to connect Gmail for this workspace.';
        }
        if (chOpt.requiresRecipient && !resolvedRecipientId) {
          return ch === 'telegram'
            ? 'Select a saved Telegram chat or enter a valid chat ID.'
            : 'Select a saved WhatsApp recipient or enter a valid phone number in international format.';
        }
        if (!message.trim()) {
          return emptyTextHint === 'queue'
            ? 'This row does not have approved text yet. Review and approve a draft first.'
            : 'Post text is empty. Write or select content before publishing.';
        }
        if (ch === 'instagram' && parseRowImageUrls(rowForImages).length === 0) {
          return 'Instagram requires a selected image. Choose an image in the Media panel before publishing.';
        }
        if (ch === 'gmail' && !emailToForGmail.trim()) {
          return emptyTextHint === 'queue'
            ? 'Gmail needs at least one To address on this row. Open the topic in the editor, use the Email tab, fill To (and optional Cc, Bcc, Subject), then approve again so the sheet is updated — or enter addresses before the first approve.'
            : 'Gmail needs at least one To address. Open the Email tab, fill To (and optional Cc, Bcc, Subject), then publish again.';
        }
        return null;
      },
    [
      selectedChannel,
      telegramConfigured,
      whatsappConfigured,
      instagramConfigured,
      linkedinConfigured,
      gmailConfigured,
      session.isAdmin,
      resolvedRecipientId,
    ],
  );

  const publishRowToSelectedChannel = async (row: SheetRow) => {
    if (actionLoading !== null) return;

    const rowChannel = effectiveChannel(row, selectedChannel);
    const rowChannelOption = getChannelOption(rowChannel);

    if (rowMatchesPendingScheduledPublish(row, pendingScheduledPublish, rowChannel)) {
      void showAlert({
        title: 'Notice',
        description:
          'This topic is already queued for that scheduled time on the selected channel. Cancel it in the delivery panel first, or open Edit and change the schedule before publishing again.',
      });
      return;
    }

    if (!isChannelConnected(rowChannel)) {
      await promptConnectChannel(rowChannel);
      return;
    }

    const message = (row.selectedText || row.variant1 || '').trim();
    const fail = describePublishPrerequisiteFailure(message, row, (row.emailTo || '').trim(), 'queue');
    if (fail) {
      void showAlert({ title: 'Notice', description: fail });
      return;
    }

    const actionKey = buildRowActionKey('publish', row);
    setActionLoading(actionKey);
    try {
      const imageUrls = parseRowImageUrls(row);
      const { selectedImageId: primaryId } = serializeRowImageUrls(imageUrls);
      const result = await api.publishContent(idToken, {
        row,
        channel: rowChannel,
        recipientId: rowChannelOption.requiresRecipient ? resolvedRecipientId : undefined,
        message,
        imageUrl: primaryId || undefined,
        imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
      });

      if (result.deliveryMode === 'sent') {
        clearPendingIfMatchesRow(row);
        setLastDeliverySummary({
          topic: row.topic,
          channel: rowChannel,
          mediaMode: result.mediaMode,
          recipientLabel: rowChannelOption.requiresRecipient
            ? selectedRecipientLabel || resolvedRecipientId
            : rowChannel === 'instagram'
              ? session.config.instagramUsername || 'connected account'
              : rowChannel === 'gmail'
                ? (result.recipientId || row.emailTo || '').trim() || session.config.gmailEmailAddress || 'recipient'
                : 'LinkedIn audience',
        });
        await loadData(true);
        toastSuccess(
          'Published',
          rowChannelOption.requiresRecipient
            ? `Sent "${row.topic}" to ${selectedRecipientLabel || resolvedRecipientId} on ${getChannelLabel(rowChannel)} as a ${result.mediaMode} post.`
            : `Published "${row.topic}" to ${getChannelLabel(rowChannel)} as a ${result.mediaMode} post.`,
        );
      } else {
        applyQueuedPublishResult(result, row);
        toastSuccess(
          'Scheduled',
          `Publishing for "${row.topic}" is queued for ${getChannelLabel(rowChannel)} at ${result.scheduledTime || row.postTime}. You can cancel from the delivery panel until then.`,
        );
      }
    } catch (error) {
      handleFailure(error, `Failed to send the approved message to ${getChannelLabel(rowChannel)}.`);
    } finally {
      setActionLoading(null);
    }
  };

  const publishFromReviewEditor = async (
    row: SheetRow,
    selectedText: string,
    selectedImageId: string,
    postTime: string,
    emailTo?: string,
    emailCc?: string,
    emailBcc?: string,
    emailSubject?: string,
    selectedImageUrlsJson?: string,
    altTexts?: string[],
  ) => {
    if (actionLoading !== null) return;

    if (
      rowMatchesPendingScheduledPublish(
        { topicId: row.topicId, postTime },
        pendingScheduledPublish,
        effectiveChannel(row, selectedChannel),
      )
    ) {
      void showAlert({
        title: 'Notice',
        description:
          'This topic is already queued for that scheduled time on the selected channel. Cancel it in the delivery panel first, or change the schedule above before publishing again.',
      });
      return;
    }

    const reviewChannel = effectiveChannel(row, selectedChannel);
    if (!isChannelConnected(reviewChannel)) {
      await promptConnectChannel(reviewChannel);
      return;
    }

    const message = selectedText.trim();
    const urlsJson = selectedImageUrlsJson ?? '';
    const emailToResolved = (emailTo ?? row.emailTo ?? '').trim();

    const rowPreview: SheetRow = { ...row, selectedImageId, selectedImageUrlsJson: urlsJson };
    const fail = describePublishPrerequisiteFailure(message, rowPreview, emailToResolved, 'editor');
    if (fail) {
      void showAlert({ title: 'Notice', description: fail });
      return;
    }

    const actionKey = buildRowActionKey('publish', row);
    setActionLoading(actionKey);
    try {
      let rowToPublish: SheetRow = row;

      if (getNormalizedRowStatus(row.status) === 'published') {
        const created = await api.createDraftFromPublished(
          idToken,
          row,
          message,
          selectedImageId,
          postTime,
          emailTo ?? '',
          emailCc ?? '',
          emailBcc ?? '',
          emailSubject ?? '',
          urlsJson,
        );
        const data = await api.getRows(idToken);
        const nextRows = [...data].reverse();
        setRows(nextRows);
        const found = findRowByTopicId(nextRows, created.topicId);
        if (!found) {
          void showAlert({
            title: 'Notice',
            description:
              'A draft copy was saved, but it could not be selected automatically to publish. Open the new draft from the queue and use Publish there.',
          });
          return;
        }
        rowToPublish = found;
      }

      await api.updateRowStatus(
        idToken,
        rowToPublish,
        'Approved',
        selectedText,
        selectedImageId,
        postTime,
        emailTo ?? '',
        emailCc ?? '',
        emailBcc ?? '',
        emailSubject ?? '',
        urlsJson,
      );

      const mergedRow: SheetRow = {
        ...rowToPublish,
        status: 'Approved',
        selectedText: message,
        selectedImageId,
        selectedImageUrlsJson: urlsJson,
        postTime,
        emailTo: emailTo ?? rowToPublish.emailTo,
        emailCc: emailCc ?? rowToPublish.emailCc,
        emailBcc: emailBcc ?? rowToPublish.emailBcc,
        emailSubject: emailSubject ?? rowToPublish.emailSubject,
      };

      const imageUrls = parseRowImageUrls(mergedRow);
      const { selectedImageId: primaryId } = serializeRowImageUrls(imageUrls);

      const mergedChannel = effectiveChannel(mergedRow, selectedChannel);
      const mergedChannelOption = getChannelOption(mergedChannel);

      const result = await api.publishContent(idToken, {
        row: mergedRow,
        channel: mergedChannel,
        recipientId: mergedChannelOption.requiresRecipient ? resolvedRecipientId : undefined,
        message,
        imageUrl: primaryId || undefined,
        imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
        ...(altTexts && altTexts.length === imageUrls.length ? { altTexts } : {}),
      });

      if (result.deliveryMode === 'sent') {
        clearPendingIfMatchesRow(mergedRow);
        setLastDeliverySummary({
          topic: mergedRow.topic,
          channel: mergedChannel,
          mediaMode: result.mediaMode,
          recipientLabel: mergedChannelOption.requiresRecipient
            ? selectedRecipientLabel || resolvedRecipientId
            : mergedChannel === 'instagram'
              ? session.config.instagramUsername || 'connected account'
              : mergedChannel === 'gmail'
                ? (result.recipientId || mergedRow.emailTo || '').trim() || session.config.gmailEmailAddress || 'recipient'
                : 'LinkedIn audience',
        });
        await loadData(true);
        toastSuccess(
          'Published',
          mergedChannelOption.requiresRecipient
            ? `Sent "${mergedRow.topic}" to ${selectedRecipientLabel || resolvedRecipientId} on ${getChannelLabel(mergedChannel)} as a ${result.mediaMode} post.`
            : `Published "${mergedRow.topic}" to ${getChannelLabel(mergedChannel)} as a ${result.mediaMode} post.`,
        );
      } else {
        applyQueuedPublishResult(result, mergedRow);
        toastSuccess(
          'Scheduled',
          `Publishing for "${mergedRow.topic}" is queued for ${getChannelLabel(mergedChannel)} at ${result.scheduledTime || mergedRow.postTime}. You can cancel from the editor or delivery panel until then.`,
        );
      }
      onAfterApprove?.();
    } catch (error) {
      handleFailure(error, `Failed to send the approved message to ${getChannelLabel(effectiveChannel(row, selectedChannel))}.`);
    } finally {
      setActionLoading(null);
    }
  };

  const republishRowToSelectedChannel = async (row: SheetRow) => {
    const ch = effectiveChannel(row, selectedChannel);
    if (!await showConfirm({ title: 'Confirm Publish', description: `Publish "${row.topic}" again to ${getChannelLabel(ch)}? This will send the currently approved text and selected media one more time.` })) return;
    await publishRowToSelectedChannel(row);
  };

  /**
   * Update local row date/postTime immediately after a calendar drag reschedule is confirmed,
   * so Schedule-X is not reset to the old slot by `events.set` before `loadData` returns.
   */
  const applyOptimisticPostSchedule = useCallback(
    (topicIds: readonly string[], dateIso: string, timeHm: string) => {
      const d = dateIso.trim();
      const t = timeHm.trim();
      const postTime = t ? `${d} ${t}` : d;
      const idSet = new Set(topicIds.map((id) => String(id).trim()));
      setRows((prev) =>
        prev.map((row) => {
          if (!idSet.has(String(row.topicId).trim())) return row;
          return { ...row, date: d, postTime };
        }),
      );
    },
    [],
  );

  const handleDeleteTopic = async (row: SheetRow) => {
    if (!await showConfirm({ title: 'Confirm Delete', description: `Delete "${row.topic}" from the content calendar?` })) return;
    setDeletingRowIndex(row.rowIndex);
    try {
      if (
        pendingScheduledPublish
        && rowMatchesPendingScheduledPublish(row, pendingScheduledPublish, effectiveChannel(row, selectedChannel))
      ) {
        try {
          await api.cancelScheduledPublish(idToken, {
            topicId: pendingScheduledPublish.topicId,
            channel: pendingScheduledPublish.channel,
            scheduledTime: pendingScheduledPublish.scheduledTime,
          });
        } catch (cancelError) {
          console.warn(cancelError);
        }
      }
      await api.deleteRow(idToken, row);
      clearPendingIfMatchesRow(row);
      const viewingId = viewingTopicRouteId ? normalizeTopicRouteParam(viewingTopicRouteId) : '';
      if (viewingTopicRouteId && encodeTopicRouteId(row) === viewingId) {
        onLeaveTopicRoute?.();
      }
      await loadData(true);
    } catch (error) {
      handleFailure(error, 'Failed to delete topic entry. Please try again.');
    } finally {
      setDeletingRowIndex(null);
    }
  };

  return {
    rows,
    loading,
    initialLoading,
    lastAddedTopicId,
    isChannelConnected,
    addingTopic,
    newTopic,
    setNewTopic,
    actionLoading,
    draftDispatchPendingTopicIds,
    deletingRowIndex,
    loadData,
    applyOptimisticPostSchedule,
    handleAddTopic,
    createFirstPost,
    hasLoaded: !initialLoading,
    firstPostStage,
    handleApproveVariant,
    handleSaveEmailFields,
    triggerRowGithubAction,
    draftWithGenerationWorker,
    generateImagesForRow,
    imageGenTopicId,
    runGeneratedContentReview,
    handleGenerateQuickChange,
    handleGenerateVariantsPreview,
    handleRunContentReview,
    handleGenerateCarouselPlans,
    handleSaveCarouselPlans,
    handleSaveDraftVariants,
    handleSaveTopicGenerationRules,
    loadPostTemplates,
    handleSaveGenerationTemplateId,
    handleSaveTopicDeliveryPreferences,
    handleFetchReviewImages,
    handlePromoteReviewImage,
    handleUploadReviewImage,
    handleDownloadReviewImage,
    publishRowToSelectedChannel,
    publishFromReviewEditor,
    republishRowToSelectedChannel,
    handleDeleteTopic,
    pendingScheduledPublish,
    scheduledPublishCancelBusy,
    cancelPendingScheduledPublish,
    handleSearchNewsResearch,
    handleListNewsResearchHistory,
    handleGetNewsResearchSnapshot,
    // E8: pattern metadata for queue display
    postTemplates,
    getPatternName,
  };
}

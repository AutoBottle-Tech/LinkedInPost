import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, RotateCw, Send, Trash2, Bot, PenLine, FileEdit, LayoutList, CalendarDays } from 'lucide-react';
import { cn } from '../../../lib/cn';
import { type AppSession, type ContentPattern, type GenWorkerGenerateRequest } from '../../../services/backendApi';
import { type SheetRow } from '../../../services/sheets';
import { type QueueFilter } from '../types';
import {
  getNormalizedRowStatus,
  buildRowActionKey,
  formatQueueDate,
  formatQueuePostTime,
  shouldShowDraftedQueueActions,
} from '../utils';
import { effectiveChannel } from '@/lib/topicEffectivePrefs';
import { topicRowElementId } from '../../../features/topic-navigation/utils/topicRoute';
import { filterOptions } from '../constants';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { ChipToggle } from '@/components/ui/ChipToggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { type PendingScheduledPublish, rowMatchesPendingScheduledPublish } from '@/features/scheduled-publish';
import { type ChannelId, CHANNEL_OPTIONS, getChannelLabel } from '@/integrations/channels';
import { topicLabelForQueueActions } from '../../../lib/topicDisplay';
import {
  ChannelIcon,
  ContentScheduleCalendar,
  deriveCalendarFieldsFromSheetRow,
  isLocalScheduleInPast,
  localDateIsoToday,
  sheetRowsToCalendarTopics,
  type CalendarTopic,
  type TopicEventModalActions,
  type TopicRescheduleCommitPayload,
} from '@/features/content-schedule-calendar';
import { GenWorkerDraftField } from '@/features/ai-draft/GenWorkerDraftField';
import { FirstPostCta } from '@/features/onboarding/FirstPostCta';
import {
  getAudienceSuggestions,
  getConstraintsSuggestions,
  getCtaSuggestions,
  getToneSuggestions,
  mergeCommaParts,
  mergeConstraintParts,
} from '@/features/ai-draft/genWorkerDraftSuggestions';

const rowActionClass =
  'h-9 min-h-[44px] gap-1 rounded-lg px-3 text-xs font-semibold active:translate-y-0 disabled:opacity-50 transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 @max-xl:flex-1 @xl:min-h-9 @xl:shrink-0'

const iconBtn =
  'h-8 w-8 min-h-[44px] min-w-[44px] shrink-0 cursor-pointer @xl:min-h-9 @xl:min-w-9 rounded-lg text-muted hover:bg-red-50 hover:text-red-600 disabled:opacity-50 transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none';

export function DashboardQueue({
  setStatusFilter,
  statusFilter,
  queueCounts,
  filteredRows,
  rows,
  initialLoading = false,
  getQueueStatusVariant,
  triggerRowGithubAction,
  actionLoading,
  draftDispatchPendingTopicIds,
  session,
  onOpenTopicReview,
  selectedTopicId,
  onSelectTopicRow,
  publishRowToSelectedChannel,
  republishRowToSelectedChannel,
  handleDeleteTopic,
  deletingRowIndex,
  scrollTargetId,
  onScrollTargetHandled,
  pendingScheduledPublish,
  selectedChannel,
  availableModels,
  onBulkDelete,
  onBulkSetChannel,
  onBulkSetModel,
  onBulkSetSchedule,
  onUpdatePostSchedule,
  onCalendarRescheduleCommit,
  onGenerationWorkerDraft,
  onCreateFirstPost,
  firstPostStage = 'idle',
  /** Patterns for the row’s generation template — used to tailor AI Draft quick picks. */
  contentPatterns = [],
}: {
  setStatusFilter: (filter: QueueFilter) => void;
  statusFilter: QueueFilter;
  queueCounts: Record<QueueFilter, number>;
  filteredRows: SheetRow[];
  rows: SheetRow[];
  /** True until the first fetch settles; renders skeleton rows instead of the empty state. */
  initialLoading?: boolean;
  getQueueStatusVariant: (status: string) => BadgeVariant;
  triggerRowGithubAction: (row: SheetRow, action: 'draft' | 'publish') => Promise<void>;
  actionLoading: string | null;
  /** Topic IDs where draft was dispatched; that row stays disabled with busy UI until status updates. */
  draftDispatchPendingTopicIds: readonly string[];
  session: AppSession;
  onOpenTopicReview: (row: SheetRow) => void;
  selectedTopicId: string | null;
  onSelectTopicRow: (row: SheetRow) => void;
  publishRowToSelectedChannel: (row: SheetRow) => Promise<void>;
  republishRowToSelectedChannel: (row: SheetRow) => Promise<void>;
  handleDeleteTopic: (row: SheetRow) => void;
  deletingRowIndex: number | null;
  scrollTargetId: string | null;
  onScrollTargetHandled: () => void;
  pendingScheduledPublish: PendingScheduledPublish | null;
  selectedChannel: ChannelId;
  availableModels: Array<{ value: string; label: string }>;
  onBulkDelete: (rows: SheetRow[]) => Promise<void>;
  onBulkSetChannel: (rows: SheetRow[], channel: string) => Promise<void>;
  onBulkSetModel: (rows: SheetRow[], model: string) => Promise<void>;
  onBulkSetSchedule: (rows: SheetRow[], date: string, time: string) => Promise<void>;
  onUpdatePostSchedule: (row: SheetRow, postTime: string) => Promise<void>;
  onCalendarRescheduleCommit: (payload: TopicRescheduleCommitPayload) => Promise<void>;
  onGenerationWorkerDraft?: (row: SheetRow, request: GenWorkerGenerateRequest) => Promise<void>;
  /** First-run chain: add topic -> generate -> open editor. Shown as the primary CTA on an empty Topics page. */
  onCreateFirstPost?: (topic: string) => void | Promise<unknown>;
  firstPostStage?: 'idle' | 'adding' | 'generating';
  contentPatterns?: ContentPattern[];
}) {
  useEffect(() => {
    if (!scrollTargetId) return;
    const match = filteredRows.some((r) => topicRowElementId(r) === scrollTargetId);
    if (!match) {
      onScrollTargetHandled();
      return;
    }
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-queue-row-id="${scrollTargetId}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      onScrollTargetHandled();
    });
    return () => cancelAnimationFrame(frame);
  }, [scrollTargetId, filteredRows, onScrollTargetHandled]);

  const rowHasActiveScheduledPublish = (row: SheetRow) =>
    rowMatchesPendingScheduledPublish(row, pendingScheduledPublish, effectiveChannel(row, selectedChannel));

  const [selectedTopicIds, setSelectedTopicIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkChannelOpen, setBulkChannelOpen] = useState(false);
  const [bulkModelOpen, setBulkModelOpen] = useState(false);
  const [bulkScheduleOpen, setBulkScheduleOpen] = useState(false);
  const [bulkChannel, setBulkChannel] = useState('');
  const [bulkModel, setBulkModel] = useState('');
  const [bulkDate, setBulkDate] = useState('');
  const [bulkTime, setBulkTime] = useState('');
  const [topicsViewMode, setTopicsViewMode] = useState<'list' | 'calendar'>('list');

  // Generation worker draft dialog
  const [genWorkerDialogRow, setGenWorkerDialogRow] = useState<SheetRow | null>(null);
  const [genWorkerBusy, setGenWorkerBusy] = useState(false);
  const [gwAudience, setGwAudience] = useState('');
  const [gwTone, setGwTone] = useState('');
  const [gwCta, setGwCta] = useState('');
  const [gwConstraints, setGwConstraints] = useState('');
  const [gwAudienceChips, setGwAudienceChips] = useState<string[]>([]);
  const [gwToneChips, setGwToneChips] = useState<string[]>([]);
  const [gwCtaChips, setGwCtaChips] = useState<string[]>([]);
  const [gwConstraintsChips, setGwConstraintsChips] = useState<string[]>([]);
  const [gwFactual, setGwFactual] = useState(false);

  const resetGenWorkerForm = useCallback(() => {
    setGwAudienceChips([]);
    setGwToneChips([]);
    setGwCtaChips([]);
    setGwConstraintsChips([]);
    setGwAudience('');
    setGwTone('');
    setGwCta('');
    setGwConstraints('');
    setGwFactual(false);
  }, []);

  const genWorkerSuggestionCtx = useMemo(() => {
    if (!genWorkerDialogRow) return null;
    const channel = effectiveChannel(genWorkerDialogRow, selectedChannel);
    const tid = (genWorkerDialogRow.generationTemplateId ?? '').trim();
    const pattern = tid ? contentPatterns.find((p) => p.id === tid) ?? null : null;
    return { channel, pattern };
  }, [genWorkerDialogRow, selectedChannel, contentPatterns]);

  const audienceSuggestions = useMemo(
    () => (genWorkerSuggestionCtx ? getAudienceSuggestions(genWorkerSuggestionCtx) : []),
    [genWorkerSuggestionCtx],
  );
  const toneSuggestions = useMemo(
    () => (genWorkerSuggestionCtx ? getToneSuggestions(genWorkerSuggestionCtx) : []),
    [genWorkerSuggestionCtx],
  );
  const ctaSuggestions = useMemo(
    () => (genWorkerSuggestionCtx ? getCtaSuggestions(genWorkerSuggestionCtx) : []),
    [genWorkerSuggestionCtx],
  );
  const constraintsSuggestions = useMemo(
    () => (genWorkerSuggestionCtx ? getConstraintsSuggestions(genWorkerSuggestionCtx) : []),
    [genWorkerSuggestionCtx],
  );

  const handleGenWorkerSubmit = useCallback(async () => {
    if (!genWorkerDialogRow || !onGenerationWorkerDraft) return;
    const audienceMerged = mergeCommaParts(gwAudienceChips, gwAudience);
    const toneMerged = mergeCommaParts(gwToneChips, gwTone);
    const ctaMerged = mergeCommaParts(gwCtaChips, gwCta);
    const constraintsMerged = mergeConstraintParts(gwConstraintsChips, gwConstraints);
    setGenWorkerBusy(true);
    try {
      await onGenerationWorkerDraft(genWorkerDialogRow, {
        topicId: genWorkerDialogRow.topicId,
        topic: genWorkerDialogRow.topic,
        channel: effectiveChannel(genWorkerDialogRow, selectedChannel),
        ...(audienceMerged ? { audience: audienceMerged } : {}),
        ...(toneMerged ? { tone: toneMerged } : {}),
        ...(ctaMerged ? { cta: ctaMerged } : {}),
        ...(constraintsMerged ? { constraints: constraintsMerged } : {}),
        ...(gwFactual ? { factual: true } : {}),
      });
      setGenWorkerDialogRow(null);
      resetGenWorkerForm();
    } finally {
      setGenWorkerBusy(false);
    }
  }, [
    genWorkerDialogRow,
    onGenerationWorkerDraft,
    selectedChannel,
    gwAudience,
    gwTone,
    gwCta,
    gwConstraints,
    gwAudienceChips,
    gwToneChips,
    gwCtaChips,
    gwConstraintsChips,
    gwFactual,
    resetGenWorkerForm,
  ]);

  const getTopicId = (row: SheetRow) => String(row.topicId).trim();
  const selectedRows = filteredRows.filter((r) => selectedTopicIds.has(getTopicId(r)));
  const allFilteredSelected =
    filteredRows.length > 0 && filteredRows.every((r) => selectedTopicIds.has(getTopicId(r)));

  const toggleRow = (row: SheetRow) => {
    const id = getTopicId(row);
    setSelectedTopicIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allFilteredSelected) {
      setSelectedTopicIds((prev) => {
        const next = new Set(prev);
        filteredRows.forEach((r) => next.delete(getTopicId(r)));
        return next;
      });
    } else {
      setSelectedTopicIds((prev) => {
        const next = new Set(prev);
        filteredRows.forEach((r) => next.add(getTopicId(r)));
        return next;
      });
    }
  };

  const calendarTopics = useMemo(
    () =>
      sheetRowsToCalendarTopics(filteredRows, {
        channelLabelForRow: (r) => effectiveChannel(r, selectedChannel),
      }),
    [filteredRows, selectedChannel],
  );

  const topicsWithCalendarDate = useMemo(
    () => calendarTopics.filter((t) => t.date.trim()),
    [calendarTopics],
  );

  const handleCalendarTopicPatch = useCallback(
    (id: string, patch: Partial<CalendarTopic>) => {
      void (async () => {
        const row = rows.find((r) => String(r.topicId).trim() === id.trim());
        if (!row) return;
        const base = deriveCalendarFieldsFromSheetRow(row);
        const nextDate = patch.date !== undefined ? patch.date.trim() : base.date;
        const nextTime =
          patch.startTime !== undefined ? patch.startTime.trim() : (base.startTime ?? '');
        if (patch.date !== undefined || patch.startTime !== undefined) {
          if (!nextDate) return;
          if (nextDate < localDateIsoToday()) return;
          if (nextTime && isLocalScheduleInPast(nextDate, nextTime)) return;
          const postTime = nextTime ? `${nextDate} ${nextTime}` : nextDate;
          await onUpdatePostSchedule(row, postTime);
        }
        if (patch.title !== undefined && patch.title.trim() !== row.topic.trim()) {
          onOpenTopicReview(row);
        }
      })();
    },
    [rows, onUpdatePostSchedule, onOpenTopicReview],
  );

  const handleCalendarDelete = useCallback(
    (id: string) => {
      const row = rows.find((r) => String(r.topicId).trim() === id.trim());
      if (row) void handleDeleteTopic(row);
    },
    [rows, handleDeleteTopic],
  );

  const toggleTopicSelectionById = useCallback((id: string) => {
    setSelectedTopicIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const calendarTopicEventActions: TopicEventModalActions = useMemo(
    () => ({
      workspaceChannel: selectedChannel,
      onSetChannel: async (topic, channel) => {
        const row = topic.payload as SheetRow | undefined;
        if (!row) return;
        await onBulkSetChannel([row], channel);
      },
      onOpenEdit: (topic) => {
        const row = topic.payload as SheetRow | undefined;
        if (row) onOpenTopicReview(row);
      },
      onDraft: session.config.hasGenerationWorker && onGenerationWorkerDraft
        ? (topic) => {
            const row = topic.payload as SheetRow | undefined;
            if (!row) return;
            resetGenWorkerForm();
            setGenWorkerDialogRow(row);
          }
        : undefined,
      onPublish: async (topic) => {
        const row = topic.payload as SheetRow | undefined;
        if (!row) return;
        const st = getNormalizedRowStatus(row.status);
        if (st === 'published') await republishRowToSelectedChannel(row);
        else await publishRowToSelectedChannel(row);
      },
      getPublishControl: (topic) => {
        const row = topic.payload as SheetRow | undefined;
        if (!row) {
          return { visible: false, mode: 'publish' as const, disabled: true, busy: false };
        }
        const st = getNormalizedRowStatus(row.status);
        const draftReady = shouldShowDraftedQueueActions(row);
        if (st === 'blocked' || (st === 'pending' && !draftReady)) {
          return { visible: false, mode: 'publish' as const, disabled: true, busy: false };
        }
        const publishKey = buildRowActionKey('publish', row);
        const busy = actionLoading === publishKey;
        if (st === 'published') {
          return {
            visible: true,
            mode: 'republish' as const,
            disabled: actionLoading !== null,
            busy,
          };
        }
        if (draftReady || st === 'approved') {
          const scheduled = rowMatchesPendingScheduledPublish(
            row,
            pendingScheduledPublish,
            effectiveChannel(row, selectedChannel),
          );
          return {
            visible: true,
            mode: 'publish' as const,
            disabled: actionLoading !== null || scheduled,
            busy,
            disabledReason: scheduled
              ? 'Already scheduled for this time — cancel in the delivery panel or change the schedule in Edit.'
              : actionLoading !== null
                ? 'Another action is in progress.'
                : undefined,
          };
        }
        return { visible: false, mode: 'publish' as const, disabled: true, busy: false };
      },
    }),
    [
      selectedChannel,
      onBulkSetChannel,
      onOpenTopicReview,
      publishRowToSelectedChannel,
      republishRowToSelectedChannel,
      actionLoading,
      pendingScheduledPublish,
      session.config.hasGenerationWorker,
      onGenerationWorkerDraft,
      resetGenWorkerForm,
      setGenWorkerDialogRow,
    ],
  );

  const hideListChrome = Boolean(onCreateFirstPost) && (rows.length === 0 || firstPostStage !== 'idle');

  return (
    <div className="flex flex-col gap-4">
      <p className="sr-only" role="status" aria-live="polite">
        {actionLoading !== null || bulkBusy || genWorkerBusy ? 'Working on your request…' : ''}
      </p>
      {/* Nothing to filter or lay out until the first topic exists (the first-post CTA takes over). */}
      <div className={cn('flex items-center justify-between gap-2', hideListChrome && 'hidden')}>
        <div
          className="flex min-w-0 flex-1 flex-nowrap gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent)]"
          role="group"
          aria-label="Filter topics by status"
        >
          {filterOptions.map((option) => (
            <ChipToggle
              key={`chip-${option.value}`}
              type="button"
              selected={statusFilter === option.value}
              onClick={() => setStatusFilter(option.value)}
              className="shrink-0 whitespace-nowrap"
            >
              {option.label}
              {queueCounts[option.value] > 0 && (
                <span className="ml-1 rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-violet-700 leading-none">
                  {queueCounts[option.value]}
                </span>
              )}
            </ChipToggle>
          ))}
        </div>
        <div
          role="tablist"
          aria-label="Topics layout"
          className="flex shrink-0 rounded-lg border border-violet-200/70 bg-white/60 p-0.5 shadow-sm"
        >
          {(
            [
              { mode: 'list', label: 'List', Icon: LayoutList },
              { mode: 'calendar', label: 'Calendar', Icon: CalendarDays },
            ] as const
          ).map(({ mode, label, Icon }) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={topicsViewMode === mode}
              aria-label={label}
              title={label}
              onClick={() => setTopicsViewMode(mode)}
              className={cn(
                'flex min-h-9 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors duration-150 cursor-pointer',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/50',
                topicsViewMode === mode ? 'bg-primary text-white shadow-sm' : 'text-muted hover:text-ink',
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
            </button>
          ))}
        </div>
      </div>

      {selectedTopicIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-violet-200 bg-violet-50/80 px-3 py-2">
          <span className="text-xs font-semibold text-violet-800">{selectedTopicIds.size} selected</span>
          <button
            type="button"
            onClick={() => setSelectedTopicIds(new Set())}
            aria-label="Clear selection"
            className="min-h-[44px] min-w-[44px] px-2 text-xs text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded"
          >
            Clear
          </button>
          <div className="ml-auto flex flex-wrap gap-1.5">
            <Button
              type="button"
              variant="secondary"
              disabled={bulkBusy}
              onClick={() => { setBulkDate(''); setBulkTime('09:00'); setBulkScheduleOpen(true); }}
              className="h-7 gap-1 rounded-lg px-2.5 text-xs font-semibold"
            >
              Set schedule
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={bulkBusy}
              onClick={() => { setBulkChannel(''); setBulkChannelOpen(true); }}
              className="h-7 gap-1 rounded-lg px-2.5 text-xs font-semibold"
            >
              Set channel
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={bulkBusy}
              onClick={() => { setBulkModel(''); setBulkModelOpen(true); }}
              className="h-7 gap-1 rounded-lg px-2.5 text-xs font-semibold"
            >
              Set AI model
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={bulkBusy}
              onClick={async () => {
                if (!window.confirm(`Delete ${selectedRows.length} topic(s)? This cannot be undone.`)) return;
                setBulkBusy(true);
                try {
                  await onBulkDelete(selectedRows);
                  setSelectedTopicIds(new Set());
                } finally {
                  setBulkBusy(false);
                }
              }}
              className="h-7 gap-1 rounded-lg px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 hover:text-rose-800"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              Delete
            </Button>
          </div>
        </div>
      )}

      <div>
        {rows.length === 0 && initialLoading && firstPostStage === 'idle' ? (
          <div
            className="glass-inset overflow-hidden rounded-2xl border border-violet-200/50 shadow-sm"
            role="status"
            aria-label="Loading topics"
            data-testid="queue-loading"
          >
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex animate-pulse items-center gap-3 border-b border-violet-100/60 px-4 py-4 last:border-b-0">
                <div className="size-4 rounded bg-violet-100" />
                <div className="h-5 w-16 rounded-full bg-violet-100" />
                <div className="h-4 flex-1 rounded bg-violet-100/80" />
                <div className="hidden h-4 w-24 rounded bg-violet-100/70 md:block" />
              </div>
            ))}
          </div>
        ) : onCreateFirstPost && (rows.length === 0 || firstPostStage !== 'idle') ? (
          <FirstPostCta
            onCreateFirstPost={onCreateFirstPost}
            stage={firstPostStage}
            willGenerate={Boolean(session.config.hasGenerationWorker)}
          />
        ) : filteredRows.length === 0 ? (
          <div className="glass-panel rounded-2xl border border-dashed border-violet-200/50 px-6 py-16 text-center">
            <div className="glass-inset mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full text-muted">
              <Bot className="h-6 w-6" strokeWidth={1.5} />
            </div>
            <p className="text-base font-semibold text-ink">
              {rows.length === 0 ? 'No topics yet' : `No ${statusFilter === 'all' ? '' : statusFilter} topics`}
            </p>
            {rows.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Type an idea in the Add topic box at the top, then generate a draft.</p>
            ) : null}
          </div>
        ) : topicsViewMode === 'calendar' ? (
          topicsWithCalendarDate.length === 0 ? (
            <div className="glass-panel rounded-2xl border border-dashed border-violet-200/50 px-6 py-14 text-center">
              <div className="glass-inset mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full text-muted">
                <CalendarDays className="h-6 w-6" strokeWidth={1.5} />
              </div>
              <p className="text-base font-semibold text-ink">Nothing scheduled on the calendar yet</p>
              <p className="mt-2 text-sm text-muted">
                Switch to list view and set a date and post time for topics, or relax your status filter.
              </p>
            </div>
          ) : (
            <div className="glass-inset overflow-visible rounded-2xl border border-violet-200/50 shadow-sm">
              <ContentScheduleCalendar
                topics={calendarTopics}
                rescheduleConfirm
                onRescheduleCommit={onCalendarRescheduleCommit}
                onTopicPatch={handleCalendarTopicPatch}
                onTopicDelete={handleCalendarDelete}
                topicEventModalActions={calendarTopicEventActions}
                onTopicActivate={(topic) => {
                  const payload = topic.payload as SheetRow | undefined;
                  if (payload) onSelectTopicRow(payload);
                }}
                selectedTopicIds={selectedTopicIds}
                onTopicSelectionToggle={toggleTopicSelectionById}
                initialView="month-grid"
                disablePastDates
                teleportDatePicker
                className="csc-compact csc-topics-queue"
              />
            </div>
          )
        ) : (
          <div
            className="glass-inset custom-scrollbar @container scroll-mt-24 overflow-x-hidden rounded-2xl border border-violet-200/50 shadow-sm"
            role="list"
            aria-label="Topics list"
          >
            {/* Select-all bar */}
            <div className="flex items-center gap-x-3 border-b border-violet-200/60 bg-slate-50/70 px-4 py-2">
              <div className="w-6 shrink-0">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleAll}
                  className="size-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  aria-label="Select all topics"
                />
              </div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted/70">
                {filteredRows.length} {filteredRows.length === 1 ? 'topic' : 'topics'}
              </span>
            </div>

            {filteredRows.map((row, rowIndex) => {
              const normalizedStatus = getNormalizedRowStatus(row.status);
              const showDraftActions = shouldShowDraftedQueueActions(row);
              const dateRaw = row.date?.trim() ?? '';
              const dateLabel = formatQueueDate(dateRaw);
              const actionTopic = topicLabelForQueueActions(row.topic);
              const topicTitleFull = (row.topic || '').trim().split(/\r?\n/)[0]?.trim().replace(/\s+/g, ' ') ?? '';
              const rowChannel = effectiveChannel(row, selectedChannel);
              const topicIdKey = String(row.topicId ?? '').trim();
              const draftDispatchSentBusy = topicIdKey !== '' && draftDispatchPendingTopicIds.includes(topicIdKey);
              const draftActionKey = buildRowActionKey('draft', row);
              const draftButtonBusy = actionLoading === draftActionKey || draftDispatchSentBusy;
              const isSelected =
                selectedTopicId !== null && String(row.topicId).trim() === String(selectedTopicId).trim();
              return (
                <div
                  key={`${row.sourceSheet}-${row.rowIndex}-${row.topic}`}
                  role="listitem"
                  data-queue-row-id={topicRowElementId(row)}
                  tabIndex={0}
                  aria-label={`Topic: ${row.topic}`}
                  aria-current={isSelected ? 'true' : undefined}
                  className={cn(
                    'group relative flex cursor-pointer flex-wrap items-start gap-x-3 gap-y-2 border-b border-violet-100/60 px-4 py-3 transition-colors duration-200 last:border-b-0 @xl:flex-nowrap @xl:items-center',
                    'hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 focus-visible:ring-inset',
                    rowIndex % 2 === 1 && !isSelected && 'bg-violet-50/30',
                    isSelected
                      ? 'bg-primary/[0.06] hover:bg-primary/[0.08] before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:rounded-r-full before:bg-primary'
                      : '',
                  )}
                  onClick={() => onSelectTopicRow(row)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectTopicRow(row);
                    }
                  }}
                >
                  {/* Checkbox column */}
                  <div className="flex h-6 w-6 shrink-0 items-center @xl:h-auto">
                    <input
                      type="checkbox"
                      checked={selectedTopicIds.has(getTopicId(row))}
                      onChange={(e) => { e.stopPropagation(); toggleRow(row); }}
                      onClick={(e) => e.stopPropagation()}
                      className="size-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      aria-label={`Select ${row.topic}`}
                    />
                  </div>

                  {/* Topic + meta: flex-1 min-w-0, title clamps to 2 lines (1 when there is room) */}
                  <div className="min-w-0 flex-1 basis-0">
                    <p
                      className="line-clamp-2 break-words text-sm font-medium leading-snug text-ink @xl:line-clamp-1"
                      title={topicTitleFull || undefined}
                    >
                      {topicTitleFull || 'Untitled topic'}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Badge variant={getQueueStatusVariant(row.status)} size="sm">
                        {row.status || 'Pending'}
                      </Badge>
                      <span className="inline-flex items-center gap-1 rounded-full bg-white/70 px-1.5 py-0.5 text-[11px] font-medium text-ink/80 ring-1 ring-violet-200/60">
                        <ChannelIcon channel={rowChannel} />
                        {getChannelLabel(rowChannel)}
                      </span>
                      {dateRaw || row.postTime?.trim() ? (
                        <span className="text-[11px] tabular-nums text-muted" title={row.postTime?.trim() || dateRaw}>
                          {dateRaw ? dateLabel : ''}
                          {row.postTime?.trim()
                            ? `${dateRaw ? ' · ' : ''}${dateRaw ? formatQueuePostTime(row.postTime.trim()) : row.postTime.trim()}`
                            : ''}
                        </span>
                      ) : (
                        <span className="text-[11px] text-muted">Not scheduled</span>
                      )}
                    </div>
                  </div>

                  {/* Actions — always visible (no hover gating, no layout shift on selection) */}
                  <div className="flex shrink-0 items-center justify-end gap-1.5 @max-xl:order-3 @max-xl:w-full">
                    {normalizedStatus === 'pending' && !showDraftActions ? (
                      <>
                        {session.config.hasGenerationWorker && onGenerationWorkerDraft ? (
                          <Button
                            type="button"
                            variant="primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              resetGenWorkerForm();
                              setGenWorkerDialogRow(row);
                            }}
                            disabled={actionLoading !== null || genWorkerBusy}
                            aria-label={`AI generate draft for ${actionTopic}`}
                            title="Generate draft with AI generation worker"
                            className={rowActionClass}
                          >
                            <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            <span>AI Draft</span>
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              void triggerRowGithubAction(row, 'draft');
                            }}
                            disabled={
                              actionLoading !== null ||
                              draftDispatchSentBusy ||
                              !session.config.githubRepo ||
                              !session.config.hasGitHubToken
                            }
                            aria-busy={draftButtonBusy}
                            title={
                              !session.config.githubRepo || !session.config.hasGitHubToken
                                ? 'Configure GitHub repo and token in Settings to enable drafting'
                                : draftDispatchSentBusy
                                  ? 'Draft job sent — GitHub is generating; use Refresh until this row shows Drafted'
                                  : actionLoading === draftActionKey
                                    ? 'Sending draft request…'
                                    : 'Generate draft'
                            }
                            aria-label={`Generate draft for ${actionTopic}`}
                            className={rowActionClass}
                          >
                            {draftButtonBusy ? (
                              <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                            ) : (
                              <PenLine className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            )}
                            <span>{draftButtonBusy ? 'Drafting…' : 'Draft'}</span>
                          </Button>
                        )}
                      </>
                    ) : null}

                    {showDraftActions ? (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenTopicReview(row);
                          }}
                          title="Edit draft — updates this row (published topics get a new sheet copy when edited)"
                          aria-label={`Edit draft: ${actionTopic}`}
                          className={cn(rowActionClass, 'border-primary/25 shadow-sm')}
                        >
                          <FileEdit className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span>Edit</span>
                        </Button>
                        <Button
                          type="button"
                          variant="primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            void publishRowToSelectedChannel(row);
                          }}
                          disabled={actionLoading !== null || rowHasActiveScheduledPublish(row)}
                          title={
                            rowHasActiveScheduledPublish(row)
                              ? 'Already scheduled for this time — cancel in the delivery panel or change the schedule in Edit.'
                              : 'Publish to the selected channel (approve in the editor first if you have not yet)'
                          }
                          aria-label={`Publish ${actionTopic} to channel`}
                          className={rowActionClass}
                        >
                          {actionLoading === buildRowActionKey('publish', row) ? (
                            <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                          ) : (
                            <Send className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          )}
                          <span>Publish</span>
                        </Button>
                      </>
                    ) : null}

                    {normalizedStatus === 'approved' || normalizedStatus === 'published' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenTopicReview(row);
                        }}
                        title="Edit schedule or content"
                        aria-label={`Edit schedule or content: ${actionTopic}`}
                        className={cn(rowActionClass, 'border-primary/25 shadow-sm')}
                      >
                        <FileEdit className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span>Edit</span>
                      </Button>
                    ) : null}

                    {normalizedStatus === 'approved' ? (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={(e) => {
                          e.stopPropagation();
                          void publishRowToSelectedChannel(row);
                        }}
                        disabled={actionLoading !== null || rowHasActiveScheduledPublish(row)}
                        title={
                          rowHasActiveScheduledPublish(row)
                            ? 'Already scheduled for this time — cancel in the delivery panel or change the schedule in Edit.'
                            : 'Publish'
                        }
                        aria-label={`Publish ${actionTopic} to channel`}
                        className={rowActionClass}
                      >
                        {actionLoading === buildRowActionKey('publish', row) ? (
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                        ) : (
                          <Send className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        )}
                        <span>Publish</span>
                      </Button>
                    ) : null}

                    {normalizedStatus === 'published' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={(e) => {
                          e.stopPropagation();
                          void republishRowToSelectedChannel(row);
                        }}
                        disabled={actionLoading !== null}
                        title="Republish to channel"
                        aria-label={`Republish ${actionTopic} to channel`}
                        className={cn(rowActionClass, 'border-primary/25 shadow-sm')}
                      >
                        {actionLoading === buildRowActionKey('publish', row) ? (
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                        ) : (
                          <RotateCw className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        )}
                        <span>Republish</span>
                      </Button>
                    ) : null}
                  </div>

                  {/* Delete column */}
                  <div className="flex shrink-0 items-center justify-end @max-xl:order-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteTopic(row);
                      }}
                      disabled={deletingRowIndex === row.rowIndex}
                      title="Delete topic"
                      aria-label={`Delete topic: ${actionTopic}`}
                      className={iconBtn}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bulk: Set Schedule */}
      <Dialog open={bulkScheduleOpen} onOpenChange={setBulkScheduleOpen}>
        <DialogContent className="sm:max-w-sm" showCloseButton>
          <DialogHeader>
            <DialogTitle>Set schedule for {selectedRows.length} topic(s)</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-1">
            <div>
              <label htmlFor="bulk-schedule-date" className="mb-1 block text-xs font-medium text-slate-700">Date</label>
              <Input id="bulk-schedule-date" type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} className="h-9" />
            </div>
            <div>
              <label htmlFor="bulk-schedule-time" className="mb-1 block text-xs font-medium text-slate-700">Time</label>
              <Input id="bulk-schedule-time" type="time" value={bulkTime} onChange={(e) => setBulkTime(e.target.value)} className="h-9" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkScheduleOpen(false)}>Cancel</Button>
            <Button
              disabled={bulkBusy || !bulkDate}
              onClick={async () => {
                setBulkBusy(true);
                try {
                  await onBulkSetSchedule(selectedRows, bulkDate, bulkTime);
                  setSelectedTopicIds(new Set());
                  setBulkScheduleOpen(false);
                } finally {
                  setBulkBusy(false);
                }
              }}
            >
              {bulkBusy ? 'Applying…' : 'Apply'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk: Set Channel */}
      <Dialog open={bulkChannelOpen} onOpenChange={setBulkChannelOpen}>
        <DialogContent className="sm:max-w-sm" showCloseButton>
          <DialogHeader>
            <DialogTitle>Set channel for {selectedRows.length} topic(s)</DialogTitle>
          </DialogHeader>
          <div className="py-1">
            <Select value={bulkChannel} onValueChange={(v) => setBulkChannel(v ?? '')}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue placeholder="Choose channel…" />
              </SelectTrigger>
              <SelectContent>
                {CHANNEL_OPTIONS.map((c) => (
                  <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkChannelOpen(false)}>Cancel</Button>
            <Button
              disabled={bulkBusy || !bulkChannel}
              onClick={async () => {
                setBulkBusy(true);
                try {
                  await onBulkSetChannel(selectedRows, bulkChannel);
                  setSelectedTopicIds(new Set());
                  setBulkChannelOpen(false);
                } finally {
                  setBulkBusy(false);
                }
              }}
            >
              {bulkBusy ? 'Applying…' : 'Apply'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk: Set AI Model */}
      <Dialog open={bulkModelOpen} onOpenChange={setBulkModelOpen}>
        <DialogContent className="sm:max-w-sm" showCloseButton>
          <DialogHeader>
            <DialogTitle>Set AI model for {selectedRows.length} topic(s)</DialogTitle>
          </DialogHeader>
          <div className="py-1">
            <Select value={bulkModel} onValueChange={(v) => setBulkModel(v ?? '')}>
              <SelectTrigger className="h-9 text-sm">
                <SelectValue placeholder="Choose model…" />
              </SelectTrigger>
              <SelectContent className="max-w-[min(100vw-1.5rem,28rem)]">
                {availableModels.map((m) => (
                  <SelectItem key={m.value} value={m.value} className="items-start py-2">
                    <span className="whitespace-normal leading-snug">{m.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkModelOpen(false)}>Cancel</Button>
            <Button
              disabled={bulkBusy || !bulkModel}
              onClick={async () => {
                setBulkBusy(true);
                try {
                  await onBulkSetModel(selectedRows, bulkModel);
                  setSelectedTopicIds(new Set());
                  setBulkModelOpen(false);
                } finally {
                  setBulkBusy(false);
                }
              }}
            >
              {bulkBusy ? 'Applying…' : 'Apply'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Generation worker draft dialog */}
      <Dialog
        open={genWorkerDialogRow !== null}
        onOpenChange={(open) => {
          if (!open && !genWorkerBusy) {
            resetGenWorkerForm();
            setGenWorkerDialogRow(null);
          }
        }}
      >
        <DialogContent
          aria-describedby="gen-worker-dialog-desc"
          className="flex max-h-[min(92vh,680px)] w-full max-w-lg flex-col gap-0 overflow-hidden border border-border-strong/80 bg-white/95 p-0 shadow-glass ring-1 ring-primary/10 backdrop-blur-xl sm:rounded-2xl"
        >
          {/* Header */}
          <DialogHeader className="shrink-0 border-b border-border bg-gradient-to-br from-violet-50/95 via-fuchsia-50/35 to-white px-5 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/18 shadow-[0_1px_0_rgba(255,255,255,0.75)_inset] ring-1 ring-primary/15">
                <Bot className="h-[18px] w-[18px] text-primary" aria-hidden />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-base font-semibold leading-tight text-ink">
                  Generate AI Draft
                </DialogTitle>
                {genWorkerDialogRow?.topic && (
                  <p className="mt-0.5 truncate text-xs text-muted" title={genWorkerDialogRow.topic}>
                    {genWorkerDialogRow.topic}
                  </p>
                )}
              </div>
            </div>
          </DialogHeader>

          {/* Scrollable body */}
          <div className="custom-scrollbar flex-1 overflow-y-auto bg-gradient-to-b from-white to-violet-50/25 px-5 py-4">
            <p id="gen-worker-dialog-desc" className="mb-4 text-xs leading-relaxed text-muted sm:text-sm">
              All fields are optional. Use the tags under each field or type your own. Leave everything blank
              for workspace defaults.
            </p>
            <div className="flex flex-col gap-4">
              <GenWorkerDraftField
                label="Audience"
                placeholder="e.g. senior engineers, startup founders"
                chips={gwAudienceChips}
                onAddChip={(v) => setGwAudienceChips((prev) => (prev.includes(v) ? prev : [...prev, v]))}
                onRemoveChip={(v) => setGwAudienceChips((prev) => prev.filter((x) => x !== v))}
                freeValue={gwAudience}
                onFreeChange={setGwAudience}
                suggestions={audienceSuggestions}
                disabled={genWorkerBusy}
              />
              <GenWorkerDraftField
                label="Tone"
                placeholder="e.g. conversational, authoritative, witty"
                chips={gwToneChips}
                onAddChip={(v) => setGwToneChips((prev) => (prev.includes(v) ? prev : [...prev, v]))}
                onRemoveChip={(v) => setGwToneChips((prev) => prev.filter((x) => x !== v))}
                freeValue={gwTone}
                onFreeChange={setGwTone}
                suggestions={toneSuggestions}
                disabled={genWorkerBusy}
              />
              <GenWorkerDraftField
                label="Call to action"
                placeholder="e.g. follow for more, share your thoughts"
                chips={gwCtaChips}
                onAddChip={(v) => setGwCtaChips((prev) => (prev.includes(v) ? prev : [...prev, v]))}
                onRemoveChip={(v) => setGwCtaChips((prev) => prev.filter((x) => x !== v))}
                freeValue={gwCta}
                onFreeChange={setGwCta}
                suggestions={ctaSuggestions}
                disabled={genWorkerBusy}
              />
              <GenWorkerDraftField
                label="Additional constraints"
                placeholder="e.g. keep under 300 words, include a statistic"
                chips={gwConstraintsChips}
                onAddChip={(v) => setGwConstraintsChips((prev) => (prev.includes(v) ? prev : [...prev, v]))}
                onRemoveChip={(v) => setGwConstraintsChips((prev) => prev.filter((x) => x !== v))}
                freeValue={gwConstraints}
                onFreeChange={setGwConstraints}
                suggestions={constraintsSuggestions}
                disabled={genWorkerBusy}
                multiline
                freeRows={2}
              />
            </div>

            {/* Factual checkbox */}
            <div className="mt-4 rounded-xl border border-primary/22 bg-primary/[0.07] px-3.5 py-3 shadow-[0_1px_0_rgba(255,255,255,0.65)_inset]">
              <label
                className="flex cursor-pointer select-none items-center gap-2.5 text-sm font-medium text-ink transition-colors duration-200 hover:text-ink-hover"
                htmlFor="factual-checkbox"
              >
                <input
                  id="factual-checkbox"
                  type="checkbox"
                  checked={gwFactual}
                  onChange={(e) => setGwFactual(e.target.checked)}
                  disabled={genWorkerBusy}
                  className="h-4 w-4 shrink-0 cursor-pointer rounded border border-primary/35 bg-white accent-primary transition-colors duration-200 hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
                />
                <span>Factual / data-driven post (optional)</span>
              </label>
              <p className="mt-1.5 pl-[1.375rem] text-[11px] leading-relaxed text-muted sm:text-xs">
                Instructs the AI to prioritise accuracy and cite sources or data points where relevant.
              </p>
            </div>
          </div>

          {/* Footer: reset DialogFooter negative margins when content uses p-0 */}
          <DialogFooter className="mx-0 mb-0 mt-0 shrink-0 flex flex-row flex-wrap items-center justify-end gap-2 border-t border-border bg-gradient-to-t from-violet-50/80 via-primary/[0.06] to-white px-5 py-3.5 sm:flex-nowrap">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                resetGenWorkerForm();
                setGenWorkerDialogRow(null);
              }}
              disabled={genWorkerBusy}
              className="h-9 min-h-9 w-full min-w-0 border border-primary/40 bg-white/90 shadow-sm transition-colors duration-200 hover:bg-violet-50/80 sm:w-auto sm:min-w-[9.5rem]"
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={genWorkerBusy}
              onClick={() => void handleGenWorkerSubmit()}
              className="h-9 min-h-9 w-full min-w-0 gap-1.5 shadow-card transition-all duration-200 hover:brightness-[1.03] sm:w-auto sm:min-w-[9.5rem]"
            >
              {genWorkerBusy ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  Generating…
                </>
              ) : (
                <>
                  <Bot className="h-3.5 w-3.5" aria-hidden />
                  Generate Draft
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, RotateCw, Send, Trash2, Bot, PenLine, FileEdit, LayoutList, CalendarDays, Eye, MoreHorizontal } from 'lucide-react';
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
import { effectiveChannel, parseTopicDeliveryChannel } from '@/lib/topicEffectivePrefs';
import { topicRowElementId } from '../../../features/topic-navigation/utils/topicRoute';
import { filterOptions } from '../constants';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { ChipToggle } from '@/components/ui/ChipToggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { type PendingScheduledPublish, rowMatchesPendingScheduledPublish } from '@/features/scheduled-publish';
import { type ChannelId, CHANNEL_OPTIONS, getChannelLabel } from '@/integrations/channels';
import { topicLabelForQueueActions } from '../../../lib/topicDisplay';
import {
  ContentScheduleCalendar,
  deriveCalendarFieldsFromSheetRow,
  isLocalScheduleInPast,
  localDateIsoToday,
  sheetRowsToCalendarTopics,
  type CalendarTopic,
  type TopicEventModalActions,
  type TopicRescheduleCommitPayload,
} from '@/features/content-schedule-calendar';
import { FirstPostCta } from '@/features/onboarding/FirstPostCta';
import { GenWorkerDraftField } from '@/features/ai-draft/GenWorkerDraftField';
import {
  getAudienceSuggestions,
  getConstraintsSuggestions,
  getCtaSuggestions,
  getToneSuggestions,
  mergeCommaParts,
  mergeConstraintParts,
} from '@/features/ai-draft/genWorkerDraftSuggestions';

const primaryRowActionClass =
  'min-h-[44px] shrink-0 gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:min-h-9';

const overflowTriggerClass =
  'min-h-[44px] min-w-[44px] shrink-0 cursor-pointer rounded-lg text-muted hover:bg-violet-100/60 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 sm:min-h-9 sm:min-w-9 data-[popup-open]:bg-violet-100/70 data-[popup-open]:text-ink';

/** Disabled menu items stay hoverable so the native tooltip can explain why they are off. */
const menuItemClass = 'data-disabled:pointer-events-auto';

function firstTopicLine(topic: string): string {
  return (topic || '').trim().split(/\r?\n/)[0]?.trim().replace(/\s+/g, ' ') ?? '';
}

export function DashboardQueue({
  setStatusFilter,
  statusFilter,
  queueCounts,
  filteredRows,
  rows,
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
  queueLoading = false,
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
  /** True while the first topics fetch is in flight (avoids flashing the empty state). */
  queueLoading?: boolean;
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
      <div className={cn('flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between', hideListChrome && 'hidden')}>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Filter topics by status"
        >
          {filterOptions.map((option) => (
            <ChipToggle
              key={`chip-${option.value}`}
              type="button"
              selected={statusFilter === option.value}
              onClick={() => setStatusFilter(option.value)}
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
          <button
            type="button"
            role="tab"
            aria-selected={topicsViewMode === 'list'}
            onClick={() => setTopicsViewMode('list')}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors duration-150 cursor-pointer',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/50',
              topicsViewMode === 'list'
                ? 'bg-primary text-white shadow-sm'
                : 'text-muted hover:text-ink',
            )}
          >
            <LayoutList className="h-3.5 w-3.5" aria-hidden />
            List
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={topicsViewMode === 'calendar'}
            onClick={() => setTopicsViewMode('calendar')}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors duration-150 cursor-pointer',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/50',
              topicsViewMode === 'calendar'
                ? 'bg-primary text-white shadow-sm'
                : 'text-muted hover:text-ink',
            )}
          >
            <CalendarDays className="h-3.5 w-3.5" aria-hidden />
            Calendar
          </button>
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
        {rows.length === 0 && queueLoading && firstPostStage === 'idle' ? (
          <div
            className="glass-panel rounded-2xl px-6 py-16 text-center text-sm text-muted"
            role="status"
            data-testid="queue-loading"
          >
            Loading your topics…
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
              <p className="mt-2 text-sm text-muted">Use the bar at the top to add your first topic.</p>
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
          <div className="glass-inset custom-scrollbar scroll-mt-24 overflow-x-hidden rounded-2xl border border-violet-200/50 shadow-sm">
            {/* Column header */}
            <div className="flex items-center gap-x-2 border-b border-violet-200/60 bg-slate-50/70 px-3 py-2 sm:gap-x-3 sm:px-4">
              <div className="flex w-6 shrink-0 items-center">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleAll}
                  className="size-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  aria-label="Select all topics"
                />
              </div>
              <div className="min-w-0 flex-1 px-1" aria-hidden="true">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">Topic</span>
              </div>
              <div className="hidden w-[8.5rem] shrink-0 pr-3 text-right sm:block" aria-hidden="true">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">Date</span>
              </div>
              <div className="w-[9rem] shrink-0 text-right md:w-[13.5rem]" aria-hidden="true">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">Actions</span>
              </div>
            </div>

            <div role="list" aria-label="Topics list">
            {filteredRows.map((row, rowIndex) => {
              const normalizedStatus = getNormalizedRowStatus(row.status);
              const showDraftActions = shouldShowDraftedQueueActions(row);
              const dateRaw = row.date?.trim() ?? '';
              const dateLabel = formatQueueDate(dateRaw);
              const actionTopic = topicLabelForQueueActions(row.topic);
              const topicLine = firstTopicLine(row.topic);
              const hasTitle = topicLine !== '';
              const topicIdKey = String(row.topicId ?? '').trim();
              const draftDispatchSentBusy = topicIdKey !== '' && draftDispatchPendingTopicIds.includes(topicIdKey);
              const draftActionKey = buildRowActionKey('draft', row);
              const draftButtonBusy = actionLoading === draftActionKey || draftDispatchSentBusy;
              const publishBusy = actionLoading === buildRowActionKey('publish', row);
              const isSelected =
                selectedTopicId !== null && String(row.topicId).trim() === String(selectedTopicId).trim();
              const scheduledActive = rowHasActiveScheduledPublish(row);
              const channelOverride = parseTopicDeliveryChannel(row.topicDeliveryChannel);

              const canPublish = showDraftActions || normalizedStatus === 'approved';
              const canRepublish = normalizedStatus === 'published';
              const canDraft = normalizedStatus === 'pending' && !showDraftActions;
              const useGenWorker = Boolean(session.config.hasGenerationWorker && onGenerationWorkerDraft);

              const publishDisabledReason = !hasTitle
                ? 'Add a topic title before publishing'
                : scheduledActive
                  ? 'Already scheduled for this time. Cancel it in the delivery panel or change the schedule in the editor.'
                  : actionLoading !== null
                    ? 'Another action is running. Wait for it to finish.'
                    : showDraftActions && normalizedStatus !== 'approved'
                      ? 'Publishes to the selected channel. Approve in the editor first if you have not yet.'
                      : 'Publish to the selected channel';
              const publishDisabled = !hasTitle || scheduledActive || actionLoading !== null;

              const draftDisabledReason = !hasTitle
                ? 'Add a topic title first'
                : useGenWorker
                  ? actionLoading !== null || genWorkerBusy
                    ? 'Another action is running. Wait for it to finish.'
                    : 'Generate a draft with AI'
                  : !session.config.githubRepo || !session.config.hasGitHubToken
                    ? 'Configure GitHub repo and token in Settings to enable drafting'
                    : draftDispatchSentBusy
                      ? 'Draft job sent. GitHub is generating; use Refresh until this row shows Drafted'
                      : actionLoading === draftActionKey
                        ? 'Sending draft request…'
                        : 'Generate draft';
              const draftDisabled =
                !hasTitle ||
                actionLoading !== null ||
                (useGenWorker
                  ? genWorkerBusy
                  : draftDispatchSentBusy || !session.config.githubRepo || !session.config.hasGitHubToken);

              const primaryLabel = showDraftActions ? 'Review' : canDraft || normalizedStatus === 'blocked' ? 'Open' : 'Edit';
              const primaryTitle = showDraftActions
                ? 'Review and edit the draft, then approve it'
                : normalizedStatus === 'approved' || normalizedStatus === 'published'
                  ? 'Edit schedule or content'
                  : 'Open the editor for this topic';

              const openEditor = () => {
                onSelectTopicRow(row);
                onOpenTopicReview(row);
              };

              const startDraft = () => {
                if (useGenWorker) {
                  resetGenWorkerForm();
                  setGenWorkerDialogRow(row);
                } else {
                  void triggerRowGithubAction(row, 'draft');
                }
              };
              /** One always-visible secondary action next to the primary button (md+; phones use the overflow menu). */
              const quickAction = canDraft ? 'draft' : normalizedStatus === 'approved' ? 'publish' : null;

              return (
                <div
                  key={`${row.sourceSheet}-${row.rowIndex}-${row.topic}`}
                  role="listitem"
                  data-queue-row-id={topicRowElementId(row)}
                  tabIndex={0}
                  aria-label={`Topic: ${actionTopic}. Press Enter to open the editor.`}
                  aria-current={isSelected ? 'true' : undefined}
                  className={cn(
                    'group relative flex cursor-pointer items-center gap-x-2 border-b border-violet-100/60 px-3 py-2.5 transition-colors duration-200 last:border-b-0 sm:gap-x-3 sm:px-4',
                    'hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 focus-visible:ring-inset',
                    rowIndex % 2 === 1 && !isSelected && 'bg-violet-50/30',
                    isSelected
                      ? 'bg-primary/[0.06] hover:bg-primary/[0.08] before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:rounded-r-full before:bg-primary'
                      : '',
                  )}
                  onClick={openEditor}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openEditor();
                    }
                  }}
                >
                  {/* Checkbox column (44px tap target via padding on the label) */}
                  <div className="flex w-6 shrink-0 items-center">
                    <input
                      type="checkbox"
                      checked={selectedTopicIds.has(getTopicId(row))}
                      onChange={(e) => { e.stopPropagation(); toggleRow(row); }}
                      onClick={(e) => e.stopPropagation()}
                      className="size-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      aria-label={`Select ${actionTopic}`}
                    />
                  </div>

                  {/* Title + status chips (single scrollable line) */}
                  <div className="flex min-w-0 flex-1 flex-col gap-1 px-1">
                    {hasTitle ? (
                      <p
                        className="line-clamp-2 break-words text-sm font-medium leading-snug text-ink sm:truncate sm:line-clamp-none"
                        title={row.topic.trim()}
                      >
                        {topicLine}
                      </p>
                    ) : (
                      <p className="text-sm font-medium italic leading-snug text-muted" title="This topic has no title yet. Open it to add one.">
                        Untitled topic
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Topic status">
                      <Badge variant={getQueueStatusVariant(row.status)} size="sm" className="shrink-0">
                        {row.status || 'Pending'}
                      </Badge>
                      {scheduledActive ? (
                        <Badge variant="info" size="sm" className="shrink-0">Scheduled</Badge>
                      ) : null}
                      {channelOverride ? (
                        <Badge variant="neutral" size="sm" className="shrink-0">{getChannelLabel(channelOverride)}</Badge>
                      ) : null}
                      {/* Mobile: date/time lives next to the status instead of its own column */}
                      {dateRaw || row.postTime?.trim() ? (
                        <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted sm:hidden">
                          {dateRaw ? dateLabel : ''}
                          {dateRaw && row.postTime?.trim() ? ` · ${formatQueuePostTime(row.postTime.trim())}` : row.postTime?.trim() ? row.postTime.trim() : ''}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Date column (sm and up) */}
                  <div className="hidden w-[8.5rem] shrink-0 flex-col items-end justify-center gap-0.5 pr-3 text-right sm:flex">
                    {dateRaw ? (
                      <span className="max-w-full truncate text-xs tabular-nums text-muted" title={dateRaw}>
                        {dateLabel}
                      </span>
                    ) : row.postTime?.trim() ? null : (
                      <span className="text-xs tabular-nums text-muted" aria-label="No date">—</span>
                    )}
                    {row.postTime?.trim() ? (
                      <span className="max-w-full truncate text-[11px] tabular-nums text-muted" title={row.postTime.trim()}>
                        {dateRaw ? formatQueuePostTime(row.postTime.trim()) : row.postTime.trim()}
                      </span>
                    ) : null}
                  </div>

                  {/* Actions: one always-visible primary button + overflow menu */}
                  <div className="flex w-[9rem] shrink-0 items-center justify-end gap-1 md:w-[13.5rem]">
                    <Button
                      type="button"
                      variant={showDraftActions ? 'primary' : 'secondary'}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditor();
                      }}
                      title={primaryTitle}
                      aria-label={`${primaryLabel}: ${actionTopic}`}
                      className={primaryRowActionClass}
                    >
                      <FileEdit className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      <span>{primaryLabel}</span>
                    </Button>

                    {quickAction === 'draft' ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={draftDisabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          startDraft();
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                        title={draftDisabledReason}
                        aria-label={`${useGenWorker ? 'Draft with AI' : 'Generate draft'}: ${actionTopic}`}
                        data-testid="row-quick-draft"
                        className={cn(primaryRowActionClass, 'max-md:hidden')}
                      >
                        {draftButtonBusy ? (
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                        ) : (
                          <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        )}
                        <span>{draftButtonBusy ? 'Drafting…' : 'AI Draft'}</span>
                      </Button>
                    ) : null}
                    {quickAction === 'publish' ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={publishDisabled}
                        onClick={(e) => {
                          e.stopPropagation();
                          void publishRowToSelectedChannel(row);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                        title={publishDisabledReason}
                        aria-label={`Publish now: ${actionTopic}`}
                        data-testid="row-quick-publish"
                        className={cn(primaryRowActionClass, 'max-md:hidden')}
                      >
                        {publishBusy ? (
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                        ) : (
                          <Send className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        )}
                        <span>{publishBusy ? 'Publishing…' : 'Publish'}</span>
                      </Button>
                    ) : null}

                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`More actions for ${actionTopic}`}
                            title="More actions"
                            className={overflowTriggerClass}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          />
                        }
                      >
                        {draftButtonBusy || publishBusy ? (
                          <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <MoreHorizontal className="h-4 w-4" aria-hidden />
                        )}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        className="min-w-56"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <DropdownMenuItem
                          className={cn(menuItemClass, 'max-lg:hidden')}
                          onClick={() => onSelectTopicRow(row)}
                        >
                          <Eye aria-hidden /> Preview in side panel
                        </DropdownMenuItem>
                        {canDraft ? (
                          <DropdownMenuItem
                            className={menuItemClass}
                            disabled={draftDisabled}
                            title={draftDisabledReason}
                            aria-label={`${useGenWorker ? 'AI generate draft' : 'Generate draft'} for ${actionTopic}`}
                            onClick={startDraft}
                          >
                            {useGenWorker ? <Bot aria-hidden /> : <PenLine aria-hidden />}
                            {draftButtonBusy ? 'Drafting…' : useGenWorker ? 'AI Draft…' : 'Generate draft'}
                          </DropdownMenuItem>
                        ) : null}
                        {canPublish ? (
                          <DropdownMenuItem
                            className={menuItemClass}
                            disabled={publishDisabled}
                            title={publishDisabledReason}
                            aria-label={`Publish ${actionTopic} to channel`}
                            onClick={() => void publishRowToSelectedChannel(row)}
                          >
                            <Send aria-hidden /> Publish
                          </DropdownMenuItem>
                        ) : null}
                        {canRepublish ? (
                          <DropdownMenuItem
                            className={menuItemClass}
                            disabled={actionLoading !== null}
                            title={actionLoading !== null ? 'Another action is running. Wait for it to finish.' : 'Republish to channel'}
                            aria-label={`Republish ${actionTopic} to channel`}
                            onClick={() => void republishRowToSelectedChannel(row)}
                          >
                            <RotateCw aria-hidden /> Republish
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          className={menuItemClass}
                          disabled={deletingRowIndex === row.rowIndex}
                          title="Delete topic"
                          aria-label={`Delete topic: ${actionTopic}`}
                          onClick={() => handleDeleteTopic(row)}
                        >
                          <Trash2 aria-hidden /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              );
            })}
            </div>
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

import { useCallback, useMemo, useState } from 'react';
import { Loader2, Sparkles, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CHANNEL_OPTIONS, type ChannelId } from '@/integrations/channels';
import { isAuthErrorMessage, type BackendApi, type BulkImportCampaignPostPayload } from '@/services/backendApi';
import { generateWeekPlan } from './weekPlanApi';
import {
  DEFAULT_WEEK_PLAN_DAYS,
  DEFAULT_WEEK_PLAN_TIME,
  MAX_WEEK_PLAN_DAYS,
  MIN_WEEK_PLAN_DAYS,
  clampDays,
  planItemsToRows,
  removeRow,
  rowsToImportPosts,
  toIsoDate,
  updateRow,
  validateRows,
  type WeekPlanRow,
} from './weekPlan';

interface WeekPlanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  idToken: string;
  api: BackendApi;
  hasSpreadsheet: boolean;
  onAuthExpired: () => void;
  onImported: (count: number) => void;
}

export function WeekPlanDialog({
  open,
  onOpenChange,
  idToken,
  api,
  hasSpreadsheet,
  onAuthExpired,
  onImported,
}: WeekPlanDialogProps) {
  const [theme, setTheme] = useState('');
  const [days, setDays] = useState(DEFAULT_WEEK_PLAN_DAYS);
  const [channels, setChannels] = useState<Set<ChannelId>>(new Set(['linkedin']));
  const [startDate, setStartDate] = useState(() => toIsoDate(new Date()));
  const [rows, setRows] = useState<WeekPlanRow[]>([]);
  const [autoSchedule, setAutoSchedule] = useState(true);
  const [time, setTime] = useState(DEFAULT_WEEK_PLAN_TIME);
  const [generating, setGenerating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  const errors = useMemo(() => validateRows(rows), [rows]);
  const hasErrors = Object.keys(errors).length > 0;

  const toggleChannel = useCallback((c: ChannelId) => {
    setChannels((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  }, []);

  const handleError = useCallback(
    (e: unknown, fallback: string) => {
      const msg = e instanceof Error ? e.message : fallback;
      if (isAuthErrorMessage(msg)) onAuthExpired();
      setError(msg);
    },
    [onAuthExpired],
  );

  const handleGenerate = useCallback(async () => {
    setError('');
    setGenerating(true);
    try {
      const chosen = [...channels];
      const items = await generateWeekPlan(idToken, { theme: theme.trim(), days, channels: chosen });
      const next = planItemsToRows(items, startDate, chosen[0]!);
      if (next.length === 0) throw new Error('No ideas came back. Try a more specific theme.');
      setRows(next);
    } catch (e) {
      handleError(e, 'Could not generate a plan.');
    } finally {
      setGenerating(false);
    }
  }, [channels, days, handleError, idToken, startDate, theme]);

  const handleImport = useCallback(async () => {
    if (hasErrors || rows.length === 0) return;
    setError('');
    setImporting(true);
    try {
      const posts = rowsToImportPosts(rows, { autoSchedule, time });
      // channel/postDate are part of the shared worker contract; the shared payload type may lag behind.
      const res = await api.bulkImportCampaign(idToken, posts as unknown as BulkImportCampaignPostPayload[]);
      onImported(res.imported);
      setRows([]);
      setTheme('');
      onOpenChange(false);
    } catch (e) {
      handleError(e, 'Import failed.');
    } finally {
      setImporting(false);
    }
  }, [api, autoSchedule, handleError, hasErrors, idToken, onImported, onOpenChange, rows, time]);

  const canGenerate = theme.trim().length > 0 && channels.size > 0 && !generating;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" showCloseButton>
        <DialogHeader>
          <DialogTitle>Plan a week of posts</DialogTitle>
          <DialogDescription>
            Describe a theme and we will suggest one post idea per day. Edit anything, then add them to your queue as drafts.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div>
            <label htmlFor="wp-theme" className="mb-1 block text-xs font-medium text-slate-700">
              Theme
            </label>
            <Input
              id="wp-theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              placeholder="e.g. Launching our new onboarding flow"
              maxLength={300}
              className="h-9"
            />
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label htmlFor="wp-days" className="mb-1 block text-xs font-medium text-slate-700">
                Days ({MIN_WEEK_PLAN_DAYS}-{MAX_WEEK_PLAN_DAYS})
              </label>
              <Input
                id="wp-days"
                type="number"
                min={MIN_WEEK_PLAN_DAYS}
                max={MAX_WEEK_PLAN_DAYS}
                value={days}
                onChange={(e) => setDays(clampDays(Number(e.target.value)))}
                className="h-9 w-24"
              />
            </div>
            <div>
              <label htmlFor="wp-start" className="mb-1 block text-xs font-medium text-slate-700">
                Start date
              </label>
              <Input
                id="wp-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-9"
              />
            </div>
          </div>
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-slate-700">Channels</legend>
            <div className="flex flex-wrap gap-2">
              {CHANNEL_OPTIONS.map((opt) => {
                const on = channels.has(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleChannel(opt.value)}
                    className={clsx(
                      'hit-44 rounded-full border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                      on ? 'border-primary bg-primary text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {channels.size === 0 ? <p className="mt-1 text-xs text-rose-700">Pick at least one channel.</p> : null}
          </fieldset>
          <div>
            <Button type="button" onClick={() => void handleGenerate()} disabled={!canGenerate}>
              {generating ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
              {rows.length > 0 ? 'Regenerate plan' : 'Generate plan'}
            </Button>
          </div>
        </div>

        {rows.length > 0 ? (
          <div className="grid gap-3">
            <div className="custom-scrollbar max-h-72 overflow-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <caption className="sr-only">Editable week plan</caption>
                <thead className="sticky top-0 bg-slate-50 text-slate-600">
                  <tr>
                    <th scope="col" className="px-2 py-2 font-semibold">Date</th>
                    <th scope="col" className="px-2 py-2 font-semibold">Title</th>
                    <th scope="col" className="px-2 py-2 font-semibold">Angle</th>
                    <th scope="col" className="px-2 py-2 font-semibold">Channel</th>
                    <th scope="col" className="px-2 py-2"><span className="sr-only">Remove</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.id} className="border-t border-slate-100 align-top">
                      <td className="px-2 py-1.5">
                        <Input
                          type="date"
                          aria-label={`Date for post ${i + 1}`}
                          value={r.date}
                          onChange={(e) => setRows((p) => updateRow(p, r.id, { date: e.target.value }))}
                          className="h-8 text-xs"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          aria-label={`Title for post ${i + 1}`}
                          aria-invalid={errors[r.id] ? true : undefined}
                          value={r.title}
                          onChange={(e) => setRows((p) => updateRow(p, r.id, { title: e.target.value }))}
                          className="h-8 min-w-[12rem] text-xs"
                        />
                        {errors[r.id] ? <p role="alert" className="mt-0.5 text-rose-700">{errors[r.id]}</p> : null}
                      </td>
                      <td className="px-2 py-1.5">
                        <Input
                          aria-label={`Angle for post ${i + 1}`}
                          value={r.angle}
                          onChange={(e) => setRows((p) => updateRow(p, r.id, { angle: e.target.value }))}
                          className="h-8 w-28 text-xs"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <select
                          aria-label={`Channel for post ${i + 1}`}
                          value={r.channel}
                          onChange={(e) => setRows((p) => updateRow(p, r.id, { channel: e.target.value as ChannelId }))}
                          className="h-8 rounded-md border border-slate-200 bg-white px-1.5 text-xs"
                        >
                          {CHANNEL_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove post ${i + 1}`}
                          onClick={() => setRows((p) => removeRow(p, r.id))}
                        >
                          <Trash2 className="size-3.5" aria-hidden />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={autoSchedule}
                  onChange={(e) => setAutoSchedule(e.target.checked)}
                  className="size-4 accent-primary"
                />
                Schedule each post at
              </label>
              <Input
                type="time"
                aria-label="Posting time"
                value={time}
                disabled={!autoSchedule}
                onChange={(e) => setTime(e.target.value)}
                className="h-8 w-28 text-xs"
              />
            </div>
            {!hasSpreadsheet ? (
              <p className="text-xs text-rose-700">Connect a spreadsheet in Settings before adding posts.</p>
            ) : null}
          </div>
        ) : null}

        {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}

        <DialogFooter className="border-0 bg-transparent mx-0 mb-0 p-0 sm:justify-end">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void handleImport()}
            disabled={rows.length === 0 || hasErrors || importing || !hasSpreadsheet}
          >
            {importing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
            {rows.length > 0 ? `Add ${rows.length} draft${rows.length === 1 ? '' : 's'} to queue` : 'Add to queue'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

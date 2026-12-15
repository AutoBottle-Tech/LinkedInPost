import { Check, Loader2, MinusCircle, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { getChannelLabel } from '@/integrations/channels';
import { failedChannels, type ChannelPublishResult } from '@/services/publishChannels';
import { friendlyError } from '@/features/review/context/friendlyError';

/** Per-channel outcome of a multi-channel publish with a retry-failed-only action. */
export function PublishResultsList({
  results,
  busy,
  onRetryFailed,
  onDismiss,
}: {
  results: ChannelPublishResult[];
  busy: boolean;
  onRetryFailed: () => void;
  onDismiss: () => void;
}) {
  if (results.length === 0) return null;
  const failed = failedChannels(results);
  return (
    <section aria-label="Publish results" data-testid="publish-results" className="rounded-xl border border-border bg-white/90 p-2.5 text-xs shadow-sm">
      <ul className="space-y-1" role="status" aria-live="polite">
        {results.map((r) => {
          const Icon = r.status === 'success' ? Check : r.status === 'failed' ? X : MinusCircle;
          const tone = r.status === 'success' ? 'text-emerald-700' : r.status === 'failed' ? 'text-red-700' : 'text-muted';
          const detail =
            r.status === 'success'
              ? r.deduped
                ? 'Already sent earlier, not posted twice'
                : r.deliveryMode === 'queued'
                  ? `Scheduled${r.scheduledTime ? ` for ${r.scheduledTime}` : ''}`
                  : 'Sent'
              : r.status === 'failed'
                ? friendlyError(new Error(r.error || 'Failed'), 'Could not publish.').description
                : r.error || 'Not sent';
          return (
            <li key={r.channel} data-status={r.status} className="flex items-start gap-2">
              <Icon className={cn('mt-0.5 size-3.5 shrink-0', tone)} aria-hidden />
              <span className="min-w-0">
                <span className="font-semibold text-ink">{getChannelLabel(r.channel)}</span>
                <span className="sr-only">{r.status === 'success' ? ': sent' : r.status === 'failed' ? ': failed' : ': not sent'}</span>
                <span className={tone}> · {detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-wrap gap-2">
        {failed.length > 0 ? (
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onRetryFailed} data-testid="retry-failed-channels" className="min-h-[44px] sm:min-h-9">
            {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden /> : <RotateCcw className="mr-1.5 size-3.5" aria-hidden />}
            Retry {failed.length === 1 ? getChannelLabel(failed[0]) : `${failed.length} failed channels`}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onDismiss} className="min-h-[44px] sm:min-h-9">
          Dismiss
        </Button>
      </div>
    </section>
  );
}

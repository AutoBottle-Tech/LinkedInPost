import { AlertTriangle, Check, Info, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ChecklistItem, ChecklistStatus } from '../publishReadiness';

const STATUS_META: Record<ChecklistStatus, { icon: typeof Check; text: string; sr: string }> = {
  ok: { icon: Check, text: 'text-emerald-700', sr: 'Ready' },
  warn: { icon: AlertTriangle, text: 'text-amber-700', sr: 'Warning' },
  fail: { icon: X, text: 'text-red-700', sr: 'Blocks publishing' },
  info: { icon: Info, text: 'text-muted', sr: 'Note' },
};

/** Collapsible pre-publish checklist (length, image, hashtags, alt text, connection). */
export function PublishChecklist({ items, channelLabel }: { items: ChecklistItem[]; channelLabel: string }) {
  const blocking = items.filter((i) => i.status === 'fail').length;
  const warnings = items.filter((i) => i.status === 'warn').length;
  const summary =
    blocking > 0
      ? `${blocking} to fix before publishing`
      : warnings > 0
        ? `Ready, ${warnings} suggestion${warnings === 1 ? '' : 's'}`
        : 'Ready to publish';
  return (
    <details
      open={blocking > 0 || warnings > 0}
      data-testid="publish-checklist"
      className="mt-2 shrink-0 rounded-xl border border-border bg-white/80 px-3 py-2 text-xs shadow-sm"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-md">
        <span>Publish checklist for {channelLabel}</span>
        <span
          data-testid="publish-checklist-summary"
          className={cn('font-bold', blocking > 0 ? 'text-red-700' : warnings > 0 ? 'text-amber-700' : 'text-emerald-700')}
        >
          {summary}
        </span>
      </summary>
      <ul className="mt-2 space-y-1">
        {items.map((item) => {
          const meta = STATUS_META[item.status];
          const Icon = meta.icon;
          return (
            <li key={item.id} data-status={item.status} className="flex items-start gap-2">
              <Icon className={cn('mt-0.5 size-3.5 shrink-0', meta.text)} aria-hidden />
              <span className="sr-only">{meta.sr}: </span>
              <span className="min-w-0">
                <span className="font-semibold text-ink">{item.label}</span>
                <span className="text-muted"> · {item.detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

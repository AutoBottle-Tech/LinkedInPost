import { useSyncExternalStore } from 'react';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { dismissToast, getToastSnapshot, subscribeToasts } from './toast';

const ICONS = {
  success: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden />,
  info: <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden />,
  error: <XCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden />,
} as const;

export function ToastHost() {
  const list = useSyncExternalStore(subscribeToasts, getToastSnapshot, getToastSnapshot);

  if (list.length === 0) return null;
  return (
    <div
      className="pointer-events-none fixed bottom-4 right-4 z-[200] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      data-testid="toast-host"
    >
      {list.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-border bg-white px-3.5 py-3 text-sm shadow-lg"
        >
          {ICONS[t.kind]}
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink">{t.title}</p>
            {t.description ? <p className="mt-0.5 break-words text-xs leading-5 text-muted">{t.description}</p> : null}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            className="rounded p-0.5 text-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

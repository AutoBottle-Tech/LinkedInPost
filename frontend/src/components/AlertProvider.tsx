import { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { CheckCircle2, Info, AlertCircle, X } from 'lucide-react';
import { Dialog } from './Dialog';
import {
  Dialog as ShadcnDialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Button } from '@/components/ui/button';
import {
  AlertContext,
  type AlertOptions,
  type ConfirmOptions,
  type ErrorDialogOptions,
  type ToastOptions,
  type ToastTone,
} from './alertContext';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

const TOAST_ICON = { success: CheckCircle2, info: Info, error: AlertCircle } as const;
const TOAST_TONE_CLASS: Record<ToastTone, string> = {
  success: 'border-emerald-200 text-emerald-800',
  info: 'border-violet-200 text-ink',
  error: 'border-red-200 text-red-800',
};

export function AlertProvider({ children }: { children: ReactNode }) {
  const [alertState, setAlertState] = useState<{
    open: boolean;
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
    isConfirm: boolean;
  } | null>(null);
  const [errorState, setErrorState] = useState<{
    options: ErrorDialogOptions;
    resolve: () => void;
  } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);
  const toastTimers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const showAlert = useCallback((options: AlertOptions): Promise<void> => {
    return new Promise((resolve) => {
      setAlertState({
        open: true,
        options: {
          ...options,
          confirmLabel: 'OK',
        },
        resolve: () => resolve(),
        isConfirm: false,
      });
    });
  }, []);

  const showConfirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      setAlertState({
        open: true,
        options: {
          confirmLabel: 'Yes',
          cancelLabel: 'Cancel',
          ...options,
        },
        resolve,
        isConfirm: true,
      });
    });
  }, []);

  const showError = useCallback((options: ErrorDialogOptions): Promise<void> => {
    return new Promise((resolve) => {
      // One dialog at a time: a friendly error replaces any generic alert already on screen
      // (callers such as the dashboard queue may have raised an opaque one for the same failure).
      setAlertState((prev) => {
        prev?.resolve(false);
        return null;
      });
      setErrorState((prev) => {
        prev?.resolve();
        return { options, resolve: () => resolve() };
      });
    });
  }, []);

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer) clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    ({ message, tone = 'success', durationMs = 3500 }: ToastOptions) => {
      toastSeq.current += 1;
      const id = toastSeq.current;
      setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
      toastTimers.current.set(
        id,
        setTimeout(() => dismissToast(id), durationMs),
      );
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const contextValue = useMemo(
    () => ({
      showAlert,
      showConfirm,
      showError,
      showToast,
    }),
    [showAlert, showConfirm, showError, showToast],
  );

  const handleConfirm = () => {
    if (alertState) {
      alertState.resolve(true);
      setAlertState(null);
    }
  };

  const handleCancel = () => {
    if (alertState) {
      alertState.resolve(false);
      setAlertState(null);
    }
  };

  const closeError = () => {
    if (errorState) {
      errorState.resolve();
      setErrorState(null);
    }
  };

  return (
    <AlertContext.Provider value={contextValue}>
      {children}
      {alertState && (
        <Dialog
          open={alertState.open}
          title={alertState.options.title}
          description={alertState.options.description}
          confirmLabel={alertState.options.confirmLabel || 'OK'}
          cancelLabel={alertState.isConfirm ? alertState.options.cancelLabel || 'Cancel' : undefined}
          onConfirm={handleConfirm}
          onCancel={alertState.isConfirm ? handleCancel : handleConfirm}
        />
      )}
      {errorState && (
        <ShadcnDialog open onOpenChange={(isOpen) => !isOpen && closeError()}>
          <DialogContent
            showCloseButton
            className="glass-panel-strong sm:max-w-md bg-white/90 border-white/60 p-6 shadow-lift backdrop-blur-2xl"
          >
            <DialogHeader className="gap-0 text-left">
              <DialogTitle className="font-heading text-lg font-semibold text-ink">
                {errorState.options.title}
              </DialogTitle>
              <DialogDescription className="mt-2 text-sm leading-6 text-muted">
                {errorState.options.description}
              </DialogDescription>
            </DialogHeader>
            {errorState.options.details ? (
              <details className="mt-3 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs text-slate-600">
                <summary className="cursor-pointer select-none font-semibold text-slate-700">Details</summary>
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
                  {errorState.options.details}
                </pre>
              </details>
            ) : null}
            <DialogFooter className="mx-0 mb-0 mt-6 flex flex-col-reverse gap-2 rounded-xl border border-slate-200/80 bg-slate-50/95 p-4 shadow-inner sm:flex-row sm:flex-wrap sm:justify-end">
              <Button type="button" variant="outline" onClick={closeError} className="h-auto rounded-xl px-4 py-3 font-semibold">
                Close
              </Button>
              {(errorState.options.actions ?? []).map((action) => (
                <Button
                  key={action.label}
                  type="button"
                  variant={action.primary ? 'primary' : 'secondary'}
                  onClick={() => {
                    closeError();
                    void action.onClick();
                  }}
                  className="h-auto rounded-xl px-4 py-3 font-semibold"
                >
                  {action.label}
                </Button>
              ))}
            </DialogFooter>
          </DialogContent>
        </ShadcnDialog>
      )}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed bottom-4 right-4 z-[90] flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2"
      >
        {toasts.map((toast) => {
          const Icon = TOAST_ICON[toast.tone];
          return (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-center gap-2 rounded-xl border bg-white/95 px-3.5 py-2.5 text-sm font-semibold shadow-lg backdrop-blur-sm ${TOAST_TONE_CLASS[toast.tone]}`}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              <span>{toast.message}</span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => dismissToast(toast.id)}
                className="ml-1 rounded p-0.5 text-muted hover:text-ink"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </AlertContext.Provider>
  );
}

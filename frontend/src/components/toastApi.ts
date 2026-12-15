import { toast, dismissToast, type ToastKind } from '@/lib/toast';

export type { ToastKind };

export interface ShowToastOptions {
  /** Defaults to 'info'. Errors stay on screen longer and are announced assertively. */
  kind?: ToastKind;
  title: string;
  description?: string;
  /** Auto-dismiss delay in ms; 0 keeps the toast until dismissed. */
  durationMs?: number;
}

/**
 * Lightweight, non-blocking notification. Prefer this over `useAlert().showAlert` for
 * success / info messages that should not interrupt the user with a modal.
 * Returns an id that can be passed to {@link hideToast}.
 */
export function showToast({ kind = 'info', title, description, durationMs }: ShowToastOptions): number {
  return toast(kind, title, description, durationMs);
}

export function hideToast(id: number): void {
  dismissToast(id);
}

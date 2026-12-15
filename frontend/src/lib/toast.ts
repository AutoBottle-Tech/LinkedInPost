/**
 * Tiny non-blocking toast mechanism (no dependency). Call {@link toast} from anywhere; render
 * {@link ToastHost} once near the app root. Used for success / info notices that should not
 * interrupt the user with a modal dialog.
 */
export type ToastKind = 'success' | 'info' | 'error';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  title: string;
  description?: string;
}

type Listener = () => void;

let nextId = 1;
let items: ToastItem[] = [];
const listeners = new Set<Listener>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit() {
  for (const l of listeners) l();
}

export function dismissToast(id: number): void {
  const t = timers.get(id);
  if (t) clearTimeout(t);
  timers.delete(id);
  items = items.filter((i) => i.id !== id);
  emit();
}

export function toast(
  kind: ToastKind,
  title: string,
  description?: string,
  durationMs = kind === 'error' ? 8000 : 4500,
): number {
  const id = nextId++;
  items = [...items.slice(-3), { id, kind, title, description }];
  emit();
  if (durationMs > 0) {
    timers.set(id, setTimeout(() => dismissToast(id), durationMs));
  }
  return id;
}

export const toastSuccess = (title: string, description?: string) => toast('success', title, description);
export const toastInfo = (title: string, description?: string) => toast('info', title, description);
export const toastError = (title: string, description?: string) => toast('error', title, description);


export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getToastSnapshot(): ToastItem[] {
  return items;
}

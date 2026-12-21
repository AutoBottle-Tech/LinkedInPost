import { createContext } from 'react';

export interface AlertOptions {
  title: string;
  description: string;
}

export interface ConfirmOptions extends AlertOptions {
  confirmLabel?: string;
  cancelLabel?: string;
}

export interface ErrorAction {
  label: string;
  onClick: () => void | Promise<void>;
  /** Visually emphasise this action (at most one). */
  primary?: boolean;
}

export interface ErrorDialogOptions {
  title: string;
  description: string;
  /** Raw technical text, shown only inside a collapsible "Details" section. */
  details?: string;
  /** Extra actions rendered before the Close button. The dialog closes after any action. */
  actions?: ErrorAction[];
}

export type ToastTone = 'success' | 'info' | 'error';

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  /** Milliseconds before auto-dismiss (default 3500). */
  durationMs?: number;
}

export interface AlertContextType {
  showAlert: (options: AlertOptions) => Promise<void>;
  showConfirm: (options: ConfirmOptions) => Promise<boolean>;
  /** Friendly error dialog with optional actions and collapsible technical details. */
  showError: (options: ErrorDialogOptions) => Promise<void>;
  /** Non-blocking, auto-dismissing confirmation. */
  showToast: (options: ToastOptions) => void;
}

export const AlertContext = createContext<AlertContextType | null>(null);

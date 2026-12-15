import { createContext } from 'react';

export interface AlertOptions {
  title: string;
  description: string;
}

export interface ConfirmOptions extends AlertOptions {
  confirmLabel?: string;
  cancelLabel?: string;
}

export interface AlertContextType {
  showAlert: (options: AlertOptions) => Promise<void>;
  showConfirm: (options: ConfirmOptions) => Promise<boolean>;
}

export const AlertContext = createContext<AlertContextType | null>(null);

import { useContext } from 'react';
import {
  AlertContext,
  type AlertOptions,
  type ConfirmOptions,
  type ErrorAction,
  type ErrorDialogOptions,
  type ToastOptions,
} from './alertContext';

export type { AlertOptions, ConfirmOptions, ErrorAction, ErrorDialogOptions, ToastOptions };

export function useAlert() {
  const context = useContext(AlertContext);
  if (!context) {
    throw new Error('useAlert must be used within an AlertProvider');
  }
  return context;
}

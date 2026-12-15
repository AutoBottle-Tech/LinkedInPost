import { type ReactNode } from 'react';
import {
  Dialog as ShadcnDialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Button } from '@/components/ui/button';

interface DialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  /** When omitted, only the confirm action is shown (typical alert). */
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}

/**
 * Modal alert / confirm. Built on Base UI's dialog, which traps focus, restores it on close and
 * closes on Escape (routed to `onCancel`; for a plain alert that resolves the same as OK).
 * There is no separate close (X) button: the explicit action buttons are the only controls, so
 * nothing is redundant.
 */
export function Dialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  children,
}: DialogProps) {
  return (
    <ShadcnDialog open={open} onOpenChange={(isOpen) => !isOpen && onCancel()}>
      <DialogContent
        showCloseButton={false}
        role={cancelLabel ? 'alertdialog' : 'dialog'}
        className="glass-panel-strong bg-white/95 border-white/60 p-6 shadow-lift backdrop-blur-2xl sm:max-w-md"
      >
        <DialogHeader className="gap-0 text-left">
          <DialogTitle className="font-heading text-lg font-semibold leading-snug text-ink">{title}</DialogTitle>
          <DialogDescription className="mt-2 text-sm leading-6 text-muted">{description}</DialogDescription>
        </DialogHeader>

        {children ? <div className="mt-1">{children}</div> : null}

        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {cancelLabel ? (
            <Button type="button" variant="secondary" onClick={onCancel} autoFocus>
              {cancelLabel}
            </Button>
          ) : null}
          <Button type="button" variant="primary" onClick={onConfirm} autoFocus={!cancelLabel}>
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </ShadcnDialog>
  );
}

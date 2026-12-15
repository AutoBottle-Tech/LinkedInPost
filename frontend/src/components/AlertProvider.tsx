import { useState, useCallback, useMemo, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import { AlertContext, type AlertOptions, type ConfirmOptions } from './alertContext';

export type { AlertOptions, ConfirmOptions };

export function AlertProvider({ children }: { children: ReactNode }) {
  const [alertState, setAlertState] = useState<{
    open: boolean;
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
    isConfirm: boolean;
  } | null>(null);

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

  const contextValue = useMemo(
    () => ({
      showAlert,
      showConfirm,
    }),
    [showAlert, showConfirm],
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
    </AlertContext.Provider>
  );
}

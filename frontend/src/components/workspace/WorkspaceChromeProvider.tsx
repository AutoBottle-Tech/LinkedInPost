import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  WorkspaceChromeContext,
  defaultWorkspaceChromeState,
  type WorkspaceChromeState,
} from './WorkspaceChromeContext';

export function WorkspaceChromeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WorkspaceChromeState>(defaultWorkspaceChromeState);

  const setChrome = useCallback((patch: Partial<WorkspaceChromeState>) => {
    setState((prev) => ({ ...prev, ...patch }));
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      setChrome,
    }),
    [state, setChrome],
  );

  return <WorkspaceChromeContext.Provider value={value}>{children}</WorkspaceChromeContext.Provider>;
}

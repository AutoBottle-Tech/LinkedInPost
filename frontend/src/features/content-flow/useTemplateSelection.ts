import { useState, useEffect, useCallback } from 'react';
import type { ContentPattern } from './types';

/**
 * Optimistically applies `next`, persists it, and rolls back to `previous` if persistence throws.
 * Returns the id that is in effect afterwards; rethrows so callers can surface the error.
 */
export async function persistWithRollback(
  previous: string | null,
  next: string,
  apply: (id: string | null) => void,
  persist?: (id: string) => Promise<void> | void,
): Promise<void> {
  apply(next);
  try {
    await persist?.(next);
  } catch (e) {
    apply(previous);
    throw e;
  }
}

export interface UseTemplateSelectionOptions {
  /** Fetch the list of patterns from the backend. */
  loadPatterns: () => Promise<ContentPattern[]>;
  /** Initial selected pattern id (e.g. from sheetRow.generationTemplateId). */
  initialPatternId?: string;
  /** Called when the user selects a new pattern (for persistence). */
  onSelect?: (patternId: string) => Promise<void> | void;
}

export interface UseTemplateSelectionResult {
  patterns: ContentPattern[];
  patternsLoading: boolean;
  selectedPattern: ContentPattern | null;
  selectPattern: (patternId: string) => Promise<void>;
  clearPattern: () => void;
}

export function useTemplateSelection({
  loadPatterns,
  initialPatternId,
  onSelect,
}: UseTemplateSelectionOptions): UseTemplateSelectionResult {
  const [patterns, setPatterns] = useState<ContentPattern[]>([]);
  const [patternsLoading, setPatternsLoading] = useState(false);
  const [selectedPatternId, setSelectedPatternId] = useState<string | null>(
    initialPatternId?.trim() || null,
  );

  useEffect(() => {
    let cancelled = false;
    setPatternsLoading(true); // eslint-disable-line react-hooks/set-state-in-effect
    void loadPatterns()
      .then((list) => {
        if (!cancelled) setPatterns(list);
      })
      .catch(() => {
        if (!cancelled) setPatterns([]);
      })
      .finally(() => {
        if (!cancelled) setPatternsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadPatterns]);

  // Sync when the parent row's generationTemplateId changes (e.g. after save).
  useEffect(() => {
    setSelectedPatternId(initialPatternId?.trim() || null); // eslint-disable-line react-hooks/set-state-in-effect
  }, [initialPatternId]);

  const selectedPattern =
    patterns.find((p) => p.id === selectedPatternId) ?? null;

  const selectPattern = useCallback(
    async (patternId: string) => {
      await persistWithRollback(selectedPatternId, patternId, setSelectedPatternId, onSelect);
    },
    [onSelect, selectedPatternId],
  );

  const clearPattern = useCallback(() => {
    setSelectedPatternId(null);
  }, []);

  return { patterns, patternsLoading, selectedPattern, selectPattern, clearPattern };
}

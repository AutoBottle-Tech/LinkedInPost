import { useCallback, useSyncExternalStore } from 'react';
import { getGenerationMetaSnapshot, subscribeGenerationMeta, type StoredGenerationMeta } from '../lib/generationMeta';

/** Reads (and live-updates) locally persisted generation output for a topic. */
export function useGenerationMeta(topicId: string | undefined): StoredGenerationMeta | null {
  const id = topicId?.trim() ?? '';
  const subscribe = useCallback(
    (onChange: () => void) =>
      subscribeGenerationMeta((changed) => {
        if (!changed || changed.trim() === id) onChange();
      }),
    [id],
  );
  const getSnapshot = useCallback(() => getGenerationMetaSnapshot(id), [id]);
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

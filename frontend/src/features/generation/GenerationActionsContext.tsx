import { createContext, useContext } from 'react';
import type { SheetRow } from '../../services/sheets';

/**
 * Optional generation actions provided by the Dashboard to the variant screens (which live below the
 * review workspace and do not receive these as props). Every field is optional so screens render fine
 * without a provider (e.g. in isolation or when the generation worker is not configured).
 */
export interface GenerationActions {
  /** Dedicated "Generate images" action (the text-only fast path never generates images). */
  onGenerateImages?: (row: SheetRow) => Promise<boolean>;
  /** Topic id currently generating images, if any. */
  imageGenTopicId?: string | null;
  /** Optional non-blocking content review of a generated variant. */
  onRunContentReview?: (row: SheetRow, text: string) => Promise<boolean>;
  /** True when the generation worker is configured (image generation needs it). */
  generationWorkerAvailable?: boolean;
}

export const GenerationActionsContext = createContext<GenerationActions>({});

export function useGenerationActions(): GenerationActions {
  return useContext(GenerationActionsContext);
}

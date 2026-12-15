import type { CarouselPlanResult } from '@/services/backendApi';
import type { CarouselSyncStatus } from './carouselContext';

export interface PlanSyncerOptions {
  /** Persists plans; may be absent (nothing is scheduled then). Read at call time so it can change. */
  getSave: () => ((plans: CarouselPlanResult[]) => Promise<void>) | undefined;
  delayMs: number;
  /** Signature of what is already stored, used to skip no-op saves. */
  initialSig: string;
  onStatus?: (status: CarouselSyncStatus) => void;
  onSaved?: (plans: CarouselPlanResult[]) => void;
}

/** Debounced "save plans" with explicit flush (used on unmount so the last edits are not lost). */
export function createPlanSyncer(opts: PlanSyncerOptions) {
  let lastSavedSig = opts.initialSig;
  let pending: { plans: CarouselPlanResult[]; sig: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) { clearTimeout(timer); timer = null; }
  };

  const flush = async (): Promise<void> => {
    clearTimer();
    const job = pending;
    const save = opts.getSave();
    if (!job || !save) return;
    pending = null;
    opts.onStatus?.('saving');
    try {
      await save(job.plans);
      lastSavedSig = job.sig;
      opts.onSaved?.(job.plans);
      opts.onStatus?.('saved');
    } catch (error) {
      console.warn('[carousel] could not sync slides; kept the local copy', error);
      opts.onStatus?.('error');
    }
  };

  /** Queue the desired plans; `null` plans or an unchanged signature cancel any pending save. */
  const schedule = (plans: CarouselPlanResult[] | null, sig: string | null) => {
    clearTimer();
    if (plans === null || sig === null || sig === lastSavedSig || !opts.getSave()) {
      pending = null;
      return;
    }
    pending = { plans, sig };
    timer = setTimeout(() => void flush(), opts.delayMs);
  };

  return { schedule, flush, hasPending: () => pending !== null };
}

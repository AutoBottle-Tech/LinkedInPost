import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * True when the referenced element's content is taller than its box (i.e. actually clamped).
 * Only re-measures while collapsed; once expanded the last measurement is kept.
 */
export function useIsClamped(ref: RefObject<HTMLElement | null>, collapsed: boolean, deps: unknown[]): boolean {
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !collapsed) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapsed, ref, ...deps]);
  return clamped;
}

export type CountTone = 'ok' | 'warn' | 'over';

export const COUNT_TONE_CLASS: Record<CountTone, string> = {
  ok: 'text-slate-500',
  warn: 'text-amber-600',
  over: 'text-red-600 font-semibold',
};

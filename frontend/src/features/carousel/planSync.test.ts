import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CarouselPlanResult } from '@/services/backendApi';
import { createPlanSyncer } from './planSync';

const plans = (h: string): CarouselPlanResult[] => [
  { variantIndex: 0, plan: { channel: 'instagram', slides: [{ index: 0, role: 'cover', headline: h, body: '', altText: '' }], caption: '', source: 'fallback' } },
];

describe('createPlanSyncer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('debounces: only the last schedule within the window is saved', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const s = createPlanSyncer({ getSave: () => save, delayMs: 1000, initialSig: '' });
    s.schedule(plans('a'), 'a');
    vi.advanceTimersByTime(600);
    s.schedule(plans('b'), 'b');
    vi.advanceTimersByTime(600);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(plans('b'));
  });

  it('flush saves pending edits immediately (unmount case) and cancels the timer', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const s = createPlanSyncer({ getSave: () => save, delayMs: 1000, initialSig: '' });
    s.schedule(plans('a'), 'a');
    await s.flush();
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
    await s.flush(); // nothing pending
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('skips unchanged signatures and null plans', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const s = createPlanSyncer({ getSave: () => save, delayMs: 100, initialSig: 'same' });
    s.schedule(plans('x'), 'same');
    s.schedule(null, null);
    await vi.advanceTimersByTimeAsync(500);
    expect(save).not.toHaveBeenCalled();
    expect(s.hasPending()).toBe(false);
  });

  it('reports saving, saved and error statuses; an edit back to the saved value does not resave', async () => {
    const status: string[] = [];
    const save = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('x'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = createPlanSyncer({ getSave: () => save, delayMs: 10, initialSig: '', onStatus: (v) => status.push(v) });
    s.schedule(plans('a'), 'a');
    await vi.advanceTimersByTimeAsync(20);
    s.schedule(plans('a'), 'a'); // already saved
    await vi.advanceTimersByTimeAsync(20);
    expect(save).toHaveBeenCalledTimes(1);
    s.schedule(plans('b'), 'b');
    await vi.advanceTimersByTimeAsync(20);
    expect(status).toEqual(['saving', 'saved', 'saving', 'error']);
  });

  it('does nothing without a save function', async () => {
    const s = createPlanSyncer({ getSave: () => undefined, delayMs: 10, initialSig: '' });
    s.schedule(plans('a'), 'a');
    expect(s.hasPending()).toBe(false);
    await s.flush();
  });
});

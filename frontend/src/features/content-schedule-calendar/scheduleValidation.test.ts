import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLocalScheduleInPast } from './scheduleValidation';
import { localDateIsoToday } from './calendarTemporal';

describe('isLocalScheduleInPast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15, 12, 30, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('flags earlier dates and earlier times today', () => {
    expect(isLocalScheduleInPast('2026-06-14', '23:59')).toBe(true);
    expect(isLocalScheduleInPast('2026-06-15', '12:29')).toBe(true);
    expect(isLocalScheduleInPast('2026-06-15', '')).toBe(true); // midnight today is past
  });

  it('allows now-or-later', () => {
    expect(isLocalScheduleInPast('2026-06-15', '12:30')).toBe(false);
    expect(isLocalScheduleInPast('2026-06-15', '12:31')).toBe(false);
    expect(isLocalScheduleInPast('2026-06-16', undefined)).toBe(false);
  });

  it('never blocks on malformed input', () => {
    expect(isLocalScheduleInPast('06/14/2026', '10:00')).toBe(false);
    expect(isLocalScheduleInPast('2026-06-14', '25:00')).toBe(false);
    expect(isLocalScheduleInPast('2026-06-14', '10:61')).toBe(false);
    expect(isLocalScheduleInPast('2026-06-14', 'noon')).toBe(false);
    expect(isLocalScheduleInPast('', '')).toBe(false);
  });

  it('accepts single-digit hours', () => {
    expect(isLocalScheduleInPast('2026-06-15', '9:05')).toBe(true);
  });

  it('localDateIsoToday matches the (faked) local date', () => {
    expect(localDateIsoToday()).toBe('2026-06-15');
  });
});

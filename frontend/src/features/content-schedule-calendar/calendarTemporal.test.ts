import { describe, expect, it } from 'vitest';
import { eventStartToPlainDate, localDateIsoToday } from './calendarTemporal';

describe('localDateIsoToday', () => {
  it('returns a zero-padded YYYY-MM-DD string', () => {
    expect(localDateIsoToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('eventStartToPlainDate', () => {
  it('returns null for non-objects', () => {
    expect(eventStartToPlainDate(null)).toBeNull();
    expect(eventStartToPlainDate(undefined)).toBeNull();
    expect(eventStartToPlainDate('2026-01-01')).toBeNull();
    expect(eventStartToPlainDate({})).toBeNull();
  });

  it('uses toPlainDate when present (ZonedDateTime-like)', () => {
    const plain = { year: 2026, month: 1, day: 2 };
    expect(eventStartToPlainDate({ toPlainDate: () => plain })).toBe(plain);
  });

  it('passes through PlainDate-like objects', () => {
    const plain = { year: 2026, month: 1, day: 2 };
    expect(eventStartToPlainDate(plain)).toBe(plain);
    expect(eventStartToPlainDate({ year: '2026', month: 1, day: 2 })).toBeNull();
  });
});

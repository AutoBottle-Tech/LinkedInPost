import { describe, expect, it } from 'vitest';
import { ValidationError } from '../errors';
import {
  canonicalizeTimeZone,
  getTimeZoneOffsetMs,
  parseLocalDateTime,
  parseScheduledTimeToTimestamp,
  resolveTaskInstantMs,
  resolveTimeZoneInput,
  toUtcIso,
} from './time';

const iso = (value: string, tz?: string) => {
  const ms = parseScheduledTimeToTimestamp(value, tz);
  return ms === null ? null : toUtcIso(ms);
};

describe('parseScheduledTimeToTimestamp - no timeZone (backward compatible UTC)', () => {
  it('treats the wall time as UTC', () => {
    expect(iso('2026-06-15 12:00')).toBe('2026-06-15T12:00:00.000Z');
    expect(iso('2026-01-01 00:00')).toBe('2026-01-01T00:00:00.000Z');
    expect(iso('2026-12-31 23:59')).toBe('2026-12-31T23:59:00.000Z');
    expect(parseScheduledTimeToTimestamp('2026-06-15 12:00')).toBe(Date.UTC(2026, 5, 15, 12, 0));
  });

  it('blank / undefined / explicit UTC zone give the same instant', () => {
    const base = parseScheduledTimeToTimestamp('2026-06-15 12:00');
    expect(parseScheduledTimeToTimestamp('2026-06-15 12:00', undefined)).toBe(base);
    expect(parseScheduledTimeToTimestamp('2026-06-15 12:00', '')).toBe(base);
    expect(parseScheduledTimeToTimestamp('2026-06-15 12:00', '  ')).toBe(base);
    expect(parseScheduledTimeToTimestamp('2026-06-15 12:00', 'UTC')).toBe(base);
  });

  it('rejects malformed and impossible values', () => {
    for (const bad of ['', 'nope', '2026-06-15', '2026-06-15T12:00', '2026-6-15 12:00', '2026-13-01 10:00', '2026-06-15 24:00', '2026-06-15 12:60', '2026-00-10 10:00', '2026-06-00 10:00']) {
      expect(parseScheduledTimeToTimestamp(bad), bad).toBeNull();
    }
  });

  it('rejects calendar overflow such as Feb 30 / Apr 31 / non-leap Feb 29', () => {
    expect(parseScheduledTimeToTimestamp('2026-02-30 10:00')).toBeNull();
    expect(parseScheduledTimeToTimestamp('2026-04-31 10:00')).toBeNull();
    expect(parseScheduledTimeToTimestamp('2026-02-29 10:00')).toBeNull();
    expect(iso('2028-02-29 10:00')).toBe('2028-02-29T10:00:00.000Z');
  });

  it('tolerates surrounding whitespace', () => {
    expect(iso('  2026-06-15 12:00  ')).toBe('2026-06-15T12:00:00.000Z');
  });
});

describe('parseScheduledTimeToTimestamp - IANA timeZone', () => {
  it('Europe/Berlin in summer (CEST, +02:00)', () => {
    expect(iso('2026-06-15 12:00', 'Europe/Berlin')).toBe('2026-06-15T10:00:00.000Z');
    expect(iso('2026-06-15 00:30', 'Europe/Berlin')).toBe('2026-06-14T22:30:00.000Z');
  });

  it('Europe/Berlin in winter (CET, +01:00)', () => {
    expect(iso('2026-12-15 12:00', 'Europe/Berlin')).toBe('2026-12-15T11:00:00.000Z');
    expect(iso('2026-01-01 00:15', 'Europe/Berlin')).toBe('2025-12-31T23:15:00.000Z');
  });

  it('America/New_York summer (EDT -04:00) and winter (EST -05:00)', () => {
    expect(iso('2026-06-15 09:00', 'America/New_York')).toBe('2026-06-15T13:00:00.000Z');
    expect(iso('2026-12-15 09:00', 'America/New_York')).toBe('2026-12-15T14:00:00.000Z');
    expect(iso('2026-06-15 21:00', 'America/New_York')).toBe('2026-06-16T01:00:00.000Z');
  });

  it('Asia/Kolkata (+05:30, no DST)', () => {
    expect(iso('2026-06-15 15:30', 'Asia/Kolkata')).toBe('2026-06-15T10:00:00.000Z');
    expect(iso('2026-12-15 15:30', 'Asia/Kolkata')).toBe('2026-12-15T10:00:00.000Z');
    expect(iso('2026-06-15 03:00', 'Asia/Kolkata')).toBe('2026-06-14T21:30:00.000Z');
  });

  it('a few more exotic offsets (Kathmandu +05:45, Auckland, Sao_Paulo)', () => {
    expect(iso('2026-06-15 12:00', 'Asia/Kathmandu')).toBe('2026-06-15T06:15:00.000Z');
    expect(iso('2026-07-01 12:00', 'Pacific/Auckland')).toBe('2026-07-01T00:00:00.000Z'); // NZST +12
    expect(iso('2026-01-15 12:00', 'Pacific/Auckland')).toBe('2026-01-14T23:00:00.000Z'); // NZDT +13
    expect(iso('2026-06-15 12:00', 'America/Sao_Paulo')).toBe('2026-06-15T15:00:00.000Z'); // -03, no DST
  });

  it('normal times right next to a transition are exact (Berlin 2026-03-29 01:59 and 03:00)', () => {
    expect(iso('2026-03-29 01:59', 'Europe/Berlin')).toBe('2026-03-29T00:59:00.000Z'); // CET
    expect(iso('2026-03-29 03:00', 'Europe/Berlin')).toBe('2026-03-29T01:00:00.000Z'); // CEST
    expect(iso('2026-10-25 03:00', 'Europe/Berlin')).toBe('2026-10-25T02:00:00.000Z'); // CET
    expect(iso('2026-10-25 01:59', 'Europe/Berlin')).toBe('2026-10-24T23:59:00.000Z'); // CEST
  });

  describe('DST spring-forward gap: nonexistent local time shifts forward', () => {
    it('Europe/Berlin 2026-03-29 02:30 does not exist -> 03:30 CEST (01:30Z)', () => {
      expect(iso('2026-03-29 02:30', 'Europe/Berlin')).toBe('2026-03-29T01:30:00.000Z');
      expect(iso('2026-03-29 02:00', 'Europe/Berlin')).toBe('2026-03-29T01:00:00.000Z'); // == 03:00 CEST
      expect(iso('2026-03-29 02:59', 'Europe/Berlin')).toBe('2026-03-29T01:59:00.000Z');
    });

    it('America/New_York 2026-03-08 02:30 does not exist -> 03:30 EDT (07:30Z)', () => {
      expect(iso('2026-03-08 02:30', 'America/New_York')).toBe('2026-03-08T07:30:00.000Z');
      expect(iso('2026-03-08 01:59', 'America/New_York')).toBe('2026-03-08T06:59:00.000Z'); // EST
      expect(iso('2026-03-08 03:00', 'America/New_York')).toBe('2026-03-08T07:00:00.000Z'); // EDT
    });

    it('a gap shifted time is always strictly after the last valid pre-gap minute', () => {
      const lastBefore = parseScheduledTimeToTimestamp('2026-03-29 01:59', 'Europe/Berlin')!;
      const inGap = parseScheduledTimeToTimestamp('2026-03-29 02:30', 'Europe/Berlin')!;
      expect(inGap).toBeGreaterThan(lastBefore);
    });
  });

  describe('DST fall-back overlap: ambiguous local time picks the FIRST occurrence', () => {
    it('Europe/Berlin 2026-10-25 02:30 happens twice -> first (CEST, 00:30Z)', () => {
      expect(iso('2026-10-25 02:30', 'Europe/Berlin')).toBe('2026-10-25T00:30:00.000Z');
      expect(iso('2026-10-25 02:00', 'Europe/Berlin')).toBe('2026-10-25T00:00:00.000Z');
      expect(iso('2026-10-25 02:59', 'Europe/Berlin')).toBe('2026-10-25T00:59:00.000Z');
    });

    it('America/New_York 2026-11-01 01:30 happens twice -> first (EDT, 05:30Z)', () => {
      expect(iso('2026-11-01 01:30', 'America/New_York')).toBe('2026-11-01T05:30:00.000Z');
    });

    it('Southern hemisphere: Australia/Sydney 2026-04-05 02:30 happens twice -> first (AEDT +11, 15:30Z prev day)', () => {
      expect(iso('2026-04-05 02:30', 'Australia/Sydney')).toBe('2026-04-04T15:30:00.000Z');
    });
  });

  it('southern-hemisphere spring-forward gap (Sydney 2026-10-04 02:30 -> 03:30 AEDT == 16:30Z prev day)', () => {
    expect(iso('2026-10-04 02:30', 'Australia/Sydney')).toBe('2026-10-03T16:30:00.000Z');
  });

  it('the zone is case-insensitive and canonicalised', () => {
    expect(iso('2026-06-15 12:00', 'europe/berlin')).toBe('2026-06-15T10:00:00.000Z');
    expect(iso('2026-06-15 12:00', '  Europe/Berlin ')).toBe('2026-06-15T10:00:00.000Z');
  });

  it('returns null for an unknown zone', () => {
    expect(parseScheduledTimeToTimestamp('2026-06-15 12:00', 'Mars/Olympus_Mons')).toBeNull();
  });

  it('is a monotonic round trip: converting back with the zone offset reproduces the wall time', () => {
    for (const tz of ['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland', 'America/St_Johns']) {
      for (const wall of ['2026-01-10 08:15', '2026-07-10 23:45', '2026-06-30 00:00']) {
        const ms = parseScheduledTimeToTimestamp(wall, tz)!;
        const back = new Date(ms + getTimeZoneOffsetMs(ms, tz)).toISOString().slice(0, 16).replace('T', ' ');
        expect(back, `${tz} ${wall}`).toBe(wall);
      }
    }
  });
});

describe('resolveTimeZoneInput / canonicalizeTimeZone', () => {
  it('absent or blank -> undefined (UTC, unchanged behaviour)', () => {
    expect(resolveTimeZoneInput(undefined)).toBeUndefined();
    expect(resolveTimeZoneInput(null)).toBeUndefined();
    expect(resolveTimeZoneInput('')).toBeUndefined();
    expect(resolveTimeZoneInput('   ')).toBeUndefined();
  });

  it('valid zones are canonicalised', () => {
    expect(resolveTimeZoneInput('Europe/Berlin')).toBe('Europe/Berlin');
    expect(resolveTimeZoneInput(' asia/kolkata ')?.toLowerCase()).toBe('asia/kolkata');
    expect(resolveTimeZoneInput('UTC')).toBe('UTC');
  });

  it('invalid zones throw a 400 VALIDATION_ERROR', () => {
    for (const bad of ['Mars/Olympus_Mons', 'Not A Zone', 'Europe/', '../etc/passwd', 'x'.repeat(100), '<script>']) {
      let err: unknown;
      try {
        resolveTimeZoneInput(bad);
      } catch (e) {
        err = e;
      }
      expect(err, bad).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).status).toBe(400);
      expect((err as ValidationError).code).toBe('VALIDATION_ERROR');
    }
  });

  it('non-string values are rejected', () => {
    expect(() => resolveTimeZoneInput(5)).toThrow(ValidationError);
    expect(() => resolveTimeZoneInput({})).toThrow(ValidationError);
  });

  it('canonicalizeTimeZone returns null for junk', () => {
    expect(canonicalizeTimeZone('')).toBeNull();
    expect(canonicalizeTimeZone(undefined)).toBeNull();
    expect(canonicalizeTimeZone('Nope/Nope')).toBeNull();
  });
});

describe('parseLocalDateTime', () => {
  it('parses valid wall times', () => {
    expect(parseLocalDateTime('2026-06-15 09:05')).toEqual({ year: 2026, month: 6, day: 15, hour: 9, minute: 5 });
  });
  it('rejects bad ones', () => {
    expect(parseLocalDateTime('2026-02-31 09:05')).toBeNull();
    expect(parseLocalDateTime('x')).toBeNull();
  });
});

describe('resolveTaskInstantMs', () => {
  it('prefers the persisted instant', () => {
    expect(resolveTaskInstantMs({ scheduledTime: '2026-06-15 12:00', timeZone: 'Europe/Berlin', scheduledAtUtc: '2030-01-01T00:00:00.000Z' })).toBe(Date.UTC(2030, 0, 1));
  });
  it('falls back to scheduledTime + timeZone (legacy tasks)', () => {
    expect(resolveTaskInstantMs({ scheduledTime: '2026-06-15 12:00', timeZone: 'Europe/Berlin' })).toBe(Date.UTC(2026, 5, 15, 10));
    expect(resolveTaskInstantMs({ scheduledTime: '2026-06-15 12:00' })).toBe(Date.UTC(2026, 5, 15, 12));
  });
  it('null when unresolvable', () => {
    expect(resolveTaskInstantMs({ scheduledTime: 'garbage' })).toBeNull();
  });
});

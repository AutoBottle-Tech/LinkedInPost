/**
 * Scheduled-publish time handling.
 *
 * A scheduled time is the wall-clock string "YYYY-MM-DD HH:mm". Without a time zone it is a UTC wall time (the
 * historical behaviour). With an IANA `timeZone` it is LOCAL wall time in that zone and is converted to a UTC
 * instant using `Intl` (no offset tables), so DST rules are always the runtime's tz database:
 *   - nonexistent local times (spring-forward gap) are shifted FORWARD by the size of the gap
 *     (Berlin 2026-03-29 02:30 -> 03:30 CEST == 01:30Z),
 *   - ambiguous local times (fall-back overlap) resolve to the FIRST occurrence
 *     (Berlin 2026-10-25 02:30 -> 02:30 CEST == 00:30Z).
 */
import { ValidationError } from '../errors';

export interface LocalDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const LOCAL_DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;

/** Parse + calendar-validate "YYYY-MM-DD HH:mm". Returns null for malformed or impossible dates (e.g. 02-30). */
export function parseLocalDateTime(value: string): LocalDateTimeParts | null {
  const match = String(value || '').trim().match(LOCAL_DATE_TIME_RE);
  if (!match) {
    return null;
  }
  const parts: LocalDateTimeParts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
  };
  if (parts.month < 1 || parts.month > 12 || parts.hour > 23 || parts.minute > 59 || parts.day < 1) {
    return null;
  }
  const naive = naiveUtcMs(parts);
  const check = new Date(naive);
  // Reject day overflow (Feb 30, Apr 31): the round trip must give the same calendar day.
  if (check.getUTCFullYear() !== parts.year || check.getUTCMonth() !== parts.month - 1 || check.getUTCDate() !== parts.day) {
    return null;
  }
  return parts;
}

/** The wall-clock fields read as if they were UTC (an intermediate value, not a real instant for non-UTC zones). */
function naiveUtcMs(parts: LocalDateTimeParts): number {
  const d = new Date(0);
  d.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  d.setUTCHours(parts.hour, parts.minute, 0, 0);
  return d.getTime();
}

const MAX_TIME_ZONE_LENGTH = 64;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

let knownZonesByLower: Map<string, string> | null = null;

/** Properly-cased spelling of a validated zone name when the runtime lists it; otherwise the input as given. */
function casedZoneName(raw: string): string {
  if (!knownZonesByLower) {
    knownZonesByLower = new Map();
    try {
      const list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
      for (const name of list) knownZonesByLower.set(name.toLowerCase(), name);
    } catch {
      /* not supported on this runtime: keep the caller's spelling */
    }
  }
  return knownZonesByLower.get(raw.toLowerCase()) ?? raw;
}

/**
 * Validated IANA name for `value` (surrounding whitespace trimmed, case fixed when the runtime knows the zone),
 * or null when this runtime does not know it. Aliases are kept as given ("Asia/Kolkata" stays "Asia/Kolkata",
 * not V8's legacy "Asia/Calcutta").
 */
export function canonicalizeTimeZone(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > MAX_TIME_ZONE_LENGTH || !/^[A-Za-z0-9_+\-/:]+$/.test(raw)) {
    return null;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw });
  } catch {
    return null;
  }
  return casedZoneName(raw);
}

export function isValidTimeZone(value: unknown): boolean {
  return canonicalizeTimeZone(value) !== null;
}

/**
 * Optional `timeZone` request field -> canonical zone, or `undefined` when absent/blank (= UTC, unchanged
 * behaviour). A non-blank value that is not a known IANA zone throws a 400 ValidationError.
 */
export function resolveTimeZoneInput(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ValidationError('timeZone must be an IANA time zone name such as "Europe/Berlin".');
  }
  if (!value.trim()) {
    return undefined;
  }
  const canonical = canonicalizeTimeZone(value);
  if (!canonical) {
    throw new ValidationError(`Unknown timeZone "${value.trim().slice(0, 64)}". Use an IANA name such as "Europe/Berlin".`);
  }
  return canonical;
}

/** UTC offset (ms, local = utc + offset) of `timeZone` at the instant `utcMs`. */
export function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = getFormatter(timeZone).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = new Date(0);
  local.setUTCFullYear(get('year'), get('month') - 1, get('day'));
  local.setUTCHours(get('hour') % 24, get('minute'), get('second'), 0);
  // utcMs has millisecond precision; the formatter truncates to seconds.
  return local.getTime() - (utcMs - (((utcMs % 1000) + 1000) % 1000));
}

/** Convert a local wall time in `timeZone` to a UTC instant (ms). See the module header for DST rules. */
export function zonedLocalTimeToUtcMs(parts: LocalDateTimeParts, timeZone: string): number {
  const naive = naiveUtcMs(parts);
  // Offsets a day either side bracket any single transition; a candidate is valid when the zone really
  // shows the requested wall time at that instant.
  const before = getTimeZoneOffsetMs(naive - 24 * 3600_000, timeZone);
  const after = getTimeZoneOffsetMs(naive + 24 * 3600_000, timeZone);
  const candidates = [...new Set([before, after])]
    .map((offset) => naive - offset)
    .filter((candidate) => naive - getTimeZoneOffsetMs(candidate, timeZone) === candidate);
  if (candidates.length === 0) {
    // Spring-forward gap: reading the wall time with the pre-transition offset lands after the gap.
    return naive - before;
  }
  return Math.min(...candidates);
}

/**
 * "YYYY-MM-DD HH:mm" -> UTC epoch ms, or null if malformed. Without `timeZone` the value is UTC wall time.
 * `timeZone` must already be a valid IANA name (see {@link resolveTimeZoneInput}); an unknown zone yields null.
 */
export function parseScheduledTimeToTimestamp(value: string, timeZone?: string): number | null {
  const parts = parseLocalDateTime(value);
  if (!parts) {
    return null;
  }
  const zone = timeZone?.trim();
  if (!zone) {
    return naiveUtcMs(parts);
  }
  const canonical = canonicalizeTimeZone(zone);
  if (!canonical) {
    return null;
  }
  return zonedLocalTimeToUtcMs(parts, canonical);
}

/**
 * The UTC instant (ms) a task is armed for. Prefers the persisted `scheduledAtUtc`; falls back to resolving
 * `scheduledTime` (+ `timeZone`) for tasks armed before the instant was stored. Null when unresolvable.
 */
export function resolveTaskInstantMs(task: { scheduledTime: string; timeZone?: string; scheduledAtUtc?: string }): number | null {
  if (task.scheduledAtUtc) {
    const ms = Date.parse(task.scheduledAtUtc);
    if (Number.isFinite(ms)) {
      return ms;
    }
  }
  return parseScheduledTimeToTimestamp(task.scheduledTime, task.timeZone);
}

/** ISO-8601 UTC string for an epoch-ms instant, e.g. "2026-06-15T10:00:00.000Z". */
export function toUtcIso(utcMs: number): string {
  return new Date(utcMs).toISOString();
}

export function buildScheduledPublishTaskName(topicId: string, channel?: string): string {
  const id = topicId.trim();
  const ch = (channel || 'linkedin').trim();
  return `${id}::${ch}`;
}

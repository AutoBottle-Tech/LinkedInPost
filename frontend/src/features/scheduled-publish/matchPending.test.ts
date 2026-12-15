import { describe, expect, it } from 'vitest';
import { normalizeScheduledTimeForCompare, rowMatchesPendingScheduledPublish } from './matchPending';
import type { PendingScheduledPublish } from './types';

const pending: PendingScheduledPublish = {
  topicId: 'abc',
  topic: 'T',
  date: '2026-06-15',
  channel: 'linkedin',
  scheduledTime: '2026-06-15T09:30',
};

describe('normalizeScheduledTimeForCompare', () => {
  it('normalizes datetime-local and sheet formats to the same value', () => {
    expect(normalizeScheduledTimeForCompare('2026-06-15T09:30')).toBe('2026-06-15 09:30');
    expect(normalizeScheduledTimeForCompare('2026-06-15 09:30')).toBe('2026-06-15 09:30');
    expect(normalizeScheduledTimeForCompare('2026-06-15T09:30:00.000Z')).toBe('2026-06-15 09:30');
  });

  it('returns empty for blank and passes unknown formats through trimmed', () => {
    expect(normalizeScheduledTimeForCompare('  ')).toBe('');
    expect(normalizeScheduledTimeForCompare(' later ')).toBe('later');
  });
});

describe('rowMatchesPendingScheduledPublish', () => {
  it('matches the same topic, channel and time across formats', () => {
    expect(rowMatchesPendingScheduledPublish({ topicId: 'abc', postTime: '2026-06-15 09:30' }, pending, 'linkedin')).toBe(true);
  });

  it('does not match when pending is missing, other channel, other topic or other time', () => {
    const row = { topicId: 'abc', postTime: '2026-06-15 09:30' };
    expect(rowMatchesPendingScheduledPublish(row, null, 'linkedin')).toBe(false);
    expect(rowMatchesPendingScheduledPublish(row, undefined, 'linkedin')).toBe(false);
    expect(rowMatchesPendingScheduledPublish(row, pending, 'telegram')).toBe(false);
    expect(rowMatchesPendingScheduledPublish({ ...row, topicId: 'zzz' }, pending, 'linkedin')).toBe(false);
    expect(rowMatchesPendingScheduledPublish({ ...row, postTime: '2026-06-15 10:00' }, pending, 'linkedin')).toBe(false);
  });

  it('trims topic ids', () => {
    expect(rowMatchesPendingScheduledPublish({ topicId: ' abc ', postTime: '2026-06-15 09:30' }, pending, 'linkedin')).toBe(true);
  });
});

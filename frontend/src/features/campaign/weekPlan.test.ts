import { describe, expect, it } from 'vitest';
import {
  addDays,
  clampDays,
  isValidIsoDate,
  planItemsToRows,
  removeRow,
  rowsToImportPosts,
  updateRow,
  validateRows,
} from './weekPlan';

let n = 0;
const id = () => `id${++n}`;

describe('weekPlan date logic', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
  it('validates ISO dates', () => {
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-12-15')).toBe(true);
    expect(isValidIsoDate('15/12/2026')).toBe(false);
  });
  it('clamps days', () => {
    expect(clampDays(0)).toBe(1);
    expect(clampDays(99)).toBe(14);
    expect(clampDays(NaN)).toBe(7);
  });
});

describe('weekPlan rows', () => {
  const items = [
    { title: 'B', angle: 'lesson', channel: 'instagram', dayOffset: 2 },
    { title: 'A', angle: 'story', channel: 'bogus', dayOffset: 0 },
  ];
  it('maps, dates, sorts and falls back channel', () => {
    const rows = planItemsToRows(items, '2026-12-30', 'linkedin', id);
    expect(rows.map((r) => [r.title, r.date, r.channel])).toEqual([
      ['A', '2026-12-30', 'linkedin'],
      ['B', '2027-01-01', 'instagram'],
    ]);
  });
  it('edits and removes immutably', () => {
    const rows = planItemsToRows(items, '2026-12-30', 'linkedin', id);
    const next = updateRow(rows, rows[0]!.id, { title: 'Z' });
    expect(next[0]!.title).toBe('Z');
    expect(rows[0]!.title).toBe('A');
    expect(removeRow(next, rows[0]!.id)).toHaveLength(1);
  });
  it('validates empty titles, bad dates and duplicates', () => {
    const rows = [
      { id: 'a', title: ' ', angle: '', channel: 'linkedin' as const, date: '2026-12-15' },
      { id: 'b', title: 'x', angle: '', channel: 'linkedin' as const, date: '2026-13-01' },
      { id: 'c', title: 'Dup', angle: '', channel: 'linkedin' as const, date: '2026-12-15' },
      { id: 'd', title: 'dup', angle: '', channel: 'gmail' as const, date: '2026-12-15' },
    ];
    expect(Object.keys(validateRows(rows))).toEqual(['a', 'b', 'd']);
  });
  it('builds import posts with channel/postDate and optional time', () => {
    const rows = planItemsToRows(items, '2026-12-30', 'linkedin', id);
    const off = rowsToImportPosts(rows, { autoSchedule: false }, id);
    expect(off[0]).toMatchObject({ channel: 'linkedin', postDate: '2026-12-30', date: '2026-12-30' });
    expect(off[0]).not.toHaveProperty('postTime');
    const on = rowsToImportPosts(rows, { autoSchedule: true, time: '10:30' }, id);
    expect(on[1]!.postTime).toBe('10:30');
  });
});

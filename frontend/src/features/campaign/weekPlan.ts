import type { ChannelId } from '@/integrations/channels';

export interface WeekPlanItem {
  title: string;
  angle: string;
  channel: string;
  dayOffset: number;
}

export interface WeekPlanRow {
  /** Stable key for React lists. */
  id: string;
  title: string;
  angle: string;
  channel: ChannelId;
  /** YYYY-MM-DD */
  date: string;
}

export interface WeekPlanImportPost {
  topicId: string;
  topic: string;
  date: string;
  channel: ChannelId;
  postDate: string;
  postTime?: string;
}

export const DEFAULT_WEEK_PLAN_DAYS = 7;
export const MIN_WEEK_PLAN_DAYS = 1;
export const MAX_WEEK_PLAN_DAYS = 14;
export const DEFAULT_WEEK_PLAN_TIME = '09:00';

const CHANNEL_IDS: readonly ChannelId[] = ['linkedin', 'instagram', 'telegram', 'whatsapp', 'gmail'];
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isChannelId(v: unknown): v is ChannelId {
  return typeof v === 'string' && (CHANNEL_IDS as readonly string[]).includes(v);
}

export function clampDays(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_WEEK_PLAN_DAYS;
  return Math.min(MAX_WEEK_PLAN_DAYS, Math.max(MIN_WEEK_PLAN_DAYS, Math.round(raw)));
}

/** Local-calendar YYYY-MM-DD (no UTC shift). */
export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isValidIsoDate(s: string): boolean {
  const m = ISO_DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return toIsoDate(d) === s;
}

/** startIso + offset days, in local calendar arithmetic. */
export function addDays(startIso: string, offset: number): string {
  const m = ISO_DATE_RE.exec(startIso);
  if (!m) return startIso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + offset);
  return toIsoDate(d);
}

/** Maps worker plan items to editable rows dated from `startIso`. Unknown channels fall back. */
export function planItemsToRows(
  items: WeekPlanItem[],
  startIso: string,
  fallbackChannel: ChannelId,
  makeId: () => string = () => crypto.randomUUID(),
): WeekPlanRow[] {
  return items
    .map((it) => ({
      id: makeId(),
      title: String(it.title ?? '').trim(),
      angle: String(it.angle ?? '').trim(),
      channel: isChannelId(it.channel) ? it.channel : fallbackChannel,
      date: addDays(startIso, Number.isFinite(it.dayOffset) ? Math.max(0, Math.round(it.dayOffset)) : 0),
    }))
    .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));
}

export function updateRow(rows: WeekPlanRow[], id: string, patch: Partial<Omit<WeekPlanRow, 'id'>>): WeekPlanRow[] {
  return rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
}

export function removeRow(rows: WeekPlanRow[], id: string): WeekPlanRow[] {
  return rows.filter((r) => r.id !== id);
}

/** Returns a per-row error message, keyed by row id, for rows that cannot be imported. */
export function validateRows(rows: WeekPlanRow[]): Record<string, string> {
  const errors: Record<string, string> = {};
  const seen = new Set<string>();
  for (const r of rows) {
    const key = `${r.title.trim().toLowerCase()}|${r.date}`;
    if (!r.title.trim()) errors[r.id] = 'Add a title.';
    else if (!isValidIsoDate(r.date)) errors[r.id] = 'Pick a valid date.';
    else if (seen.has(key)) errors[r.id] = 'Same title and date as another row.';
    seen.add(key);
  }
  return errors;
}

export function rowsToImportPosts(
  rows: WeekPlanRow[],
  opts: { autoSchedule: boolean; time?: string },
  makeId: () => string = () => crypto.randomUUID(),
): WeekPlanImportPost[] {
  return rows.map((r) => ({
    topicId: makeId(),
    topic: r.title.trim(),
    date: r.date,
    channel: r.channel,
    postDate: r.date,
    ...(opts.autoSchedule ? { postTime: opts.time || DEFAULT_WEEK_PLAN_TIME } : {}),
  }));
}

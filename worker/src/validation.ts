import { ValidationError } from './errors';
import { parseScheduledTimeToTimestamp } from './scheduled-publish/time';

/** Canonical pipeline row statuses. 'Publishing' and 'Failed' are normally written by the Worker itself. */
export const ROW_STATUSES = [
  'Pending',
  'Drafted',
  'Approved',
  'Publishing',
  'Published',
  'Failed',
  'Blocked',
  'Rejected',
] as const;

export type RowStatus = (typeof ROW_STATUSES)[number];

/** Case-insensitive status check. Empty input maps to 'Pending'. Unknown values throw ValidationError. */
export function normalizeRowStatus(value: unknown): RowStatus {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return 'Pending';
  }
  const found = ROW_STATUSES.find((s) => s.toLowerCase() === raw.toLowerCase());
  if (!found) {
    throw new ValidationError(`Invalid status "${raw.slice(0, 40)}". Expected one of: ${ROW_STATUSES.join(', ')}.`);
  }
  return found;
}

/**
 * postTime accepts '' (unscheduled), 'YYYY-MM-DD' (date only) or 'YYYY-MM-DD HH:mm' (wall time: UTC, or local
 * to the request's optional IANA `timeZone`).
 * Anything else is rejected so a malformed value can never silently break scheduling.
 */
export function validatePostTime(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return '';
  }
  if (parseScheduledTimeToTimestamp(raw) !== null) {
    return raw;
  }
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const [y, m, d] = [Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3])];
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return raw;
    }
  }
  throw new ValidationError('postTime must be empty, "YYYY-MM-DD" or "YYYY-MM-DD HH:mm".');
}

const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function assertGithubRepo(repo: string): string {
  const trimmed = String(repo ?? '').trim();
  if (!GITHUB_REPO_RE.test(trimmed)) {
    throw new ValidationError('GitHub repo must look like "owner/name".');
  }
  return trimmed;
}

/** Event types the repository_dispatch workflows actually listen for (.github/workflows/linkedin_bot.yml). */
export const ALLOWED_GITHUB_EVENT_TYPES = ['trigger-draft', 'trigger-publish'] as const;

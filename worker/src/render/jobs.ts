/** Render job state machine and D1 repository. */
export type RenderStatus = 'queued' | 'rendering' | 'qa_failed' | 'ready' | 'approved' | 'published' | 'failed';

export const RENDER_STATUSES: readonly RenderStatus[] = ['queued', 'rendering', 'qa_failed', 'ready', 'approved', 'published', 'failed'];

const TRANSITIONS: Record<RenderStatus, readonly RenderStatus[]> = {
  queued: ['rendering', 'qa_failed', 'ready', 'failed'],
  rendering: ['qa_failed', 'ready', 'failed'],
  qa_failed: ['queued', 'failed'], // a re-render goes back to queued
  ready: ['approved', 'queued', 'failed'],
  approved: ['published', 'failed'],
  published: [],
  failed: ['queued'],
};

export function isRenderStatus(value: unknown): value is RenderStatus {
  return typeof value === 'string' && (RENDER_STATUSES as readonly string[]).includes(value);
}

/** Same-status updates are allowed (callbacks may be retried); everything else must follow TRANSITIONS. */
export function canTransition(from: RenderStatus, to: RenderStatus): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export interface RenderJobRow {
  job_id: string;
  user_id: string;
  script_id: string;
  spec_hash: string;
  status: RenderStatus;
  attempts: number;
  gha_run_id: string;
  output_prefix: string;
  outputs_json: string;
  qa_json: string;
  publish_json: string;
  error: string;
  created_at: string;
  updated_at: string;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Stable JSON (sorted keys) so the same spec always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function insertJob(
  db: D1Database,
  job: { jobId: string; userId: string; scriptId: string; specHash: string; outputPrefix: string },
): Promise<void> {
  await db
    .prepare('INSERT INTO render_jobs (job_id, user_id, script_id, spec_hash, output_prefix) VALUES (?, ?, ?, ?, ?)')
    .bind(job.jobId, job.userId, job.scriptId, job.specHash, job.outputPrefix)
    .run();
}

export async function getJob(db: D1Database, jobId: string): Promise<RenderJobRow | null> {
  return (await db.prepare('SELECT * FROM render_jobs WHERE job_id = ?').bind(jobId).first<RenderJobRow>()) ?? null;
}

/** Most recent job with this spec that is still in flight or usable, so identical requests are not re-rendered. */
export async function findActiveJobBySpec(db: D1Database, userId: string, specHash: string): Promise<RenderJobRow | null> {
  return (
    (await db
      .prepare(
        "SELECT * FROM render_jobs WHERE user_id = ? AND spec_hash = ? AND status IN ('queued','rendering','ready','approved','published') ORDER BY created_at DESC LIMIT 1",
      )
      .bind(userId, specHash)
      .first<RenderJobRow>()) ?? null
  );
}

export async function updateJob(
  db: D1Database,
  jobId: string,
  patch: Partial<Pick<RenderJobRow, 'status' | 'gha_run_id' | 'outputs_json' | 'qa_json' | 'publish_json' | 'error'>> & { incrementAttempts?: boolean },
): Promise<void> {
  const sets: string[] = ["updated_at = datetime('now')"];
  const binds: unknown[] = [];
  for (const key of ['status', 'gha_run_id', 'outputs_json', 'qa_json', 'publish_json', 'error'] as const) {
    if (patch[key] !== undefined) {
      sets.push(`${key} = ?`);
      binds.push(patch[key]);
    }
  }
  if (patch.incrementAttempts) sets.push('attempts = attempts + 1');
  await db.prepare(`UPDATE render_jobs SET ${sets.join(', ')} WHERE job_id = ?`).bind(...binds, jobId).run();
}

export async function listJobsForUser(db: D1Database, userId: string, limit = 50): Promise<RenderJobRow[]> {
  const res = await db
    .prepare('SELECT * FROM render_jobs WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
    .bind(userId, limit)
    .all<RenderJobRow>();
  return res.results ?? [];
}

/** Jobs with no progress for this long are presumed lost (runner crash, dropped callback). */
export const STALE_JOB_SECONDS = 45 * 60;

/** Marks queued/rendering jobs not updated within `maxAgeSeconds` as failed. Returns how many were swept. */
/** Stale threshold in seconds from RENDER_STALE_MINUTES (min 5, max 720); falls back to the default. */
export function staleJobSecondsFromEnv(raw: unknown): number {
  const minutes = Number(raw);
  if (!Number.isFinite(minutes) || minutes <= 0) return STALE_JOB_SECONDS;
  return Math.min(720, Math.max(5, Math.round(minutes))) * 60;
}

/** Drops replay-protection rows older than the callback tolerance window (plus margin). */
export async function pruneCallbackNonces(db: D1Database, nowSeconds: number): Promise<void> {
  await db.prepare('DELETE FROM render_callback_nonces WHERE seen_at < ?1').bind(nowSeconds - 3600).run();
}

export async function sweepStaleJobs(db: D1Database, nowSeconds: number, maxAgeSeconds = STALE_JOB_SECONDS): Promise<number> {
  const res = await db
    .prepare(
      "UPDATE render_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE status IN ('queued','rendering') AND updated_at < datetime(?, 'unixepoch')",
    )
    .bind(`Timed out: no progress for ${Math.round(maxAgeSeconds / 60)} minutes; re-render to retry.`, nowSeconds - maxAgeSeconds)
    .run();
  return Number((res as { meta?: { changes?: number }; changes?: number }).meta?.changes ?? (res as { changes?: number }).changes ?? 0);
}

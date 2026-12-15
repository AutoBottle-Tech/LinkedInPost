import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { sweepStaleJobs } from './jobs';
import { signedUrlExpired } from './publish';

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../../migrations/0011_render_jobs.sql', import.meta.url), 'utf8'));
  const db = {
    prepare: (sql: string) => {
      let params: unknown[] = [];
      const stmt = {
        bind: (...p: unknown[]) => ((params = p), stmt),
        run: async () => {
          const r = sqlite.prepare(sql).run(...(params as never[]));
          return { success: true, meta: { changes: Number(r.changes) } };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
  return { sqlite, db };
}

describe('sweepStaleJobs', () => {
  it('fails only queued/rendering jobs idle past the limit', async () => {
    const { sqlite, db } = setup();
    const ins = sqlite.prepare("INSERT INTO render_jobs (job_id, spec_hash, status, updated_at) VALUES (?, 'h', ?, ?)");
    ins.run('old-render', 'rendering', '2026-01-01 00:00:00');
    ins.run('old-queued', 'queued', '2026-01-01 00:00:00');
    ins.run('old-ready', 'ready', '2026-01-01 00:00:00');
    ins.run('fresh', 'rendering', '2026-01-01 00:50:00');
    const now = Date.UTC(2026, 0, 1, 1, 0, 0) / 1000; // 60 min after the old rows, 10 after fresh
    expect(await sweepStaleJobs(db, now)).toBe(2);
    const st = (id: string) => (sqlite.prepare('SELECT status, error FROM render_jobs WHERE job_id = ?').get(id) as { status: string; error: string });
    expect(st('old-render').status).toBe('failed');
    expect(st('old-render').error).toMatch(/Timed out/);
    expect(st('old-queued').status).toBe('failed');
    expect(st('old-ready').status).toBe('ready');
    expect(st('fresh').status).toBe('rendering');
  });
});

describe('signedUrlExpired', () => {
  const url = 'https://storage.googleapis.com/b/o.mp4?X-Goog-Date=20260101T000000Z&X-Goog-Expires=604800&X-Goog-Signature=ab';
  const start = Date.UTC(2026, 0, 1) / 1000;
  it('detects expiry at the TTL boundary', () => {
    expect(signedUrlExpired(url, start + 604799)).toBe(false);
    expect(signedUrlExpired(url, start + 604800)).toBe(true);
  });
  it('treats unparseable or param-less URLs as valid', () => {
    expect(signedUrlExpired('https://signed/master', start + 10 ** 9)).toBe(false);
    expect(signedUrlExpired('not a url', 1)).toBe(false);
  });
});

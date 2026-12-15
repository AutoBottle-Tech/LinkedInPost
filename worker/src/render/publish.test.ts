import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRenderPublish, type PublishDeps } from './publish';

function fakeD1(): { db: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../../migrations/0011_render_jobs.sql', import.meta.url), 'utf8'));
  const prepare = (sql: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind: (...p: unknown[]) => ((params = p), stmt),
      run: async () => (sqlite.prepare(sql).run(...(params as never[])), { success: true }),
      first: async () => (sqlite.prepare(sql).get(...(params as never[])) as unknown) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...(params as never[])) }),
    };
    return stmt;
  };
  return { db: { prepare } as unknown as D1Database, sqlite };
}

const OUTPUTS = {
  'master.mp4': { signed_url: 'https://signed/master' },
  'telegram.mp4': { signed_url: 'https://signed/telegram' },
  'whatsapp.mp4': { signed_url: 'https://signed/whatsapp' },
};

let sqlite: DatabaseSync;
let deps: PublishDeps;
let tg: ReturnType<typeof vi.fn>;
let ig: ReturnType<typeof vi.fn>;

function seed(status: string) {
  sqlite
    .prepare("INSERT INTO render_jobs (job_id, spec_hash, status, outputs_json) VALUES ('j1', 'h', ?, ?)")
    .run(status, JSON.stringify(OUTPUTS));
}

beforeEach(() => {
  const f = fakeD1();
  sqlite = f.sqlite;
  tg = vi.fn(async () => ({ id: 'tg1' }));
  ig = vi.fn(async () => ({ id: 'ig1' }));
  deps = {
    db: f.db,
    schedulerSecret: 's',
    callbackSecret: 'c',
    dispatch: async () => undefined,
    newJobId: () => 'x',
    nowSeconds: () => 0,
    publishers: { telegram: tg, instagram: ig },
  };
});

const publish = (body: unknown, secret = 's') =>
  handleRenderPublish(new Request('https://w', { method: 'POST', headers: { 'X-Scheduler-Secret': secret }, body: JSON.stringify(body) }), deps);
const row = () => sqlite.prepare("SELECT status, publish_json FROM render_jobs WHERE job_id='j1'").get() as { status: string; publish_json: string };

describe('render publish', () => {
  it('requires the scheduler secret and a channel list', async () => {
    seed('approved');
    expect((await publish({ job_id: 'j1', channels: [{ channel: 'telegram' }] }, 'bad')).status).toBe(401);
    expect((await publish({ job_id: 'j1', channels: [] })).status).toBe(400);
    expect((await publish({ job_id: 'nope', channels: [{ channel: 'telegram' }] })).status).toBe(404);
  });

  it('refuses to publish a job that is not approved (ready without approve, qa_failed, failed)', async () => {
    for (const status of ['ready', 'qa_failed', 'failed', 'queued', 'rendering']) {
      sqlite.exec('DELETE FROM render_jobs');
      seed(status);
      expect((await publish({ job_id: 'j1', channels: [{ channel: 'telegram' }] })).status).toBe(409);
    }
    expect(tg).not.toHaveBeenCalled();
  });

  it('approve:true moves ready to approved and publishes each channel with its own variant', async () => {
    seed('ready');
    const res = await publish({
      job_id: 'j1',
      approve: true,
      channels: [{ channel: 'telegram', caption: 'hi', recipientId: '42' }, { channel: 'instagram', caption: 'ig caption' }],
    });
    expect(res.status).toBe(200);
    expect(tg).toHaveBeenCalledWith({ videoUrl: 'https://signed/telegram', caption: 'hi', recipientId: '42' });
    expect(ig).toHaveBeenCalledWith({ videoUrl: 'https://signed/master', caption: 'ig caption', recipientId: undefined });
    expect(row().status).toBe('published');
  });

  it('a failing channel does not block the others and the job stays approved', async () => {
    seed('approved');
    ig.mockRejectedValueOnce(new Error('Instagram Reel was still processing'));
    const res = await publish({ job_id: 'j1', channels: [{ channel: 'instagram' }, { channel: 'telegram', recipientId: '1' }] });
    expect(res.status).toBe(207);
    const pj = JSON.parse(row().publish_json);
    expect(pj.instagram).toMatchObject({ status: 'failed', error: expect.stringContaining('still processing') });
    expect(pj.telegram).toMatchObject({ status: 'published', id: 'tg1' });
    expect(row().status).toBe('approved');
  });

  it('a retry never double-posts a channel that already succeeded', async () => {
    seed('approved');
    ig.mockRejectedValueOnce(new Error('boom'));
    const body = { job_id: 'j1', channels: [{ channel: 'instagram' }, { channel: 'telegram', recipientId: '1' }] };
    await publish(body);
    const retry = await publish(body);
    expect(retry.status).toBe(200);
    expect(tg).toHaveBeenCalledTimes(1);
    expect(ig).toHaveBeenCalledTimes(2);
    expect(row().status).toBe('published');
  });

  it('refuses an expired signed URL with a clear error instead of calling the publisher', async () => {
    const expired = 'https://storage.googleapis.com/b/t.mp4?X-Goog-Date=20260101T000000Z&X-Goog-Expires=604800&X-Goog-Signature=a';
    sqlite
      .prepare("INSERT INTO render_jobs (job_id, spec_hash, status, outputs_json) VALUES ('j1','h','approved',?)")
      .run(JSON.stringify({ 'telegram.mp4': { signed_url: expired } }));
    deps.nowSeconds = () => Date.UTC(2026, 0, 9) / 1000; // 8 days later
    const res = await publish({ job_id: 'j1', channels: [{ channel: 'telegram', recipientId: '1' }] });
    expect(res.status).toBe(207);
    expect(JSON.parse(row().publish_json).telegram.error).toMatch(/expired.*Re-render/);
    expect(tg).not.toHaveBeenCalled();
  });

  it('an unconfigured channel is recorded as failed, not silently skipped', async () => {
    seed('approved');
    const res = await publish({ job_id: 'j1', channels: [{ channel: 'whatsapp', recipientId: '1' }] });
    expect(res.status).toBe(207);
    expect(JSON.parse(row().publish_json).whatsapp.error).toContain('not configured');
  });

  it('a missing output variant is a failure, and unknown channels are rejected up front', async () => {
    sqlite.prepare("INSERT INTO render_jobs (job_id, spec_hash, status, outputs_json) VALUES ('j1','h','approved','{}')").run();
    const res = await publish({ job_id: 'j1', channels: [{ channel: 'telegram', recipientId: '1' }] });
    expect(JSON.parse(row().publish_json).telegram.error).toContain('No telegram.mp4');
    expect(res.status).toBe(207);
    expect((await publish({ job_id: 'j1', channels: [{ channel: 'myspace' }] })).status).toBe(400);
  });

  it('a published job can be sent to an additional channel', async () => {
    seed('approved');
    await publish({ job_id: 'j1', channels: [{ channel: 'telegram', recipientId: '1' }] });
    expect(row().status).toBe('published');
    const res = await publish({ job_id: 'j1', channels: [{ channel: 'instagram' }] });
    expect(res.status).toBe(200);
    expect(ig).toHaveBeenCalledTimes(1);
  });
});

describe('dashboard (owner-scoped) core', () => {
  it("cannot publish another user's job, and listJobsForUser only returns the user's jobs", async () => {
    const { publishRenderJobCore } = await import('./publish');
    const { listJobsForUser } = await import('./jobs');
    sqlite.prepare("INSERT INTO render_jobs (job_id, user_id, spec_hash, status, outputs_json) VALUES ('j1','alice','h','approved',?)").run(JSON.stringify(OUTPUTS));
    sqlite.prepare("INSERT INTO render_jobs (job_id, user_id, spec_hash, status) VALUES ('j2','bob','h2','ready')").run();
    const body = { job_id: 'j1', channels: [{ channel: 'telegram', recipientId: '1' }] };
    expect((await publishRenderJobCore(deps, body, 'bob')).status).toBe(404);
    expect(tg).not.toHaveBeenCalled();
    expect((await publishRenderJobCore(deps, body, 'alice')).status).toBe(200);
    expect((await listJobsForUser(deps.db, 'alice')).map((r) => r.job_id)).toEqual(['j1']);
    expect((await listJobsForUser(deps.db, 'nobody'))).toEqual([]);
  });
});

describe('channel variants', () => {
  it('maps each channel to the right rendered file', async () => {
    const { CHANNEL_VARIANT } = await import('./publish');
    expect(CHANNEL_VARIANT).toEqual({
      instagram: 'master.mp4',
      linkedin: 'linkedin_4x5.mp4',
      telegram: 'telegram.mp4',
      whatsapp: 'whatsapp.mp4',
    });
  });
});

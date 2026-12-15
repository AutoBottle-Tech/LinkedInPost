import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCreateRenderJob, handleRenderCallback, handleRenderJobStatus, MAX_INLINE_SPEC_BYTES, type RenderDeps } from './handlers';
import { signRenderCallback, verifyRenderCallback } from './hmac';
import { canonicalJson, canTransition, pruneCallbackNonces, staleJobSecondsFromEnv, STALE_JOB_SECONDS } from './jobs';

/** Minimal D1 adapter over node:sqlite so the real migration and SQL run in tests. */
function fakeD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../../migrations/0011_render_jobs.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../../migrations/0012_render_callback_nonces.sql', import.meta.url), 'utf8'));
  const prepare = (sql: string) => {
    let params: unknown[] = [];
    const stmt = {
      bind: (...p: unknown[]) => {
        params = p;
        return stmt;
      },
      run: async () => {
        const r = sqlite.prepare(sql).run(...(params as never[]));
        return { success: true, meta: { changes: Number(r.changes) } };
      },
      first: async () => (sqlite.prepare(sql).get(...(params as never[])) as unknown) ?? null,
    };
    return stmt;
  };
  return { prepare } as unknown as D1Database;
}

const NOW = 1_800_000_000;
let n = 0;
let deps: RenderDeps;
let dispatch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  dispatch = vi.fn(async () => undefined);
  n = 0;
  deps = {
    db: fakeD1(),
    schedulerSecret: 'sched',
    callbackSecret: 'cb-secret',
    dispatch,
    newJobId: () => `job${++n}`,
    nowSeconds: () => NOW,
  };
});

const create = (body: unknown, secret = 'sched') =>
  handleCreateRenderJob(
    new Request('https://w/internal/render-jobs', { method: 'POST', headers: { 'X-Scheduler-Secret': secret }, body: JSON.stringify(body) }),
    deps,
  );

async function callback(body: unknown, opts: { secret?: string; t?: number } = {}) {
  const text = JSON.stringify(body);
  const sig = await signRenderCallback(opts.secret ?? 'cb-secret', text, opts.t ?? NOW);
  return handleRenderCallback(new Request('https://w/internal/render-callback', { method: 'POST', headers: { 'X-Render-Signature': sig }, body: text }), deps);
}

describe('hmac', () => {
  it('matches the Python signer (cross-language vector from video/tests/test_remote.py)', async () => {
    expect(await signRenderCallback('s', 'body', 1800000000)).toBe('t=1800000000,v1=d9d51f6a4d14bd3bdd8bbca91dc50d7d0623554ebdf5c41604207bd109e60e91');
  });

  it('verifies a good signature and rejects tampering, wrong secret and stale timestamps', async () => {
    const sig = await signRenderCallback('s', 'body', NOW);
    expect((await verifyRenderCallback('s', sig, 'body', NOW)).ok).toBe(true);
    expect((await verifyRenderCallback('s', sig, 'body!', NOW)).ok).toBe(false);
    expect((await verifyRenderCallback('other', sig, 'body', NOW)).ok).toBe(false);
    expect((await verifyRenderCallback('s', sig, 'body', NOW + 301)).ok).toBe(false);
    expect((await verifyRenderCallback('s', 'garbage', 'body', NOW)).ok).toBe(false);
    expect((await verifyRenderCallback('', sig, 'body', NOW)).ok).toBe(false);
  });
});

describe('state machine', () => {
  it('allows the happy path and blocks skips', () => {
    expect(canTransition('queued', 'rendering')).toBe(true);
    expect(canTransition('rendering', 'ready')).toBe(true);
    expect(canTransition('ready', 'approved')).toBe(true);
    expect(canTransition('approved', 'published')).toBe(true);
    expect(canTransition('ready', 'ready')).toBe(true); // retried callback
    expect(canTransition('queued', 'published')).toBe(false);
    expect(canTransition('published', 'queued')).toBe(false);
    expect(canTransition('failed', 'ready')).toBe(false);
  });

  it('canonicalJson ignores key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  });
});

describe('create render job', () => {
  it('rejects bad secret and bad bodies', async () => {
    expect((await create({ script: { id: 'x' } }, 'nope')).status).toBe(401);
    expect((await create({ script: 'str' })).status).toBe(400);
    expect((await create({ script: {} })).status).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('creates a queued job and dispatches render_video with an inline spec', async () => {
    const res = await create({ script: { id: 'vid1', a: 1 }, userId: 'u@x' });
    expect(res.status).toBe(202);
    const { data } = await res.json<{ data: { jobId: string; status: string; reused: boolean; attempts: number } }>();
    expect(data).toMatchObject({ jobId: 'job1', status: 'queued', reused: false, attempts: 1 });
    expect(dispatch).toHaveBeenCalledWith('render_video', expect.objectContaining({ job_id: 'job1', output_prefix: 'video-renders/job1' }));
    expect(JSON.parse((dispatch.mock.calls[0]![1] as { spec: string }).spec)).toEqual({ a: 1, id: 'vid1' });
  });

  it('accepts a topic-only job and dispatches it without a spec', async () => {
    const res = await create({ topic: '  Why retries need jitter  ', profile: 'linkedin_b2b', userId: 'u@x' });
    expect(res.status).toBe(202);
    expect(dispatch).toHaveBeenCalledWith(
      'render_video',
      expect.objectContaining({ spec: '', topic: 'Why retries need jitter', profile: 'linkedin_b2b' }),
    );
    const { data } = await res.json<{ data: { scriptId: string } }>();
    expect(data.scriptId).toMatch(/^topic-[0-9a-f]{10}$/);
    // Identical topic is reused while in flight.
    const again = await (await create({ topic: 'Why retries need jitter', profile: 'linkedin_b2b', userId: 'u@x' })).json<{ data: { reused: boolean } }>();
    expect(again.data.reused).toBe(true);
    expect((await create({ topic: 'x'.repeat(301) })).status).toBe(400);
  });

  it('reuses an identical in-flight spec instead of re-rendering, unless forced', async () => {
    await create({ script: { id: 'vid1', a: 1, b: 2 }, userId: 'u' });
    const again = await create({ script: { b: 2, id: 'vid1', a: 1 }, userId: 'u' }); // different key order
    expect((await again.json<{ data: { reused: boolean; jobId: string } }>()).data).toMatchObject({ reused: true, jobId: 'job1' });
    expect(dispatch).toHaveBeenCalledTimes(1);
    await create({ script: { id: 'vid1', a: 1, b: 2 }, userId: 'u', force: true });
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('marks the job failed when GitHub dispatch fails', async () => {
    dispatch.mockRejectedValueOnce(new Error('GitHub dispatch failed: 401'));
    const res = await create({ script: { id: 'vid1' } });
    expect(res.status).toBe(502);
    const status = await handleRenderJobStatus(
      new Request('https://w', { method: 'POST', headers: { 'X-Scheduler-Secret': 'sched' }, body: JSON.stringify({ job_id: 'job1' }) }),
      deps,
    );
    expect((await status.json<{ data: { status: string; error: string } }>()).data).toMatchObject({ status: 'failed', error: expect.stringContaining('401') });
  });

  it('rejects a spec too large for inline dispatch', async () => {
    const res = await create({ script: { id: 'big', pad: 'x'.repeat(MAX_INLINE_SPEC_BYTES) } });
    expect(res.status).toBe(413);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('render callback', () => {
  beforeEach(async () => {
    await create({ script: { id: 'vid1' } });
  });

  it('rejects unsigned, wrongly signed and stale callbacks', async () => {
    expect((await handleRenderCallback(new Request('https://w', { method: 'POST', body: '{}' }), deps)).status).toBe(401);
    expect((await callback({ job_id: 'job1', status: 'ready' }, { secret: 'wrong' })).status).toBe(401);
    expect((await callback({ job_id: 'job1', status: 'ready' }, { t: NOW - 1000 })).status).toBe(401);
  });

  it('walks queued -> rendering -> ready and stores outputs and QA', async () => {
    expect((await callback({ job_id: 'job1', status: 'rendering', gha_run_id: 123 })).status).toBe(200);
    const res = await callback({ job_id: 'job1', status: 'ready', outputs: { master: { file: 'master.mp4' } }, qa: { passed: true } });
    const { data } = await res.json<{ data: { status: string; outputs: unknown; qa: unknown; ghaRunId: string } }>();
    expect(data).toMatchObject({ status: 'ready', outputs: { master: { file: 'master.mp4' } }, qa: { passed: true }, ghaRunId: '123' });
  });

  it('accepts a retried callback with the same status', async () => {
    await callback({ job_id: 'job1', status: 'ready' });
    expect((await callback({ job_id: 'job1', status: 'ready' }, { t: NOW + 1 })).status).toBe(200);
  });

  it('rejects a replayed signed callback', async () => {
    expect((await callback({ job_id: 'job1', status: 'rendering' })).status).toBe(200);
    expect((await callback({ job_id: 'job1', status: 'rendering' })).status).toBe(409);
  });

  it('prunes old replay records', async () => {
    await callback({ job_id: 'job1', status: 'rendering' });
    await pruneCallbackNonces(deps.db, NOW + 7200);
    expect((await callback({ job_id: 'job1', status: 'rendering' })).status).toBe(200);
  });

  it('ignores a late runner failure for a job that is already ready', async () => {
    await callback({ job_id: 'job1', status: 'ready' });
    const res = await callback({ job_id: 'job1', status: 'failed', error: 'late' }, { t: NOW + 1 });
    expect(res.status).toBe(409);
    const st = await (await handleRenderJobStatus(new Request('https://w', { method: 'POST', headers: { 'X-Scheduler-Secret': 'sched' }, body: JSON.stringify({ job_id: 'job1' }) }), deps)).json<{ data: { status: string } }>();
    expect(st.data.status).toBe('ready');
  });

  it('reads the stale threshold from env with bounds', () => {
    expect(staleJobSecondsFromEnv(undefined)).toBe(STALE_JOB_SECONDS);
    expect(staleJobSecondsFromEnv('garbage')).toBe(STALE_JOB_SECONDS);
    expect(staleJobSecondsFromEnv('90')).toBe(90 * 60);
    expect(staleJobSecondsFromEnv('1')).toBe(5 * 60);
    expect(staleJobSecondsFromEnv('99999')).toBe(720 * 60);
  });

  it('refuses an invalid transition and clients cannot set approved or published', async () => {
    await callback({ job_id: 'job1', status: 'failed', error: 'boom' });
    expect((await callback({ job_id: 'job1', status: 'ready' })).status).toBe(409);
    expect((await callback({ job_id: 'job1', status: 'published' })).status).toBe(400);
  });

  it('404s an unknown job', async () => {
    expect((await callback({ job_id: 'nope', status: 'ready' })).status).toBe(404);
  });
});

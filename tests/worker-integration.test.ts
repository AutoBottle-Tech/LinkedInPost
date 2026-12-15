/**
 * Integration-style tests: the REAL worker `fetch()` handler with a fake Env (SQLite-backed D1 using the repo's
 * migrations, in-memory KV, real ScheduledPublishAlarm DO). Outbound HTTP (LinkedIn) is mocked on global fetch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/src/index';
import { createFakeEnv, DEV_EMAIL, rpc } from './helpers/fakeWorkerEnv';

type Fixture = ReturnType<typeof createFakeEnv>;
let fx: Fixture;
let fetchCalls: Array<{ url: string; init?: RequestInit }>;

beforeEach(() => {
  fx = createFakeEnv();
  fetchCalls = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      fetchCalls.push({ url, init });
      if (url.includes('api.linkedin.com')) {
        return new Response(JSON.stringify({ id: 'urn:li:share:123' }), { status: 201, headers: { 'x-restli-id': 'urn:li:share:123' } });
      }
      return new Response('unexpected outbound call: ' + url, { status: 500 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function addTopic(topic = 'Why code review matters', date = '2026-06-15') {
  const res = await rpc(worker, fx.env, 'addTopic', { topic, date });
  expect(res.ok, JSON.stringify(res)).toBe(true);
  return res.data as Record<string, any>;
}

async function approve(row: Record<string, any>, selectedText: string, postTime = '') {
  const res = await rpc(worker, fx.env, 'updateRowStatus', { row, status: 'Approved', selectedText, selectedImageId: '', postTime });
  expect(res.ok, JSON.stringify(res)).toBe(true);
  expect(res.data).toEqual({ success: true });
  const rows = (await rpc(worker, fx.env, 'getRows')).data as Array<Record<string, any>>;
  return rows.find((r) => r.topicId === row.topicId)!;
}

describe('auth', () => {
  it('rejects requests without a token and with a wrong token', async () => {
    const none = await rpc(worker, fx.env, 'bootstrap', {}, null);
    expect(none.ok).toBe(false);
    expect(none.status).toBe(401);
    const bad = await rpc(worker, fx.env, 'bootstrap', {}, 'wrong-secret');
    expect(bad.ok).toBe(false);
    expect(bad.status).toBeGreaterThanOrEqual(400);
  });

  it('rejects unknown actions and non-POST methods', async () => {
    const res = await rpc(worker, fx.env, 'doesNotExist');
    expect(res.ok).toBe(false);
    expect(res.status).toBeGreaterThanOrEqual(400);
    const get = await worker.fetch!(new Request('http://localhost:8787/', { method: 'PUT' }), fx.env, {} as ExecutionContext);
    expect(get.status).toBe(405);
  });

  it('refuses the dev bypass when ENVIRONMENT is production', async () => {
    const prod = createFakeEnv({ ENVIRONMENT: 'production' });
    const res = await rpc(worker, prod.env, 'bootstrap');
    expect(res.ok).toBe(false);
  });
});

describe('core loop: bootstrap -> addTopic -> approve -> publish', () => {
  it('bootstrap returns an admin session without a spreadsheet', async () => {
    const res = await rpc(worker, fx.env, 'bootstrap');
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(res.data.email).toBe(DEV_EMAIL);
    expect(res.data.isAdmin).toBe(true);
    expect(String(res.data.config.spreadsheetId ?? '')).toBe('');
    expect(fx.db.query('SELECT id FROM users').map((u) => u.id)).toContain(DEV_EMAIL);
  });

  it('addTopic stores a Topic row in D1 and getRows returns it', async () => {
    const row = await addTopic();
    expect(row.topicId).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.topic).toBe('Why code review matters');
    const rows = await rpc(worker, fx.env, 'getRows');
    expect(rows.ok).toBe(true);
    expect(rows.data.map((r: any) => r.topicId)).toContain(row.topicId);
  });

  it('addTopic validates input', async () => {
    const empty = await rpc(worker, fx.env, 'addTopic', { topic: '   ' });
    expect(empty.ok).toBe(false);
    expect(empty.status).toBe(400);
    const long = await rpc(worker, fx.env, 'addTopic', { topic: 'x'.repeat(2001) });
    expect(long.status).toBe(400);
  });

  it('saveDraftVariants + updateRowStatus move a topic to Approved', async () => {
    const row = await addTopic();
    const variants = ['Hook one is strong\n\nBody 1', 'Hook two is strong\n\nBody 2', 'Hook three is good\n\nBody 3', 'Hook four is fine\n\nBody 4'];
    const saved = await rpc(worker, fx.env, 'saveDraftVariants', { row, variants });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);

    const rows = (await rpc(worker, fx.env, 'getRows')).data as any[];
    const draft = rows.find((r) => r.topicId === row.topicId);
    expect(draft.variant1).toBe(variants[0]);

    const approved = await approve(draft, variants[1]!);
    expect(approved.status).toBe('Approved');
    expect(approved.selectedText).toBe(variants[1]);
  });

  it('rejects an invalid status', async () => {
    const row = await addTopic();
    const res = await rpc(worker, fx.env, 'updateRowStatus', { row, status: 'Bogus' });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
  });

  it('publishContent posts to LinkedIn and marks the row Published', async () => {
    const row = await addTopic();
    const approved = await approve(row, 'Hook line goes here\n\nBody text');

    const res = await rpc(worker, fx.env, 'publishContent', { row: approved, channel: 'linkedin', message: 'Hook line goes here\n\nBody text' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(res.data).toMatchObject({ success: true, channel: 'linkedin', deliveryMode: 'sent', mediaMode: 'text', messageId: 'urn:li:share:123' });

    const li = fetchCalls.find((c) => c.url.includes('api.linkedin.com/v2/ugcPosts'));
    expect(li, 'LinkedIn ugcPosts was called').toBeTruthy();
    const body = JSON.parse(String(li!.init!.body));
    expect(body.author).toBe('urn:li:person:TEST');
    expect(body.specificContent['com.linkedin.ugc.ShareContent'].shareCommentary.text).toBe('Hook line goes here\n\nBody text');
    expect((li!.init!.headers as Record<string, string>).Authorization).toBe('Bearer li-test-token');

    const rows = (await rpc(worker, fx.env, 'getRows')).data as any[];
    expect(rows.find((r) => r.topicId === row.topicId).status).toBe('Published');
  });

  it('publishContent refuses empty text and does not call LinkedIn', async () => {
    const row = await addTopic();
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: '' });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(fetchCalls.filter((c) => c.url.includes('linkedin'))).toHaveLength(0);
  });

  it('a LinkedIn error surfaces as a failure and the row is not marked Published', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: 'Server exploded' }), { status: 500 })),
    );
    const row = await addTopic();
    const approved = await approve(row, 'Hook line goes here\n\nBody');
    const res = await rpc(worker, fx.env, 'publishContent', { row: approved, channel: 'linkedin', message: 'Hook line goes here\n\nBody' });
    expect(res.ok).toBe(false);
    const rows = (await rpc(worker, fx.env, 'getRows')).data as any[];
    expect(rows.find((r) => r.topicId === row.topicId).status).not.toBe('Published');
  });
});

describe('scheduled publish path', () => {
  const future = () => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  };

  it('arms the durable object when the post time is in the future, then publishes when the alarm fires', async () => {
    const row = await addTopic();
    const postTime = future();
    const approved = await approve(row, 'Scheduled hook line here\n\nBody', postTime);

    const armed = await rpc(worker, fx.env, 'publishContent', { row: approved, channel: 'linkedin', message: 'Scheduled hook line here\n\nBody' });
    expect(armed.ok, JSON.stringify(armed)).toBe(true);
    expect(armed.data).toMatchObject({ deliveryMode: 'queued', scheduledTime: postTime });
    expect(fetchCalls.filter((c) => c.url.includes('linkedin'))).toHaveLength(0);
    const objects = [...fx.durable.objects.values()];
    expect(objects).toHaveLength(1);
    expect(objects[0]!.storage.alarm).not.toBeNull();

    await fx.durable.fireAlarms();
    expect(fetchCalls.filter((c) => c.url.includes('api.linkedin.com/v2/ugcPosts'))).toHaveLength(1);
    const rows = (await rpc(worker, fx.env, 'getRows')).data as any[];
    expect(rows.find((r) => r.topicId === row.topicId).status).toBe('Published');
    // second delivery of the same alarm is a no-op (no duplicate post)
    await fx.durable.fireAlarms();
    expect(fetchCalls.filter((c) => c.url.includes('api.linkedin.com/v2/ugcPosts'))).toHaveLength(1);
  });

  it('cancelScheduledPublish disarms the alarm', async () => {
    const row = await addTopic();
    const postTime = future();
    const approved = await approve(row, 'Scheduled hook line here\n\nBody', postTime);
    await rpc(worker, fx.env, 'publishContent', { row: approved, channel: 'linkedin', message: 'Scheduled hook line here\n\nBody' });
    const cancel = await rpc(worker, fx.env, 'cancelScheduledPublish', { topicId: row.topicId, scheduledTime: postTime, channel: 'linkedin' });
    expect(cancel.ok, JSON.stringify(cancel)).toBe(true);
    const objects = [...fx.durable.objects.values()];
    expect(objects[0]!.storage.alarm).toBeNull();
    await fx.durable.fireAlarms();
    expect(fetchCalls.filter((c) => c.url.includes('linkedin'))).toHaveLength(0);
  });

  it('/internal/schedule-linkedin-publish arms with an explicit userId and enforces the scheduler secret', async () => {
    const row = await addTopic();
    const postTime = future();
    const call = (secret?: string) =>
      worker.fetch!(
        new Request('http://localhost:8787/internal/schedule-linkedin-publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Scheduler-Secret': secret } : {}) },
          body: JSON.stringify({ topicId: row.topicId, scheduledTime: postTime, channel: 'linkedin', userId: DEV_EMAIL }),
        }),
        fx.env,
        {} as ExecutionContext,
      );
    expect((await call()).status).toBe(401);
    expect((await call('nope')).status).toBe(401);
    const ok = await call('sched-secret');
    expect(ok.status, await ok.clone().text()).toBe(200);
    const stored = [...fx.durable.objects.values()][0]!.storage.data.get('scheduled-linkedin-task') as { userId: string };
    expect(stored.userId).toBe(DEV_EMAIL);
  });

  it('an armed task whose row does not exist posts nothing', async () => {
    const res = await worker.fetch!(
      new Request('http://localhost:8787/internal/schedule-linkedin-publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Scheduler-Secret': 'sched-secret' },
        body: JSON.stringify({ topicId: 'ghost-topic', scheduledTime: future(), channel: 'linkedin', userId: DEV_EMAIL }),
      }),
      fx.env,
      {} as ExecutionContext,
    );
    expect(res.status).toBe(200);
    await fx.durable.fireAlarms();
    expect(fetchCalls.filter((c) => c.url.includes('linkedin'))).toHaveLength(0);
  });
});

describe('cron', () => {
  it('scheduled() prunes news snapshots without throwing', async () => {
    const waits: Promise<unknown>[] = [];
    worker.scheduled!({} as ScheduledController, fx.env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as unknown as ExecutionContext);
    await expect(Promise.all(waits)).resolves.toBeDefined();
  });
});

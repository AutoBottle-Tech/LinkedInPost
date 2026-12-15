/**
 * Time-zone aware scheduling: the optional IANA `timeZone` on the in-app publish action and on
 * /internal/schedule-linkedin-publish. The REAL worker fetch() + REAL ScheduledPublishAlarm DO class run against
 * fakes (SQLite D1, Map KV, fake DO storage); only LinkedIn HTTP is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { executeScheduledPublish } from '../worker/src/index';
import { createFakeEnv, DEV_EMAIL, rpc } from './helpers/fakeWorkerEnv';

type Fixture = ReturnType<typeof createFakeEnv>;
let fx: Fixture;
let linkedinPosts: number;

beforeEach(() => {
  fx = createFakeEnv();
  linkedinPosts = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('api.linkedin.com')) {
        linkedinPosts += 1;
        return new Response(JSON.stringify({ id: 'urn:li:share:1' }), { status: 201, headers: { 'x-restli-id': 'urn:li:share:1' } });
      }
      return new Response('unexpected outbound call: ' + url, { status: 500 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Wall-clock "YYYY-MM-DD HH:mm" of an instant in `timeZone` (the way a browser form would show it). */
function localWall(ms: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`;
}
const inTwoHoursMs = () => Math.floor((Date.now() + 2 * 3600_000) / 60_000) * 60_000;

async function addApproved(postTime: string, text = 'Zoned hook line here\n\nBody') {
  const add = await rpc(worker, fx.env, 'addTopic', { topic: 'Time zones', date: '2026-06-15' });
  const row = add.data as Record<string, any>;
  const upd = await rpc(worker, fx.env, 'updateRowStatus', { row, status: 'Approved', selectedText: text, selectedImageId: '', postTime });
  expect(upd.ok, JSON.stringify(upd)).toBe(true);
  const rows = (await rpc(worker, fx.env, 'getRows')).data as Array<Record<string, any>>;
  return rows.find((r) => r.topicId === row.topicId)!;
}

const internalSchedule = (body: Record<string, unknown>) =>
  worker.fetch!(
    new Request('http://localhost:8787/internal/schedule-linkedin-publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Scheduler-Secret': 'sched-secret' },
      body: JSON.stringify({ channel: 'linkedin', userId: DEV_EMAIL, ...body }),
    }),
    fx.env,
    { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
  );

const armedStorage = () => [...fx.durable.objects.values()][0]!.storage;

describe('in-app publishContent with timeZone', () => {
  it('Europe/Berlin local slot arms the DO alarm at the right UTC instant and reports scheduledAtUtc', async () => {
    const target = inTwoHoursMs();
    const local = localWall(target, 'Europe/Berlin');
    const row = await addApproved(local);
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText, timeZone: 'Europe/Berlin' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(res.data).toMatchObject({ deliveryMode: 'queued', scheduledTime: local, timeZone: 'Europe/Berlin', scheduledAtUtc: new Date(target).toISOString() });
    expect(armedStorage().alarm).toBe(target);
    expect(armedStorage().data.get('scheduled-linkedin-task')).toMatchObject({ scheduledTime: local, timeZone: 'Europe/Berlin', scheduledAtUtc: new Date(target).toISOString() });
  });

  it('Asia/Kolkata (+05:30) arms the correct instant', async () => {
    const target = inTwoHoursMs();
    const row = await addApproved(localWall(target, 'Asia/Kolkata'));
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText, timeZone: 'Asia/Kolkata' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(armedStorage().alarm).toBe(target);
  });

  it('a local time already in the past in that zone publishes immediately instead of arming', async () => {
    // 1 hour ago expressed as Berlin wall time: read as UTC it would look like the FUTURE (Berlin is ahead of UTC),
    // so this only works when the zone is honoured.
    const past = Math.floor((Date.now() - 3600_000) / 60_000) * 60_000;
    const row = await addApproved(localWall(past, 'Pacific/Auckland'));
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText, timeZone: 'Pacific/Auckland' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(res.data.deliveryMode).toBe('sent');
    expect(linkedinPosts).toBe(1);
    expect(fx.durable.objects.size).toBe(0);
  });

  it('WITHOUT timeZone behaviour is unchanged: the wall time is UTC', async () => {
    const target = inTwoHoursMs();
    const utcWall = localWall(target, 'UTC');
    const row = await addApproved(utcWall);
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(res.data).toMatchObject({ deliveryMode: 'queued', scheduledTime: utcWall, scheduledAtUtc: new Date(target).toISOString() });
    expect(res.data.timeZone).toBeUndefined();
    expect(armedStorage().alarm).toBe(target);
    expect(armedStorage().data.get('scheduled-linkedin-task')).not.toHaveProperty('timeZone');
  });

  it('an invalid timeZone is a 400 VALIDATION_ERROR and nothing is armed or posted', async () => {
    const row = await addApproved(localWall(inTwoHoursMs(), 'UTC'));
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText, timeZone: 'Mars/Olympus_Mons' });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(res.code).toBe('VALIDATION_ERROR');
    expect(fx.durable.objects.size).toBe(0);
    expect(linkedinPosts).toBe(0);
  });

  it('fires the alarm: the post goes out once for a zoned schedule', async () => {
    const target = inTwoHoursMs();
    const row = await addApproved(localWall(target, 'America/New_York'));
    await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText, timeZone: 'America/New_York' });
    await fx.durable.fireAlarms();
    expect(linkedinPosts).toBe(1);
    const rows = (await rpc(worker, fx.env, 'getRows')).data as any[];
    expect(rows.find((r) => r.topicId === row.topicId).status).toBe('Published');
  });

  it('cancelScheduledPublish accepts the local string with the zone, and matches by instant', async () => {
    const target = inTwoHoursMs();
    const local = localWall(target, 'Europe/Berlin');
    const row = await addApproved(local);
    await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText, timeZone: 'Europe/Berlin' });
    // Same instant written as New York wall time: not the same string, same armed instant -> cancels.
    const viaNy = await rpc(worker, fx.env, 'cancelScheduledPublish', { topicId: row.topicId, scheduledTime: localWall(target, 'America/New_York'), timeZone: 'America/New_York', channel: 'linkedin' });
    expect(viaNy.ok, JSON.stringify(viaNy)).toBe(true);
    expect(armedStorage().alarm).toBeNull();
  });

  it('cancel with a different instant (same digits, different zone) is refused and keeps the alarm', async () => {
    const target = inTwoHoursMs();
    const local = localWall(target, 'Europe/Berlin');
    const row = await addApproved(local);
    await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: row.selectedText, timeZone: 'Europe/Berlin' });
    const wrong = await rpc(worker, fx.env, 'cancelScheduledPublish', { topicId: row.topicId, scheduledTime: '2099-01-01 00:00', timeZone: 'Europe/Berlin', channel: 'linkedin' });
    expect(wrong.ok).toBe(false);
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    expect(armedStorage().alarm).toBe(target);
    const badZone = await rpc(worker, fx.env, 'cancelScheduledPublish', { topicId: row.topicId, scheduledTime: local, timeZone: 'Nope/Nope', channel: 'linkedin' });
    expect(badZone.status).toBe(400);
    expect(armedStorage().alarm).toBe(target);
  });
});

describe('/internal/schedule-linkedin-publish with timeZone', () => {
  it('Berlin local slot arms the correct UTC alarm and echoes scheduledAtUtc', async () => {
    const target = inTwoHoursMs();
    const local = localWall(target, 'Europe/Berlin');
    const row = await addApproved(local);
    const res = await internalSchedule({ topicId: row.topicId, topic: row.topic, date: row.date, scheduledTime: local, timeZone: 'Europe/Berlin' });
    const body = (await res.json()) as Record<string, any>;
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ success: true, scheduledTime: local, timeZone: 'Europe/Berlin', scheduledAtUtc: new Date(target).toISOString() });
    expect(armedStorage().alarm).toBe(target);
  });

  it('winter and summer Berlin differ by one hour of UTC offset for the same local wall time', async () => {
    const row = await addApproved('2099-07-01 09:00');
    const summer = await (await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-07-01 09:00', timeZone: 'Europe/Berlin' })).json() as any;
    const winter = await (await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-01-01 09:00', timeZone: 'Europe/Berlin' })).json() as any;
    expect(summer.scheduledAtUtc).toBe('2099-07-01T07:00:00.000Z');
    expect(winter.scheduledAtUtc).toBe('2099-01-01T08:00:00.000Z');
  });

  it('an invalid timeZone is a 400 VALIDATION_ERROR and nothing is armed', async () => {
    const row = await addApproved('2099-07-01 09:00');
    const res = await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-07-01 09:00', timeZone: 'Mars/Olympus_Mons' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
    expect(fx.durable.objects.size).toBe(0);
  });

  it('a non-string timeZone is a 400', async () => {
    const row = await addApproved('2099-07-01 09:00');
    const res = await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-07-01 09:00', timeZone: 42 });
    expect(res.status).toBe(400);
  });

  it('no timeZone: unchanged UTC behaviour, response now also carries scheduledAtUtc', async () => {
    const row = await addApproved('2099-07-01 09:00');
    const res = await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-07-01 09:00' });
    const body = (await res.json()) as Record<string, any>;
    expect(res.status).toBe(200);
    expect(body.scheduledAtUtc).toBe('2099-07-01T09:00:00.000Z');
    expect(body.timeZone).toBeUndefined();
    expect(armedStorage().alarm).toBe(Date.UTC(2099, 6, 1, 9, 0));
  });

  it('a malformed scheduledTime is still rejected', async () => {
    const row = await addApproved('2099-07-01 09:00');
    const res = await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-02-30 09:00', timeZone: 'Europe/Berlin' });
    expect(res.status).toBe(400);
  });

  it('re-arming the same row with a new zone replaces the previous alarm (one DO per row+channel)', async () => {
    const row = await addApproved('2099-07-01 09:00');
    await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-07-01 09:00', timeZone: 'Europe/Berlin' });
    await internalSchedule({ topicId: row.topicId, scheduledTime: '2099-07-01 09:00', timeZone: 'Asia/Kolkata' });
    expect(fx.durable.objects.size).toBe(1);
    expect(armedStorage().alarm).toBe(Date.UTC(2099, 6, 1, 3, 30));
  });
});

describe('ScheduledPublishAlarm DO /arm validation', () => {
  it('rejects an unknown zone with 400', async () => {
    const stub = fx.durable.get(fx.durable.idFromName('t1::linkedin'));
    const res = await stub.fetch('https://do/arm', { method: 'POST', body: JSON.stringify({ topicId: 't1', scheduledTime: '2099-07-01 09:00', timeZone: 'Nope/Nope' }) });
    expect(res.status).toBe(400);
    expect([...fx.durable.objects.values()][0]!.storage.alarm).toBeNull();
  });
});

describe('alarm execution compares INSTANTS, not strings', () => {
  const task = (row: Record<string, any>, extra: Record<string, unknown>) =>
    ({ topicId: row.topicId, channel: 'linkedin', userId: DEV_EMAIL, scheduledTime: row.postTime, ...extra }) as never;

  it('fires when the row Post Time is the same instant as the armed task', async () => {
    const row = await addApproved('2026-06-15 12:00');
    const out = await executeScheduledPublish(fx.env, task(row, { timeZone: 'Europe/Berlin', scheduledAtUtc: '2026-06-15T10:00:00.000Z' }));
    expect(out.outcome).toBe('published');
    expect(linkedinPosts).toBe(1);
  });

  it('fires for a DST-gap slot whose row string differs but resolves to the same instant (02:30 == 03:30 in Berlin)', async () => {
    const row = await addApproved('2026-03-29 03:30');
    const out = await executeScheduledPublish(fx.env, task(row, { scheduledTime: '2026-03-29 02:30', timeZone: 'Europe/Berlin' }));
    expect(out.outcome).toBe('published');
  });

  it('skips as rescheduled when the resolved instant differs', async () => {
    const row = await addApproved('2026-06-15 12:00');
    const out = await executeScheduledPublish(fx.env, task(row, { timeZone: 'Europe/Berlin', scheduledAtUtc: '2026-06-15T09:00:00.000Z' }));
    expect(out).toMatchObject({ outcome: 'skipped', reason: expect.stringContaining('rescheduled') });
    expect(linkedinPosts).toBe(0);
  });

  it('skips when the same wall-clock string is read in a different zone than the one the row was armed with', async () => {
    const row = await addApproved('2026-06-15 12:00');
    // armed as Berlin local (10:00Z) but the row now means 12:00 UTC (no zone on the task would read it as UTC)
    const out = await executeScheduledPublish(fx.env, task(row, { scheduledTime: '2026-06-15 12:00', timeZone: 'Europe/Berlin', scheduledAtUtc: '2026-06-15T12:00:00.000Z' }));
    // task zone Berlin => row read as 10:00Z != armed 12:00Z
    expect(out.outcome).toBe('skipped');
  });

  it('skips when the row has been cleared / is date-only', async () => {
    const row = await addApproved('2026-06-15');
    const out = await executeScheduledPublish(fx.env, task(row, { scheduledTime: '2026-06-15 12:00', timeZone: 'Europe/Berlin' }));
    expect(out.outcome).toBe('skipped');
  });

  it('backward compatible: a legacy UTC task (no timeZone, no scheduledAtUtc) still fires on string-equal rows and skips otherwise', async () => {
    const row = await addApproved('2026-06-15 12:00');
    const skipped = await executeScheduledPublish(fx.env, task(row, { scheduledTime: '2026-06-15 12:01' }));
    expect(skipped.outcome).toBe('skipped');
    const fired = await executeScheduledPublish(fx.env, task(row, {}));
    expect(fired.outcome).toBe('published');
    expect(linkedinPosts).toBe(1);
  });
});

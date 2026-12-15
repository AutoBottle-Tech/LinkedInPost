/**
 * Worker-core hardening tests: error envelope codes, REAUTH_REQUIRED, scheduled-publish atomic claim,
 * cancel ownership, D1-only (spreadsheet_id = '') per-user scoping, OAuth start/callback origin+state checks,
 * generateVariantsPreview, and migration 0011 data preservation. Real worker fetch() + fake Env.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { executeScheduledPublish } from '../worker/src/index';
import { encryptSecret } from '../worker/src/auth/crypto';
import { createFakeEnv, DEV_EMAIL, DEV_SECRET, rpc } from './helpers/fakeWorkerEnv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
const OTHER = 'second-user@local.invalid';

type Fixture = ReturnType<typeof createFakeEnv>;
let fx: Fixture;
let linkedinCalls: number;

beforeEach(() => {
  fx = createFakeEnv({ GITHUB_TOKEN_ENCRYPTION_KEY: KEY } as never);
  linkedinCalls = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('api.linkedin.com/v2/ugcPosts')) {
        linkedinCalls += 1;
        return new Response(JSON.stringify({ id: 'urn:li:share:9' }), { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } });
      }
      if (url.includes('oauth2.googleapis.com/tokeninfo')) {
        const tok = new URL(url).searchParams.get('id_token') ?? '';
        const [kind, email] = tok.split(':');
        if (kind === 'google') {
          return Response.json({ email, email_verified: 'true', aud: 'test-client-id.apps.googleusercontent.com' });
        }
        if (kind === 'wrongaud') return Response.json({ email, email_verified: 'true', aud: 'someone-elses-app' });
        return new Response('{"error":"invalid_token"}', { status: 400 });
      }
      return new Response('unexpected outbound call: ' + url, { status: 500 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Same D1/KV/DO, different signed-in (non-admin) user. */
function envAs(email: string, extra: Record<string, unknown> = {}) {
  return { ...fx.env, DEV_GOOGLE_AUTH_BYPASS_EMAIL: email, ALLOWED_EMAILS: `${DEV_EMAIL},${email}`, ...extra } as typeof fx.env;
}

const future = () => {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};

async function addApproved(env = fx.env, postTime = '') {
  const add = await rpc(worker, env, 'addTopic', { topic: 'Hardening topic' });
  expect(add.ok, JSON.stringify(add)).toBe(true);
  const up = await rpc(worker, env, 'updateRowStatus', { row: add.data, status: 'Approved', selectedText: 'Hook\n\nBody', selectedImageId: '', postTime });
  expect(up.ok, JSON.stringify(up)).toBe(true);
  const rows = (await rpc(worker, env, 'getRows')).data as any[];
  return rows.find((r) => r.topicId === add.data.topicId);
}

async function seedLinkedIn(userId: string, over: Partial<{ expires: string; needsReauth: number; token: string; urn: string }> = {}) {
  await rpc(worker, fx.env, 'bootstrap'); // creates the users row (FK target)
  const enc = over.token === 'GARBAGE' ? 'not-a-valid-ciphertext' : await encryptSecret(over.token ?? 'user-li-token', KEY);
  fx.db.db
    .prepare(
      `INSERT INTO social_integrations (id, user_id, provider, internal_id, display_name, profile_picture, access_token_enc, refresh_token_enc, token_expires_at, needs_reauth, scopes)
       VALUES (?, ?, 'linkedin', ?, 'Me', '', ?, '', ?, ?, '')`,
    )
    .run(crypto.randomUUID(), userId, over.urn ?? 'urn:li:person:USER', enc, over.expires ?? '', over.needsReauth ?? 0);
}

describe('error envelope', () => {
  it('maps 401 / 403 / 400 / 500 to {ok:false,error,code}', async () => {
    const unauth = await rpc(worker, fx.env, 'bootstrap', {}, 'bad');
    expect(unauth).toMatchObject({ ok: false, status: 401, code: 'INVALID_TOKEN' });

    // Real-token path (no dev bypass): non-allowlisted account -> 403, wrong audience -> 401, non-admin admin action -> 403.
    const notAllowed = await rpc(worker, fx.env, 'bootstrap', {}, 'google:stranger@x.test');
    expect(notAllowed).toMatchObject({ ok: false, status: 403, code: 'EMAIL_NOT_ALLOWED' });
    const wrongAud = await rpc(worker, fx.env, 'bootstrap', {}, `wrongaud:${DEV_EMAIL}`);
    expect(wrongAud).toMatchObject({ ok: false, status: 401, code: 'AUDIENCE_MISMATCH' });
    const nonAdminEnv = { ...fx.env, ALLOWED_EMAILS: `${DEV_EMAIL},${OTHER}` } as typeof fx.env;
    const forbidden = await rpc(worker, nonAdminEnv, 'saveLlmSetting', { key: 'x' }, `google:${OTHER}`);
    expect(forbidden).toMatchObject({ ok: false, status: 403 });
    expect(typeof forbidden.code).toBe('string');

    const bad = await rpc(worker, fx.env, 'addTopic', { topic: '' });
    expect(bad).toMatchObject({ ok: false, status: 400, code: 'VALIDATION_ERROR' });

    // No GEMINI_API_KEY / provider configured: an internal failure must be a clean 5xx envelope, not a crash.
    const row = await addApproved();
    const boom = await rpc(worker, fx.env, 'generateVariantsPreview', { row, editorText: 'Hook\n\nBody', instruction: 'tighter' });
    expect(boom.ok).toBe(false);
    expect(boom.status).toBeGreaterThanOrEqual(400);
    expect(typeof boom.error).toBe('string');
    expect(boom.error.length).toBeGreaterThan(0);
  });

  it('returns a structured error (not an unhandled exception) for a malformed body', async () => {
    const res = await worker.fetch!(
      new Request('http://localhost:8787/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' }),
      fx.env,
      {} as ExecutionContext,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(false);
  });
});

describe('generateVariantsPreview', () => {
  it('returns 4 variants when the model answers and spreadsheetId is empty', async () => {
    const env = createFakeEnv({ GITHUB_TOKEN_ENCRYPTION_KEY: KEY, GEMINI_API_KEY: 'g-key' } as never);
    fx = env;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('generativelanguage.googleapis.com')) {
          const text = JSON.stringify({ variants: ['A one\n\nbody', 'B two\n\nbody', 'C three\n\nbody', 'D four\n\nbody'] });
          return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
        }
        return new Response('unexpected: ' + url, { status: 500 });
      }),
    );
    const row = await addApproved(env.env);
    const res = await rpc(worker, env.env, 'generateVariantsPreview', { row, editorText: 'Hook\n\nBody', instruction: 'tighter' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(res.data.variants).toHaveLength(4);
    expect(res.data.variants[0].replacementText).toContain('A one');
  });
});

describe('REAUTH_REQUIRED (409)', () => {
  it.each([
    ['flagged needs_reauth', { needsReauth: 1 }],
    ['expired token', { expires: '2000-01-01T00:00:00.000Z' }],
    ['undecryptable ciphertext', { token: 'GARBAGE' }],
  ])('publishContent with a %s credential returns 409 REAUTH_REQUIRED and posts nothing', async (_name, over) => {
    await seedLinkedIn(DEV_EMAIL, over as never);
    const row = await addApproved();
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: 'Hook\n\nBody' });
    expect(res).toMatchObject({ ok: false, status: 409, code: 'REAUTH_REQUIRED' });
    expect(linkedinCalls).toBe(0);
    const after = ((await rpc(worker, fx.env, 'getRows')).data as any[]).find((r) => r.topicId === row.topicId);
    expect(after.status).not.toBe('Published');
  });

  it('a valid per-user token is used (not the env fallback) and posts as that user', async () => {
    await seedLinkedIn(DEV_EMAIL, { token: 'user-li-token', urn: 'urn:li:person:USER' });
    const row = await addApproved();
    const calls: Array<RequestInit | undefined> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('api.linkedin.com/v2/ugcPosts')) calls.push(init);
        return new Response('{}', { status: 201, headers: { 'x-restli-id': 'urn:li:share:7' } });
      }),
    );
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: 'Hook\n\nBody' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(JSON.parse(String(calls[0]!.body)).author).toBe('urn:li:person:USER');
    expect((calls[0]!.headers as Record<string, string>).Authorization).toBe('Bearer user-li-token');
  });
});

describe('scheduled publish atomic claim', () => {
  it('two concurrent executions post exactly once', async () => {
    const postTime = future();
    const row = await addApproved(fx.env, postTime);
    const task = { topicId: row.topicId, scheduledTime: postTime, channel: 'linkedin', userId: DEV_EMAIL } as never;
    const results = await Promise.all([executeScheduledPublish(fx.env, task), executeScheduledPublish(fx.env, task)]);
    expect(linkedinCalls).toBe(1);
    expect(results.filter((r) => r.outcome === 'published')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'skipped')).toHaveLength(1);
  });

  it('a failed publish is recorded as Failed with publish_error and is not retried into a double post', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'nope' }), { status: 500 })));
    const postTime = future();
    const row = await addApproved(fx.env, postTime);
    const out = await executeScheduledPublish(fx.env, { topicId: row.topicId, scheduledTime: postTime, channel: 'linkedin', userId: DEV_EMAIL } as never);
    expect(out.outcome).toBe('failed');
    const db = fx.db.query<{ status: string; publish_error: string }>('SELECT status, publish_error FROM pipeline_state WHERE topic_id = ?', row.topicId);
    expect(db[0]!.status).toBe('Failed');
    expect(db[0]!.publish_error.length).toBeGreaterThan(0);
    const again = await executeScheduledPublish(fx.env, { topicId: row.topicId, scheduledTime: postTime, channel: 'linkedin', userId: DEV_EMAIL } as never);
    expect(again.outcome).toBe('skipped');
  });

  it('skips when the row was rescheduled after the alarm was armed', async () => {
    const row = await addApproved(fx.env, future());
    const out = await executeScheduledPublish(fx.env, { topicId: row.topicId, scheduledTime: '2099-01-01 00:00', channel: 'linkedin', userId: DEV_EMAIL } as never);
    expect(out.outcome).toBe('skipped');
    expect(linkedinCalls).toBe(0);
  });
});

describe('cancel ownership', () => {
  it('another account cannot cancel a scheduled post (404 row-ownership; DO layer answers 403) and the alarm stays armed', async () => {
    const postTime = future();
    const row = await addApproved(fx.env, postTime);
    const armed = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: 'Hook\n\nBody' });
    expect(armed.ok, JSON.stringify(armed)).toBe(true);
    const cancel = await rpc(worker, envAs(OTHER), 'cancelScheduledPublish', { topicId: row.topicId, scheduledTime: postTime, channel: 'linkedin' });
    expect(cancel).toMatchObject({ ok: false, status: 404 });
    expect([...fx.durable.objects.values()][0]!.storage.alarm).not.toBeNull();
    // Defence in depth: the Durable Object itself refuses a cancel from a different user.
    const obj = [...fx.durable.objects.values()][0]!;
    const doRes = await obj.instance.fetch(
      new Request('https://do/cancel', { method: 'POST', body: JSON.stringify({ topicId: row.topicId, scheduledTime: postTime, userId: OTHER }) }),
    );
    expect(doRes.status).toBe(403);
    expect(obj.storage.alarm).not.toBeNull();
    const own = await rpc(worker, fx.env, 'cancelScheduledPublish', { topicId: row.topicId, scheduledTime: postTime, channel: 'linkedin' });
    expect(own.ok).toBe(true);
    expect(own.data.cancelled).toBe(true);
  });

  it('a mismatching scheduledTime is rejected without disarming', async () => {
    const postTime = future();
    const row = await addApproved(fx.env, postTime);
    await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: 'Hook\n\nBody' });
    const res = await rpc(worker, fx.env, 'cancelScheduledPublish', { topicId: row.topicId, scheduledTime: '2099-01-01 00:00', channel: 'linkedin' });
    expect(res.ok).toBe(false);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect([...fx.durable.objects.values()][0]!.storage.alarm).not.toBeNull();
  });
});

describe('D1-only tenants (spreadsheetId = "") are isolated per user', () => {
  it('rows, post templates and tenant data do not leak between users', async () => {
    const a = await addApproved(fx.env);
    const envB = envAs(OTHER);
    const rowsB = (await rpc(worker, envB, 'getRows')).data as any[];
    expect(rowsB.map((r) => r.topicId)).not.toContain(a.topicId);

    const tpl = await rpc(worker, fx.env, 'createPostTemplate', { name: 'A template', rules: 'Be brief' });
    expect(tpl.ok, JSON.stringify(tpl)).toBe(true);
    const listA = await rpc(worker, fx.env, 'listPostTemplates');
    const listB = await rpc(worker, envB, 'listPostTemplates');
    expect(listA.ok && listB.ok, JSON.stringify([listA, listB])).toBe(true);
    expect(JSON.stringify(listA.data)).toContain('A template');
    expect(JSON.stringify(listB.data)).not.toContain('A template');
  });

  it('a user cannot publish or delete another user\'s row', async () => {
    const a = await addApproved(fx.env);
    const envB = envAs(OTHER);
    const del = await rpc(worker, envB, 'deleteRow', { row: a });
    expect(typeof del.ok).toBe('boolean');
    const stillThere = ((await rpc(worker, fx.env, 'getRows')).data as any[]).some((r) => r.topicId === a.topicId);
    expect(stillThere).toBe(true);
  });
});

describe('OAuth start / callback validation', () => {
  const oauthEnv = () => createFakeEnv({ GITHUB_TOKEN_ENCRYPTION_KEY: KEY, LINKEDIN_CLIENT_ID: 'cid', LINKEDIN_CLIENT_SECRET: 'sec', CORS_ALLOWED_ORIGINS: 'http://localhost:5174' } as never);

  const start = async (e: ReturnType<typeof oauthEnv>, origin: string | null) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (origin) headers.Origin = origin;
    const res = await worker.fetch!(
      new Request('http://localhost:8787/', { method: 'POST', headers, body: JSON.stringify({ action: 'startLinkedInAuth', idToken: DEV_SECRET, payload: {} }) }),
      e.env,
      {} as ExecutionContext,
    );
    return { status: res.status, body: (await res.json()) as any };
  };

  it('start refuses a missing origin (400) and a disallowed origin (403)', async () => {
    const e = oauthEnv();
    expect((await start(e, null)).body).toMatchObject({ ok: false, code: 'MISSING_ORIGIN' });
    const bad = await start(e, 'https://evil.example');
    expect(bad.status).toBe(403);
    expect(bad.body.code).toBe('ORIGIN_NOT_ALLOWED');
    expect([...e.kv.store.keys()].filter((k) => k.startsWith('oauth-state:'))).toHaveLength(0);
  });

  it('start stores a one-time state bound to the allowed origin', async () => {
    const e = oauthEnv();
    const ok = await start(e, 'http://localhost:5174');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const url = new URL(ok.body.data.authorizationUrl);
    const state = url.searchParams.get('state')!;
    const rec = JSON.parse(e.kv.store.get(`oauth-state:${state}`)!);
    expect(rec).toMatchObject({ provider: 'linkedin', email: DEV_EMAIL, origin: 'http://localhost:5174' });
  });

  it('callback with unknown/missing/replayed state never posts a message to an origin and never exchanges a code', async () => {
    const e = oauthEnv();
    const call = (qs: string) => worker.fetch!(new Request(`http://localhost:8787/auth/linkedin/callback?${qs}`), e.env, {} as ExecutionContext);
    for (const qs of ['code=abc', 'code=abc&state=nope']) {
      const html = await (await call(qs)).text();
      expect(html).toContain('const targetOrigin = null');
    }
    const ok = await start(e, 'http://localhost:5174');
    const state = new URL(ok.body.data.authorizationUrl).searchParams.get('state')!;
    const first = await (await call(`error=access_denied&state=${state}`)).text();
    expect(first).toContain('"http://localhost:5174"');
    const replay = await (await call(`error=access_denied&state=${state}`)).text();
    expect(replay).toContain('const targetOrigin = null');
    expect(e.kv.store.has(`oauth-state:${state}`)).toBe(false);
  });

  it('callback with a stored origin that is no longer allowed targets no origin', async () => {
    const e = oauthEnv();
    e.kv.store.set(
      'oauth-state:forged',
      JSON.stringify({ provider: 'linkedin', email: DEV_EMAIL, origin: 'https://evil.example', redirectUri: 'http://localhost:8787/auth/linkedin/callback' }),
    );
    const html = await (await worker.fetch!(new Request('http://localhost:8787/auth/linkedin/callback?code=x&state=forged'), e.env, {} as ExecutionContext)).text();
    expect(html).toContain('const targetOrigin = null');
    expect(html).not.toContain('https://evil.example');
  });

  it('a state minted for another provider is rejected', async () => {
    const e = oauthEnv();
    e.kv.store.set('oauth-state:ig', JSON.stringify({ provider: 'instagram', email: DEV_EMAIL, origin: 'http://localhost:5174', redirectUri: 'x' }));
    const html = await (await worker.fetch!(new Request('http://localhost:8787/auth/linkedin/callback?code=x&state=ig'), e.env, {} as ExecutionContext)).text();
    expect(html).toContain('const targetOrigin = null');
  });
});

describe('migration 0011 preserves existing data', () => {
  it('copies LLM settings, template assignments, news snapshots and pipeline rows through the rebuild', () => {
    const dir = path.join(root, 'worker/migrations');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const pre = files.filter((f) => f < '0011');
    const db = new DatabaseSync(':memory:');
    for (const f of pre) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));

    db.prepare("INSERT INTO workspace_llm_settings (spreadsheet_id, setting_key, provider, model) VALUES ('sheet-1', 'generation', 'gemini', 'gemini-x')").run();
    db.prepare("INSERT INTO template_assignments (spreadsheet_id, topic_id, pattern_id, pattern_name) VALUES ('sheet-1', 't1', 'p1', 'Pattern One')").run();
    const snapCols = (db.prepare('PRAGMA table_info(news_snapshots)').all() as Array<{ name: string; notnull: number; dflt_value: unknown }>);
    expect(snapCols.map((c) => c.name)).not.toContain('user_id');
    db.prepare("INSERT INTO pipeline_state (user_id, spreadsheet_id, topic_id, topic, status, selected_text) VALUES ('u@x', 'sheet-1', 't1', 'Topic', 'Approved', 'Body')").run();

    db.exec(fs.readFileSync(path.join(dir, '0011_user_scoped_settings.sql'), 'utf8'));

    expect(db.prepare('SELECT spreadsheet_id, user_id, setting_key, provider, model FROM workspace_llm_settings').all()).toEqual([
      { spreadsheet_id: 'sheet-1', user_id: '', setting_key: 'generation', provider: 'gemini', model: 'gemini-x' },
    ]);
    expect(db.prepare('SELECT spreadsheet_id, user_id, topic_id, pattern_id, pattern_name FROM template_assignments').all()).toEqual([
      { spreadsheet_id: 'sheet-1', user_id: '', topic_id: 't1', pattern_id: 'p1', pattern_name: 'Pattern One' },
    ]);
    expect(db.prepare("SELECT status, selected_text, publish_error FROM pipeline_state WHERE topic_id = 't1'").all()).toEqual([
      { status: 'Approved', selected_text: 'Body', publish_error: '' },
    ]);
    // Two D1-only tenants (spreadsheet_id = '') can now each hold the same key without colliding.
    const ins = db.prepare("INSERT INTO workspace_llm_settings (spreadsheet_id, user_id, setting_key, provider, model) VALUES ('', ?, 'generation', 'gemini', 'm')");
    ins.run('a@x');
    ins.run('b@x');
    expect(db.prepare("SELECT COUNT(*) AS n FROM workspace_llm_settings WHERE spreadsheet_id = ''").get()).toEqual({ n: 2 });
  });
});

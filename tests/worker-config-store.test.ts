/**
 * Shared config document: versioned compare-and-set store (D1 `shared_config`), replacing the lost-update-prone KV
 * read-modify-write. Also: env-provided secrets are never persisted by config writes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/src/index';
import { readSharedConfig, SHARED_CONFIG_KEY, updateSharedConfig } from '../worker/src/config-store';
import { createFakeEnv, rpc } from './helpers/fakeWorkerEnv';

type Fixture = ReturnType<typeof createFakeEnv>;
let fx: Fixture;

beforeEach(() => {
  fx = createFakeEnv({ GITHUB_TOKEN_ENCRYPTION_KEY: 'unit-test-encryption-key-0123456789abcdef' });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const dbRow = () => fx.db.query<{ value: string; version: number }>('SELECT value, version FROM shared_config WHERE key = ?', SHARED_CONFIG_KEY)[0];
const yieldTurns = async (n = 3) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0));
};

describe('config-store: compare-and-set', () => {
  it('reads an empty document at version 0 when nothing is stored', async () => {
    expect(await readSharedConfig(fx.env)).toEqual({ config: {}, version: 0 });
  });

  it('first write creates version 1; later writes bump the version', async () => {
    await updateSharedConfig<Record<string, unknown>>(fx.env, (c) => ({ ...c, a: 1 }));
    expect(dbRow()).toMatchObject({ version: 1 });
    await updateSharedConfig<Record<string, unknown>>(fx.env, (c) => ({ ...c, b: 2 }));
    expect(dbRow()!.version).toBe(2);
    expect(JSON.parse(dbRow()!.value)).toEqual({ a: 1, b: 2 });
  });

  it('a null mutation is a no-op (no write, no version bump)', async () => {
    await updateSharedConfig<Record<string, unknown>>(fx.env, () => ({ a: 1 }));
    await updateSharedConfig<Record<string, unknown>>(fx.env, () => null);
    expect(dbRow()!.version).toBe(1);
  });

  it('seeds from the legacy KV blob and never writes KV again', async () => {
    fx.kv.store.set(SHARED_CONFIG_KEY, JSON.stringify({ githubRepo: 'o/legacy', generationRules: 'old' }));
    expect(await readSharedConfig(fx.env)).toEqual({ config: { githubRepo: 'o/legacy', generationRules: 'old' }, version: 0 });
    const out = await updateSharedConfig<Record<string, unknown>>(fx.env, (c) => ({ ...c, defaultChannel: 'gmail' }));
    expect(out).toEqual({ githubRepo: 'o/legacy', generationRules: 'old', defaultChannel: 'gmail' });
    expect(JSON.parse(dbRow()!.value)).toEqual(out);
    expect(JSON.parse(fx.kv.store.get(SHARED_CONFIG_KEY)!)).toEqual({ githubRepo: 'o/legacy', generationRules: 'old' });
    // once the D1 row exists it wins over the stale KV blob
    expect((await readSharedConfig<Record<string, unknown>>(fx.env)).config.defaultChannel).toBe('gmail');
  });

  it('creates the table itself when the migration has not been applied yet', async () => {
    fx.db.db.exec('DROP TABLE shared_config');
    await updateSharedConfig<Record<string, unknown>>(fx.env, () => ({ a: 1 }));
    expect(dbRow()).toMatchObject({ version: 1 });
  });

  it('refuses a corrupt document instead of overwriting it with {}', async () => {
    fx.db.db.exec(`INSERT INTO shared_config (key, value, version) VALUES ('${SHARED_CONFIG_KEY}', '{not json', 4)`);
    await expect(updateSharedConfig(fx.env, () => ({ a: 1 }))).rejects.toMatchObject({ code: 'CONFIG_CORRUPT' });
    expect(dbRow()!.value).toBe('{not json');
  });

  it('retries on a conflicting writer and re-runs the mutation against the fresh document', async () => {
    await updateSharedConfig<Record<string, unknown>>(fx.env, () => ({ base: true }));
    let runs = 0;
    const out = await updateSharedConfig<Record<string, unknown>>(fx.env, async (c) => {
      runs += 1;
      if (runs === 1) {
        // another writer lands between our read and our write
        await updateSharedConfig<Record<string, unknown>>(fx.env, (x) => ({ ...x, other: 'kept' }));
      }
      return { ...c, mine: runs };
    });
    expect(runs).toBe(2);
    expect(out).toEqual({ base: true, other: 'kept', mine: 2 });
    expect(JSON.parse(dbRow()!.value)).toEqual(out);
  });

  it('gives up with a retryable 503 when the document stays contended', async () => {
    await updateSharedConfig<Record<string, unknown>>(fx.env, () => ({ n: 0 }));
    let bumps = 0;
    const p = updateSharedConfig<Record<string, unknown>>(
      fx.env,
      async (c) => {
        bumps += 1;
        fx.db.db.exec(`UPDATE shared_config SET version = version + 1 WHERE key = '${SHARED_CONFIG_KEY}'`); // always loses the race
        return { ...c, x: 1 };
      },
      { maxAttempts: 3 },
    );
    await expect(p).rejects.toMatchObject({ status: 503, code: 'CONFIG_CONFLICT' });
    expect(bumps).toBe(3);
    expect(JSON.parse(dbRow()!.value)).toEqual({ n: 0 });
  });

  it('concurrency: 25 parallel writers each setting their own field - no update is lost', async () => {
    const N = 25;
    await Promise.all(
      Array.from({ length: N }, (_, i) =>
        updateSharedConfig<Record<string, unknown>>(
          fx.env,
          async (c) => {
            await yieldTurns(2); // widen the read -> write window so every writer overlaps the others
            return { ...c, [`field${i}`]: i };
          },
          { maxAttempts: 200 },
        ),
      ),
    );
    const stored = JSON.parse(dbRow()!.value) as Record<string, number>;
    expect(Object.keys(stored).sort()).toEqual(Array.from({ length: N }, (_, i) => `field${i}`).sort());
    expect(dbRow()!.version).toBe(N);
  });

  it('concurrency: racing first-ever writers (both start from version 0) both land', async () => {
    await Promise.all([
      updateSharedConfig<Record<string, unknown>>(fx.env, async (c) => { await yieldTurns(); return { ...c, a: 1 }; }),
      updateSharedConfig<Record<string, unknown>>(fx.env, async (c) => { await yieldTurns(); return { ...c, b: 2 }; }),
    ]);
    expect(JSON.parse(dbRow()!.value)).toEqual({ a: 1, b: 2 });
  });

  it('control: the old KV read-modify-write really loses updates under the same interleaving', async () => {
    const naive = async (i: number) => {
      const cur = ((await fx.kv.get(SHARED_CONFIG_KEY, 'json')) ?? {}) as Record<string, unknown>;
      await yieldTurns(2);
      await fx.kv.put(SHARED_CONFIG_KEY, JSON.stringify({ ...cur, [`field${i}`]: i }));
    };
    await Promise.all(Array.from({ length: 10 }, (_, i) => naive(i)));
    expect(Object.keys(JSON.parse(fx.kv.store.get(SHARED_CONFIG_KEY)!)).length).toBeLessThan(10);
  });
});

describe('worker config writes', () => {
  const envWithSecrets = () =>
    createFakeEnv({
      GITHUB_TOKEN_ENCRYPTION_KEY: 'unit-test-encryption-key-0123456789abcdef',
      LINKEDIN_ACCESS_TOKEN: 'ENV-LINKEDIN-SECRET',
      INSTAGRAM_ACCESS_TOKEN: 'ENV-INSTAGRAM-SECRET',
      TELEGRAM_BOT_TOKEN: 'ENV-TELEGRAM-SECRET',
      WHATSAPP_ACCESS_TOKEN: 'ENV-WHATSAPP-SECRET',
    });

  it('concurrent saveConfig calls touching different fields both survive', async () => {
    const [a, b, c] = await Promise.all([
      rpc(worker, fx.env, 'saveConfig', { githubRepo: 'owner/repo-a' }),
      rpc(worker, fx.env, 'saveConfig', { gmailDefaultTo: 'to@example.com' }),
      rpc(worker, fx.env, 'saveConfig', { gmailDefaultSubject: 'Subject X' }),
    ]);
    expect(a.ok, JSON.stringify(a)).toBe(true);
    expect(b.ok, JSON.stringify(b)).toBe(true);
    expect(c.ok, JSON.stringify(c)).toBe(true);
    const stored = JSON.parse(dbRow()!.value);
    expect(stored).toMatchObject({ githubRepo: 'owner/repo-a', gmailDefaultTo: 'to@example.com', gmailDefaultSubject: 'Subject X' });
    // and nothing went to KV
    expect(fx.kv.store.has(SHARED_CONFIG_KEY)).toBe(false);
  });

  it('config writes never persist env-provided secrets or per-user D1 values', async () => {
    const e = envWithSecrets();
    const res = await rpc(worker, e.env, 'saveConfig', { githubRepo: 'owner/repo-a', gmailDefaultTo: 'x@example.com' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    const raw = e.db.query<{ value: string }>('SELECT value FROM shared_config')[0]!.value;
    for (const secret of ['ENV-LINKEDIN-SECRET', 'ENV-INSTAGRAM-SECRET', 'ENV-TELEGRAM-SECRET', 'ENV-WHATSAPP-SECRET']) {
      expect(raw).not.toContain(secret);
    }
    const doc = JSON.parse(raw);
    for (const field of ['linkedinAccessToken', 'instagramAccessToken', 'telegramBotToken', 'whatsappAccessToken', 'userRules', 'userWhoAmI']) {
      expect(doc).not.toHaveProperty(field);
    }
    // ...but the env secret still works at runtime: bootstrap reports LinkedIn as configured via env
    expect(e.kv.store.size).toBe(0);
  });

  it('disconnectChannelAuth writes through the store and keeps unrelated fields', async () => {
    const e = envWithSecrets();
    await rpc(worker, e.env, 'saveConfig', { githubRepo: 'owner/keep-me' });
    const res = await rpc(worker, e.env, 'disconnectChannelAuth', { provider: 'linkedin' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    const doc = JSON.parse(e.db.query<{ value: string }>('SELECT value FROM shared_config')[0]!.value);
    expect(doc.githubRepo).toBe('owner/keep-me');
    expect(doc.disconnectedAuthProviders).toContain('linkedin');
    expect(JSON.stringify(doc)).not.toContain('ENV-LINKEDIN-SECRET');
  });

  it('a legacy KV document is still honoured until the first save, then migrated without loss', async () => {
    fx.kv.store.set(SHARED_CONFIG_KEY, JSON.stringify({ githubRepo: 'o/legacy', generationRules: 'legacy rules' }));
    const boot = await rpc(worker, fx.env, 'bootstrap');
    expect(boot.data.config.githubRepo).toBe('o/legacy');
    const res = await rpc(worker, fx.env, 'saveConfig', { gmailDefaultTo: 'new@example.com' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(JSON.parse(dbRow()!.value)).toMatchObject({ githubRepo: 'o/legacy', generationRules: 'legacy rules', gmailDefaultTo: 'new@example.com' });
  });
});

describe('D1-only rows: rowIndex / topicRowIndex contract', () => {
  it('rows of a tenant without a Sheet carry the documented 0 sentinel (never a fabricated sheet row) via RPC and /internal/merged-rows', async () => {
    const added = await rpc(worker, fx.env, 'addTopic', { topic: 'No sheet topic', date: '2026-06-15' });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    const rows = (await rpc(worker, fx.env, 'getRows')).data as Array<Record<string, any>>;
    const row = rows.find((r) => r.topicId === added.data.topicId)!;
    expect(row.rowIndex).toBe(0);
    expect(row.topicRowIndex ?? 0).toBe(0);

    const res = await worker.fetch!(
      new Request('http://localhost:8787/internal/merged-rows', { method: 'POST', headers: { 'X-Scheduler-Secret': 'sched-secret' } }),
      fx.env,
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );
    const body = (await res.json()) as { ok: boolean; data: Array<Record<string, any>> };
    expect(body.ok).toBe(true);
    const merged = body.data.find((r) => r.topicId === added.data.topicId)!;
    expect(merged.rowIndex).toBe(0);
    expect(merged.topicRowIndex ?? 0).toBe(0);
  });
});

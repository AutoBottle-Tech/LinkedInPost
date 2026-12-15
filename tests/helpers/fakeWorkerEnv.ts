/**
 * Local stand-ins for the Cloudflare bindings used by the main worker, so the real `fetch()` / DO code runs in
 * Node: D1 (backed by node:sqlite with the repo's real migrations), KV (Map), and the ScheduledPublishAlarm
 * Durable Object (real class, fake storage + manually fired alarm).
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { ScheduledPublishAlarm } from '../../worker/src/scheduled-publish';
import type { Env } from '../../worker/src/index';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

type Param = string | number | bigint | null | Uint8Array;
const toParam = (v: unknown): Param => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as Param));
const returnsRows = (sql: string) => /^\s*(select|with|pragma)\b/i.test(sql) || /\breturning\b/i.test(sql);

class FakeStatement {
  private params: Param[] = [];
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
  ) {}

  bind(...values: unknown[]): this {
    this.params = values.map(toParam);
    return this;
  }

  async first<T = unknown>(col?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    const plain = { ...row };
    return (col ? plain[col] : plain) as T;
  }

  async all<T = unknown>(): Promise<{ results: T[]; success: true; meta: Record<string, unknown> }> {
    const stmt = this.db.prepare(this.sql);
    if (!returnsRows(this.sql)) {
      const r = stmt.run(...this.params);
      return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    }
    const results = (stmt.all(...this.params) as Record<string, unknown>[]).map((r) => ({ ...r })) as T[];
    return { results, success: true, meta: { changes: 0 } };
  }

  async run<T = unknown>() {
    if (returnsRows(this.sql)) return this.all<T>();
    const r = this.db.prepare(this.sql).run(...this.params);
    return { results: [] as T[], success: true as const, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    return (this.db.prepare(this.sql).all(...this.params) as Record<string, unknown>[]).map((r) => Object.values(r)) as T[];
  }
}

export class FakeD1 {
  readonly db = new DatabaseSync(':memory:');

  constructor() {
    const dir = path.join(root, 'worker/migrations');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      this.db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
    }
  }

  prepare(sql: string): FakeStatement {
    return new FakeStatement(this.db, sql);
  }

  async batch(statements: FakeStatement[]) {
    this.db.exec('BEGIN');
    try {
      const out = [];
      for (const s of statements) out.push(await s.run());
      this.db.exec('COMMIT');
      return out;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async exec(sql: string) {
    this.db.exec(sql);
    return { count: 1, duration: 0 };
  }

  /** Direct SQL helper for assertions. */
  query<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
    return (this.db.prepare(sql).all(...params.map(toParam)) as Record<string, unknown>[]).map((r) => ({ ...r })) as T[];
  }
}

export class FakeKV {
  readonly store = new Map<string, string>();
  async get(key: string, type?: string) {
    const v = this.store.get(key);
    if (v === undefined) return null;
    return type === 'json' ? JSON.parse(v) : v;
  }
  async put(key: string, value: string) {
    this.store.set(key, value);
  }
  async delete(key: string) {
    this.store.delete(key);
  }
}

class FakeDurableStorage {
  readonly data = new Map<string, unknown>();
  alarm: number | null = null;
  async get<T>(key: string) {
    return this.data.get(key) as T | undefined;
  }
  async put(key: string, value: unknown) {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string) {
    return this.data.delete(key);
  }
  async setAlarm(at: number) {
    this.alarm = at;
  }
  async deleteAlarm() {
    this.alarm = null;
  }
}

export class FakeDurableNamespace {
  readonly objects = new Map<string, { storage: FakeDurableStorage; instance: ScheduledPublishAlarm }>();
  constructor(private readonly getEnv: () => Env) {}

  idFromName(name: string) {
    return { name, toString: () => name };
  }

  private obj(name: string) {
    let o = this.objects.get(name);
    if (!o) {
      const storage = new FakeDurableStorage();
      o = { storage, instance: new ScheduledPublishAlarm({ storage } as never, this.getEnv()) };
      this.objects.set(name, o);
    }
    return o;
  }

  get(id: { name: string }) {
    const o = this.obj(id.name);
    return { fetch: (url: string, init?: RequestInit) => o.instance.fetch(new Request(url, init)) };
  }

  /** Fire the alarm of every armed object (as the runtime would at the scheduled time). */
  async fireAlarms() {
    for (const o of this.objects.values()) {
      if (o.storage.alarm !== null) {
        o.storage.alarm = null;
        await o.instance.alarm();
      }
    }
  }
}

export const DEV_SECRET = 'test-dev-bypass-secret';
export const DEV_EMAIL = 'dev-bypass@local.invalid';

export function createFakeEnv(overrides: Partial<Env> = {}) {
  const db = new FakeD1();
  const kv = new FakeKV();
  const env = {
    PIPELINE_DB: db,
    CONFIG_KV: kv,
    ALLOWED_EMAILS: DEV_EMAIL,
    ADMIN_EMAILS: DEV_EMAIL,
    GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
    GOOGLE_SERVICE_ACCOUNT_JSON: '',
    DEV_GOOGLE_AUTH_BYPASS_SECRET: DEV_SECRET,
    WORKER_SCHEDULER_SECRET: 'sched-secret',
    LINKEDIN_ACCESS_TOKEN: 'li-test-token',
    LINKEDIN_PERSON_URN: 'urn:li:person:TEST',
    ...overrides,
  } as unknown as Env;
  const durable = new FakeDurableNamespace(() => env);
  (env as unknown as Record<string, unknown>).SCHEDULED_LINKEDIN_PUBLISH = durable;
  return { env, db, kv, durable };
}

/** POST an RPC action to the worker the same way the frontend does (loopback URL so the dev bypass is honoured). */
export async function rpc(
  worker: ExportedHandler<Env>,
  env: Env,
  action: string,
  payload: Record<string, unknown> = {},
  idToken: string | null | undefined = DEV_SECRET,
) {
  const res = await worker.fetch!(
    new Request('http://localhost:8787/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5174' },
      body: JSON.stringify({ action, idToken, payload }),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
  );
  const body = (await res.json()) as { ok: boolean; data?: any; error?: string; code?: string };
  return { status: res.status, ...body };
}

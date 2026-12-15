/**
 * Versioned store for the workspace-level shared config document.
 *
 * It used to live in Workers KV as one JSON blob updated read-modify-write. KV cannot do compare-and-set, so two
 * concurrent writers (admin saves, OAuth callbacks, token-clearing on a failed decrypt) lost updates. The document
 * now lives in the D1 row `shared_config` and every write is an optimistic-concurrency update:
 *
 *   read (value, version) -> mutate a COPY -> UPDATE ... SET version = version + 1 WHERE version = <read version>
 *
 * When another writer got in first the UPDATE matches zero rows and the whole read-mutate-write is retried against
 * the fresh document, so concurrent edits to different fields both survive.
 *
 * Migration: while no D1 row exists the legacy KV blob is read (version 0). The first successful write seeds the
 * D1 row from it (INSERT ... ON CONFLICT DO NOTHING, so two racing seeders also resolve to exactly one winner).
 * KV is never written again.
 */
import { ConfigError, ServiceUnavailableError } from './errors';

export const SHARED_CONFIG_KEY = 'shared-config';
const DEFAULT_MAX_ATTEMPTS = 10;

export interface ConfigStoreEnv {
  CONFIG_KV: KVNamespace;
  PIPELINE_DB: D1Database;
}

export interface VersionedConfig<T> {
  config: Partial<T>;
  /** 0 = no D1 row yet (document, if any, came from legacy KV). */
  version: number;
}

interface ConfigRow {
  value: string;
  version: number;
}

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS shared_config (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;

/** Per-isolate: the migration may not have been applied yet on a fresh deploy; create the table once if so. */
const ensured = new WeakSet<object>();

function isMissingTable(error: unknown): boolean {
  return /no such table:?\s*shared_config/i.test(error instanceof Error ? error.message : String(error));
}

async function withTable<R>(env: ConfigStoreEnv, op: () => Promise<R>): Promise<R> {
  try {
    return await op();
  } catch (error) {
    if (!isMissingTable(error) || ensured.has(env.PIPELINE_DB)) {
      throw error;
    }
    await env.PIPELINE_DB.prepare(CREATE_TABLE_SQL).run();
    ensured.add(env.PIPELINE_DB);
    return op();
  }
}

function parseDocument<T>(raw: string): Partial<T> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigError('The stored shared configuration is not valid JSON.', 'CONFIG_CORRUPT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigError('The stored shared configuration is not a JSON object.', 'CONFIG_CORRUPT');
  }
  return parsed as Partial<T>;
}

/** Current document + its version. Falls back to the legacy KV blob until the first D1 write. */
export async function readSharedConfig<T extends object>(env: ConfigStoreEnv): Promise<VersionedConfig<T>> {
  const row = await withTable(env, () =>
    env.PIPELINE_DB.prepare('SELECT value, version FROM shared_config WHERE key = ?1').bind(SHARED_CONFIG_KEY).first<ConfigRow>(),
  );
  if (row) {
    return { config: parseDocument<T>(row.value), version: Number(row.version) };
  }
  const legacy = await env.CONFIG_KV.get<Partial<T>>(SHARED_CONFIG_KEY, 'json');
  return { config: legacy && typeof legacy === 'object' ? legacy : {}, version: 0 };
}

/** One compare-and-set attempt. True when this writer won. */
async function writeIfUnchanged(env: ConfigStoreEnv, next: object, expectedVersion: number): Promise<boolean> {
  const value = JSON.stringify(next);
  const now = new Date().toISOString();
  const result = await withTable(env, () =>
    expectedVersion === 0
      ? env.PIPELINE_DB
          .prepare('INSERT INTO shared_config (key, value, version, updated_at) VALUES (?1, ?2, 1, ?3) ON CONFLICT(key) DO NOTHING')
          .bind(SHARED_CONFIG_KEY, value, now)
          .run()
      : env.PIPELINE_DB
          .prepare('UPDATE shared_config SET value = ?2, version = version + 1, updated_at = ?3 WHERE key = ?1 AND version = ?4')
          .bind(SHARED_CONFIG_KEY, value, now, expectedVersion)
          .run(),
  );
  return Number(result.meta?.changes ?? 0) === 1;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface UpdateSharedConfigOptions {
  maxAttempts?: number;
}

/**
 * Atomically apply `mutate` to the shared config.
 *
 * `mutate` receives a private copy of the CURRENT stored document and returns the document to store, or
 * null/undefined to leave it untouched. It may run several times (once per conflict), so it must be pure with
 * respect to the document and must not depend on a snapshot captured before the call.
 *
 * Resolves with the stored document after the write (or the unchanged one). Throws a retryable 503 when the
 * document stayed contended for `maxAttempts` rounds.
 */
export async function updateSharedConfig<T extends object>(
  env: ConfigStoreEnv,
  mutate: (current: Partial<T>) => Promise<Partial<T> | null | undefined> | Partial<T> | null | undefined,
  options: UpdateSharedConfigOptions = {},
): Promise<Partial<T>> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const { config, version } = await readSharedConfig<T>(env);
    const next = await mutate(structuredClone(config));
    if (next === null || next === undefined) {
      return config;
    }
    if (await writeIfUnchanged(env, next, version)) {
      // Round-trip through JSON so callers see exactly what a later read returns (undefined fields dropped).
      return JSON.parse(JSON.stringify(next)) as Partial<T>;
    }
    if (attempt < maxAttempts) {
      await sleep(Math.floor(Math.random() * 8 * attempt));
    }
  }
  throw new ServiceUnavailableError('Settings are being changed by someone else right now. Try again in a moment.', 'CONFIG_CONFLICT');
}

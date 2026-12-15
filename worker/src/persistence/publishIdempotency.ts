/**
 * Publish idempotency keys. One key per user publish attempt per channel; a repeat with the same key + topic
 * returns the stored success (`deduped: true`) without re-posting. Failed attempts release their claim and never
 * store a success. Rows live 24h and are purged by the cron (`purgeExpiredPublishIdempotency`).
 */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
/** A claim that never completed (worker crash) stops blocking retries after this long. */
export const IDEMPOTENCY_PENDING_STALE_MS = 5 * 60 * 1000;
export const IDEMPOTENCY_KEY_MAX = 100;

export interface IdempotencyRecord {
  topicId: string;
  channel: string;
  status: 'pending' | 'done';
  resultJson: string;
  createdAt: number;
}

export interface IdempotencyStore {
  get(userId: string, key: string): Promise<IdempotencyRecord | null>;
  /** Inserts/replaces a pending claim. Returns false if a live (non-stale) claim/result for the same topic already exists. */
  claim(userId: string, key: string, topicId: string, channel: string, now: number): Promise<boolean>;
  complete(userId: string, key: string, resultJson: string): Promise<void>;
  release(userId: string, key: string): Promise<void>;
}

/** Returns the trimmed key, '' when absent; throws on a non-string or over-long key. */
export function parseIdempotencyKey(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw new Error('idempotencyKey must be a string.');
  const key = value.trim();
  if (key.length > IDEMPOTENCY_KEY_MAX) throw new Error(`idempotencyKey must be at most ${IDEMPOTENCY_KEY_MAX} characters.`);
  return key;
}

function dedupedResult<T extends object>(resultJson: string): T & { deduped: true } {
  try {
    return { ...(JSON.parse(resultJson) as T), deduped: true };
  } catch {
    return { success: true, deduped: true } as unknown as T & { deduped: true };
  }
}

export async function withIdempotency<T extends object>(
  store: IdempotencyStore,
  opts: { userId: string; key: string; topicId: string; channel: string; now?: number },
  run: () => Promise<T>,
): Promise<T | (T & { deduped: true })> {
  const { userId, key, topicId, channel } = opts;
  if (!key) return run();
  const now = opts.now ?? Date.now();

  const existing = await store.get(userId, key);
  if (existing && existing.topicId === topicId && now - existing.createdAt < IDEMPOTENCY_TTL_MS) {
    if (existing.status === 'done') {
      return dedupedResult<T>(existing.resultJson);
    } else if (now - existing.createdAt < IDEMPOTENCY_PENDING_STALE_MS) {
      throw new Error('This publish is already in progress. Wait a moment, then check the topic status before retrying.');
    }
  }

  const claimed = await store.claim(userId, key, topicId, channel, now);
  if (!claimed) {
    // Lost a race: if the winner already finished, return its result instead of failing.
    const after = await store.get(userId, key);
    if (after && after.topicId === topicId && after.status === 'done') return dedupedResult<T>(after.resultJson);
    throw new Error('This publish is already in progress. Wait a moment, then check the topic status before retrying.');
  }
  try {
    const result = await run();
    await store.complete(userId, key, JSON.stringify(result)).catch((e) => {
      console.error('[idempotency] storing result failed:', e instanceof Error ? e.message : e);
    });
    return result;
  } catch (error) {
    await store.release(userId, key).catch(() => undefined);
    throw error;
  }
}

export function createD1IdempotencyStore(db: D1Database): IdempotencyStore {
  return {
    async get(userId, key) {
      const row = await db
        .prepare(
          `SELECT topic_id, channel, status, result_json, created_at FROM publish_idempotency WHERE user_id = ?1 AND idempotency_key = ?2`,
        )
        .bind(userId, key)
        .first<{ topic_id: string; channel: string; status: string; result_json: string; created_at: number }>();
      if (!row) return null;
      return {
        topicId: row.topic_id,
        channel: row.channel,
        status: row.status === 'done' ? 'done' : 'pending',
        resultJson: row.result_json ?? '',
        createdAt: Number(row.created_at),
      };
    },
    async claim(userId, key, topicId, channel, now) {
      // Replace only rows that are expired, stale-pending, or belong to a different topic; otherwise leave the live one.
      const res = await db
        .prepare(
          `INSERT INTO publish_idempotency (user_id, idempotency_key, topic_id, channel, status, result_json, created_at)
           VALUES (?1, ?2, ?3, ?4, 'pending', '', ?5)
           ON CONFLICT (user_id, idempotency_key) DO UPDATE SET
             topic_id = excluded.topic_id, channel = excluded.channel, status = 'pending', result_json = '', created_at = excluded.created_at
           WHERE publish_idempotency.topic_id != excluded.topic_id
              OR publish_idempotency.created_at < ?6
              OR (publish_idempotency.status = 'pending' AND publish_idempotency.created_at < ?7)`,
        )
        .bind(userId, key, topicId, channel, now, now - IDEMPOTENCY_TTL_MS, now - IDEMPOTENCY_PENDING_STALE_MS)
        .run();
      return Number(res.meta?.changes ?? 0) > 0;
    },
    async complete(userId, key, resultJson) {
      await db
        .prepare(`UPDATE publish_idempotency SET status = 'done', result_json = ?3 WHERE user_id = ?1 AND idempotency_key = ?2`)
        .bind(userId, key, resultJson)
        .run();
    },
    async release(userId, key) {
      await db
        .prepare(`DELETE FROM publish_idempotency WHERE user_id = ?1 AND idempotency_key = ?2 AND status = 'pending'`)
        .bind(userId, key)
        .run();
    },
  };
}

export async function purgeExpiredPublishIdempotency(db: D1Database, now = Date.now()): Promise<void> {
  await db.prepare(`DELETE FROM publish_idempotency WHERE created_at < ?1`).bind(now - IDEMPOTENCY_TTL_MS).run();
}

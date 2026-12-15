import { describe, expect, it } from 'vitest';
import {
  IDEMPOTENCY_PENDING_STALE_MS,
  IDEMPOTENCY_TTL_MS,
  parseIdempotencyKey,
  withIdempotency,
  type IdempotencyRecord,
  type IdempotencyStore,
} from './publishIdempotency';

function memoryStore(): IdempotencyStore & { rows: Map<string, IdempotencyRecord> } {
  const rows = new Map<string, IdempotencyRecord>();
  const k = (u: string, key: string) => `${u}|${key}`;
  return {
    rows,
    async get(u, key) { return rows.get(k(u, key)) ?? null; },
    async claim(u, key, topicId, channel, now) {
      const ex = rows.get(k(u, key));
      if (ex && ex.topicId === topicId && now - ex.createdAt < IDEMPOTENCY_TTL_MS && (ex.status === 'done' || now - ex.createdAt < IDEMPOTENCY_PENDING_STALE_MS)) return false;
      rows.set(k(u, key), { topicId, channel, status: 'pending', resultJson: '', createdAt: now });
      return true;
    },
    async complete(u, key, resultJson) { const r = rows.get(k(u, key)); if (r) { r.status = 'done'; r.resultJson = resultJson; } },
    async release(u, key) { if (rows.get(k(u, key))?.status === 'pending') rows.delete(k(u, key)); },
  };
}
const opts = { userId: 'u', key: 'k1', topicId: 't1', channel: 'linkedin' };

describe('parseIdempotencyKey', () => {
  it('accepts absent, trims, rejects non-string and >100 chars', () => {
    expect(parseIdempotencyKey(undefined)).toBe('');
    expect(parseIdempotencyKey('  abc ')).toBe('abc');
    expect(() => parseIdempotencyKey(5)).toThrow();
    expect(() => parseIdempotencyKey('x'.repeat(101))).toThrow();
    expect(parseIdempotencyKey('x'.repeat(100))).toHaveLength(100);
  });
});

describe('withIdempotency', () => {
  it('runs without a key every time', async () => {
    let n = 0;
    const store = memoryStore();
    await withIdempotency(store, { ...opts, key: '' }, async () => ({ n: ++n }));
    await withIdempotency(store, { ...opts, key: '' }, async () => ({ n: ++n }));
    expect(n).toBe(2);
  });

  it('returns the stored result with deduped:true and does not run again', async () => {
    const store = memoryStore();
    let n = 0;
    const first = await withIdempotency(store, opts, async () => ({ success: true, messageId: `m${++n}` }));
    const second = await withIdempotency(store, opts, async () => ({ success: true, messageId: `m${++n}` }));
    expect(first).toEqual({ success: true, messageId: 'm1' });
    expect(second).toEqual({ success: true, messageId: 'm1', deduped: true });
    expect(n).toBe(1);
  });

  it('does not store a failure; a retry with the same key runs again', async () => {
    const store = memoryStore();
    await expect(withIdempotency(store, opts, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(store.rows.size).toBe(0);
    const r = await withIdempotency(store, opts, async () => ({ success: true }));
    expect(r).toEqual({ success: true });
  });

  it('treats the same key on another topic as a fresh publish', async () => {
    const store = memoryStore();
    let n = 0;
    await withIdempotency(store, opts, async () => ({ n: ++n }));
    const other = await withIdempotency(store, { ...opts, topicId: 't2' }, async () => ({ n: ++n }));
    expect(other).toEqual({ n: 2 });
  });

  it('blocks a concurrent duplicate while the first is in flight, then dedupes', async () => {
    const store = memoryStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = withIdempotency(store, opts, async () => { await gate; return { success: true }; });
    await Promise.resolve();
    await expect(withIdempotency(store, opts, async () => ({ success: true }))).rejects.toThrow(/already in progress/);
    release();
    await first;
    expect(await withIdempotency(store, opts, async () => ({ success: true, again: true }))).toEqual({ success: true, deduped: true });
  });

  it('re-publishes after the TTL and after a stale pending claim', async () => {
    const store = memoryStore();
    const t0 = 1_000_000;
    await withIdempotency(store, { ...opts, now: t0 }, async () => ({ v: 1 }));
    const afterTtl = await withIdempotency(store, { ...opts, now: t0 + IDEMPOTENCY_TTL_MS + 1 }, async () => ({ v: 2 }));
    expect(afterTtl).toEqual({ v: 2 });
    store.rows.set('u|k1', { topicId: 't1', channel: 'linkedin', status: 'pending', resultJson: '', createdAt: t0 });
    const stale = await withIdempotency(store, { ...opts, now: t0 + IDEMPOTENCY_PENDING_STALE_MS + 1 }, async () => ({ v: 3 }));
    expect(stale).toEqual({ v: 3 });
  });
});

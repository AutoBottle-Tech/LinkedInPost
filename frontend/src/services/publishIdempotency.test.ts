import { describe, expect, it } from 'vitest';
import { newIdempotencyKey, PublishAttemptKeys } from './publishIdempotency';

describe('publish idempotency keys', () => {
  it('generates distinct keys within the worker limit', () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(100);
  });

  it('reuses the key per channel until released (Retry)', () => {
    const keys = new PublishAttemptKeys();
    const li = keys.keyFor('linkedin');
    expect(keys.keyFor('linkedin')).toBe(li);
    expect(keys.keyFor('telegram')).not.toBe(li);
    keys.release('linkedin');
    expect(keys.keyFor('linkedin')).not.toBe(li);
  });

  it('starts a new attempt when the content fingerprint changes', () => {
    const keys = new PublishAttemptKeys();
    keys.syncFingerprint('a');
    const k = keys.keyFor('linkedin');
    keys.syncFingerprint('a');
    expect(keys.keyFor('linkedin')).toBe(k);
    keys.syncFingerprint('b');
    expect(keys.keyFor('linkedin')).not.toBe(k);
  });
});

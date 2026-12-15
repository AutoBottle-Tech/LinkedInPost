import type { ChannelId } from '@/integrations/channels';

/** New opaque idempotency key (<= 100 chars, as the worker requires). */
export function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return `pub-${c.randomUUID()}`;
  return `pub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Keys for one publish attempt per channel. A key is created lazily and REUSED until the channel succeeds
 * (so Retry after a timeout / partial failure cannot double-post) or the content changes (a new attempt).
 */
export class PublishAttemptKeys {
  private keys = new Map<ChannelId, string>();
  private fingerprint = '';

  /** Starts a fresh attempt set when the content fingerprint differs from the last one. */
  syncFingerprint(fingerprint: string): void {
    if (fingerprint !== this.fingerprint) {
      this.keys.clear();
      this.fingerprint = fingerprint;
    }
  }

  keyFor(channel: ChannelId): string {
    let key = this.keys.get(channel);
    if (!key) {
      key = newIdempotencyKey();
      this.keys.set(channel, key);
    }
    return key;
  }

  /** Call after a confirmed success so the next user attempt gets a new key. */
  release(channel: ChannelId): void {
    this.keys.delete(channel);
  }

  clear(): void {
    this.keys.clear();
    this.fingerprint = '';
  }
}

import type { ChannelId } from '@/integrations/channels';
import type { PublishAttemptKeys } from './publishIdempotency';

export type ChannelPublishStatus = 'success' | 'failed' | 'skipped';

export interface ChannelPublishResult {
  channel: ChannelId;
  status: ChannelPublishStatus;
  /** Human-readable failure (raw error message; callers map it with friendlyError for display). */
  error?: string;
  /** The worker answered from a stored earlier attempt. */
  deduped?: boolean;
  /** 'sent' or 'queued' when known. */
  deliveryMode?: 'sent' | 'queued';
  scheduledTime?: string;
}

/** Throw from `publishOne` when no publish call happened (e.g. the host blocked it with its own message). */
export class PublishSkippedError extends Error {}

export interface PublishOneOutcome {
  deduped?: boolean;
  deliveryMode?: 'sent' | 'queued';
  scheduledTime?: string;
}

/**
 * Publishes to each channel in order (the delivery channel first), one idempotency key per channel.
 * Never throws: each channel's outcome lands in the result list so one failure does not block the others.
 * `previous` results are kept for channels not in `channels` (used by "retry only failed").
 */
export async function publishToChannels(params: {
  channels: ChannelId[];
  keys: PublishAttemptKeys;
  publishOne: (channel: ChannelId, idempotencyKey: string) => Promise<PublishOneOutcome | void>;
  /** Pre-flight check per channel; return a reason to skip the call and mark the channel failed. */
  precheck?: (channel: ChannelId) => string | null;
  previous?: ChannelPublishResult[];
  onProgress?: (results: ChannelPublishResult[]) => void;
}): Promise<ChannelPublishResult[]> {
  const { channels, keys, publishOne, precheck, previous = [], onProgress } = params;
  const results = new Map<ChannelId, ChannelPublishResult>(previous.map((r) => [r.channel, r]));
  const emit = () => onProgress?.([...results.values()]);
  for (const channel of channels) {
    const blocked = precheck?.(channel) ?? null;
    if (blocked) {
      results.set(channel, { channel, status: 'failed', error: blocked });
      emit();
      continue;
    }
    try {
      const outcome = (await publishOne(channel, keys.keyFor(channel))) || {};
      keys.release(channel);
      results.set(channel, { channel, status: 'success', ...outcome });
    } catch (error) {
      if (error instanceof PublishSkippedError) {
        results.set(channel, { channel, status: 'skipped', error: error.message });
        emit();
        continue;
      }
      results.set(channel, { channel, status: 'failed', error: error instanceof Error ? error.message : String(error) });
    }
    emit();
  }
  return [...results.values()];
}

/** Channels that still need a (re)try: failed ones only. */
export function failedChannels(results: ChannelPublishResult[]): ChannelId[] {
  return results.filter((r) => r.status === 'failed').map((r) => r.channel);
}

export function summarizeResults(results: ChannelPublishResult[]): { ok: number; failed: number } {
  return {
    ok: results.filter((r) => r.status === 'success').length,
    failed: results.filter((r) => r.status === 'failed').length,
  };
}

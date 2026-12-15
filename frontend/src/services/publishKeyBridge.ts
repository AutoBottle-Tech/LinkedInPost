import type { ChannelId } from '@/integrations/channels';
import type { PublishContentResult } from './backendApi';

/**
 * The editor hands publishing to a host callback (`onPublishNow`) that calls `BackendApi.publishContent` itself and
 * reports failures with its own dialogs. This bridge lets the editor (1) pre-arm the idempotency key for the
 * upcoming call and (2) read back the outcome of that call, without changing the host callback's signature.
 */
export type PublishOutcome = { ok: true; result: PublishContentResult } | { ok: false; error: unknown };

const keys = new Map<string, string>();
const outcomes = new Map<string, PublishOutcome>();
const id = (topicId: string, channel: ChannelId) => `${topicId}::${channel}`;

export function armPublishKey(topicId: string, channel: ChannelId, key: string): void {
  keys.set(id(topicId, channel), key);
  outcomes.delete(id(topicId, channel));
}

export function disarmPublishKey(topicId: string, channel: ChannelId): void {
  keys.delete(id(topicId, channel));
}

export function armedPublishKey(topicId: string | undefined, channel: ChannelId): string | undefined {
  return topicId ? keys.get(id(topicId, channel)) : undefined;
}

export function recordPublishOutcome(topicId: string | undefined, channel: ChannelId, outcome: PublishOutcome): void {
  if (topicId) outcomes.set(id(topicId, channel), outcome);
}

/** Returns and clears the outcome of the last publish call for this topic/channel (undefined: no call reached the API). */
export function takePublishOutcome(topicId: string, channel: ChannelId): PublishOutcome | undefined {
  const o = outcomes.get(id(topicId, channel));
  outcomes.delete(id(topicId, channel));
  return o;
}

const held = new Set<string>();

/** Multi-channel publish: the host must not leave the editor after the primary channel succeeds (the results list lives there). */
export function holdEditorOpen(topicId: string, hold: boolean): void {
  if (hold) held.add(topicId);
  else held.delete(topicId);
}

export function isEditorHeldOpen(topicId: string | undefined): boolean {
  return topicId ? held.has(topicId) : false;
}

/**
 * Single source of truth for per-channel character / hashtag limits.
 *
 * - `hard`: the publish limit of the channel. Anything above is invalid (never published as-is).
 * - `target`: the default length we ask the writer to aim for when the pattern has no `maxPostChars`.
 * - `maxHashtags`: how many hashtags the channel adapter will keep (0 = strip hashtag lines).
 */
export interface ChannelLimit {
  hard: number;
  target: number;
  maxHashtags: number;
}

export const CHANNEL_LIMITS: Record<string, ChannelLimit> = {
  linkedin: { hard: 3000, target: 1300, maxHashtags: 5 },
  instagram: { hard: 2200, target: 1000, maxHashtags: 15 },
  whatsapp: { hard: 1000, target: 600, maxHashtags: 0 },
  email: { hard: 10000, target: 2000, maxHashtags: 0 },
  gmail: { hard: 10000, target: 2000, maxHashtags: 0 },
  telegram: { hard: 4096, target: 1500, maxHashtags: 3 },
};

export const DEFAULT_CHANNEL_LIMIT: ChannelLimit = { hard: 3000, target: 1300, maxHashtags: 5 };

export function getChannelLimit(channel: string | undefined | null): ChannelLimit {
  return CHANNEL_LIMITS[String(channel ?? '').trim().toLowerCase()] ?? DEFAULT_CHANNEL_LIMIT;
}

/** Writer target length: the pattern's own budget (if any) clamped to the channel's hard limit. */
export function resolveTargetChars(channel: string, patternMaxPostChars?: number): number {
  const limit = getChannelLimit(channel);
  return Math.min(patternMaxPostChars && patternMaxPostChars > 0 ? patternMaxPostChars : limit.target, limit.hard);
}

/**
 * Single source of truth (inside generation-worker) for per-channel text limits.
 *
 * - hardMax: the platform limit. Anything above this cannot be published.
 *   Mirrors frontend/src/services/channelLimits.ts.
 * - targetMax: what the writer is asked to aim for. Short enough to perform well
 *   on the channel (LinkedIn sweet spot ~1300), always <= hardMax.
 */
export interface ChannelTextLimit {
  hardMax: number;
  targetMax: number;
  /** Visible characters before the "see more" fold (0 = n/a). */
  fold: number;
  maxHashtags: number;
}

export const CHANNEL_TEXT_LIMITS: Record<string, ChannelTextLimit> = {
  linkedin: { hardMax: 3000, targetMax: 1300, fold: 210, maxHashtags: 5 },
  instagram: { hardMax: 2200, targetMax: 900, fold: 125, maxHashtags: 15 },
  telegram: { hardMax: 4096, targetMax: 1000, fold: 0, maxHashtags: 3 },
  whatsapp: { hardMax: 4096, targetMax: 700, fold: 0, maxHashtags: 0 },
  email: { hardMax: 10000, targetMax: 2500, fold: 0, maxHashtags: 0 },
  gmail: { hardMax: 10000, targetMax: 2500, fold: 0, maxHashtags: 0 },
};

/** Shared platform limits keyed by channel (hard max characters). */
export const CHANNEL_LIMITS: Record<string, number> = Object.fromEntries(
  Object.entries(CHANNEL_TEXT_LIMITS).map(([k, v]) => [k, v.hardMax]),
);

const FALLBACK: ChannelTextLimit = CHANNEL_TEXT_LIMITS.linkedin;

export function getChannelTextLimit(channel: string | undefined | null): ChannelTextLimit {
  return CHANNEL_TEXT_LIMITS[(channel ?? 'linkedin').trim().toLowerCase()] ?? FALLBACK;
}

/** Writer target for a channel, optionally tightened by a pattern's own maxPostChars. */
export function resolveTargetChars(channel: string, patternMax?: number): number {
  const lim = getChannelTextLimit(channel);
  return patternMax && patternMax > 0 ? Math.min(patternMax, lim.hardMax) : lim.targetMax;
}

/** Cut at the last whitespace/sentence boundary so total length <= max. */
export function truncateAtBoundary(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const para = slice.lastIndexOf('\n\n');
  if (para > max * 0.6) return slice.slice(0, para).trimEnd();
  const sentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (sentence > max * 0.6) return slice.slice(0, sentence + 1).trimEnd();
  const space = slice.search(/\s\S*$/);
  return (space > 0 ? slice.slice(0, space) : slice).trimEnd();
}

/** Shared per-channel publishing limits (single source of truth for the frontend). */
export type LimitChannel = 'linkedin' | 'instagram' | 'telegram' | 'whatsapp' | 'gmail'

export interface ChannelLimit {
  /** Max characters of post text / caption. */
  maxChars: number
  /** Max characters of a caption when media is attached (Telegram/WhatsApp: 1024). */
  maxCaptionWithMedia?: number
  /** Max images per post. */
  maxImages: number
  /** Max hashtags (Instagram: 30). */
  maxHashtags?: number
  /** LinkedIn "see more" fold, in characters. */
  foldChars?: number
}

export const CHANNEL_LIMITS: Record<LimitChannel, ChannelLimit> = {
  linkedin: { maxChars: 3000, maxImages: 20, foldChars: 210 },
  instagram: { maxChars: 2200, maxImages: 10, maxHashtags: 30 },
  telegram: { maxChars: 4096, maxCaptionWithMedia: 1024, maxImages: 10 },
  whatsapp: { maxChars: 4096, maxCaptionWithMedia: 1024, maxImages: 10 },
  gmail: { maxChars: 100000, maxImages: 20 },
}

export function getChannelLimit(channel: string | undefined | null): ChannelLimit {
  const key = (channel ?? 'linkedin').toLowerCase() as LimitChannel
  return CHANNEL_LIMITS[key] ?? CHANNEL_LIMITS.linkedin
}

export function countHashtags(text: string): number {
  return (text.match(/#[\p{L}\p{N}_]+/gu) ?? []).length
}

export type LimitState = 'ok' | 'warn' | 'over'

export function limitState(length: number, max: number): LimitState {
  if (length > max) return 'over'
  if (length >= max * 0.9) return 'warn'
  return 'ok'
}

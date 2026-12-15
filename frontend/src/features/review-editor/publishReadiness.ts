import { getChannelLimit, countHashtags, limitState, type LimitState } from '@/services/channelLimits';
import { getChannelLabel, type ChannelId } from '@/integrations/channels';

export interface ReadinessItem {
  id: 'text' | 'length' | 'image' | 'image-count' | 'connected';
  ok: boolean;
  /** Short label shown in the checklist. */
  label: string;
  /** Why it blocks publishing (only meaningful when !ok). */
  reason: string;
}

export interface CounterInfo {
  length: number;
  max: number;
  state: LimitState;
  hashtags: number | null;
  maxHashtags: number | null;
  hashtagState: LimitState | null;
  /** Caption limit applies because media is attached. */
  usesCaptionLimit: boolean;
}

export function getCounterInfo(channel: ChannelId, text: string, imageCount: number): CounterInfo {
  const limit = getChannelLimit(channel);
  const usesCaptionLimit = imageCount > 0 && limit.maxCaptionWithMedia !== undefined;
  const max = usesCaptionLimit ? (limit.maxCaptionWithMedia as number) : limit.maxChars;
  const length = text.length;
  const hashtags = limit.maxHashtags !== undefined ? countHashtags(text) : null;
  return {
    length,
    max,
    state: limitState(length, max),
    hashtags,
    maxHashtags: limit.maxHashtags ?? null,
    hashtagState: hashtags !== null && limit.maxHashtags ? limitState(hashtags, limit.maxHashtags) : null,
    usesCaptionLimit,
  };
}

export function getPublishReadiness(params: {
  channel: ChannelId;
  text: string;
  imageCount: number;
  isChannelConnected?: (channel: ChannelId) => boolean;
}): ReadinessItem[] {
  const { channel, text, imageCount, isChannelConnected } = params;
  const label = getChannelLabel(channel);
  const limit = getChannelLimit(channel);
  const counter = getCounterInfo(channel, text, imageCount);
  const items: ReadinessItem[] = [
    { id: 'text', ok: text.trim().length > 0, label: 'Post text added', reason: 'Add some post text.' },
    {
      id: 'length',
      ok: counter.state !== 'over' && counter.hashtagState !== 'over',
      label: `Length fits ${label}`,
      reason:
        counter.state === 'over'
          ? `Over the ${label} limit by ${counter.length - counter.max} characters.`
          : `${label} allows at most ${counter.maxHashtags} hashtags.`,
    },
  ];
  if (channel === 'instagram') {
    items.push({
      id: 'image',
      ok: imageCount > 0,
      label: 'Image attached',
      reason: 'Instagram posts need at least one image.',
    });
  }
  if (imageCount > limit.maxImages) {
    items.push({
      id: 'image-count',
      ok: false,
      label: `Up to ${limit.maxImages} images`,
      reason: `${label} allows at most ${limit.maxImages} images.`,
    });
  }
  if (isChannelConnected) {
    items.push({
      id: 'connected',
      ok: isChannelConnected(channel),
      label: `${label} connected`,
      reason: `${label} is not connected. Connect it in Connections.`,
    });
  }
  return items;
}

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

export type ChecklistStatus = 'ok' | 'warn' | 'fail' | 'info';

export interface ChecklistItem {
  id: 'text' | 'length' | 'hashtags' | 'image' | 'alt' | 'carousel' | 'connected';
  status: ChecklistStatus;
  label: string;
  detail: string;
}

/** LinkedIn engagement guidance: a handful of hashtags is fine, more reads as spam. */
const LINKEDIN_HASHTAG_SOFT_MAX = 5;

/**
 * Human-readable pre-publish checklist for the delivery channel. Unlike getPublishReadiness it also
 * includes advisory (non-blocking) checks such as hashtags and alt text; 'fail' items block publishing.
 */
export function getPublishChecklist(params: {
  channel: ChannelId;
  text: string;
  imageUrls: string[];
  altByUrl?: Record<string, string>;
  /** Carousel slides exist but are not (or no longer) attached as post images. */
  carouselPending?: boolean;
  isChannelConnected?: (channel: ChannelId) => boolean;
}): ChecklistItem[] {
  const { channel, text, imageUrls, altByUrl, carouselPending, isChannelConnected } = params;
  const label = getChannelLabel(channel);
  const limit = getChannelLimit(channel);
  const imageCount = imageUrls.length;
  const counter = getCounterInfo(channel, text, imageCount);
  const items: ChecklistItem[] = [];

  items.push({
    id: 'text',
    status: text.trim().length > 0 ? 'ok' : 'fail',
    label: 'Post text',
    detail: text.trim().length > 0 ? 'Added' : 'Add some post text.',
  });

  const lengthLabel = `${counter.length.toLocaleString('en-US')} / ${counter.max.toLocaleString('en-US')} characters`;
  items.push({
    id: 'length',
    status: counter.state === 'over' ? 'fail' : counter.state === 'warn' ? 'warn' : 'ok',
    label: `Length for ${label}`,
    detail:
      counter.state === 'over'
        ? `${lengthLabel}. Shorten by ${counter.length - counter.max}.`
        : counter.state === 'warn'
          ? `${lengthLabel}. Close to the limit.`
          : lengthLabel,
  });

  const tags = countHashtags(text);
  if (limit.maxHashtags !== undefined && tags > limit.maxHashtags) {
    items.push({ id: 'hashtags', status: 'fail', label: 'Hashtags', detail: `${tags} hashtags. ${label} allows ${limit.maxHashtags}.` });
  } else if (channel === 'linkedin' && tags > LINKEDIN_HASHTAG_SOFT_MAX) {
    items.push({ id: 'hashtags', status: 'warn', label: 'Hashtags', detail: `${tags} hashtags. 3 to 5 usually works best on LinkedIn.` });
  } else if (channel === 'linkedin' || channel === 'instagram') {
    items.push({
      id: 'hashtags',
      status: tags === 0 ? 'info' : 'ok',
      label: 'Hashtags',
      detail: tags === 0 ? 'None yet (optional).' : `${tags} hashtag${tags === 1 ? '' : 's'}`,
    });
  }

  if (channel === 'instagram') {
    items.push({
      id: 'image',
      status: imageCount === 0 ? 'fail' : imageCount > limit.maxImages ? 'fail' : 'ok',
      label: 'Image',
      detail:
        imageCount === 0
          ? 'Instagram posts need at least one image.'
          : imageCount > limit.maxImages
            ? `${imageCount} images. Instagram allows ${limit.maxImages}.`
            : `${imageCount} image${imageCount === 1 ? '' : 's'} attached`,
    });
  } else if (imageCount > limit.maxImages) {
    items.push({ id: 'image', status: 'fail', label: 'Images', detail: `${imageCount} images. ${label} allows ${limit.maxImages}.` });
  } else if (imageCount > 0) {
    items.push({ id: 'image', status: 'ok', label: 'Images', detail: `${imageCount} attached` });
  }

  if (imageCount > 0 && (channel === 'linkedin' || channel === 'instagram')) {
    const withAlt = imageUrls.filter((url) => (altByUrl?.[url] ?? '').trim().length > 0).length;
    items.push({
      id: 'alt',
      status: withAlt === imageCount ? 'ok' : 'warn',
      label: 'Alt text',
      detail:
        withAlt === imageCount
          ? 'Every image has alt text'
          : `${withAlt} of ${imageCount} image${imageCount === 1 ? '' : "s"} ${imageCount === 1 ? 'has' : 'have'} alt text. Add it in the Media tab for screen readers.`,
    });
  }

  if (carouselPending) {
    items.push({
      id: 'carousel',
      status: 'info',
      label: 'Carousel slides',
      detail: 'Not attached yet. The slides are rendered and attached automatically when you publish, approve or schedule.',
    });
  }

  if (isChannelConnected) {
    const connected = isChannelConnected(channel);
    items.push({
      id: 'connected',
      status: connected ? 'ok' : 'fail',
      label: `${label} connection`,
      detail: connected ? 'Connected' : `Not connected. Connect it in Connections.`,
    });
  }
  return items;
}

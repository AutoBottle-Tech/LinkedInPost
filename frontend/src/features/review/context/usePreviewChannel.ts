import { useCallback, useState } from 'react';
import { CHANNEL_OPTIONS, type ChannelId } from '../../../integrations/channels';

const storageKey = (topicId: string) => `review.previewChannel.${topicId}`;

function isChannelId(value: string | null): value is ChannelId {
  return value !== null && CHANNEL_OPTIONS.some((option) => option.value === value);
}

function readStored(topicId: string): ChannelId | null {
  try {
    const raw = window.localStorage.getItem(storageKey(topicId));
    return isChannelId(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Preview channel for the editor; remembered per topic in localStorage, defaults to the delivery channel. */
export function usePreviewChannel(topicId: string, deliveryChannel: ChannelId) {
  const key = `${topicId}|${deliveryChannel}`;
  const [override, setOverride] = useState<{ key: string; channel: ChannelId } | null>(null);

  // Derived: an in-session choice wins while the topic/delivery channel is unchanged,
  // otherwise fall back to the stored per-topic choice, then the delivery channel.
  const previewChannel =
    override && override.key === key ? override.channel : (readStored(topicId) ?? deliveryChannel);

  const setPreviewChannel = useCallback(
    (channel: ChannelId) => {
      setOverride({ key, channel });
      try {
        window.localStorage.setItem(storageKey(topicId), channel);
      } catch {
        // storage unavailable: keep in-memory only
      }
    },
    [key, topicId],
  );

  return { previewChannel, setPreviewChannel };
}

import { createContext, useContext } from 'react';
import type { SheetRow } from '../../../services/sheets';
import type { ChannelId } from '../../../integrations/channels';
import type { TestMessageChannel, TestMessageResult } from '../../../services/testMessage';

/**
 * Optional bridge from the workspace host (dashboard) into the review editor, so the
 * editor can persist a per-topic delivery channel and show channel-connection readiness
 * without every route component having to thread extra props through.
 */
export interface ReviewHostValue {
  /** Persists the delivery channel for one topic (resolves to the updated row). */
  saveDeliveryChannel?: (row: SheetRow, channel: ChannelId) => Promise<unknown>;
  isChannelConnected?: (channel: ChannelId) => boolean;
  /** Sends a labelled test message to the channel's configured destination. */
  sendTestMessage?: (channel: TestMessageChannel) => Promise<TestMessageResult>;
}

export const ReviewHostContext = createContext<ReviewHostValue | null>(null);

export function useReviewHost(): ReviewHostValue | null {
  return useContext(ReviewHostContext);
}

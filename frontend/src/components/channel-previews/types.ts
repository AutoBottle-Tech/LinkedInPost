import type { ChannelId } from '../../integrations/channels';

/** Props for every channel-specific post preview implementation. */
export interface ChannelPreviewProps {
  optionNumber: number;
  text: string;
  imageUrl?: string;
  /** When set (2+ typical), previews show multi-image layouts for the channel. */
  imageUrls?: string[];
  selected: boolean;
  expanded: boolean;
  onSelect: () => void;
  onToggleExpanded: () => void;
  mode?: 'hero' | 'carousel';
  previewChannel: ChannelId;
  layout?: 'default' | 'sidebar';
  className?: string;
  forceExpanded?: boolean;
  pickMode?: boolean;
  previewAuthorName?: string;
  /** Optional profile headline shown under the name (LinkedIn). Hidden when not provided. */
  previewAuthorHeadline?: string;
  onOpenMedia?: () => void;
  /** Gmail compose-style header: To line (may include multiple addresses). */
  gmailTo?: string;
  /** Gmail compose-style header: subject line. */
  gmailSubject?: string;
  /** Topic used to compute the Gmail subject fallback (emailSubject || topic || 'New Message'). */
  topic?: string;
  /** Real author profile for LinkedIn preview; falls back to a neutral skeleton when absent. */
  profile?: { name?: string; headline?: string; avatarUrl?: string };
}

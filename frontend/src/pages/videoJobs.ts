import type { RenderJob, RenderJobStatus, RenderPublishChannel, VideoChannel } from '../services/backendApi';

export const VIDEO_CHANNELS: Array<{ id: VideoChannel; label: string; needsRecipient: boolean; recipientLabel?: string }> = [
  { id: 'instagram', label: 'Instagram Reel', needsRecipient: false },
  { id: 'linkedin', label: 'LinkedIn', needsRecipient: false },
  { id: 'telegram', label: 'Telegram', needsRecipient: true, recipientLabel: 'Chat ID' },
  { id: 'whatsapp', label: 'WhatsApp', needsRecipient: true, recipientLabel: 'Phone number' },
];

const LABELS: Record<RenderJobStatus, string> = {
  queued: 'Queued',
  rendering: 'Rendering',
  qa_failed: 'QA failed',
  ready: 'Ready for review',
  approved: 'Approved',
  published: 'Published',
  failed: 'Failed',
};

export const statusLabel = (s: RenderJobStatus): string => LABELS[s] ?? s;

/** Jobs the page should keep polling. */
export const isActiveJob = (job: RenderJob): boolean => job.status === 'queued' || job.status === 'rendering';

export function canPublish(job: RenderJob): boolean {
  return job.status === 'ready' || job.status === 'approved' || job.status === 'published';
}

export interface ChannelDraft {
  selected: boolean;
  caption: string;
  recipientId: string;
}

/** Turns the form state into the publish request, or explains what is missing. */
export function buildPublishChannels(
  drafts: Partial<Record<VideoChannel, ChannelDraft>>,
  alreadyPublished: Partial<Record<VideoChannel, unknown>> = {},
): { channels: RenderPublishChannel[]; error: string | null } {
  const channels: RenderPublishChannel[] = [];
  for (const def of VIDEO_CHANNELS) {
    const d = drafts[def.id];
    if (!d?.selected) continue;
    const published = (alreadyPublished[def.id] as { status?: string } | undefined)?.status === 'published';
    if (published) continue;
    if (def.needsRecipient && !d.recipientId.trim()) {
      return { channels: [], error: `${def.label} needs a ${def.recipientLabel?.toLowerCase()}.` };
    }
    channels.push({ channel: def.id, caption: d.caption.trim(), ...(def.needsRecipient ? { recipientId: d.recipientId.trim() } : {}) });
  }
  if (channels.length === 0) return { channels: [], error: 'Select at least one channel that is not already published.' };
  return { channels, error: null };
}

/** Parses the pasted VideoScript, returning an error message instead of throwing. */
export function parseScriptJson(text: string): { script: Record<string, unknown> | null; error: string | null } {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { script: null, error: 'The script must be a JSON object.' };
    if (!String((value as Record<string, unknown>).id || '').trim()) return { script: null, error: 'The script needs an "id".' };
    return { script: value as Record<string, unknown>, error: null };
  } catch (e) {
    return { script: null, error: `Invalid JSON: ${e instanceof Error ? e.message : 'parse error'}` };
  }
}

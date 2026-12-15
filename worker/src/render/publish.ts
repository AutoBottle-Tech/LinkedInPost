/**
 * Publish an approved render to channels. Rules:
 *  - the job must be approved (ready -> approved needs an explicit `approve: true` in the same call); an already
 *    published job may be sent to additional channels,
 *  - each channel is published at most once (publish_json), so retries never double-post,
 *  - a failure on one channel does not undo or block the others; the job becomes `published` only when every
 *    requested channel has succeeded, otherwise it stays `approved` with the per-channel errors recorded.
 */
import { authorizeScheduler, json, publicJob, type RenderDeps } from './handlers';
import { getJob, updateJob } from './jobs';

export type VideoChannel = 'instagram' | 'linkedin' | 'telegram' | 'whatsapp';
export const VIDEO_CHANNELS: readonly VideoChannel[] = ['instagram', 'linkedin', 'telegram', 'whatsapp'];

/** Which rendered file each channel gets (WhatsApp needs the under-16 MB variant). */
export const CHANNEL_VARIANT: Record<VideoChannel, string> = {
  instagram: 'master.mp4',
  linkedin: 'master.mp4',
  telegram: 'telegram.mp4',
  whatsapp: 'whatsapp.mp4',
};

export type VideoPublisher = (args: { videoUrl: string; caption: string; recipientId?: string }) => Promise<{ id: string | null }>;

export interface PublishDeps extends RenderDeps {
  publishers: Partial<Record<VideoChannel, VideoPublisher>>;
}

interface ChannelResult {
  status: 'published' | 'failed';
  id?: string | null;
  error?: string;
}

export async function handleRenderPublish(request: Request, deps: PublishDeps): Promise<Response> {
  const denied = authorizeScheduler(request, deps);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as {
    job_id?: unknown;
    approve?: unknown;
    channels?: Array<{ channel?: unknown; caption?: unknown; recipientId?: unknown }>;
  } | null;
  if (!body || !Array.isArray(body.channels) || body.channels.length === 0) {
    return json({ ok: false, error: 'channels[] is required.' }, 400);
  }
  const job = await getJob(deps.db, String(body.job_id || '').trim());
  if (!job) return json({ ok: false, error: 'Unknown job.' }, 404);

  if (job.status === 'ready' && body.approve === true) {
    await updateJob(deps.db, job.job_id, { status: 'approved' });
    job.status = 'approved';
  }
  if (job.status !== 'approved' && job.status !== 'published') {
    return json({ ok: false, error: `Job is ${job.status}; it must be ready and approved before publishing.` }, 409);
  }

  const outputs = (job.outputs_json ? JSON.parse(job.outputs_json) : {}) as Record<string, { signed_url?: string }>;
  const results: Record<string, ChannelResult> = job.publish_json ? JSON.parse(job.publish_json) : {};
  const requested: VideoChannel[] = [];

  for (const entry of body.channels) {
    const channel = String(entry.channel || '') as VideoChannel;
    if (!VIDEO_CHANNELS.includes(channel)) {
      return json({ ok: false, error: `Unknown channel ${JSON.stringify(entry.channel)}.` }, 400);
    }
    requested.push(channel);
    if (results[channel]?.status === 'published') continue; // never double-post

    const publisher = deps.publishers[channel];
    const videoUrl = outputs[CHANNEL_VARIANT[channel]]?.signed_url;
    if (!publisher) {
      results[channel] = { status: 'failed', error: `${channel} video publishing is not configured.` };
    } else if (!videoUrl) {
      results[channel] = { status: 'failed', error: `No ${CHANNEL_VARIANT[channel]} output on this job.` };
    } else {
      try {
        const r = await publisher({
          videoUrl,
          caption: String(entry.caption || ''),
          recipientId: entry.recipientId ? String(entry.recipientId) : undefined,
        });
        results[channel] = { status: 'published', id: r.id };
      } catch (error) {
        results[channel] = { status: 'failed', error: (error instanceof Error ? error.message : 'publish failed').slice(0, 500) };
      }
    }
    // Persist after every channel so a crash mid-way cannot lose a successful post (and cause a repost).
    await updateJob(deps.db, job.job_id, { publish_json: JSON.stringify(results) });
  }

  const allDone = requested.every((c) => results[c]?.status === 'published');
  if (allDone) await updateJob(deps.db, job.job_id, { status: 'published' });
  const fresh = (await getJob(deps.db, job.job_id))!;
  return json({ ok: allDone, data: publicJob(fresh) }, allDone ? 200 : 207);
}

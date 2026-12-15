/**
 * Publish an approved render to channels. Rules:
 *  - the job must be approved (ready -> approved needs an explicit `approve: true` in the same call); an already
 *    published job may be sent to additional channels,
 *  - each channel is published at most once (publish_json), so retries never double-post,
 *  - a failure on one channel does not undo or block the others; the job becomes `published` only when every
 *    requested channel has succeeded, otherwise it stays `approved` with the per-channel errors recorded.
 */
import { authorizeScheduler, json, publicJob, type CoreResult, type RenderDeps } from './handlers';
import { getJob, updateJob } from './jobs';

export type VideoChannel = 'instagram' | 'linkedin' | 'telegram' | 'whatsapp';
export const VIDEO_CHANNELS: readonly VideoChannel[] = ['instagram', 'linkedin', 'telegram', 'whatsapp'];

/** Which rendered file each channel gets (WhatsApp needs the under-16 MB variant). */
export const CHANNEL_VARIANT: Record<VideoChannel, string> = {
  instagram: 'master.mp4',
  linkedin: 'linkedin_4x5.mp4',
  telegram: 'telegram.mp4',
  whatsapp: 'whatsapp.mp4',
};

/**
 * GCS v4 signed URLs carry X-Goog-Date + X-Goog-Expires (video/remote.py signs for 7 days). Returns true only
 * when the URL says it has expired; URLs without those params are assumed valid.
 */
export function signedUrlExpired(url: string, nowSeconds: number): boolean {
  try {
    const q = new URL(url).searchParams;
    const d = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(q.get('X-Goog-Date') || '');
    const ttl = Number(q.get('X-Goog-Expires'));
    if (!d || !Number.isFinite(ttl) || ttl <= 0) return false;
    const start = Date.UTC(+d[1], +d[2] - 1, +d[3], +d[4], +d[5], +d[6]) / 1000;
    return nowSeconds >= start + ttl;
  } catch {
    return false;
  }
}

export type VideoPublisher = (args: { videoUrl: string; caption: string; recipientId?: string }) => Promise<{ id: string | null }>;

export interface PublishDeps extends RenderDeps {
  publishers: Partial<Record<VideoChannel, VideoPublisher>>;
}

interface ChannelResult {
  status: 'published' | 'failed';
  id?: string | null;
  error?: string;
}

export interface PublishInput {
  job_id?: unknown;
  approve?: unknown;
  channels?: Array<{ channel?: unknown; caption?: unknown; recipientId?: unknown }>;
}

/** `ownerUserId`, when given, restricts the job to that user (dashboard path). */
export async function publishRenderJobCore(deps: PublishDeps, body: PublishInput | null, ownerUserId?: string): Promise<CoreResult> {
  const fail = (status: number, error: string): CoreResult => ({ status, body: { ok: false, error } });
  if (!body || !Array.isArray(body.channels) || body.channels.length === 0) {
    return fail(400, 'channels[] is required.');
  }
  const job = await getJob(deps.db, String(body.job_id || '').trim());
  if (!job || (ownerUserId !== undefined && job.user_id !== ownerUserId)) return fail(404, 'Unknown job.');

  if (job.status === 'ready' && body.approve === true) {
    await updateJob(deps.db, job.job_id, { status: 'approved' });
    job.status = 'approved';
  }
  if (job.status !== 'approved' && job.status !== 'published') {
    return fail(409, `Job is ${job.status}; it must be ready and approved before publishing.`);
  }

  const outputs = (job.outputs_json ? JSON.parse(job.outputs_json) : {}) as Record<string, { signed_url?: string }>;
  const results: Record<string, ChannelResult> = job.publish_json ? JSON.parse(job.publish_json) : {};
  const requested: VideoChannel[] = [];

  for (const entry of body.channels) {
    const channel = String(entry.channel || '') as VideoChannel;
    if (!VIDEO_CHANNELS.includes(channel)) {
      return fail(400, `Unknown channel ${JSON.stringify(entry.channel)}.`);
    }
    requested.push(channel);
    if (results[channel]?.status === 'published') continue; // never double-post

    const publisher = deps.publishers[channel];
    const videoUrl = outputs[CHANNEL_VARIANT[channel]]?.signed_url;
    if (!publisher) {
      results[channel] = { status: 'failed', error: `${channel} video publishing is not configured.` };
    } else if (!videoUrl) {
      results[channel] = { status: 'failed', error: `No ${CHANNEL_VARIANT[channel]} output on this job.` };
    } else if (signedUrlExpired(videoUrl, deps.nowSeconds())) {
      results[channel] = { status: 'failed', error: `The signed URL for ${CHANNEL_VARIANT[channel]} has expired (7 day limit). Re-render the video (force) and approve the new job.` };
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
  return { status: allDone ? 200 : 207, body: { ok: allDone, data: publicJob(fresh) } };
}

export async function handleRenderPublish(request: Request, deps: PublishDeps): Promise<Response> {
  const denied = authorizeScheduler(request, deps);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as PublishInput | null;
  const r = await publishRenderJobCore(deps, body);
  return json(r.body, r.status);
}

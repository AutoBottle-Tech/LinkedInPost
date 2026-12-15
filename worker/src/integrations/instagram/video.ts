/** Instagram Reels publishing via the Content Publishing API (REELS container + public video_url). */
const INSTAGRAM_GRAPH_VERSION = 'v25.0';

export interface InstagramReelRequest {
  accessToken: string;
  instagramUserId: string;
  caption: string;
  /** Must be publicly fetchable by Meta (use a signed URL). */
  videoUrl: string;
  coverUrl?: string;
}

export interface InstagramReelOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Video processing is asynchronous; poll for up to maxAttempts x pollIntervalMs. */
  pollIntervalMs?: number;
  maxAttempts?: number;
}

interface GraphJson {
  id?: string;
  status?: string;
  status_code?: 'ERROR' | 'EXPIRED' | 'FINISHED' | 'IN_PROGRESS' | 'PUBLISHED';
  error?: { message?: string };
}

export async function publishInstagramReel(
  request: InstagramReelRequest,
  options: InstagramReelOptions = {},
): Promise<{ postId: string | null }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const interval = options.pollIntervalMs ?? 5000;
  const maxAttempts = options.maxAttempts ?? 60; // 5 minutes by default
  const base = `https://graph.instagram.com/${INSTAGRAM_GRAPH_VERSION}`;

  const created = await fetchImpl(`${base}/${encodeURIComponent(request.instagramUserId)}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      media_type: 'REELS',
      video_url: request.videoUrl,
      caption: request.caption,
      ...(request.coverUrl ? { cover_url: request.coverUrl } : {}),
      access_token: request.accessToken,
    }),
  });
  const createdJson = (await created.json().catch(() => null)) as GraphJson | null;
  const containerId = String(createdJson?.id || '').trim();
  if (!created.ok || !containerId) {
    throw new Error(createdJson?.error?.message || `Instagram Reel container failed with status ${created.status}.`);
  }

  // Unlike the image path, a video that is still processing must NOT be published: wait, and fail on timeout.
  let ready = false;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const statusResponse = await fetchImpl(
      `${base}/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(request.accessToken)}`,
    );
    const statusJson = (await statusResponse.json().catch(() => null)) as GraphJson | null;
    if (!statusResponse.ok) {
      throw new Error(statusJson?.error?.message || `Instagram container status check failed with status ${statusResponse.status}.`);
    }
    const status = statusJson?.status_code;
    if (status === 'FINISHED' || status === 'PUBLISHED') {
      ready = true;
      break;
    }
    if (status === 'ERROR' || status === 'EXPIRED') {
      const detail = statusJson?.status ? ` (${String(statusJson.status).slice(0, 200)})` : '';
      throw new Error(`Instagram Reel container is not publishable: ${status.toLowerCase()}${detail}.`);
    }
    await sleep(interval);
  }
  if (!ready) {
    throw new Error('Instagram Reel was still processing after the wait limit; not published.');
  }

  const published = await fetchImpl(`${base}/${encodeURIComponent(request.instagramUserId)}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: containerId, access_token: request.accessToken }),
  });
  const publishedJson = (await published.json().catch(() => null)) as GraphJson | null;
  if (!published.ok) {
    throw new Error(publishedJson?.error?.message || `Instagram publish failed with status ${published.status}.`);
  }
  return { postId: publishedJson?.id || null };
}

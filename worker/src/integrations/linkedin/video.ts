/**
 * LinkedIn video post via the Videos API (multipart upload) and Posts API.
 * Flow per learn.microsoft.com Videos API: initializeUpload -> PUT parts -> finalizeUpload -> poll AVAILABLE -> post.
 * Requires the w_member_social scope. UNTESTED against the live API (no credentials in the dev sandbox).
 */
import { LINKEDIN_REST_API_VERSION } from './index';

export interface LinkedInVideoRequest {
  accessToken: string;
  /** urn:li:person:... or urn:li:organization:... */
  personUrn: string;
  text: string;
  videoUrl: string;
  title?: string;
}

export interface LinkedInVideoOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  maxAttempts?: number;
}

interface InitializeResponse {
  value?: {
    video?: string;
    uploadToken?: string;
    uploadInstructions?: Array<{ uploadUrl: string; firstByte: number; lastByte: number }>;
  };
  message?: string;
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Restli-Protocol-Version': '2.0.0',
    'Linkedin-Version': LINKEDIN_REST_API_VERSION,
  };
}

export async function publishLinkedInVideo(
  request: LinkedInVideoRequest,
  options: LinkedInVideoOptions = {},
): Promise<{ postId: string | null }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const interval = options.pollIntervalMs ?? 5000;
  const maxAttempts = options.maxAttempts ?? 60;

  const source = await fetchImpl(request.videoUrl);
  if (!source.ok) {
    throw new Error(`Could not fetch the video (status ${source.status}).`);
  }
  const bytes = new Uint8Array(await source.arrayBuffer());

  const init = await fetchImpl('https://api.linkedin.com/rest/videos?action=initializeUpload', {
    method: 'POST',
    headers: headers(request.accessToken),
    body: JSON.stringify({
      initializeUploadRequest: {
        owner: request.personUrn,
        fileSizeBytes: bytes.byteLength,
        uploadCaptions: false,
        uploadThumbnail: false,
      },
    }),
  });
  const initJson = (await init.json().catch(() => null)) as InitializeResponse | null;
  const value = initJson?.value;
  if (!init.ok || !value?.video || !value.uploadToken || !value.uploadInstructions?.length) {
    throw new Error(initJson?.message || `LinkedIn video initialize failed with status ${init.status}.`);
  }

  // Upload each instructed byte range; the ETag of every part is needed to finalize, in order.
  const partIds: string[] = [];
  for (const part of value.uploadInstructions) {
    const chunk = bytes.slice(part.firstByte, part.lastByte + 1);
    const put = await fetchImpl(part.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: chunk,
    });
    if (!put.ok) {
      throw new Error(`LinkedIn video part upload failed with status ${put.status}.`);
    }
    const etag = put.headers.get('etag');
    if (!etag) {
      throw new Error('LinkedIn video part upload returned no ETag.');
    }
    partIds.push(etag.replace(/^"|"$/g, ''));
  }

  const finalize = await fetchImpl('https://api.linkedin.com/rest/videos?action=finalizeUpload', {
    method: 'POST',
    headers: headers(request.accessToken),
    body: JSON.stringify({
      finalizeUploadRequest: { video: value.video, uploadToken: value.uploadToken, uploadedPartIds: partIds },
    }),
  });
  if (!finalize.ok) {
    const j = (await finalize.json().catch(() => null)) as { message?: string } | null;
    throw new Error(j?.message || `LinkedIn video finalize failed with status ${finalize.status}.`);
  }

  // Processing is asynchronous: wait for AVAILABLE, fail on PROCESSING_FAILED or timeout.
  let available = false;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const st = await fetchImpl(`https://api.linkedin.com/rest/videos/${encodeURIComponent(value.video)}`, {
      headers: headers(request.accessToken),
    });
    const stJson = (await st.json().catch(() => null)) as { status?: string; processingFailureReason?: string } | null;
    if (!st.ok) {
      throw new Error(`LinkedIn video status check failed with status ${st.status}.`);
    }
    if (stJson?.status === 'AVAILABLE') {
      available = true;
      break;
    }
    if (stJson?.status === 'PROCESSING_FAILED') {
      throw new Error(`LinkedIn video processing failed: ${stJson.processingFailureReason || 'unknown reason'}.`);
    }
    await sleep(interval);
  }
  if (!available) {
    throw new Error('LinkedIn video was still processing after the wait limit; not posted.');
  }

  const post = await fetchImpl('https://api.linkedin.com/rest/posts', {
    method: 'POST',
    headers: headers(request.accessToken),
    body: JSON.stringify({
      author: request.personUrn,
      commentary: request.text,
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      content: { media: { id: value.video, ...(request.title ? { title: request.title } : {}) } },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }),
  });
  if (!post.ok) {
    const j = (await post.json().catch(() => null)) as { message?: string } | null;
    throw new Error(j?.message || `LinkedIn video post failed with status ${post.status}.`);
  }
  // The Posts API returns the new post URN in the x-restli-id header.
  return { postId: post.headers.get('x-restli-id') };
}
